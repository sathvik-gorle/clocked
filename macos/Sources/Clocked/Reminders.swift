import ClockedCore
import Foundation
import UserNotifications

/// "Still focusing?" — one local notification per `long_session_minutes` of a
/// running session. Never stops anything by itself.
@MainActor
final class Reminders {
    private let defaults = UserDefaults.standard
    private let delegate = ForegroundPresenter()
    private var requested = false

    /// UNUserNotificationCenter traps when the process has no bundle (e.g. `swift run`).
    private var available: Bool { Bundle.main.bundleIdentifier != nil && Bundle.main.bundleURL.pathExtension == "app" }

    func requestPermissionIfNeeded() {
        guard available, !requested else { return }
        requested = true
        let center = UNUserNotificationCenter.current()
        center.delegate = delegate
        center.requestAuthorization(options: [.alert, .sound]) { _, _ in }
    }

    /// Called every tick with my running session (or nil).
    func check(session: FocusSession?, elapsed: Double, intervalMinutes: Int) {
        guard let session, session.id != FocusSession.optimisticID else { return }
        let step = Timing.reminderStep(elapsed: elapsed, intervalMinutes: intervalMinutes)
        guard step >= 1 else { return }
        let lastID = defaults.string(forKey: "reminder.session")
        let lastStep = lastID == session.id ? defaults.integer(forKey: "reminder.step") : 0
        guard step > lastStep else { return }
        defaults.set(session.id, forKey: "reminder.session")
        defaults.set(step, forKey: "reminder.step")
        post(elapsed: elapsed, id: "\(session.id)-\(step)")
    }

    private func post(elapsed: Double, id: String) {
        guard available else { return }
        requestPermissionIfNeeded()
        let content = UNMutableNotificationContent()
        content.title = "Still focusing?"
        content.body = "Your timer has been running for \(Format.duration(elapsed)). Pause it from the menu bar if you stepped away."
        content.sound = .default
        let req = UNNotificationRequest(identifier: "long-session-\(id)", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req) { _ in }
    }
}

/// Show the banner even while the popover is open.
private final class ForegroundPresenter: NSObject, UNUserNotificationCenterDelegate, Sendable {
    func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }
}
