import Foundation
import Testing

@testable import ClockedCore

private let ny = TimeZone(identifier: "America/New_York")!
private let kolkata = TimeZone(identifier: "Asia/Kolkata")!

private func utc(_ s: String) -> Date {
    guard let d = ClockedDate.parse(s) else { fatalError("bad fixture \(s)") }
    return d
}

@Suite("Timestamps")
struct TimestampTests {
    @Test func postgresMicroseconds() {
        let d = ClockedDate.parse("2026-12-08T02:14:00.123456+00:00")
        #expect(d != nil)
        #expect(abs(d!.timeIntervalSince1970 - 1_796_696_040.123456) < 0.000_01)
    }

    @Test func variants() {
        let base = 1_796_696_040.0 // 2026-12-08T02:14:00Z
        #expect(ClockedDate.parse("2026-12-08T02:14:00Z")?.timeIntervalSince1970 == base)
        #expect(ClockedDate.parse("2026-12-08T02:14:00+00:00")?.timeIntervalSince1970 == base)
        #expect(ClockedDate.parse("2026-12-08 02:14:00+00")?.timeIntervalSince1970 == base)
        #expect(ClockedDate.parse("2026-12-07T21:14:00-05:00")?.timeIntervalSince1970 == base)
        #expect(ClockedDate.parse("2026-12-08T07:44:00+0530")?.timeIntervalSince1970 == base)
        #expect(ClockedDate.parse("2026-12-08T02:14:00")?.timeIntervalSince1970 == base)
        #expect(abs((ClockedDate.parse("2026-12-08T02:14:00.5Z")?.timeIntervalSince1970 ?? 0) - (base + 0.5)) < 1e-9)
    }

    @Test func rejectsGarbage() {
        for s in ["", "2026-12-08", "not a date", "2026-13-08T00:00:00Z", "2026-12-08T02:14:00.Z", "2026-12-08T02:14:00+5"] {
            #expect(ClockedDate.parse(s) == nil, "\(s)")
        }
    }

    @Test func isoRoundTrip() {
        let d = utc("2026-03-08T06:59:59.250Z")
        #expect(ClockedDate.iso(d) == "2026-03-08T06:59:59.250Z")
        #expect(ClockedDate.parse(ClockedDate.iso(d)) == d)
        #expect(ClockedDate.iso(Date(timeIntervalSince1970: 0)) == "1970-01-01T00:00:00.000Z")
    }

    @Test func decodesRows() throws {
        let json = """
        [{"id":"s1","workspace_id":"w","user_id":"u","started_at":"2026-12-08T02:14:00.123456+00:00",
          "ended_at":null,"category":"Coding","note":null,"source":"timer",
          "created_at":"2026-12-08T02:14:00.123456+00:00","updated_at":"2026-12-08T02:14:00.123456+00:00"}]
        """
        let rows = try ClockedJSON.decoder().decode([FocusSession].self, from: Data(json.utf8))
        #expect(rows.count == 1)
        #expect(rows[0].isRunning)
        #expect(rows[0].userId == "u")
        #expect(rows[0].category == "Coding")
    }
}

@Suite("Days and weeks")
struct DayTests {
    @Test func dayKeyUsesWorkspaceZone() {
        let instant = utc("2026-12-08T03:30:00Z") // 22:30 on the 7th in New York
        #expect(DayMath.dayKey(instant, ny) == "2026-12-07")
        #expect(DayMath.dayKey(instant, kolkata) == "2026-12-08")
    }

    @Test func startOfDayAcrossDST() {
        #expect(DayMath.startOfDay("2026-03-08", ny) == utc("2026-03-08T05:00:00Z"))
        #expect(DayMath.startOfDay("2026-03-09", ny) == utc("2026-03-09T04:00:00Z"))
        #expect(DayMath.startOfDay("2026-11-01", ny) == utc("2026-11-01T04:00:00Z"))
        #expect(DayMath.startOfDay("2026-11-02", ny) == utc("2026-11-02T05:00:00Z"))
    }

    @Test func weekStartsMonday() {
        #expect(DayMath.weekday("2026-12-07") == 0) // Monday
        #expect(DayMath.weekday("2026-12-13") == 6) // Sunday
        #expect(DayMath.startOfWeek("2026-12-13") == "2026-12-07")
        #expect(DayMath.startOfWeek("2026-12-07") == "2026-12-07")
        #expect(DayMath.startOfWeek("2027-01-01") == "2026-12-28")
        #expect(DayMath.addDays("2026-12-31", 1) == "2027-01-01")
        #expect(DayMath.addDays("2028-03-01", -1) == "2028-02-29")
    }

    @Test func splitsAtLocalMidnight() {
        // 23:00 → 01:30 New York time on 7/8 Dec.
        let parts = DayMath.splitByDay(utc("2026-12-08T04:00:00Z"), utc("2026-12-08T06:30:00Z"), ny)
        #expect(parts.map(\.day) == ["2026-12-07", "2026-12-08"])
        #expect(parts.map(\.seconds) == [3600, 5400])
    }

    @Test func splitOnShortDSTDay() {
        // The whole of 8 March 2026 in New York is 23 hours.
        let parts = DayMath.splitByDay(DayMath.startOfDay("2026-03-08", ny), DayMath.startOfDay("2026-03-09", ny), ny)
        #expect(parts.count == 1)
        #expect(abs((parts.first?.seconds ?? 0) - 23 * 3600) < 1e-6)
    }

    @Test func fetchWindowCoversTheWeek() {
        let now = utc("2026-12-10T15:00:00Z") // Thursday
        let from = Timing.fetchFrom(now: now, timeZone: ny)
        #expect(from.day == "2026-12-06")
        #expect(from.instant == utc("2026-12-06T05:00:00Z"))
    }
}

@Suite("Totals")
struct TotalsTests {
    let tz = ny

    @Test func sessionsSplitAndUntimedAdded() {
        let sessions = [
            FocusSession(id: "a", workspaceId: "w", userId: "me", startedAt: utc("2026-12-08T04:00:00Z"), endedAt: utc("2026-12-08T06:30:00Z")),
            FocusSession(id: "b", workspaceId: "w", userId: "mate", startedAt: utc("2026-12-08T14:00:00Z"), endedAt: utc("2026-12-08T15:00:00Z")),
        ]
        let untimed = [DailyTotal(id: "t", workspaceId: "w", userId: "me", day: "2026-12-08", seconds: 600)]
        let t = Totals(sessions: sessions, dailyTotals: untimed, timeZone: tz, now: utc("2026-12-08T20:00:00Z"))
        #expect(t.seconds("me", on: "2026-12-07") == 3600)
        #expect(t.seconds("me", on: "2026-12-08") == 5400 + 600)
        #expect(t.seconds("mate", on: "2026-12-08") == 3600)
        #expect(t.seconds("me", from: "2026-12-07", to: "2026-12-13") == 3600 + 5400 + 600)
        #expect(t.seconds("nobody", on: "2026-12-08") == 0)
    }

    @Test func runningSessionCountsUpToNow() {
        let s = FocusSession(id: "r", workspaceId: "w", userId: "me", startedAt: utc("2026-12-08T15:00:00Z"))
        let t = Totals(sessions: [s], dailyTotals: [], timeZone: tz, now: utc("2026-12-08T15:47:12Z"))
        #expect(t.seconds("me", on: "2026-12-08") == 47 * 60 + 12)
        // A clock slightly behind the start never produces negative time.
        let early = Totals(sessions: [s], dailyTotals: [], timeZone: tz, now: utc("2026-12-08T14:59:58Z"))
        #expect(early.seconds("me", on: "2026-12-08") == 0)
    }
}

@Suite("Formatting and policies")
struct FormatTests {
    @Test func clock() {
        #expect(Format.clock(0) == "0:00:00")
        #expect(Format.clock(47 * 60 + 12.9) == "0:47:12")
        #expect(Format.clock(12 * 3600 + 3 * 60 + 9) == "12:03:09")
        #expect(Format.clock(-5) == "0:00:00")
    }

    @Test func duration() {
        #expect(Format.duration(0) == "0m")
        #expect(Format.duration(42 * 60 + 59) == "42m")
        #expect(Format.duration(3 * 3600 + 5 * 60) == "3h 05m")
        #expect(Format.goal(minutes: 240) == "4h")
        #expect(Format.goal(minutes: 90) == "1h 30m")
        #expect(Format.goal(minutes: 45) == "45m")
    }

    @Test func progress() {
        #expect(Format.progress(3600, goalMinutes: 120) == 0.5)
        #expect(Format.progress(99999, goalMinutes: 120) == 1)
        #expect(Format.progress(100, goalMinutes: 0) == 0)
    }

    @Test func elapsedFromServerClock() {
        let start = utc("2026-12-08T15:00:00Z")
        #expect(Timing.elapsed(since: start, now: utc("2026-12-08T15:47:12Z")) == 2832)
        #expect(Timing.elapsed(since: start, now: utc("2026-12-08T14:00:00Z")) == 0)
    }

    @Test func clockOffset() {
        let sent = Date(timeIntervalSince1970: 1000)
        let received = Date(timeIntervalSince1970: 1000.4)
        let server = Date(timeIntervalSince1970: 1003.2)
        #expect(abs(Timing.clockOffset(server: server, sent: sent, received: received) - 3.0) < 1e-6)
    }

    @Test func reminders() {
        #expect(Timing.reminderStep(elapsed: 179 * 60, intervalMinutes: 180) == 0)
        #expect(Timing.reminderStep(elapsed: 180 * 60, intervalMinutes: 180) == 1)
        #expect(Timing.reminderStep(elapsed: 7 * 3600, intervalMinutes: 180) == 2)
        #expect(Timing.reminderStep(elapsed: 99 * 3600, intervalMinutes: 0) == 0)
    }

    @Test func backoff() {
        #expect(Timing.pollDelay(failures: 0, base: 15) == 15)
        #expect(Timing.pollDelay(failures: 1, base: 15) == 15)
        #expect(Timing.pollDelay(failures: 2, base: 15) == 30)
        #expect(Timing.pollDelay(failures: 3, base: 5, cap: 30) == 20)
        #expect(Timing.pollDelay(failures: 50, base: 15) == 120)
    }

    @Test func colours() {
        #expect(RGB(hex: "#A3E635") == RGB.lime)
        #expect(RGB(hex: "a3e635") == RGB.lime)
        #expect(RGB(hex: "#A3E6") == nil)
        #expect(RGB(hex: "#GGGGGG") == nil)
    }

    @Test func postgrestErrors() {
        let overlap = SupabaseClient.postgrestError(Data(#"{"code":"23P01","message":"conflicting key value"}"#.utf8), status: 409)
        #expect(overlap == .server(ClockedError.overlapMessage, code: "23P01"))
        let other = SupabaseClient.postgrestError(Data(#"{"code":"PGRST202","message":"Could not find the function"}"#.utf8), status: 404)
        #expect(other == .server("Could not find the function", code: "PGRST202"))
        #expect(SupabaseClient.authMessage(Data(#"{"code":400,"error_code":"invalid_credentials","msg":"Invalid login credentials"}"#.utf8)) == "Invalid login credentials")
        #expect(SupabaseClient.authMessage(Data(#"{"error":"invalid_grant","error_description":"Invalid Refresh Token"}"#.utf8)) == "Invalid Refresh Token")
    }
}
