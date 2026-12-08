import AppKit
import ClockedCore
import Foundation
import Observation
import ServiceManagement

@MainActor
@Observable
final class AppModel {
    enum Phase: Equatable { case needsConfig, starting, signedOut, noWorkspace, ready }
    enum Connection: Equatable { case online, offline }

    enum MenuBarState: Equatable {
        case inactive
        case running(clock: String, color: RGB)
        case idle(today: String?, mateColor: RGB?)
    }

    // ── state ──
    private(set) var phase: Phase = .starting
    private(set) var connection: Connection = .online
    private(set) var config: AppConfig?
    private(set) var user: AuthUser?
    private(set) var workspace: Workspace?
    private(set) var members: [Member] = []
    private(set) var sessions: [FocusSession] = []
    private(set) var dailyTotals: [DailyTotal] = []
    /// Server-corrected wall clock, re-read (never incremented) once a second.
    private(set) var now = Date()
    private(set) var busy = false
    private(set) var signingIn = false
    var notice: String?
    /// The popover or the fallback window is showing (5 s polling instead of 15 s).
    var popoverOpen = false {
        didSet { if popoverOpen && !oldValue { kick() } }
    }
    /// "clocked. lives in your menu bar" under the header. Set when the panel is
    /// shown without a click (first launch, reopening the app) until the user
    /// has clicked the menu bar icon once.
    var showMenuBarHint = false

    var selectedCategory: String? = UserDefaults.standard.string(forKey: "category") {
        didSet { UserDefaults.standard.set(selectedCategory, forKey: "category") }
    }
    var hotkeyEnabled: Bool = UserDefaults.standard.object(forKey: "hotkeyEnabled") as? Bool ?? true {
        didSet {
            UserDefaults.standard.set(hotkeyEnabled, forKey: "hotkeyEnabled")
            applyHotkey()
        }
    }
    var showTodayInMenuBar: Bool = UserDefaults.standard.object(forKey: "showToday") as? Bool ?? true {
        didSet {
            UserDefaults.standard.set(showTodayInMenuBar, forKey: "showToday")
            onRender?()
        }
    }
    private(set) var launchAtLogin = SMAppService.mainApp.status == .enabled
    private(set) var hotkeyFailed = false

    /// Called on every tick and state change so the status item can redraw.
    @ObservationIgnored var onRender: (() -> Void)?

    // ── plumbing ──
    @ObservationIgnored private var client: SupabaseClient?
    @ObservationIgnored private var offset: TimeInterval = 0
    @ObservationIgnored private var lastClockSync = Date.distantPast
    @ObservationIgnored private var failures = 0
    @ObservationIgnored private var pollTask: Task<Void, Never>?
    @ObservationIgnored private var tickTask: Task<Void, Never>?
    @ObservationIgnored private var refreshing = false
    @ObservationIgnored private var dirty = false
    @ObservationIgnored private var noticeTask: Task<Void, Never>?
    @ObservationIgnored private var observers: [NSObjectProtocol] = []
    @ObservationIgnored private lazy var hotKey = HotKey { [weak self] in self?.toggle() }
    @ObservationIgnored private let reminders = Reminders()

    // ───────────────────────────── derived ─────────────────────────────

    var timeZone: TimeZone { workspace?.timeZone ?? .current }
    var today: String { DayMath.dayKey(now, timeZone) }
    var me: Member? { members.first { $0.userId == user?.id } }
    var others: [Member] { members.filter { $0.userId != user?.id } }
    var myColor: RGB { me.flatMap { RGB(hex: $0.color) } ?? .lime }

    func running(_ userId: String) -> FocusSession? {
        sessions.last { $0.userId == userId && $0.isRunning }
    }

    var mySession: FocusSession? { user.flatMap { running($0.id) } }

    func elapsed(_ s: FocusSession) -> Double { Timing.elapsed(since: s.startedAt, now: now) }

    var totals: Totals { Totals(sessions: sessions, dailyTotals: dailyTotals, timeZone: timeZone, now: now) }

    var weekRange: (from: String, to: String) {
        let monday = DayMath.startOfWeek(today)
        return (monday, DayMath.addDays(monday, 6))
    }

    var categories: [String] {
        let used = Set(sessions.compactMap(\.category)).subtracting(defaultCategories).sorted()
        return defaultCategories + used
    }

    var menuBarState: MenuBarState {
        guard phase == .ready, let uid = user?.id else { return .inactive }
        if let s = mySession { return .running(clock: Format.clock(elapsed(s)), color: myColor) }
        let todaySeconds = totals.seconds(uid, on: today)
        let mate = others.first { running($0.userId) != nil }
        return .idle(
            today: showTodayInMenuBar && todaySeconds >= 60 ? Format.duration(todaySeconds) : nil,
            mateColor: mate.map { RGB(hex: $0.color) ?? .lime }
        )
    }

    // ───────────────────────────── lifecycle ─────────────────────────────

    func start() {
        observeSystem()
        startTicking()
        applyHotkey()
        boot()
    }

    private func boot() {
        config = AppConfig.load()
        guard let config else {
            phase = .needsConfig
            return
        }
        client = SupabaseClient(config: config.supabase, store: Keychain())
        phase = .starting
        kick()
    }

    func saveConfig(url: String, anonKey: String, webURL: String) -> String? {
        if let error = AppConfig.save(url: url, anonKey: anonKey, webURL: webURL) { return error }
        boot()
        return nil
    }

    func resetConfig() {
        pollTask?.cancel()
        Task { await client?.signOut() }
        AppConfig.resetUserConfig()
        clearData()
        user = nil
        client = nil
        boot()
    }

    func setWebURL(_ s: String) {
        AppConfig.setWebURL(s)
        config = AppConfig.load()
    }

    private func observeSystem() {
        let ws = NSWorkspace.shared.notificationCenter
        observers.append(ws.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.lastClockSync = .distantPast // the device clock may have jumped while asleep
                self?.kick()
            }
        })
    }

    private func startTicking() {
        tickTask?.cancel()
        tickTask = Task { [weak self] in
            while !Task.isCancelled {
                let ms = Date().timeIntervalSince1970 * 1000
                let wait = 1000 - ms.truncatingRemainder(dividingBy: 1000) + 5
                try? await Task.sleep(for: .milliseconds(Int(wait)))
                self?.tick()
            }
        }
    }

    private func tick() {
        now = Date().addingTimeInterval(offset)
        if let s = mySession, let m = me {
            reminders.check(session: s, elapsed: elapsed(s), intervalMinutes: m.longSessionMinutes)
        }
        onRender?()
    }

    // ───────────────────────────── sync ─────────────────────────────

    /// Fetch now and restart the poll timer (popover opened, woke, after an action).
    func kick() {
        pollTask?.cancel()
        pollTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                await self.refresh()
                let base: Double = self.popoverOpen ? 5 : 15
                let delay = Timing.pollDelay(failures: self.failures, base: base, cap: self.popoverOpen ? 30 : 120)
                try? await Task.sleep(for: .seconds(delay))
            }
        }
    }

    func refresh() async {
        guard client != nil else { return }
        if refreshing {
            dirty = true
            return
        }
        refreshing = true
        defer { refreshing = false }
        repeat {
            dirty = false
            await refreshOnce()
        } while dirty
    }

    private func refreshOnce() async {
        guard let client else { return }
        do {
            if user == nil {
                guard phase == .starting else { return } // signed out: nothing to poll
                guard let u = try await client.restore() else {
                    phase = .signedOut
                    return
                }
                user = u
                reminders.requestPermissionIfNeeded()
            }
            if workspace == nil {
                guard let ws = try await client.findWorkspace() else {
                    phase = .noWorkspace
                    markOnline()
                    return
                }
                workspace = ws
            }
            guard let ws = workspace else { return }
            if Date().timeIntervalSince(lastClockSync) > 600 { await syncClock() }
            let from = Timing.fetchFrom(now: now, timeZone: ws.timeZone)
            let snap = try await client.fetchSnapshot(workspaceId: ws.id, since: from.instant, sinceDay: from.day)
            apply(snap)
            phase = .ready
            markOnline()
        } catch ClockedError.signedOut {
            handleSignedOut()
        } catch ClockedError.server(_, let code) where code == "PGRST116" {
            workspace = nil // removed from the workspace; look again next time
            markFailure()
        } catch {
            markFailure()
        }
        onRender?()
    }

    private func apply(_ snap: Snapshot) {
        workspace = snap.workspace
        members = snap.members
        // Keep an optimistic row visible until the server confirms it.
        var next = snap.sessions
        if busy, let temp = sessions.first(where: { $0.id == FocusSession.optimisticID }),
           !next.contains(where: { $0.userId == temp.userId && $0.isRunning }) {
            next.append(temp)
        }
        sessions = next
        dailyTotals = snap.dailyTotals
        if user != nil, !members.isEmpty, me == nil { // no longer a member
            workspace = nil
            phase = .noWorkspace
        }
    }

    private func syncClock() async {
        guard let client else { return }
        let sent = Date()
        guard let server = try? await client.serverNow() else { return }
        offset = Timing.clockOffset(server: server, sent: sent, received: Date())
        lastClockSync = Date()
        now = Date().addingTimeInterval(offset)
    }

    private func markOnline() {
        failures = 0
        connection = .online
    }

    private func markFailure() {
        failures += 1
        connection = .offline
    }

    // ───────────────────────────── auth ─────────────────────────────

    func signIn(email: String, password: String) async -> String? {
        guard let client else { return "Set up the Supabase connection first." }
        signingIn = true
        defer { signingIn = false }
        do {
            user = try await client.signIn(email: email.trimmingCharacters(in: .whitespaces), password: password)
            markOnline()
            reminders.requestPermissionIfNeeded()
            phase = .starting
            kick()
            return nil
        } catch {
            return error.localizedDescription
        }
    }

    func signOut() {
        let c = client
        Task { await c?.signOut() }
        clearData()
        user = nil
        phase = .signedOut
        onRender?()
    }

    /// The "no workspace" screen's "Check again".
    func retryWorkspace() {
        phase = .starting
        kick()
    }

    private func handleSignedOut() {
        clearData()
        user = nil
        phase = .signedOut
        show("You were signed out. Sign in again to keep syncing.")
    }

    private func clearData() {
        workspace = nil
        members = []
        sessions = []
        dailyTotals = []
    }

    // ───────────────────────────── timer actions ─────────────────────────────

    func toggle() {
        guard phase == .ready else { return }
        Task { mySession == nil ? await startFocus() : await pause() }
    }

    func startFocus() async {
        guard !busy, let client, let ws = workspace, let uid = user?.id, mySession == nil else { return }
        guard await ensureOnline() else { return show(ClockedError.offlineMessage) }
        busy = true
        let category = selectedCategory
        sessions.append(FocusSession(
            id: FocusSession.optimisticID, workspaceId: ws.id, userId: uid, startedAt: now, category: category
        ))
        onRender?()
        do {
            let row = try await client.startSession(workspaceId: ws.id, category: category)
            sessions.removeAll { $0.id == FocusSession.optimisticID || $0.id == row.id }
            sessions.append(row)
        } catch {
            sessions.removeAll { $0.id == FocusSession.optimisticID }
            fail(error)
        }
        busy = false
        kick()
    }

    func pause() async {
        guard !busy, let client, let mine = mySession else { return }
        guard await ensureOnline() else { return show(ClockedError.offlineMessage) }
        busy = true
        let previous = sessions
        if let i = sessions.firstIndex(where: { $0.id == mine.id }) {
            sessions[i].endedAt = max(now, mine.startedAt.addingTimeInterval(1))
        }
        onRender?()
        do {
            if let row = try await client.stopSession(), let i = sessions.firstIndex(where: { $0.id == row.id }) {
                sessions[i] = row
            }
        } catch {
            sessions = previous
            fail(error)
        }
        busy = false
        kick()
    }

    func setCategory(_ category: String?) {
        selectedCategory = category
        guard let client, let mine = mySession, mine.id != FocusSession.optimisticID, mine.category != category,
              let i = sessions.firstIndex(where: { $0.id == mine.id })
        else { return }
        sessions[i].category = category
        Task {
            do { try await client.setCategory(sessionId: mine.id, category: category) } catch { fail(error) }
            kick()
        }
    }

    /// Start/pause are refused offline (as on the web): they cannot be reconciled safely later.
    private func ensureOnline() async -> Bool {
        if connection == .online { return true }
        await refresh()
        return connection == .online
    }

    private func fail(_ error: Error) {
        if case ClockedError.offline = error { markFailure() }
        if case ClockedError.signedOut = error { return handleSignedOut() }
        show(error.localizedDescription)
    }

    func show(_ message: String) {
        notice = message
        noticeTask?.cancel()
        noticeTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(5))
            if !Task.isCancelled { self?.notice = nil }
        }
    }

    // ───────────────────────────── settings ─────────────────────────────

    func setLaunchAtLogin(_ on: Bool) {
        do {
            if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
        } catch {
            show("Couldn't change Open at Login: \(error.localizedDescription)")
        }
        launchAtLogin = SMAppService.mainApp.status == .enabled
        if on, SMAppService.mainApp.status == .requiresApproval {
            show("Allow clocked in System Settings → General → Login Items.")
        }
    }

    private func applyHotkey() {
        if hotkeyEnabled {
            hotkeyFailed = !hotKey.register()
        } else {
            hotKey.unregister()
            hotkeyFailed = false
        }
    }

    func openWeb(path: String = "") {
        guard let base = config?.webURL else { return }
        NSWorkspace.shared.open(path.isEmpty ? base : base.appendingPathComponent(path))
    }

    func quit() {
        NSApp.terminate(nil)
    }
}

#if DEBUG
// Sample state for `Clocked --snapshot <dir>` (debug builds only).
extension AppModel {
    func loadPreview(phase: Phase, meRunning: Bool, mateRunning: Bool, offline: Bool = false) {
        let now = Date()
        let ws = Workspace(id: "w", name: "Apt 4B", timezone: "America/New_York", sharedWeeklyGoalMinutes: 3000)
        let me = Member(workspaceId: "w", userId: "me", role: "admin", displayName: "Sam", color: "#A3E635")
        let riya = Member(workspaceId: "w", userId: "riya", displayName: "Riya", color: "#818CF8")
        let theo = Member(workspaceId: "w", userId: "theo", displayName: "Theo", color: "#FB923C", dailyGoalMinutes: 180)
        func s(_ id: String, _ user: String, _ startAgo: Double, _ endAgo: Double?, _ cat: String? = nil) -> FocusSession {
            FocusSession(id: id, workspaceId: "w", userId: user, startedAt: now.addingTimeInterval(-startAgo),
                         endedAt: endAgo.map { now.addingTimeInterval(-$0) }, category: cat)
        }
        var list = [
            s("1", "me", 30 * 3600, 27 * 3600), s("2", "riya", 29 * 3600, 25 * 3600),
            s("3", "me", 3 * 3600, 3600 * 1.6, "Coding"), s("4", "riya", 4 * 3600, 2 * 3600),
            s("5", "theo", 5 * 3600, 4 * 3600),
        ]
        if meRunning { list.append(s("6", "me", 47 * 60 + 12, nil, "Coding")) }
        if mateRunning { list.append(s("7", "riya", 32 * 60 + 5, nil, "Reading")) }
        self.phase = phase
        self.user = AuthUser(id: "me", email: "sam@example.com")
        self.workspace = ws
        self.members = [me, riya, theo]
        self.sessions = list
        self.dailyTotals = [DailyTotal(id: "d", workspaceId: "w", userId: "theo", day: DayMath.dayKey(now, ws.timeZone), seconds: 1800)]
        self.now = now
        self.connection = offline ? .offline : .online
    }
}
#endif
