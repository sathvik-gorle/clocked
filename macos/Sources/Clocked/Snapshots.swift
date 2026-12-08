#if DEBUG
import AppKit
import SwiftUI

/// `Clocked --snapshot <dir>` renders the popover and menu bar label for a few
/// sample states to PNGs, so the UI can be checked without screen access.
@MainActor
enum Snapshots {
    static func render(to dir: URL) {
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let scenes: [(String, AppModel.Phase, Bool, Bool, Bool, Bool)] = [
            // name, phase, meRunning, mateRunning, offline, settings
            ("dashboard-running", .ready, true, true, false, false),
            ("dashboard-idle", .ready, false, true, false, false),
            ("dashboard-offline", .ready, true, false, true, false),
            ("settings", .ready, false, false, false, true),
            ("signin", .signedOut, false, false, false, false),
            ("signin-hint", .signedOut, false, false, false, false),
            ("setup", .needsConfig, false, false, false, false),
            ("no-workspace", .noWorkspace, false, false, false, false),
        ]
        for (name, phase, me, mate, offline, settings) in scenes {
            let model = AppModel()
            model.loadPreview(phase: phase, meRunning: me, mateRunning: mate, offline: offline)
            model.showMenuBarHint = name.hasSuffix("-hint")
            if offline { model.notice = "You're offline. Start and pause need a connection — a running timer keeps counting." }
            write(RootView(model: model, showingSettings: settings), to: dir.appendingPathComponent("\(name).png"))
            if phase == .ready && !settings {
                writeLabel(model.menuBarState, to: dir.appendingPathComponent("menubar-\(name).png"))
            }
        }
    }

    private static func write<V: View>(_ view: V, to url: URL) {
        let host = NSHostingView(rootView: view)
        host.frame = NSRect(origin: .zero, size: host.fittingSize)
        snapshot(host, to: url)
    }

    /// The status item title + image on a dark and a light menu bar strip.
    private static func writeLabel(_ state: AppModel.MenuBarState, to url: URL) {
        let label = StatusItemController.label(for: state)
        let stack = NSStackView()
        stack.orientation = .vertical
        stack.spacing = 0
        for appearance in [NSAppearance.Name.darkAqua, .aqua] {
            let button = NSButton(title: "", target: nil, action: nil)
            button.isBordered = false
            button.image = label.image
            button.imagePosition = .imageLeading
            button.attributedTitle = label.title
            button.appearance = NSAppearance(named: appearance)
            button.contentTintColor = appearance == .darkAqua ? .white : .black
            let strip = NSView(frame: NSRect(x: 0, y: 0, width: 160, height: 24))
            strip.wantsLayer = true
            strip.layer?.backgroundColor = (appearance == .darkAqua ? NSColor(white: 0.12, alpha: 1) : NSColor(white: 0.92, alpha: 1)).cgColor
            strip.appearance = NSAppearance(named: appearance)
            button.frame = NSRect(x: 8, y: 2, width: 150, height: 20)
            button.alignment = .left
            strip.addSubview(button)
            strip.translatesAutoresizingMaskIntoConstraints = false
            strip.widthAnchor.constraint(equalToConstant: 160).isActive = true
            strip.heightAnchor.constraint(equalToConstant: 24).isActive = true
            stack.addArrangedSubview(strip)
        }
        stack.frame = NSRect(x: 0, y: 0, width: 160, height: 48)
        stack.layoutSubtreeIfNeeded()
        snapshot(stack, to: url)
    }

    /// cacheDisplay renders real AppKit controls (toggles, menus, fields), unlike
    /// ImageRenderer, but draws a stray 1 px line beside stroked capsules that
    /// does not appear on screen.
    private static func snapshot(_ view: NSView, to url: URL) {
        let window = NSWindow(contentRect: view.frame, styleMask: [.borderless], backing: .buffered, defer: false)
        window.appearance = NSAppearance(named: .darkAqua)
        window.contentView = view
        view.layoutSubtreeIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.4))
        guard let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return }
        view.cacheDisplay(in: view.bounds, to: rep)
        try? rep.representation(using: .png, properties: [:])?.write(to: url)
    }
}
#endif
