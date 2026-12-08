import ClockedCore
import SwiftUI

/// Brand tokens from src/app/globals.css (dark theme).
enum Theme {
    static let bg = Color(hex: 0x09090B)
    static let surface = Color(hex: 0x111113)
    static let surface2 = Color(hex: 0x18181B)
    static let surface3 = Color(hex: 0x1F1F23)
    static let border = Color(hex: 0x232326)
    static let borderStrong = Color(hex: 0x34343A)
    static let fg = Color(hex: 0xFAFAFA)
    static let muted = Color(hex: 0xA1A1AA)
    static let faint = Color(hex: 0x6B6B74)
    static let danger = Color(hex: 0xF87171)
    static let lime = Color(hex: 0xA3E635)

    static let width: CGFloat = 340
    static let pad: CGFloat = 16
}

extension Color {
    init(hex: UInt32) {
        self.init(
            .sRGB,
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255
        )
    }

    init(_ rgb: RGB) {
        self.init(.sRGB, red: rgb.r, green: rgb.g, blue: rgb.b)
    }

    /// A member's `color` column, lime if malformed.
    static func member(_ hex: String) -> Color { Color(RGB(hex: hex) ?? .lime) }
}

// ───────────────────────────── small components ─────────────────────────────

struct Wordmark: View {
    var size: CGFloat = 15
    var body: some View {
        (Text("clocked").foregroundStyle(Theme.fg) + Text(".").foregroundStyle(Theme.lime))
            .font(.system(size: size, weight: .semibold))
            .kerning(-0.3)
            .accessibilityLabel("clocked")
    }
}

/// First-run pointer to the menu bar, for people looking for a Dock icon.
struct MenuBarHint: View {
    let model: AppModel
    var body: some View {
        if model.showMenuBarHint {
            Label("clocked. lives in the menu bar at the top right. If your menu bar is hidden, move the pointer to the top of the screen.", systemImage: "menubar.arrow.up.rectangle")
                .font(.system(size: 11))
                .foregroundStyle(Theme.faint)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

struct Hairline: View {
    var body: some View {
        Rectangle().fill(Theme.border).frame(height: 1 / (NSScreen.main?.backingScaleFactor ?? 2))
    }
}

struct SectionLabel: View {
    let text: String
    var body: some View {
        Text(text)
            .font(.system(size: 11, weight: .medium))
            .foregroundStyle(Theme.faint)
            .textCase(.uppercase)
            .kerning(0.6)
    }
}

struct Dot: View {
    let color: Color
    var size: CGFloat = 8
    /// A ring instead of a filled dot (someone who is idle).
    var hollow = false
    var body: some View {
        Group {
            if hollow {
                Circle().strokeBorder(color.opacity(0.8), lineWidth: 1.5)
            } else {
                Circle().fill(color)
            }
        }
        .frame(width: size, height: size)
    }
}

struct ProgressLine: View {
    /// (fraction 0…1, colour) segments laid end to end.
    let segments: [(Double, Color)]
    var height: CGFloat = 4

    init(_ fraction: Double, color: Color, height: CGFloat = 4) {
        segments = [(fraction, color)]
        self.height = height
    }

    init(segments: [(Double, Color)], height: CGFloat = 4) {
        self.segments = segments
        self.height = height
    }

    /// Segments trimmed so together they never exceed the track.
    private var clamped: [(Double, Color)] {
        var left = 1.0
        return segments.map { f, c in
            let w = max(0, min(left, f))
            left -= w
            return (w, c)
        }
    }

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(0.07))
                HStack(spacing: 0) {
                    ForEach(Array(clamped.enumerated()), id: \.offset) { _, seg in
                        Rectangle().fill(seg.1).frame(width: seg.0 * geo.size.width)
                    }
                }
                .frame(width: geo.size.width, alignment: .leading)
                .clipShape(Capsule())
            }
        }
        .frame(height: height)
        .accessibilityHidden(true)
    }
}

/// Full-width capsule: filled for the primary action, quiet for secondary.
struct PillButtonStyle: ButtonStyle {
    var fill: Color
    var foreground: Color
    var stroke: Color = .clear

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(foreground)
            .frame(maxWidth: .infinity)
            .frame(height: 36)
            .background(Capsule().fill(fill))
            .overlay(Capsule().inset(by: 0.5).stroke(stroke, lineWidth: 1))
            .opacity(configuration.isPressed ? 0.82 : 1)
            .scaleEffect(configuration.isPressed ? 0.985 : 1)
            .contentShape(Capsule())
            .focusEffectDisabled()
            .animation(.easeOut(duration: 0.1), value: configuration.isPressed)
    }
}

/// Small text button for the footer, brightening on hover.
struct QuietButton: View {
    let title: String
    var systemImage: String?
    let action: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 5) {
                if let systemImage { Image(systemName: systemImage).font(.system(size: 11, weight: .medium)) }
                Text(title)
            }
            .font(.system(size: 12, weight: .medium))
            .foregroundStyle(hover ? Theme.fg : Theme.muted)
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .background(RoundedRectangle(cornerRadius: 6).fill(hover ? Theme.surface3 : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
    }
}

struct FieldStyle: ViewModifier {
    var placeholder: String
    var isEmpty: Bool

    func body(content: Content) -> some View {
        content
            .textFieldStyle(.plain)
            .background(alignment: .leading) {
                // Drawn by us: the system placeholder is too bright on near-black.
                if isEmpty {
                    Text(placeholder).foregroundStyle(Theme.faint).allowsHitTesting(false).accessibilityHidden(true)
                }
            }
            .font(.system(size: 13))
            .foregroundStyle(Theme.fg)
            .padding(.horizontal, 10)
            .frame(height: 32)
            .background(RoundedRectangle(cornerRadius: 8).fill(Theme.surface2))
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.border, lineWidth: 1))
    }
}

extension View {
    func field(placeholder: String, isEmpty: Bool) -> some View {
        modifier(FieldStyle(placeholder: placeholder, isEmpty: isEmpty))
    }
}
