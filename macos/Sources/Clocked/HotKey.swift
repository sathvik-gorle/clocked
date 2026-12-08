import Carbon.HIToolbox
import Foundation

/// A system-wide shortcut via Carbon's RegisterEventHotKey, which needs no
/// Accessibility permission. Default: ⌃⌥Space.
@MainActor
final class HotKey {
    static let displayString = "⌃⌥Space"

    private static var current: HotKey?
    private var ref: EventHotKeyRef?
    private var handler: EventHandlerRef?
    private let action: @MainActor () -> Void

    init(action: @escaping @MainActor () -> Void) {
        self.action = action
    }

    var isRegistered: Bool { ref != nil }

    @discardableResult
    func register() -> Bool {
        guard ref == nil else { return true }
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        let installed = InstallEventHandler(GetApplicationEventTarget(), { _, _, _ -> OSStatus in
            // Carbon delivers hot key events on the main thread's event loop.
            MainActor.assumeIsolated { HotKey.current?.action() }
            return noErr
        }, 1, &spec, nil, &handler)
        guard installed == noErr else { return false }

        let id = EventHotKeyID(signature: 0x434C_4B44 /* 'CLKD' */, id: 1)
        let status = RegisterEventHotKey(
            UInt32(kVK_Space), UInt32(controlKey | optionKey), id, GetApplicationEventTarget(), 0, &ref
        )
        guard status == noErr else {
            unregister()
            return false
        }
        HotKey.current = self
        return true
    }

    func unregister() {
        if let ref { UnregisterEventHotKey(ref) }
        if let handler { RemoveEventHandler(handler) }
        ref = nil
        handler = nil
        if HotKey.current === self { HotKey.current = nil }
    }
}
