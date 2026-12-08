import AppKit
import SwiftUI

@main
struct ClockedApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate

    var body: some Scene {
        // Everything lives in the status item; LSUIElement keeps us out of the Dock.
        Settings { EmptyView() }
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private let model = AppModel()
    private var statusItem: StatusItemController?

    func applicationDidFinishLaunching(_ notification: Notification) {
        #if DEBUG
        if let i = CommandLine.arguments.firstIndex(of: "--snapshot"), i + 1 < CommandLine.arguments.count {
            Snapshots.render(to: URL(fileURLWithPath: CommandLine.arguments[i + 1]))
            exit(0)
        }
        #endif
        NSApp.setActivationPolicy(.accessory) // also when run outside a bundle
        let controller = StatusItemController(model: model)
        statusItem = controller
        model.onRender = { [weak controller] in controller?.render() }
        model.start()
        controller.render()
        #if DEBUG
        if CommandLine.arguments.contains("--selftest") {
            Task { await SelfTest.run(model) }
        }
        #endif
    }
}
