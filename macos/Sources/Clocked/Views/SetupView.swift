import SwiftUI

/// First run without a bundled Config.plist: paste the project's public values.
struct SetupView: View {
    let model: AppModel
    @State private var url = ""
    @State private var anonKey = ""
    @State private var webURL = ""
    @State private var error: String?

    var body: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 12) {
                Wordmark(size: 17)
                MenuBarHint(model: model)
                VStack(alignment: .leading, spacing: 3) {
                    Text("Connect to your workspace")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Theme.fg)
                    Text("Paste the values from Supabase → Project Settings → API. They are public — the web app ships the same ones.")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(.top, 4)
                VStack(alignment: .leading, spacing: 8) {
                    labelled("Project URL") {
                        TextField("", text: $url).field(placeholder: "https://abcd.supabase.co", isEmpty: url.isEmpty)
                    }
                    labelled("Anon key") {
                        TextField("", text: $anonKey).field(placeholder: "eyJ… or sb_publishable_…", isEmpty: anonKey.isEmpty)
                    }
                    labelled("Web app URL (optional)") {
                        TextField("", text: $webURL).field(placeholder: "https://clocked.vercel.app", isEmpty: webURL.isEmpty)
                    }
                }
                if let error {
                    Text(error)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.danger)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Button("Continue") { error = model.saveConfig(url: url, anonKey: anonKey, webURL: webURL) }
                    .buttonStyle(PillButtonStyle(fill: Theme.lime, foreground: .black))
                    .keyboardShortcut(.defaultAction)
            }
            .padding(Theme.pad)
            MinimalFooter(model: model)
        }
    }

    private func labelled<V: View>(_ title: String, @ViewBuilder _ content: () -> V) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.system(size: 11, weight: .medium)).foregroundStyle(Theme.faint)
            content()
        }
    }
}
