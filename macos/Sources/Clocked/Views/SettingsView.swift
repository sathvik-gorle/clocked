import SwiftUI

struct SettingsView: View {
    @Bindable var model: AppModel
    let close: () -> Void
    @State private var webURL = ""

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 6) {
                Button(action: close) {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.muted)
                        .frame(width: 22, height: 22)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .keyboardShortcut(.cancelAction)
                .accessibilityLabel("Back")
                Text("Settings")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.fg)
                Spacer()
            }
            .padding(.horizontal, Theme.pad - 4)
            .padding(.vertical, 12)
            Hairline()

            VStack(alignment: .leading, spacing: 14) {
                row("Open at login", detail: nil) {
                    Toggle("", isOn: Binding(get: { model.launchAtLogin }, set: { model.setLaunchAtLogin($0) }))
                }
                row("Global shortcut", detail: model.hotkeyFailed
                    ? "\(HotKey.displayString) is taken by another app."
                    : "\(HotKey.displayString) starts or pauses from anywhere.") {
                    Toggle("", isOn: $model.hotkeyEnabled)
                }
                row("Today's total in the menu bar", detail: nil) {
                    Toggle("", isOn: $model.showTodayInMenuBar)
                }
                VStack(alignment: .leading, spacing: 4) {
                    Text("Web app URL").font(.system(size: 12)).foregroundStyle(Theme.fg)
                    TextField("", text: $webURL)
                        .field(placeholder: "https://clocked.vercel.app", isEmpty: webURL.isEmpty)
                        .onSubmit { model.setWebURL(webURL) }
                }
                Text("Goals, colours and the reminder length are edited on the web and sync here.")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.faint)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(Theme.pad)
            Hairline()

            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Signed in as").font(.system(size: 11)).foregroundStyle(Theme.faint)
                        Text(model.user?.email ?? "")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.fg)
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }
                    Spacer()
                    QuietButton(title: "Sign out", action: model.signOut)
                }
                if model.config?.source == .user {
                    HStack {
                        Text("Connected to \(model.config?.supabase.url.host() ?? "")")
                            .font(.system(size: 11))
                            .foregroundStyle(Theme.faint)
                            .lineLimit(1)
                        Spacer()
                        QuietButton(title: "Change", action: model.resetConfig)
                    }
                }
            }
            .padding(.horizontal, Theme.pad)
            .padding(.vertical, 12)
            Hairline()
            HStack {
                Text("clocked. for Mac \(version)")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.faint)
                Spacer()
                QuietButton(title: "Quit", action: model.quit)
            }
            .padding(.leading, Theme.pad)
            .padding(.trailing, Theme.pad - 8)
            .padding(.vertical, 8)
        }
        .onAppear { webURL = model.config?.webURL?.absoluteString ?? "" }
        .onDisappear {
            if webURL != (model.config?.webURL?.absoluteString ?? "") { model.setWebURL(webURL) }
        }
    }

    private var version: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "dev"
    }

    private func row<C: View>(_ title: String, detail: String?, @ViewBuilder control: () -> C) -> some View {
        HStack(alignment: .center) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.system(size: 12)).foregroundStyle(Theme.fg)
                if let detail {
                    Text(detail).font(.system(size: 11)).foregroundStyle(Theme.faint)
                }
            }
            Spacer()
            control()
                .toggleStyle(.switch)
                .controlSize(.mini)
                .labelsHidden()
        }
    }
}
