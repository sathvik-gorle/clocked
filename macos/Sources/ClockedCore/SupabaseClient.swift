import Foundation

// Plain-REST mirror of src/lib/backend/supabase.ts:
//   GoTrue     {url}/auth/v1/token?grant_type=password | refresh_token, /auth/v1/logout
//   PostgREST  {url}/rest/v1/<table>?…   and   {url}/rest/v1/rpc/<function>
// Every request carries `apikey: <anon key>`; signed-in requests also carry
// `Authorization: Bearer <access token>`. Tokens are refreshed a minute before
// expiry and once more on any 401.

public struct SupabaseConfig: Sendable, Equatable {
    public var url: URL
    public var anonKey: String
    public init(url: URL, anonKey: String) {
        self.url = url
        self.anonKey = anonKey
    }
}

/// Where the refresh token lives (the Keychain in the app, memory in tests).
public protocol TokenStore: Sendable {
    func loadRefreshToken() -> String?
    func saveRefreshToken(_ token: String)
    func deleteRefreshToken()
}

public enum ClockedError: Error, Equatable, LocalizedError, Sendable {
    case offline
    case signedOut
    case auth(String)
    case server(String, code: String?)
    case invalidResponse(String)

    public static let offlineMessage =
        "You're offline. Start and pause need a connection — a running timer keeps counting."
    /// OVERLAP_MESSAGE in src/lib/backend/types.ts
    public static let overlapMessage = "This overlaps a session you already logged."

    public var errorDescription: String? {
        switch self {
        case .offline: return Self.offlineMessage
        case .signedOut: return "You are signed out."
        case .auth(let m): return m
        case .server(let m, _): return m
        case .invalidResponse(let m): return "Unexpected response from the server (\(m))."
        }
    }
}

public actor SupabaseClient {
    public let config: SupabaseConfig
    private let store: TokenStore
    private let http: URLSession

    private var accessToken: String?
    private var expiresAt: Date = .distantPast
    private var refreshToken: String?
    public private(set) var user: AuthUser?
    private var refreshing: Task<Void, Error>?

    public init(config: SupabaseConfig, store: TokenStore, session: URLSession? = nil) {
        self.config = config
        self.store = store
        if let session {
            http = session
        } else {
            let c = URLSessionConfiguration.ephemeral // no cookies or URL cache on disk
            c.timeoutIntervalForRequest = 15
            c.timeoutIntervalForResource = 30
            c.waitsForConnectivity = false
            http = URLSession(configuration: c)
        }
    }

    // ───────────────────────────── auth ─────────────────────────────

    private struct TokenResponse: Decodable {
        struct User: Decodable {
            let id: String
            let email: String?
        }
        let accessToken: String
        let refreshToken: String
        let expiresIn: Double?
        let expiresAt: Double?
        let user: User?
    }

    public func signIn(email: String, password: String) async throws -> AuthUser {
        try await token(grant: "password", body: ["email": email, "password": password])
        guard let user else { throw ClockedError.invalidResponse("no user") }
        return user
    }

    /// Resume from the stored refresh token. nil when there is none or it was revoked.
    public func restore() async throws -> AuthUser? {
        guard let stored = store.loadRefreshToken() else { return nil }
        refreshToken = stored
        do {
            try await refresh()
        } catch ClockedError.signedOut {
            return nil
        }
        return user
    }

    public func signOut() async {
        if let token = accessToken {
            var req = request(path: "auth/v1/logout", method: "POST")
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            _ = try? await http.data(for: req) // best effort; the local sign-out always wins
        }
        clearSession()
    }

    private func clearSession() {
        accessToken = nil
        refreshToken = nil
        expiresAt = .distantPast
        user = nil
        store.deleteRefreshToken()
    }

    private func token(grant: String, body: [String: String]) async throws {
        var req = request(path: "auth/v1/token", query: [URLQueryItem(name: "grant_type", value: grant)], method: "POST")
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, status) = try await send(req)
        guard (200..<300).contains(status) else {
            let message = Self.authMessage(data) ?? "Sign-in failed (\(status))."
            if grant == "refresh_token", (400..<500).contains(status) {
                clearSession() // revoked, expired or already rotated
                throw ClockedError.signedOut
            }
            throw ClockedError.auth(message)
        }
        let t: TokenResponse
        do {
            t = try ClockedJSON.decoder().decode(TokenResponse.self, from: data)
        } catch {
            throw ClockedError.invalidResponse("token")
        }
        accessToken = t.accessToken
        refreshToken = t.refreshToken
        if let at = t.expiresAt {
            expiresAt = Date(timeIntervalSince1970: at)
        } else {
            expiresAt = Date().addingTimeInterval(t.expiresIn ?? 3600)
        }
        if let u = t.user { user = AuthUser(id: u.id, email: u.email ?? "") }
        store.saveRefreshToken(t.refreshToken)
    }

    /// One refresh at a time: refresh tokens rotate, so concurrent refreshes would race.
    private func refresh() async throws {
        if let running = refreshing { return try await running.value }
        guard let rt = refreshToken else { throw ClockedError.signedOut }
        let task = Task { try await self.token(grant: "refresh_token", body: ["refresh_token": rt]) }
        refreshing = task
        defer { refreshing = nil }
        try await task.value
    }

    private func validAccessToken() async throws -> String {
        if let t = accessToken, expiresAt.timeIntervalSinceNow > 60 { return t }
        try await refresh()
        guard let t = accessToken else { throw ClockedError.signedOut }
        return t
    }

    static func authMessage(_ data: Data) -> String? {
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        for key in ["error_description", "msg", "message", "error"] {
            if let s = obj[key] as? String, !s.isEmpty { return s }
        }
        return nil
    }

    // ───────────────────────────── PostgREST ─────────────────────────────

    public func serverNow() async throws -> Date {
        let data = try await rpc("server_now", args: [:])
        guard let s = try? JSONDecoder().decode(String.self, from: data), let d = ClockedDate.parse(s) else {
            throw ClockedError.invalidResponse("server_now")
        }
        return d
    }

    /// The first workspace the user belongs to (RLS hides the rest), like findWorkspace().
    public func findWorkspace() async throws -> Workspace? {
        let data = try await get("workspaces", [
            ("select", "*"), ("order", "created_at.asc"), ("limit", "1"),
        ])
        return try decode([Workspace].self, data).first
    }

    /// Only what the menu bar needs: the workspace, its members, sessions that
    /// overlap [since, ∞) — which includes every running one — and untimed totals from `sinceDay`.
    public func fetchSnapshot(workspaceId: String, since: Date, sinceDay: String) async throws -> Snapshot {
        let ws = "eq.\(workspaceId)"
        async let wsData = get("workspaces", [("select", "*"), ("id", ws)])
        async let membersData = get("members", [("select", "*"), ("workspace_id", ws), ("order", "joined_at.asc")])
        async let sessions = paged(FocusSession.self, "sessions", [
            ("select", "*"), ("workspace_id", ws),
            ("or", "(ended_at.is.null,ended_at.gte.\(ClockedDate.iso(since)))"),
            ("order", "started_at.asc,id.asc"),
        ])
        async let totals = paged(DailyTotal.self, "daily_totals", [
            ("select", "*"), ("workspace_id", ws), ("day", "gte.\(sinceDay)"), ("order", "day.asc,id.asc"),
        ])
        guard let workspace = try decode([Workspace].self, await wsData).first else {
            throw ClockedError.server("This workspace is no longer available.", code: "PGRST116")
        }
        return Snapshot(
            workspace: workspace,
            members: try decode([Member].self, await membersData),
            sessions: try await sessions,
            dailyTotals: try await totals
        )
    }

    /// rpc/start_session(p_workspace, p_category) — idempotent, returns the running row.
    public func startSession(workspaceId: String, category: String?) async throws -> FocusSession {
        var args: [String: Any] = ["p_workspace": workspaceId]
        args["p_category"] = category.map { $0 as Any } ?? NSNull()
        let rows = try decode([FocusSession].self, try await rpc("start_session", args: args))
        guard let row = rows.first else { throw ClockedError.server("Could not start a session.", code: nil) }
        return row
    }

    /// rpc/stop_session() with no p_ended_at: the database clock ends it now.
    /// nil when nothing was running (already stopped elsewhere — not an error).
    public func stopSession() async throws -> FocusSession? {
        try decode([FocusSession].self, try await rpc("stop_session", args: [:])).first
    }

    /// PATCH sessions?id=eq.… {category} — the web app's category picker does the same.
    public func setCategory(sessionId: String, category: String?) async throws {
        var req = try await authed(path: "rest/v1/sessions", query: [("id", "eq.\(sessionId)")], method: "PATCH")
        req.setValue("return=minimal", forHTTPHeaderField: "Prefer")
        req.httpBody = try JSONSerialization.data(withJSONObject: ["category": category.map { $0 as Any } ?? NSNull()])
        _ = try await sendAuthed(req)
    }

    // ───────────────────────────── plumbing ─────────────────────────────

    private static let pageSize = 1000

    private func paged<T: Decodable>(_: T.Type, _ table: String, _ query: [(String, String)]) async throws -> [T] {
        var out: [T] = []
        var offset = 0
        while true {
            let data = try await get(table, query + [("limit", "\(Self.pageSize)"), ("offset", "\(offset)")])
            let page = try decode([T].self, data)
            out += page
            if page.count < Self.pageSize { return out }
            offset += Self.pageSize
        }
    }

    private func get(_ table: String, _ query: [(String, String)]) async throws -> Data {
        try await sendAuthed(try await authed(path: "rest/v1/\(table)", query: query, method: "GET"))
    }

    private func rpc(_ name: String, args: [String: Any]) async throws -> Data {
        var req = try await authed(path: "rest/v1/rpc/\(name)", query: [], method: "POST")
        req.httpBody = try JSONSerialization.data(withJSONObject: args)
        return try await sendAuthed(req)
    }

    private func decode<T: Decodable>(_ type: T.Type, _ data: Data) throws -> T {
        do {
            return try ClockedJSON.decoder().decode(type, from: data)
        } catch {
            throw ClockedError.invalidResponse(String(describing: T.self))
        }
    }

    private func authed(path: String, query: [(String, String)], method: String) async throws -> URLRequest {
        var req = request(path: path, query: query.map { URLQueryItem(name: $0.0, value: $0.1) }, method: method)
        req.setValue("Bearer \(try await validAccessToken())", forHTTPHeaderField: "Authorization")
        return req
    }

    /// Sends, refreshing the token and retrying once on 401; maps PostgREST errors like fail().
    private func sendAuthed(_ original: URLRequest) async throws -> Data {
        var req = original
        var (data, status) = try await send(req)
        if status == 401 {
            accessToken = nil
            try await refresh()
            req.setValue("Bearer \(try await validAccessToken())", forHTTPHeaderField: "Authorization")
            (data, status) = try await send(req)
            if status == 401 { throw ClockedError.signedOut }
        }
        guard (200..<300).contains(status) else { throw Self.postgrestError(data, status: status) }
        return data
    }

    static func postgrestError(_ data: Data, status: Int) -> ClockedError {
        let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        let code = obj?["code"] as? String
        if code == "23P01" { return .server(ClockedError.overlapMessage, code: code) }
        if code == "42501" { return .server("You don't have permission to do that.", code: code) }
        let message = (obj?["message"] as? String) ?? "Request failed (\(status))."
        return .server(message, code: code)
    }

    private func request(path: String, query: [URLQueryItem] = [], method: String) -> URLRequest {
        var url = config.url.appendingPathComponent(path)
        if !query.isEmpty, var c = URLComponents(url: url, resolvingAgainstBaseURL: false) {
            c.queryItems = query
            // URLComponents leaves "+" alone, which PostgREST would read as a space.
            c.percentEncodedQuery = c.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
            if let u = c.url { url = u }
        }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue(config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        return req
    }

    private func send(_ req: URLRequest) async throws -> (Data, Int) {
        do {
            let (data, response) = try await http.data(for: req)
            guard let http = response as? HTTPURLResponse else { throw ClockedError.invalidResponse("not HTTP") }
            return (data, http.statusCode)
        } catch let error as URLError {
            throw Self.isConnectivity(error) ? ClockedError.offline : ClockedError.server(error.localizedDescription, code: nil)
        }
    }

    static func isConnectivity(_ e: URLError) -> Bool {
        switch e.code {
        case .notConnectedToInternet, .networkConnectionLost, .timedOut, .cannotFindHost, .cannotConnectToHost,
             .dnsLookupFailed, .internationalRoamingOff, .dataNotAllowed, .secureConnectionFailed, .cannotLoadFromNetwork:
            return true
        default:
            return false
        }
    }
}
