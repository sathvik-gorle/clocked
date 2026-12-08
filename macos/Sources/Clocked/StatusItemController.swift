import AppKit
import ClockedCore
import os
import SwiftUI

let panelLog = Logger(subsystem: "app.clocked.menubar", category: "panel")

/// The menu bar item and its popover.
///
/// An NSStatusItem is used rather than SwiftUI's MenuBarExtra: its label gives
/// no control over a coloured dot next to text or over the digit font, and it
/// reports no open/close events, which the 5 s / 15 s polling and
/// refetch-on-open rely on. The popover hosts the same SwiftUI content a
/// `.window`-style MenuBarExtra would.
///
/// When the status item cannot be seen (hidden behind the notch, removed from
/// the menu bar by the system, menu bar hidden), the same content is shown in a
/// small floating window instead, so the app stays reachable.
@MainActor
final class StatusItemController: NSObject, NSPopoverDelegate, NSWindowDelegate {
    enum ShowReason: String { case launch, reopen }

    private static let clickedKey = "menuBarIconClicked"

    private let model: AppModel
    private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private let popover = NSPopover()
    private var fallbackWindow: NSPanel?
    private var lastState: AppModel.MenuBarState?
    /// Until the first launch decision (show the panel to a signed-out user, or not).
    private var launchDecisionPending = true

    init(model: AppModel) {
        self.model = model
        super.init()

        let host = NSHostingController(rootView: RootView(model: model))
        host.sizingOptions = [.preferredContentSize]
        popover.contentViewController = host
        popover.behavior = .transient
        popover.animates = true
        popover.appearance = NSAppearance(named: .darkAqua)
        popover.delegate = self

        if let button = item.button {
            button.target = self
            button.action = #selector(togglePopover(_:))
            button.sendAction(on: [.leftMouseUp, .rightMouseUp])
            button.imagePosition = .imageLeading
        }
    }

    @objc private func togglePopover(_ sender: NSStatusBarButton) {
        // The user found the icon: no more "lives in your menu bar" hint.
        if !UserDefaults.standard.bool(forKey: Self.clickedKey) {
            UserDefaults.standard.set(true, forKey: Self.clickedKey)
        }
        model.showMenuBarHint = false
        fallbackWindow?.close()
        if popover.isShown {
            popover.performClose(sender)
        } else {
            showPopover(from: sender)
        }
    }

    private func showPopover(from button: NSStatusBarButton) {
        NSApp.activate() // so the sign-in fields can take keyboard focus
        popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
        popover.contentViewController?.view.window?.makeKey()
    }

    func popoverDidShow(_ notification: Notification) { model.popoverOpen = true }
    func popoverDidClose(_ notification: Notification) {
        model.popoverOpen = fallbackWindow?.isVisible ?? false
    }

    // ───────────────────────────── showing without a click ─────────────────────────────

    /// Shows the panel because the app was opened (again) or needs signing in:
    /// as the popover if the menu bar icon is on screen, else as a window.
    func showPanel(reason: ShowReason) {
        if !UserDefaults.standard.bool(forKey: Self.clickedKey) { model.showMenuBarHint = true }
        if let window = fallbackWindow, window.isVisible {
            panelLog.notice("show(\(reason.rawValue, privacy: .public)): fallback window already open, bringing to front")
            NSApp.activate()
            window.makeKeyAndOrderFront(nil)
            return
        }
        if popover.isShown {
            panelLog.notice("show(\(reason.rawValue, privacy: .public)): popover already open")
            NSApp.activate()
            popover.contentViewController?.view.window?.makeKey()
            return
        }
        let visibility = statusItemVisibility()
        if let button = item.button, visibility == nil {
            panelLog.notice("show(\(reason.rawValue, privacy: .public)): menu bar icon visible, using popover")
            showPopover(from: button)
        } else {
            panelLog.notice("show(\(reason.rawValue, privacy: .public)): menu bar icon not visible (\(visibility ?? "no button", privacy: .public)), using fallback window")
            showFallbackWindow()
        }
    }

    /// Called on every render: once the first boot has settled, open the panel
    /// for a user who has to sign in or set up. A silently restored session
    /// (the usual login-item start) shows nothing.
    private func decideLaunchPanel() {
        guard launchDecisionPending, model.phase != .starting else { return }
        launchDecisionPending = false
        let phase = model.phase
        guard phase == .signedOut || phase == .needsConfig else {
            panelLog.notice("launch: session restored (\(String(describing: phase), privacy: .public)), not showing the panel")
            return
        }
        // Give the menu bar a moment to place the new status item before
        // checking whether it is on screen.
        Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(600))
            guard let self else { return }
            panelLog.notice("launch: \(String(describing: phase), privacy: .public), showing the panel")
            self.showPanel(reason: .launch)
        }
    }

    /// Why the status item is not visible, or nil if it is.
    private func statusItemVisibility() -> String? {
        guard item.isVisible else { return "isVisible is false" }
        guard let button = item.button else { return "no button" }
        guard let window = button.window else { return "button has no window" }
        let frame = window.frame
        guard frame.width > 0, frame.height > 0 else { return "zero-size frame \(frame)" }
        guard window.occlusionState.contains(.visible) else { return "window occluded, frame \(frame)" }
        guard let screen = NSScreen.screens.first(where: { $0.frame.contains(NSPoint(x: frame.midX, y: frame.midY)) }) else {
            return "frame \(frame) is off screen"
        }
        // Behind the camera housing: items there are on screen but cannot be seen or clicked.
        if let left = screen.auxiliaryTopLeftArea, let right = screen.auxiliaryTopRightArea {
            let origin = screen.frame.origin
            let notch = NSRect(x: origin.x + left.maxX, y: origin.y + min(left.minY, right.minY),
                               width: right.minX - left.maxX, height: max(left.height, right.height))
            if notch.width > 0, frame.intersects(notch) { return "frame \(frame) is behind the notch \(notch)" }
        }
        return nil
    }

    private func showFallbackWindow() {
        let window = fallbackWindow ?? makeFallbackWindow()
        fallbackWindow = window
        if !window.isVisible, let screen = NSScreen.main {
            let visible = screen.visibleFrame
            window.setFrameTopLeftPoint(NSPoint(x: visible.maxX - window.frame.width - 24, y: visible.maxY - 12))
        }
        NSApp.activate()
        window.makeKeyAndOrderFront(nil)
        model.popoverOpen = true
    }

    private func makeFallbackWindow() -> NSPanel {
        // The window is sized by hand from the content's reported size. Letting
        // the hosting view drive the window frame through constraints
        // (sizingOptions) loops on a titled window and AppKit throws.
        let root = RootView(model: model).onGeometryChange(for: CGSize.self, of: { $0.size }) { size in
            Task { @MainActor [weak self] in self?.resizeFallbackWindow(to: size) }
        }
        let host = NSHostingView(rootView: root)
        host.sizingOptions = []
        let initial = NSHostingView(rootView: RootView(model: model)).fittingSize
        let window = NSPanel(
            contentRect: NSRect(x: 0, y: 0, width: Theme.width, height: max(initial.height, 200)),
            styleMask: [.titled, .closable], backing: .buffered, defer: false
        )
        window.contentView = host
        window.title = "clocked."
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = NSColor(srgbRed: 0x09 / 255, green: 0x09 / 255, blue: 0x0B / 255, alpha: 1)
        window.level = .floating
        window.isFloatingPanel = true
        window.hidesOnDeactivate = false
        window.isReleasedWhenClosed = false
        window.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary]
        window.delegate = self
        return window
    }

    /// Follows the content's height (sign-in, dashboard and settings differ), keeping the top edge put.
    private func resizeFallbackWindow(to size: CGSize) {
        guard let window = fallbackWindow, size.height > 0 else { return }
        let current = window.contentRect(forFrameRect: window.frame).size
        guard abs(current.height - size.height) > 0.5 else { return }
        let top = window.frame.maxY
        var frame = window.frameRect(forContentRect: NSRect(origin: .zero, size: CGSize(width: Theme.width, height: size.height)))
        frame.origin = NSPoint(x: window.frame.minX, y: top - frame.height)
        window.setFrame(frame, display: true, animate: false)
    }

    func windowWillClose(_ notification: Notification) {
        guard (notification.object as? NSWindow) === fallbackWindow else { return }
        model.popoverOpen = popover.isShown
    }

    // ───────────────────────────── label ─────────────────────────────

    func render() {
        decideLaunchPanel()
        let state = model.menuBarState
        guard state != lastState, let button = item.button else { return }
        lastState = state

        let label = Self.label(for: state)
        button.image = label.image
        button.attributedTitle = label.title
        button.setAccessibilityLabel(label.accessibility)
    }

    /// What the status item shows for a state. Static so it can be snapshotted.
    static func label(for state: AppModel.MenuBarState) -> (image: NSImage?, title: NSAttributedString, accessibility: String) {
        switch state {
        case .inactive:
            return (symbol(dimmed: true), NSAttributedString(), "clocked")
        case let .running(clock, color):
            let title = NSMutableAttributedString(string: "●", attributes: [
                .foregroundColor: NSColor(rgb: color),
                .font: NSFont.systemFont(ofSize: 9),
                .baselineOffset: 1.5,
            ])
            title.append(NSAttributedString(string: " " + clock, attributes: [
                .font: NSFont.monospacedDigitSystemFont(ofSize: 13, weight: .medium),
            ]))
            return (nil, title, "clocked, focusing \(clock)")
        case let .idle(today, mateColor):
            let title = NSMutableAttributedString()
            if let today {
                title.append(NSAttributedString(string: " " + today, attributes: [
                    .font: NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .regular),
                ]))
            }
            if let mateColor {
                title.append(NSAttributedString(string: " ●", attributes: [
                    .foregroundColor: NSColor(rgb: mateColor).withAlphaComponent(0.85),
                    .font: NSFont.systemFont(ofSize: 6),
                    .baselineOffset: 3,
                ]))
            }
            let a11y = "clocked" + (today.map { ", \($0) today" } ?? "") + (mateColor != nil ? ", roommate focusing" : "")
            return (symbol(dimmed: false), title, a11y)
        }
    }

    private static func symbol(dimmed: Bool) -> NSImage? {
        let config = NSImage.SymbolConfiguration(pointSize: 14, weight: .regular)
        let image = NSImage(systemSymbolName: "timer", accessibilityDescription: "clocked")?
            .withSymbolConfiguration(config)
        image?.isTemplate = true
        guard dimmed, let image else { return image }
        // Template images ignore colour, so draw a faded copy for "signed out".
        let faded = NSImage(size: image.size, flipped: false) { rect in
            image.draw(in: rect, from: .zero, operation: .sourceOver, fraction: 0.45)
            return true
        }
        faded.isTemplate = true
        return faded
    }
}

extension NSColor {
    convenience init(rgb: RGB) {
        self.init(srgbRed: rgb.r, green: rgb.g, blue: rgb.b, alpha: 1)
    }
}
