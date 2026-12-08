import ClockedCore
import Foundation
import Security

/// The Supabase refresh token, as a generic password in the login keychain.
/// Never written to UserDefaults or logs.
struct Keychain: TokenStore {
    let service = "app.clocked.menubar"
    let account = "supabase.refresh_token"

    private var base: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
    }

    func loadRefreshToken() -> String? {
        var q = base
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess,
              let data = out as? Data, let token = String(data: data, encoding: .utf8), !token.isEmpty
        else { return nil }
        return token
    }

    func saveRefreshToken(_ token: String) {
        let data = Data(token.utf8)
        let status = SecItemUpdate(base as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if status == errSecItemNotFound {
            var add = base
            add[kSecValueData as String] = data
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
            add[kSecAttrLabel as String] = "clocked. menu bar sign-in"
            SecItemAdd(add as CFDictionary, nil)
        }
    }

    func deleteRefreshToken() {
        SecItemDelete(base as CFDictionary)
    }
}
