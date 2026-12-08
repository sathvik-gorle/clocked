import Foundation

// Timezone-aware calendar math, ported from src/lib/time.ts and
// src/lib/analytics.ts. A "day key" is a YYYY-MM-DD string naming a calendar
// day in the workspace timezone. Days are never derived from UTC midnight.

// ───────────────────────────── timestamps ─────────────────────────────

public enum ClockedDate {
    /// Parses Postgres/ISO 8601 timestamps: `2026-12-08T02:14:00.123456+00:00`,
    /// `…Z`, `…+0530`, `…+05`, a space instead of `T`, any number of fractional
    /// digits or none. A missing offset is read as UTC.
    public static func parse(_ string: String) -> Date? {
        let b = Array(string.utf8)
        guard b.count >= 19 else { return nil }
        func num(_ from: Int, _ len: Int) -> Int? {
            guard from + len <= b.count else { return nil }
            var v = 0
            for i in from..<(from + len) {
                let c = b[i]
                guard c >= 48, c <= 57 else { return nil }
                v = v * 10 + Int(c - 48)
            }
            return v
        }
        guard let y = num(0, 4), b[4] == UInt8(ascii: "-"),
              let mo = num(5, 2), b[7] == UInt8(ascii: "-"),
              let d = num(8, 2), b[10] == UInt8(ascii: "T") || b[10] == UInt8(ascii: "t") || b[10] == UInt8(ascii: " "),
              let h = num(11, 2), b[13] == UInt8(ascii: ":"),
              let mi = num(14, 2), b[16] == UInt8(ascii: ":"),
              let s = num(17, 2),
              (1...12).contains(mo), (1...31).contains(d), h <= 24, mi <= 59, s <= 60
        else { return nil }

        var i = 19
        var fraction = 0.0
        if i < b.count, b[i] == UInt8(ascii: ".") || b[i] == UInt8(ascii: ",") {
            i += 1
            var scale = 0.1
            let start = i
            while i < b.count, b[i] >= 48, b[i] <= 57 {
                fraction += Double(b[i] - 48) * scale
                scale /= 10
                i += 1
            }
            guard i > start else { return nil }
        }

        var offset = 0
        if i < b.count {
            let c = b[i]
            if c == UInt8(ascii: "Z") || c == UInt8(ascii: "z") {
                i += 1
            } else if c == UInt8(ascii: "+") || c == UInt8(ascii: "-") {
                let sign = c == UInt8(ascii: "-") ? -1 : 1
                guard let oh = num(i + 1, 2) else { return nil }
                i += 3
                var om = 0
                if i < b.count, b[i] == UInt8(ascii: ":") { i += 1 }
                if i < b.count {
                    guard let m = num(i, 2) else { return nil }
                    om = m
                    i += 2
                }
                offset = sign * (oh * 3600 + om * 60)
            } else {
                return nil
            }
        }
        guard i == b.count else { return nil }

        let days = daysFromCivil(y, mo, d)
        let whole = days * 86400 + h * 3600 + mi * 60 + s - offset
        return Date(timeIntervalSince1970: Double(whole) + fraction)
    }

    /// `2026-12-08T02:14:00.123Z` (UTC, milliseconds) — safe in PostgREST filters.
    public static func iso(_ date: Date) -> String {
        let ms = Int((date.timeIntervalSince1970 * 1000).rounded(.down))
        let secs = Int(floorDiv(ms, 1000))
        let milli = ms - secs * 1000
        let days = floorDiv(secs, 86400)
        let rem = secs - days * 86400
        let (y, m, d) = civilFromDays(days)
        return String(
            format: "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ",
            y, m, d, rem / 3600, (rem % 3600) / 60, rem % 60, milli
        )
    }
}

// Howard Hinnant's civil-calendar algorithms (proleptic Gregorian).
func floorDiv(_ a: Int, _ b: Int) -> Int { a >= 0 ? a / b : -((-a + b - 1) / b) }

func daysFromCivil(_ y0: Int, _ m: Int, _ d: Int) -> Int {
    let y = m <= 2 ? y0 - 1 : y0
    let era = floorDiv(y, 400)
    let yoe = y - era * 400
    let mp = (m + 9) % 12
    let doy = (153 * mp + 2) / 5 + d - 1
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
    return era * 146_097 + doe - 719_468
}

func civilFromDays(_ z0: Int) -> (Int, Int, Int) {
    let z = z0 + 719_468
    let era = floorDiv(z, 146_097)
    let doe = z - era * 146_097
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
    let mp = (5 * doy + 2) / 153
    let d = doy - (153 * mp + 2) / 5 + 1
    let m = mp < 10 ? mp + 3 : mp - 9
    return (yoe + era * 400 + (m <= 2 ? 1 : 0), m, d)
}

// ───────────────────────────── day keys ─────────────────────────────

public enum DayMath {
    static func calendar(_ tz: TimeZone) -> Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = tz
        return c
    }

    static func key(_ y: Int, _ m: Int, _ d: Int) -> String {
        String(format: "%04d-%02d-%02d", y, m, d)
    }

    static func parts(_ day: String) -> (Int, Int, Int)? {
        let p = day.split(separator: "-")
        guard p.count == 3, let y = Int(p[0]), let m = Int(p[1]), let d = Int(p[2]) else { return nil }
        return (y, m, d)
    }

    /// The local calendar day (in `tz`) containing `date`.
    public static func dayKey(_ date: Date, _ tz: TimeZone) -> String {
        let c = calendar(tz).dateComponents([.year, .month, .day], from: date)
        return key(c.year ?? 1970, c.month ?? 1, c.day ?? 1)
    }

    /// The first instant of a local day. DST-safe, including zones where
    /// midnight itself is skipped.
    public static func startOfDay(_ day: String, _ tz: TimeZone) -> Date {
        let cal = calendar(tz)
        guard let (y, m, d) = parts(day),
              let noon = cal.date(from: DateComponents(year: y, month: m, day: d, hour: 12))
        else { return Date(timeIntervalSince1970: 0) }
        return cal.startOfDay(for: noon)
    }

    public static func addDays(_ day: String, _ n: Int) -> String {
        guard let (y, m, d) = parts(day) else { return day }
        let (y2, m2, d2) = civilFromDays(daysFromCivil(y, m, d) + n)
        return key(y2, m2, d2)
    }

    /// 0 = Monday … 6 = Sunday.
    public static func weekday(_ day: String) -> Int {
        guard let (y, m, d) = parts(day) else { return 0 }
        let n = daysFromCivil(y, m, d) // 1970-01-01 was a Thursday (index 3)
        return ((n + 3) % 7 + 7) % 7
    }

    /// Monday of the week containing `day`.
    public static func startOfWeek(_ day: String) -> String { addDays(day, -weekday(day)) }

    /// Split [start, end) into seconds per local day; a session crossing
    /// midnight lands on both days.
    public static func splitByDay(_ start: Date, _ end: Date, _ tz: TimeZone) -> [(day: String, seconds: Double)] {
        var out: [(day: String, seconds: Double)] = []
        var cur = start
        var guardCount = 0
        while cur < end, guardCount < 10_000 {
            guardCount += 1
            let day = dayKey(cur, tz)
            let next = startOfDay(addDays(day, 1), tz)
            let segEnd = next > cur ? min(end, next) : end
            out.append((day, segEnd.timeIntervalSince(cur)))
            cur = segEnd
        }
        return out
    }
}

// ───────────────────────────── totals ─────────────────────────────

/// Per-user, per-local-day focus seconds: timestamped sessions split at local
/// midnight, plus untimed daily totals added on top (as in buildDaily()).
public struct Totals: Sendable, Equatable {
    public private(set) var byUser: [String: [String: Double]] = [:]

    public init(sessions: [FocusSession], dailyTotals: [DailyTotal], timeZone tz: TimeZone, now: Date) {
        for s in sessions {
            let end = s.endedAt ?? max(now, s.startedAt)
            for part in DayMath.splitByDay(s.startedAt, end, tz) {
                byUser[s.userId, default: [:]][part.day, default: 0] += part.seconds
            }
        }
        for t in dailyTotals {
            byUser[t.userId, default: [:]][t.day, default: 0] += Double(t.seconds)
        }
    }

    public func seconds(_ user: String, on day: String) -> Double { byUser[user]?[day] ?? 0 }

    /// Inclusive range of day keys (string comparison works for YYYY-MM-DD).
    public func seconds(_ user: String, from: String, to: String) -> Double {
        guard let days = byUser[user] else { return 0 }
        return days.reduce(0) { $0 + ($1.key >= from && $1.key <= to ? $1.value : 0) }
    }
}

// ───────────────────────────── formatting ─────────────────────────────

public enum Format {
    /// Live stopwatch: `0:47:12`, `12:03:09`.
    public static func clock(_ seconds: Double) -> String {
        let s = Int(max(0, seconds).rounded(.down))
        return String(format: "%d:%02d:%02d", s / 3600, (s % 3600) / 60, s % 60)
    }

    /// Totals: `0m`, `42m`, `3h 05m` (same as fmtDuration in time.ts).
    public static func duration(_ seconds: Double) -> String {
        let m = Int(max(0, seconds) / 60)
        if m < 60 { return "\(m)m" }
        return String(format: "%dh %02dm", m / 60, m % 60)
    }

    /// Goal labels: `4h`, `1h 30m`, `45m`.
    public static func goal(minutes: Int) -> String {
        if minutes < 60 { return "\(minutes)m" }
        return minutes % 60 == 0 ? "\(minutes / 60)h" : "\(minutes / 60)h \(minutes % 60)m"
    }

    /// Fraction of a goal, clamped to 0…1; 0 when the goal is off.
    public static func progress(_ seconds: Double, goalMinutes: Int) -> Double {
        guard goalMinutes > 0 else { return 0 }
        return min(1, max(0, seconds / Double(goalMinutes * 60)))
    }
}

// ───────────────────────────── timing policies ─────────────────────────────

public enum Timing {
    /// Elapsed seconds of a running session on the server clock. Never a counter.
    public static func elapsed(since start: Date, now: Date) -> Double {
        max(0, now.timeIntervalSince(start))
    }

    /// server − device, assuming the server read its clock halfway through the round trip.
    public static func clockOffset(server: Date, sent: Date, received: Date) -> TimeInterval {
        let mid = sent.timeIntervalSince1970 + received.timeIntervalSince(sent) / 2
        return server.timeIntervalSince1970 - mid
    }

    /// How many full reminder intervals a session has run; 0 = no reminder due.
    public static func reminderStep(elapsed: Double, intervalMinutes: Int) -> Int {
        guard intervalMinutes > 0, elapsed > 0 else { return 0 }
        return Int(elapsed / Double(intervalMinutes * 60))
    }

    /// Poll delay: the normal interval when healthy, then exponential back-off
    /// (base · 2^(failures−1)) capped at `cap`.
    public static func pollDelay(failures: Int, base: Double, cap: Double = 120) -> Double {
        guard failures > 0 else { return base }
        let exp = min(failures - 1, 16)
        return min(cap, max(base, 5) * pow(2, Double(exp)))
    }

    /// The first instant worth fetching for "this week": local Monday 00:00 in
    /// the workspace timezone, minus a day of margin in case the timezone changes.
    public static func fetchFrom(now: Date, timeZone tz: TimeZone) -> (instant: Date, day: String) {
        let monday = DayMath.startOfWeek(DayMath.dayKey(now, tz))
        let from = DayMath.addDays(monday, -1)
        return (DayMath.startOfDay(from, tz), from)
    }
}
