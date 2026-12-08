import ClockedCore
import Foundation

/// Supabase URL, anon key and web app URL. These are public values (the web
/// app ships them to every browser). Read from Config.plist in the bundle
/// (written by build.sh), else from what the user pasted in the setup view.
struct AppConfig: Equatable, Sendable {
    enum Source: Sendable { case bundle, user }

    var supabase: SupabaseConfig
    var webURL: URL?
    var source: Source

    private static var defaults: UserDefaults { .standard }
    private enum Key {
        static let url = "config.supabaseURL"
        static let anon = "config.anonKey"
        static let web = "config.webURL"
    }

    static func load() -> AppConfig? {
        #if DEBUG
        let env = ProcessInfo.processInfo.environment
        if let url = env["CLOCKED_SUPABASE_URL"].flatMap(validURL), let anon = env["CLOCKED_SUPABASE_ANON_KEY"] {
            return AppConfig(supabase: SupabaseConfig(url: url, anonKey: anon), webURL: nil, source: .user)
        }
        #endif
        let webOverride = defaults.string(forKey: Key.web).flatMap(validURL)
        if let file = Bundle.main.url(forResource: "Config", withExtension: "plist"),
           let dict = NSDictionary(contentsOf: file) as? [String: Any],
           let url = (dict["SupabaseURL"] as? String).flatMap(validURL),
           let anon = (dict["SupabaseAnonKey"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !anon.isEmpty
        {
            let web = webOverride ?? (dict["WebURL"] as? String).flatMap(validURL)
            return AppConfig(supabase: SupabaseConfig(url: url, anonKey: anon), webURL: web, source: .bundle)
        }
        guard let url = defaults.string(forKey: Key.url).flatMap(validURL),
              let anon = defaults.string(forKey: Key.anon), !anon.isEmpty
        else { return nil }
        return AppConfig(supabase: SupabaseConfig(url: url, anonKey: anon), webURL: webOverride, source: .user)
    }

    /// Validates and stores values from the setup view. Returns an error message or nil.
    static func save(url: String, anonKey: String, webURL: String) -> String? {
        guard let u = validURL(url) else { return "Enter the Supabase project URL, e.g. https://abcd.supabase.co" }
        let key = anonKey.trimmingCharacters(in: .whitespacesAndNewlines)
        guard key.count > 20 else { return "Paste the anon (publishable) key from Project Settings → API." }
        let web = webURL.trimmingCharacters(in: .whitespacesAndNewlines)
        if !web.isEmpty, validURL(web) == nil { return "The web app URL should start with https://" }
        defaults.set(u.absoluteString, forKey: Key.url)
        defaults.set(key, forKey: Key.anon)
        defaults.set(web.isEmpty ? nil : web, forKey: Key.web)
        return nil
    }

    static func setWebURL(_ s: String) {
        let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
        defaults.set(validURL(t) == nil ? nil : t, forKey: Key.web)
    }

    static func resetUserConfig() {
        defaults.removeObject(forKey: Key.url)
        defaults.removeObject(forKey: Key.anon)
    }

    static func validURL(_ s: String) -> URL? {
        var t = s.trimmingCharacters(in: .whitespacesAndNewlines)
        while t.hasSuffix("/") { t.removeLast() }
        guard let u = URL(string: t), let scheme = u.scheme?.lowercased(), scheme == "https" || scheme == "http",
              u.host?.isEmpty == false
        else { return nil }
        return u
    }
}
