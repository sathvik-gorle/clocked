import { describe, expect, it } from "vitest";
import {
  buildDaily,
  change,
  cumulative,
  hourHistogram,
  intersect,
  monthToDate,
  overlapByDay,
  resolveRange,
  rolling,
  series,
  streaks,
  userStats,
  weekRecap,
  weekToDate,
} from "../src/lib/analytics";
import { parseDailyCsv, sessionsCsv } from "../src/lib/csv";
import {
  addDays,
  addMonths,
  dayKey,
  daysIn,
  fmtClock,
  fmtDuration,
  parseDuration,
  splitByDay,
  startOfDay,
  startOfWeek,
  weekday,
  zonedToUtc,
} from "../src/lib/time";
import type { DailyTotal, Session } from "../src/lib/types";

const NY = "America/New_York";
const H = 3600;
let n = 0;
const sess = (user: string, start: string, end: string | null, category: string | null = null): Session => ({
  id: `s${++n}`,
  workspace_id: "w",
  user_id: user,
  started_at: new Date(start).toISOString(),
  ended_at: end ? new Date(end).toISOString() : null,
  category,
  note: null,
  source: "timer",
  created_at: "",
  updated_at: "",
});
const tot = (user: string, day: string, seconds: number): DailyTotal => ({
  id: `t${++n}`,
  workspace_id: "w",
  user_id: user,
  day,
  seconds,
  note: null,
  created_at: "",
  updated_at: "",
});
const NOW = Date.parse("2026-03-20T18:00:00Z");

describe("time", () => {
  it("names days in the workspace timezone, not UTC", () => {
    // 03:30 UTC is still the previous evening in New York.
    expect(dayKey(Date.parse("2026-01-15T03:30:00Z"), NY)).toBe("2026-01-14");
    expect(dayKey(Date.parse("2026-01-15T05:00:00Z"), NY)).toBe("2026-01-15");
  });

  it("finds local midnight across DST changes", () => {
    expect(new Date(startOfDay("2026-01-15", NY)).toISOString()).toBe("2026-01-15T05:00:00.000Z");
    expect(new Date(startOfDay("2026-07-15", NY)).toISOString()).toBe("2026-07-15T04:00:00.000Z");
    // Spring forward (Mar 8 2026) is a 23h day; fall back (Nov 1 2026) is 25h.
    expect(startOfDay("2026-03-09", NY) - startOfDay("2026-03-08", NY)).toBe(23 * H * 1000);
    expect(startOfDay("2026-11-02", NY) - startOfDay("2026-11-01", NY)).toBe(25 * H * 1000);
    expect(new Date(zonedToUtc("2026-03-08", 9, 30, NY)).toISOString()).toBe("2026-03-08T13:30:00.000Z");
  });

  it("splits a session that crosses midnight onto both local days", () => {
    // 22:30 → 01:15 New York time.
    const parts = splitByDay(Date.parse("2026-02-11T03:30:00Z"), Date.parse("2026-02-11T06:15:00Z"), NY);
    expect(parts).toEqual([
      { day: "2026-02-10", seconds: 1.5 * H },
      { day: "2026-02-11", seconds: 1.25 * H },
    ]);
  });

  it("splits across several days and across the short DST day", () => {
    const parts = splitByDay(zonedToUtc("2026-03-07", 12, 0, NY), zonedToUtc("2026-03-09", 12, 0, NY), NY);
    expect(parts.map((p) => p.seconds / H)).toEqual([12, 23, 12]);
  });

  it("does calendar arithmetic", () => {
    expect(addDays("2026-02-27", 3)).toBe("2026-03-02");
    expect(weekday("2026-03-16")).toBe(0); // Monday
    expect(startOfWeek("2026-03-22")).toBe("2026-03-16"); // Sunday belongs to the week that began Monday
    expect(addMonths("2026-03-31", -1)).toBe("2026-02-28");
    expect(daysIn("2026-02-27", "2026-03-01")).toEqual(["2026-02-27", "2026-02-28", "2026-03-01"]);
  });

  it("formats and parses durations", () => {
    expect(fmtClock(3725)).toBe("01:02:05");
    expect(fmtClock(100 * H)).toBe("100:00:00");
    expect(fmtDuration(59)).toBe("0m");
    expect(fmtDuration(3 * H + 5 * 60)).toBe("3h 05m");
    expect(parseDuration("1:30")).toBe(5400);
    expect(parseDuration("1.5")).toBe(5400);
    expect(parseDuration("1h 30m")).toBe(5400);
    expect(parseDuration("2h")).toBe(7200);
    expect(parseDuration("90m")).toBe(5400);
    expect(parseDuration("45")).toBe(2700);
    expect(parseDuration("soon")).toBeNull();
  });
});

describe("daily totals", () => {
  const sessions = [
    sess("a", "2026-03-17T14:00:00Z", "2026-03-17T16:00:00Z", "Coding"), // 2h Tue
    sess("a", "2026-03-18T03:00:00Z", "2026-03-18T05:00:00Z"), // 23:00 Tue → 01:00 Wed
    sess("b", "2026-03-17T15:00:00Z", "2026-03-17T15:30:00Z"),
    sess("a", "2026-03-20T17:00:00Z", null), // running for 1h at NOW
  ];
  const totals = [tot("b", "2026-03-16", 3 * H), tot("b", "2026-03-19", 0)];
  const daily = buildDaily(sessions, totals, NY, NOW);

  it("allocates time to the right local days and counts the running session to now", () => {
    expect(daily.get("a")!.get("2026-03-17")!.total).toBe(3 * H);
    expect(daily.get("a")!.get("2026-03-18")!.total).toBe(1 * H);
    expect(daily.get("a")!.get("2026-03-20")!.total).toBe(1 * H);
    expect(daily.get("a")!.get("2026-03-17")!.sessions).toBe(2);
    expect(daily.get("a")!.get("2026-03-18")!.sessions).toBe(0);
  });

  it("keeps untimed totals separate and marks explicit zeros", () => {
    const mon = daily.get("b")!.get("2026-03-16")!;
    expect([mon.timed, mon.untimed, mon.total]).toEqual([0, 3 * H, 3 * H]);
    expect(daily.get("b")!.get("2026-03-19")!.explicitZero).toBe(true);
    expect(daily.get("b")!.get("2026-03-18")).toBeUndefined(); // no data at all
    const st = userStats(daily, sessions, "b", "2026-03-16", "2026-03-20", NY, NOW);
    expect(st.loggedDays).toBe(2);
    expect(st.explicitZeroDays).toBe(1);
    expect(st.calendarDays).toBe(5);
  });

  it("filters by category and leaves untimed totals out when filtering", () => {
    const d = buildDaily(sessions, totals, NY, NOW, new Set(["Coding"]));
    expect(d.get("a")!.get("2026-03-17")!.total).toBe(2 * H);
    expect(d.get("b")).toBeUndefined();
  });

  it("aggregates into day, week and month buckets and accumulates", () => {
    const rows = series(daily, ["a", "b"], "2026-03-16", "2026-03-20", "day");
    expect(rows.map((r) => r.v.a / H)).toEqual([0, 3, 1, 0, 1]);
    const weeks = series(daily, ["a", "b"], "2026-03-09", "2026-03-20", "week");
    expect(weeks.map((r) => [r.key, r.v.a / H, r.v.b / H])).toEqual([
      ["2026-03-09", 0, 0],
      ["2026-03-16", 5, 3.5],
    ]);
    expect(cumulative(rows, ["a", "b"]).map((r) => r.v.a / H)).toEqual([0, 3, 4, 4, 5]);
    expect(series(daily, ["a"], "2026-02-25", "2026-03-20", "month").map((r) => r.key)).toEqual([
      "2026-02-01",
      "2026-03-01",
    ]);
  });

  it("computes a trailing rolling average that looks back before the range", () => {
    const r = rolling(daily, ["a"], "2026-03-20", "2026-03-20", 7);
    expect(r[0].v.a).toBeCloseTo((5 * H) / 7);
  });

  it("computes statistics", () => {
    const st = userStats(daily, sessions, "a", "2026-03-16", "2026-03-20", NY, NOW);
    expect(st.total).toBe(5 * H);
    expect(st.avgPerCalendarDay).toBe(H);
    expect(st.avgPerLoggedDay).toBeCloseTo((5 * H) / 3);
    expect(st.medianLoggedDay).toBe(H);
    expect(st.bestDay).toEqual({ day: "2026-03-17", seconds: 3 * H });
    expect(st.bestWeekday?.weekday).toBe(1);
    expect(st.longestSession?.seconds).toBe(2 * H);
    expect(st.completedSessions).toBe(2); // the running one is not complete
    expect(st.avgSession).toBe(2 * H);
  });

  it("builds a time-of-day histogram from real timestamps only", () => {
    const hist = hourHistogram(sessions, "a", NY, NOW, "2026-03-16", "2026-03-20");
    expect(hist[10]).toBe(H); // 14:00Z = 10:00 EDT
    expect(hist[11]).toBe(H);
    expect(hist[23]).toBe(H);
    expect(hist[0]).toBe(H);
    expect(hist[13]).toBe(H); // running session
    const b = hourHistogram(sessions, "b", NY, NOW, "2026-03-16", "2026-03-20");
    expect(b.reduce((x, y) => x + y, 0)).toBe(0.5 * H); // the 3h untimed total is absent
  });
});

describe("simultaneous focus", () => {
  it("intersects intervals exactly", () => {
    expect(
      intersect(
        [
          [0, 10],
          [20, 30],
        ],
        [
          [5, 25],
          [28, 40],
        ],
      ),
    ).toEqual([
      [5, 10],
      [20, 25],
      [28, 30],
    ]);
  });

  it("measures real overlap per day, ignoring untimed totals", () => {
    const sessions = [
      sess("a", "2026-03-17T14:00:00Z", "2026-03-17T16:00:00Z"),
      sess("b", "2026-03-17T15:00:00Z", "2026-03-17T15:30:00Z"),
      sess("a", "2026-03-18T03:00:00Z", "2026-03-18T05:00:00Z"),
      sess("b", "2026-03-18T03:30:00Z", "2026-03-18T06:00:00Z"), // overlap 23:30→01:00 local
      sess("a", "2026-03-19T14:00:00Z", "2026-03-19T15:00:00Z"),
      sess("b", "2026-03-19T15:00:00Z", "2026-03-19T16:00:00Z"), // back to back: no overlap
    ];
    const map = overlapByDay(sessions, "a", "b", NY, NOW);
    expect(map.get("2026-03-17")).toBe(0.5 * H + 0.5 * H);
    expect(map.get("2026-03-18")).toBe(1 * H);
    expect(map.has("2026-03-19")).toBe(false);
  });

  it("counts two running sessions up to now", () => {
    const sessions = [sess("a", "2026-03-20T16:00:00Z", null), sess("b", "2026-03-20T17:30:00Z", null)];
    expect(overlapByDay(sessions, "a", "b", NY, NOW).get("2026-03-20")).toBe(0.5 * H);
  });
});

describe("streaks and comparisons", () => {
  const days = (list: string[]) => buildDaily([], list.map((d) => tot("a", d, H)), NY, NOW).get("a");

  it("counts current and longest streaks", () => {
    const u = days(["2026-03-10", "2026-03-11", "2026-03-12", "2026-03-13", "2026-03-18", "2026-03-19", "2026-03-20"]);
    expect(streaks(u, "2026-03-20")).toEqual({ current: 3, longest: 4 });
  });

  it("does not break the streak just because today has not started", () => {
    const u = days(["2026-03-18", "2026-03-19"]);
    expect(streaks(u, "2026-03-20").current).toBe(2);
    expect(streaks(u, "2026-03-21").current).toBe(0);
  });

  it("does not count an explicit zero day toward a streak", () => {
    const u = buildDaily([], [tot("a", "2026-03-19", H), tot("a", "2026-03-20", 0)], NY, NOW).get("a");
    expect(streaks(u, "2026-03-20")).toEqual({ current: 1, longest: 1 });
  });

  it("refuses to compute a percentage against an empty baseline", () => {
    expect(change(5, 0)).toBeNull();
    expect(change(150, 100)).toBe(0.5);
    const daily = buildDaily([], [tot("a", "2026-03-17", 2 * H), tot("a", "2026-03-10", H), tot("a", "2026-03-13", 9 * H)], NY, NOW);
    // Tue Mar 17: compares Mon–Tue this week with Mon–Tue last week; Friday's 9h is not yet comparable.
    expect(weekToDate(daily, "a", "2026-03-17")).toEqual({ current: 2 * H, previous: H, change: 1 });
    expect(monthToDate(daily, "a", "2026-03-17").change).toBeNull();
  });

  it("resolves range presets", () => {
    const ctx = { semesterStart: "2026-01-12", firstDay: "2025-09-02" };
    expect(resolveRange("7d", "2026-03-20", ctx)).toEqual({ from: "2026-03-14", to: "2026-03-20" });
    expect(resolveRange("week", "2026-03-20", ctx)).toEqual({ from: "2026-03-16", to: "2026-03-20" });
    expect(resolveRange("month", "2026-03-20", ctx).from).toBe("2026-03-01");
    expect(resolveRange("semester", "2026-03-20", ctx).from).toBe("2026-01-12");
    expect(resolveRange("semester", "2026-10-02", { semesterStart: null, firstDay: null }).from).toBe("2026-08-15");
    expect(resolveRange("all", "2026-03-20", ctx).from).toBe("2025-09-02");
    expect(resolveRange("custom", "2026-03-20", { ...ctx, custom: { from: "2026-03-05", to: "2026-03-01" } })).toEqual({
      from: "2026-03-01",
      to: "2026-03-05",
    });
  });

  it("builds the weekly recap", () => {
    const sessions = [
      sess("a", "2026-03-17T14:00:00Z", "2026-03-17T16:00:00Z"),
      sess("b", "2026-03-17T15:00:00Z", "2026-03-17T18:00:00Z"),
    ];
    const daily = buildDaily(sessions, [tot("a", "2026-03-11", 4 * H)], NY, NOW);
    const members = [
      { user_id: "a", weekly_goal_minutes: 600 },
      { user_id: "b", weekly_goal_minutes: 600 },
    ];
    const r = weekRecap(daily, sessions, members, 1200, "2026-03-16", NY, NOW);
    expect(r.weekEnd).toBe("2026-03-22");
    expect(r.combined).toBe(5 * H);
    expect(r.simultaneous).toBe(1 * H);
    expect(r.users[0]).toMatchObject({ total: 2 * H, previous: 4 * H, change: -0.5, longestSession: 2 * H });
    expect(r.users[1].change).toBeNull();
    expect(r.users[0].days).toEqual([0, 2 * H, 0, 0, 0, 0, 0]);
  });
});

describe("csv", () => {
  it("imports daily totals in several shapes and reports bad rows", () => {
    const r = parseDailyCsv("date,hours\n2026-03-01,4.5\n3/2/2026,3:20\n2026-03-01,0.5\nnope,1\n2026-03-03,0\n2027-01-01,2\n", "2026-03-20");
    expect(r.rows).toEqual([
      { day: "2026-03-01", seconds: 5 * H }, // repeated dates are summed
      { day: "2026-03-02", seconds: 3 * H + 20 * 60 },
      { day: "2026-03-03", seconds: 0 }, // explicit zero survives
    ]);
    expect(r.errors).toHaveLength(2);
    expect(parseDailyCsv("Day;Minutes\n2026-03-01;90\n", "2026-03-20").rows).toEqual([{ day: "2026-03-01", seconds: 5400 }]);
    expect(parseDailyCsv("2026-03-01,2\n", "2026-03-20").rows).toEqual([{ day: "2026-03-01", seconds: 7200 }]);
    expect(parseDailyCsv("date,hours\n2026-03-01,30\n", "2026-03-20").errors[0]).toMatch(/24 hours/);
    expect(parseDailyCsv("when,what\n1,2\n", "2026-03-20").errors[0]).toMatch(/date/);
  });

  it("exports sessions in workspace-local time with quoting", () => {
    const s = sess("a", "2026-03-18T03:00:00Z", "2026-03-18T05:00:00Z", "Problem sets");
    s.note = 'ch. 4, "hard"';
    const csv = sessionsCsv(
      {
        workspace: { id: "w", name: "W", timezone: NY, shared_weekly_goal_minutes: 0, semester_start: null, invite_code: "", created_by: "a", created_at: "" },
        members: [{ workspace_id: "w", user_id: "a", role: "admin", display_name: "Sam", color: "#A3E635", daily_goal_minutes: 0, weekly_goal_minutes: 0, long_session_minutes: 0, joined_at: "" }],
        sessions: [s],
        dailyTotals: [],
      },
      NOW,
    );
    expect(csv.split("\r\n")[1]).toBe('Sam,2026-03-17,2026-03-17 23:00:00,2026-03-18 01:00:00,120.0,Problem sets,"ch. 4, ""hard""",timer,America/New_York');
    s.note = '=HYPERLINK("http://x","y")';
    s.category = "+cmd";
    const row = sessionsCsv({ workspace: { id: "w", name: "W", timezone: NY, shared_weekly_goal_minutes: 0, semester_start: null, invite_code: "", created_by: "a", created_at: "" }, members: [], sessions: [s], dailyTotals: [] }, NOW).split("\r\n")[1];
    expect(row).toContain(",'+cmd,");
    s.category = " =1+1";
    s.note = "a;=2+2";
    const row2 = sessionsCsv({ workspace: { id: "w", name: "W", timezone: NY, shared_weekly_goal_minutes: 0, semester_start: null, invite_code: "", created_by: "a", created_at: "" }, members: [], sessions: [s], dailyTotals: [] }, NOW).split("\r\n")[1];
    expect(row2).toContain(",' =1+1,");
    expect(row2).toContain(',"a;=2+2",');
    expect(row).toContain(`"'=HYPERLINK(""http://x"",""y"")"`);
  });
});
