import SwiftUI

/// Email + password against Supabase Auth — the same account as the web app.
/// Sign-up and onboarding stay on the web.
struct SignInView: View {
    let model: AppModel
    @State private var email = ""
    @State private var password = ""
    @State private var error: String?
    @FocusState private var focus: Field?
    private enum Field { case email, password }

    var body: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 12) {
                Wordmark(size: 17)
                MenuBarHint(model: model)
                VStack(alignment: .leading, spacing: 3) {
                    Text("Sign in")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Theme.fg)
                    Text("Use the account you made on the web.")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                }
                .padding(.top, 4)
                VStack(spacing: 8) {
                    TextField("", text: $email)
                        .textContentType(.username)
                        .focused($focus, equals: .email)
                        .onSubmit { focus = .password }
                        .field(placeholder: "Email", isEmpty: email.isEmpty)
                    SecureField("", text: $password)
                        .textContentType(.password)
                        .focused($focus, equals: .password)
                        .onSubmit(submit)
                        .field(placeholder: "Password", isEmpty: password.isEmpty)
                }
                if let error {
                    Text(error)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.danger)
                        .fixedSize(horizontal: false, vertical: true)
                } else if let notice = model.notice {
                    Text(notice)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Button(action: submit) {
                    if model.signingIn {
                        ProgressView().controlSize(.small).tint(.black)
                    } else {
                        Text("Sign in")
                    }
                }
                .buttonStyle(PillButtonStyle(fill: canSubmit ? Theme.lime : Theme.surface3, foreground: canSubmit ? .black : Theme.faint))
                .disabled(!canSubmit || model.signingIn)
                .keyboardShortcut(.defaultAction)
                if model.config?.webURL != nil {
                    Button { model.openWeb() } label: {
                        HStack(spacing: 4) {
                            Text("Create an account on the web")
                            Image(systemName: "arrow.up.right").font(.system(size: 10, weight: .semibold))
                        }
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                    }
                    .buttonStyle(.plain)
                    .frame(maxWidth: .infinity)
                }
            }
            .padding(Theme.pad)
            MinimalFooter(model: model)
        }
        .onAppear { focus = .email }
    }

    private var canSubmit: Bool { email.contains("@") && !password.isEmpty }

    private func submit() {
        guard canSubmit, !model.signingIn else { return }
        error = nil
        Task {
            error = await model.signIn(email: email, password: password)
            if error == nil { password = "" }
        }
    }
}
