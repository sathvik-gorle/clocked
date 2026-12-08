import SwiftUI

/// The popover: picks the screen for the current phase.
struct RootView: View {
    @Bindable var model: AppModel
    @State private var showingSettings: Bool

    init(model: AppModel, showingSettings: Bool = false) {
        self.model = model
        _showingSettings = State(initialValue: showingSettings)
    }

    var body: some View {
        VStack(spacing: 0) {
            switch model.phase {
            case .needsConfig:
                SetupView(model: model)
            case .signedOut:
                SignInView(model: model)
            case .starting:
                StartingView(model: model)
            case .noWorkspace:
                NoWorkspaceView(model: model)
            case .ready:
                if showingSettings {
                    SettingsView(model: model, close: { showingSettings = false })
                } else {
                    DashboardView(model: model, openSettings: { showingSettings = true })
                }
            }
        }
        .frame(width: Theme.width)
        .fixedSize(horizontal: false, vertical: true)
        .background(Theme.bg)
        .environment(\.colorScheme, .dark)
        .tint(Theme.lime)
        .onChange(of: model.phase) { _, phase in
            if phase != .ready { showingSettings = false }
        }
    }
}

/// Shared footer for the non-dashboard screens.
struct MinimalFooter: View {
    let model: AppModel
    var body: some View {
        VStack(spacing: 0) {
            Hairline()
            HStack {
                if model.config?.webURL != nil {
                    QuietButton(title: "Open clocked", systemImage: "arrow.up.right") { model.openWeb() }
                }
                Spacer()
                QuietButton(title: "Quit", action: model.quit)
            }
            .padding(.horizontal, Theme.pad - 8)
            .padding(.vertical, 8)
        }
    }
}

struct StartingView: View {
    let model: AppModel
    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 14) {
                Wordmark(size: 17)
                if model.connection == .offline {
                    Text("Can't reach the server. Retrying…")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                } else {
                    ProgressView().controlSize(.small)
                }
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 36)
            MinimalFooter(model: model)
        }
    }
}

struct NoWorkspaceView: View {
    let model: AppModel
    var body: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 10) {
                Wordmark(size: 17)
                MenuBarHint(model: model)
                Text("No workspace yet")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.fg)
                    .padding(.top, 6)
                Text("Signed in as \(model.user?.email ?? "you"). Create a workspace or join one from an invite link on the web, then come back here.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
                VStack(spacing: 8) {
                    if model.config?.webURL != nil {
                        Button("Open clocked on the web") { model.openWeb() }
                            .buttonStyle(PillButtonStyle(fill: Theme.lime, foreground: .black))
                    }
                    Button("Check again") { model.retryWorkspace() }
                        .buttonStyle(PillButtonStyle(fill: Theme.surface2, foreground: Theme.fg, stroke: Theme.border))
                }
                .padding(.top, 8)
                HStack {
                    Spacer()
                    QuietButton(title: "Sign out", action: model.signOut)
                }
            }
            .padding(Theme.pad)
            MinimalFooter(model: model)
        }
    }
}
