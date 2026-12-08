import Foundation
import Testing

@testable import ClockedCore

// Runs only when CLOCKED_MOCK_URL points at macos/mock/mock_supabase.py:
//   python3 mock/mock_supabase.py 54329 & CLOCKED_MOCK_URL=http://127.0.0.1:54329 ./test.sh

private let mockURL = ProcessInfo.processInfo.environment["CLOCKED_MOCK_URL"].flatMap(URL.init(string:))

private final class MemoryStore: TokenStore, @unchecked Sendable {
    private let lock = NSLock()
    private var token: String?
    func loadRefreshToken() -> String? { lock.withLock { token } }
    func saveRefreshToken(_ t: String) { lock.withLock { token = t } }
    func deleteRefreshToken() { lock.withLock { token = nil } }
}

@Suite("Supabase REST against the mock", .enabled(if: mockURL != nil), .serialized)
struct MockServerTests {
    let config = SupabaseConfig(url: mockURL ?? URL(string: "http://127.0.0.1:1")!, anonKey: "mock-anon-key-0123456789abcdef")

    @Test func wrongPasswordIsAReadableError() async {
        let client = SupabaseClient(config: config, store: MemoryStore())
        await #expect(throws: ClockedError.auth("Invalid login credentials")) {
            try await client.signIn(email: "me@example.test", password: "nope")
        }
    }

    @Test func fullFlow() async throws {
        let store = MemoryStore()
        let client = SupabaseClient(config: config, store: store)
        let user = try await client.signIn(email: "me@example.test", password: "mock-password")
        #expect(user.email == "me@example.test")
        #expect(store.loadRefreshToken() != nil)

        // Clock offset from rpc/server_now (the mock runs 2 s ahead).
        let sent = Date()
        let server = try await client.serverNow()
        let offset = Timing.clockOffset(server: server, sent: sent, received: Date())
        #expect(abs(offset - 2) < 0.5)

        let ws = try #require(try await client.findWorkspace())
        #expect(ws.timezone == "America/New_York")
        let from = Timing.fetchFrom(now: Date(), timeZone: ws.timeZone)
        var snap = try await client.fetchSnapshot(workspaceId: ws.id, since: from.instant, sinceDay: from.day)
        #expect(snap.members.count == 2)
        #expect(snap.sessions.contains { $0.isRunning && $0.userId != user.id })
        #expect(snap.dailyTotals.count == 1)

        // Idempotent start, then stop, then a second stop is a no-op.
        let a = try await client.startSession(workspaceId: ws.id, category: "Coding")
        let b = try await client.startSession(workspaceId: ws.id, category: nil)
        #expect(a.id == b.id)
        #expect(a.isRunning && a.category == "Coding")
        try await client.setCategory(sessionId: a.id, category: "Reading")
        let stopped = try #require(try await client.stopSession())
        #expect(stopped.id == a.id && !stopped.isRunning)
        #expect(try await client.stopSession() == nil)

        // Expired access token: one 401, a refresh, and the retry succeeds.
        var expire = URLRequest(url: config.url.appendingPathComponent("__expire"))
        expire.httpMethod = "POST"
        _ = try await URLSession.shared.data(for: expire)
        let before = store.loadRefreshToken()
        snap = try await client.fetchSnapshot(workspaceId: ws.id, since: from.instant, sinceDay: from.day)
        #expect(snap.sessions.first { $0.id == a.id }?.category == "Reading")
        #expect(store.loadRefreshToken() != before) // rotated and re-saved

        // A fresh client restores from the stored refresh token.
        let second = SupabaseClient(config: config, store: store)
        #expect(try await second.restore()?.id == user.id)
        // …which rotated it, so the first client's copy is now stale: it must report signed out.
        _ = try? await URLSession.shared.data(for: expire)
        await #expect(throws: ClockedError.signedOut) {
            _ = try await client.findWorkspace()
        }

        await second.signOut()
        #expect(store.loadRefreshToken() == nil)
    }
}
