#if DEBUG
import AppKit
import ClockedCore

/// `CLOCKED_SUPABASE_URL=… CLOCKED_SUPABASE_ANON_KEY=… Clocked --selftest`
/// (debug builds only) drives the real AppModel against a backend — meant for
/// macos/mock/mock_supabase.py — through start and pause, then exits 0/1.
@MainActor
enum SelfTest {
    static func run(_ model: AppModel) async {
        var failures = 0
        func check(_ ok: Bool, _ what: String) {
            print(ok ? "  ok    \(what)" : "  FAIL  \(what)")
            if !ok { failures += 1 }
        }
        func wait(_ what: String, timeout: Double = 10, _ cond: () -> Bool) async {
            let deadline = Date().addingTimeInterval(timeout)
            while !cond(), Date() < deadline { try? await Task.sleep(for: .milliseconds(50)) }
            check(cond(), what)
        }

        print("selftest")
        await wait("restores the session and loads the workspace") { model.phase == .ready }
        check(model.members.count >= 2, "members loaded (\(model.members.map(\.displayName)))")
        check(model.others.contains { model.running($0.userId) != nil }, "roommate's running session visible")
        check(model.mySession == nil, "idle at start")

        model.toggle()
        await wait("optimistic session appears immediately", timeout: 1) { model.mySession != nil }
        await wait("server row replaces the optimistic one") {
            !model.busy && model.mySession.map { $0.id != FocusSession.optimisticID } == true
        }
        if case .running = model.menuBarState { check(true, "menu bar shows the running clock") } else {
            check(false, "menu bar shows the running clock (\(model.menuBarState))")
        }
        let first = model.mySession.map(model.elapsed) ?? -1
        try? await Task.sleep(for: .seconds(2.2))
        let second = model.mySession.map(model.elapsed) ?? -1
        check(second - first > 1.5 && second - first < 3, "clock advances from started_at (\(first) → \(second))")

        model.toggle()
        await wait("pause ends the session") { !model.busy && model.mySession == nil }
        if case .idle = model.menuBarState { check(true, "menu bar back to idle") } else {
            check(false, "menu bar back to idle (\(model.menuBarState))")
        }
        let today = model.totals.seconds(model.user?.id ?? "", on: model.today)
        check(today > 0, "today's total includes the session (\(Format.duration(today)))")

        print(failures == 0 ? "selftest passed" : "selftest FAILED (\(failures))")
        exit(failures == 0 ? 0 : 1)
    }
}
#endif
