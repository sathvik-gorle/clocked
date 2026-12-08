import AppKit
import ClockedCore
import SwiftUI

/// The menu bar item and its popover.
///
/// An NSStatusItem is used rather than SwiftUI's MenuBarExtra: its label gives
/// no control over a coloured dot next to text or over the digit font, and it
/// reports no open/close events, which the 5 s / 15 s polling and
/// refetch-on-open rely on. The popover hosts the same SwiftUI content a
/// `.window`-style MenuBarExtra would.
@MainActor
final class StatusItemController: NSObject, NSPopoverDelegate {
    private let model: AppModel
    private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private let popover = NSPopover()
    private var lastState: AppModel.MenuBarState?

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
        if popover.isShown {
            popover.performClose(sender)
        } else {
            NSApp.activate() // so the sign-in fields can take keyboard focus
            popover.show(relativeTo: sender.bounds, of: sender, preferredEdge: .minY)
            popover.contentViewController?.view.window?.makeKey()
        }
    }

    func popoverDidShow(_ notification: Notification) { model.popoverOpen = true }
    func popoverDidClose(_ notification: Notification) { model.popoverOpen = false }

    // ───────────────────────────── label ─────────────────────────────

    func render() {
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
