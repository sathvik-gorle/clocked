import Foundation

// Row types mirroring supabase/migrations/0001_init.sql. Only the columns the
// menu bar needs are decoded; PostgREST's extra columns are ignored.

public struct Workspace: Codable, Sendable, Equatable, Identifiable {
    public var id: String
    public var name: String
    public var timezone: String
    public var sharedWeeklyGoalMinutes: Int

    public init(id: String, name: String, timezone: String, sharedWeeklyGoalMinutes: Int) {
        self.id = id
        self.name = name
        self.timezone = timezone
        self.sharedWeeklyGoalMinutes = sharedWeeklyGoalMinutes
    }

    /// The workspace timezone, falling back to the Mac's if the IANA name is unknown.
    public var timeZone: TimeZone { TimeZone(identifier: timezone) ?? .current }
}

public struct Member: Codable, Sendable, Equatable, Identifiable {
    public var workspaceId: String
    public var userId: String
    public var role: String
    public var displayName: String
    public var color: String
    public var dailyGoalMinutes: Int
    public var weeklyGoalMinutes: Int
    public var longSessionMinutes: Int

    public var id: String { userId }

    public init(
        workspaceId: String, userId: String, role: String = "member", displayName: String,
        color: String, dailyGoalMinutes: Int = 240, weeklyGoalMinutes: Int = 1500, longSessionMinutes: Int = 180
    ) {
        self.workspaceId = workspaceId
        self.userId = userId
        self.role = role
        self.displayName = displayName
        self.color = color
        self.dailyGoalMinutes = dailyGoalMinutes
        self.weeklyGoalMinutes = weeklyGoalMinutes
        self.longSessionMinutes = longSessionMinutes
    }
}

public struct FocusSession: Codable, Sendable, Equatable, Identifiable {
    public static let optimisticID = "optimistic"

    public var id: String
    public var workspaceId: String
    public var userId: String
    public var startedAt: Date
    public var endedAt: Date?
    public var category: String?

    public init(id: String, workspaceId: String, userId: String, startedAt: Date, endedAt: Date? = nil, category: String? = nil) {
        self.id = id
        self.workspaceId = workspaceId
        self.userId = userId
        self.startedAt = startedAt
        self.endedAt = endedAt
        self.category = category
    }

    public var isRunning: Bool { endedAt == nil }
}

/// Time without timestamps. `day` is a YYYY-MM-DD key in the workspace timezone.
public struct DailyTotal: Codable, Sendable, Equatable, Identifiable {
    public var id: String
    public var workspaceId: String
    public var userId: String
    public var day: String
    public var seconds: Int

    public init(id: String, workspaceId: String, userId: String, day: String, seconds: Int) {
        self.id = id
        self.workspaceId = workspaceId
        self.userId = userId
        self.day = day
        self.seconds = seconds
    }
}

public struct Snapshot: Sendable, Equatable {
    public var workspace: Workspace
    public var members: [Member]
    public var sessions: [FocusSession]
    public var dailyTotals: [DailyTotal]

    public init(workspace: Workspace, members: [Member], sessions: [FocusSession], dailyTotals: [DailyTotal]) {
        self.workspace = workspace
        self.members = members
        self.sessions = sessions
        self.dailyTotals = dailyTotals
    }
}

public struct AuthUser: Sendable, Equatable {
    public var id: String
    public var email: String
    public init(id: String, email: String) {
        self.id = id
        self.email = email
    }
}

/// Same list as DEFAULT_CATEGORIES in src/lib/types.ts.
public let defaultCategories = ["Study", "Problem sets", "Coding", "Reading", "Writing", "Project"]

// ───────────────────────────── JSON ─────────────────────────────

public enum ClockedJSON {
    /// Snake-case keys, Postgres timestamptz strings (any fractional precision).
    public static func decoder() -> JSONDecoder {
        let d = JSONDecoder()
        d.keyDecodingStrategy = .convertFromSnakeCase
        d.dateDecodingStrategy = .custom { decoder in
            let c = try decoder.singleValueContainer()
            let s = try c.decode(String.self)
            guard let date = ClockedDate.parse(s) else {
                throw DecodingError.dataCorruptedError(in: c, debugDescription: "Unrecognised timestamp: \(s)")
            }
            return date
        }
        return d
    }
}

// ───────────────────────────── colour ─────────────────────────────

public struct RGB: Sendable, Equatable {
    public var r: Double, g: Double, b: Double
    public init(r: Double, g: Double, b: Double) {
        self.r = r
        self.g = g
        self.b = b
    }

    public static let lime = RGB(r: 0xA3 / 255, g: 0xE6 / 255, b: 0x35 / 255)

    /// "#A3E635" or "A3E635"; nil for anything else.
    public init?(hex: String) {
        var s = hex.trimmingCharacters(in: .whitespaces)
        if s.hasPrefix("#") { s.removeFirst() }
        guard s.count == 6, let v = UInt32(s, radix: 16) else { return nil }
        r = Double((v >> 16) & 0xFF) / 255
        g = Double((v >> 8) & 0xFF) / 255
        b = Double(v & 0xFF) / 255
    }
}
