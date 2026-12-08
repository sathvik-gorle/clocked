// Deterministic analytics. Everything here is a pure function of the session
// records, the workspace timezone and "now" — no estimates, no stored counters.
import type { DailyTotal, Session } from "./types";
import {
  addDays,
  addMonths,
  addToHours,
  dayKey,
  daysIn,
  monthKey,
  splitByDay,
  startOfDay,
  startOfMonth,
  startOfWeek,
  weekday,
} from "./time";

export type Interval = [number, number];

export type DayStat = {
  /** seconds from timestamped sessions */
  timed: number;
  /** seconds from daily totals with no timestamps */
  untimed: number;
  total: number;
  /** sessions that started on this day */
  sessions: number;
  /** a daily total of exactly zero was recorded and nothing else */
  explicitZero: boolean;
};
export type UserDaily = Map<string, DayStat>;
export type Daily = Map<string, UserDaily>;

export const UNCATEGORIZED = "Uncategorized";
const empty = (): DayStat => ({ timed: 0, untimed: 0, total: 0, sessions: 0, explicitZero: false });

export function sessionInterval(s: Session, now: number): Interval {
  const start = Date.parse(s.started_at);
  return [start, s.ended_at ? Date.parse(s.ended_at) : Math.max(now, start)];
}
export const sessionSeconds = (s: Session, now: number) => {
  const [a, b] = sessionInterval(s, now);
  return (b - a) / 1000;
};

/**
 * Per-user, per-local-day totals. When `categories` is given only matching
 * sessions count, and untimed totals (which have no category) are left out.
 */
export function buildDaily(
  sessions: Session[],
  totals: DailyTotal[],
  tz: string,
  now: number,
  categories?: Set<string> | null,
): Daily {
  const daily: Daily = new Map();
  const cell = (user: string, day: string) => {
    let u = daily.get(user);
    if (!u) daily.set(user, (u = new Map()));
    let c = u.get(day);
    if (!c) u.set(day, (c = empty()));
    return c;
  };
  for (const s of sessions) {
    if (categories && !categories.has(s.category ?? UNCATEGORIZED)) continue;
    const [a, b] = sessionInterval(s, now);
    const parts = splitByDay(a, b, tz);
    if (parts.length === 0) cell(s.user_id, dayKey(a, tz)).sessions += 1;
    parts.forEach((p, i) => {
      const c = cell(s.user_id, p.day);
      c.timed += p.seconds;
      c.total += p.seconds;
      if (i === 0) c.sessions += 1;
    });
  }
  if (!categories) {
    for (const t of totals) {
      const c = cell(t.user_id, t.day);
      c.untimed += t.seconds;
      c.total += t.seconds;
    }
    for (const t of totals) {
      const c = cell(t.user_id, t.day);
      c.explicitZero = c.total === 0;
    }
  }
  return daily;
}

export const totalOn = (daily: Daily, user: string, day: string) => daily.get(user)?.get(day)?.total ?? 0;

export function sumRange(daily: Daily, user: string, from: string, to: string): number {
  const u = daily.get(user);
  if (!u) return 0;
  let sum = 0;
  for (const [day, c] of u) if (day >= from && day <= to) sum += c.total;
  return sum;
}

export function firstDataDay(daily: Daily): string | null {
  let first: string | null = null;
  for (const u of daily.values()) for (const day of u.keys()) if (!first || day < first) first = day;
  return first;
}

// ───────────────────────────── buckets & series ─────────────────────────────

export type Granularity = "day" | "week" | "month";
export const bucketOf = (day: string, g: Granularity) =>
  g === "day" ? day : g === "week" ? startOfWeek(day) : startOfMonth(day);

export type Row = { key: string; v: Record<string, number> };

/** Totals per bucket for each user; buckets with nothing are present as zero. */
export function series(daily: Daily, users: string[], from: string, to: string, g: Granularity): Row[] {
  const rows = new Map<string, Row>();
  for (const day of daysIn(from, to)) {
    const key = bucketOf(day, g);
    let row = rows.get(key);
    if (!row) rows.set(key, (row = { key, v: Object.fromEntries(users.map((u) => [u, 0])) }));
    for (const u of users) row.v[u] += totalOn(daily, u, day);
  }
  return [...rows.values()];
}

export function cumulative(rows: Row[], users: string[]): Row[] {
  const acc: Record<string, number> = Object.fromEntries(users.map((u) => [u, 0]));
  return rows.map((r) => {
    for (const u of users) acc[u] += r.v[u];
    return { key: r.key, v: { ...acc } };
  });
}

/** Trailing mean over `window` calendar days (days with nothing count as zero). */
export function rolling(daily: Daily, users: string[], from: string, to: string, window: number): Row[] {
  return daysIn(from, to).map((day) => {
    const v: Record<string, number> = {};
    for (const u of users) {
      let sum = 0;
      for (let i = 0; i < window; i++) sum += totalOn(daily, u, addDays(day, -i));
      v[u] = sum / window;
    }
    return { key: day, v };
  });
}

// ───────────────────────────── simultaneous focus ─────────────────────────────

export function userIntervals(sessions: Session[], user: string, now: number): Interval[] {
  const list = sessions
    .filter((s) => s.user_id === user)
    .map((s) => sessionInterval(s, now))
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  const merged: Interval[] = [];
  for (const iv of list) {
    const last = merged[merged.length - 1];
    if (last && iv[0] <= last[1]) last[1] = Math.max(last[1], iv[1]);
    else merged.push([iv[0], iv[1]]);
  }
  return merged;
}

/** Exact intersection of two sorted, non-overlapping interval lists. */
export function intersect(a: Interval[], b: Interval[]): Interval[] {
  const out: Interval[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const lo = Math.max(a[i][0], b[j][0]);
    const hi = Math.min(a[i][1], b[j][1]);
    if (hi > lo) out.push([lo, hi]);
    if (a[i][1] < b[j][1]) i++;
    else j++;
  }
  return out;
}

/** Seconds both users were focusing at the same moment, per local day. */
export function overlapByDay(sessions: Session[], a: string, b: string, tz: string, now: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const [lo, hi] of intersect(userIntervals(sessions, a, now), userIntervals(sessions, b, now))) {
    for (const p of splitByDay(lo, hi, tz)) out.set(p.day, (out.get(p.day) ?? 0) + p.seconds);
  }
  return out;
}

export function sumMap(map: Map<string, number>, from: string, to: string): number {
  let sum = 0;
  for (const [day, v] of map) if (day >= from && day <= to) sum += v;
  return sum;
}

// ───────────────────────────── time of day ─────────────────────────────

/** Seconds per local hour (0–23) from real timestamps, clipped to the day range. */
export function hourHistogram(
  sessions: Session[],
  user: string,
  tz: string,
  now: number,
  from: string,
  to: string,
  categories?: Set<string> | null,
): number[] {
  const hist = new Array<number>(24).fill(0);
  const lo = startOfDay(from, tz);
  const hi = startOfDay(addDays(to, 1), tz);
  for (const s of sessions) {
    if (s.user_id !== user) continue;
    if (categories && !categories.has(s.category ?? UNCATEGORIZED)) continue;
    const [a, b] = sessionInterval(s, now);
    const start = Math.max(a, lo);
    const end = Math.min(b, hi);
    if (end > start) addToHours(hist, start, end, tz);
  }
  return hist;
}

// ───────────────────────────── statistics ─────────────────────────────

export type Stats = {
  total: number;
  calendarDays: number;
  loggedDays: number;
  explicitZeroDays: number;
  avgPerCalendarDay: number;
  avgPerLoggedDay: number | null;
  medianLoggedDay: number | null;
  bestDay: { day: string; seconds: number } | null;
  bestWeekday: { weekday: number; avg: number } | null;
  longestSession: { seconds: number; day: string } | null;
  completedSessions: number;
  avgSession: number | null;
};

export function userStats(
  daily: Daily,
  sessions: Session[],
  user: string,
  from: string,
  to: string,
  tz: string,
  now: number,
  categories?: Set<string> | null,
): Stats {
  const days = daysIn(from, to);
  const u = daily.get(user);
  const logged: number[] = [];
  let total = 0;
  let explicitZeroDays = 0;
  let bestDay: Stats["bestDay"] = null;
  const wdSum = new Array<number>(7).fill(0);
  const wdCount = new Array<number>(7).fill(0);
  for (const day of days) {
    const c = u?.get(day);
    const t = c?.total ?? 0;
    total += t;
    wdSum[weekday(day)] += t;
    wdCount[weekday(day)] += 1;
    if (t > 0) {
      logged.push(t);
      if (!bestDay || t > bestDay.seconds) bestDay = { day, seconds: t };
    } else if (c?.explicitZero) explicitZeroDays += 1;
  }
  logged.sort((a, b) => a - b);
  const mid = logged.length >> 1;
  const median = logged.length === 0 ? null : logged.length % 2 ? logged[mid] : (logged[mid - 1] + logged[mid]) / 2;

  let bestWeekday: Stats["bestWeekday"] = null;
  if (total > 0) {
    for (let i = 0; i < 7; i++) {
      if (!wdCount[i]) continue;
      const avg = wdSum[i] / wdCount[i];
      if (!bestWeekday || avg > bestWeekday.avg) bestWeekday = { weekday: i, avg };
    }
  }

  let longest: Stats["longestSession"] = null;
  let completed = 0;
  let completedSeconds = 0;
  for (const s of sessions) {
    if (s.user_id !== user) continue;
    if (categories && !categories.has(s.category ?? UNCATEGORIZED)) continue;
    const day = dayKey(Date.parse(s.started_at), tz);
    if (day < from || day > to) continue;
    const secs = sessionSeconds(s, now);
    if (!longest || secs > longest.seconds) longest = { seconds: secs, day };
    if (s.ended_at) {
      completed += 1;
      completedSeconds += secs;
    }
  }

  return {
    total,
    calendarDays: days.length,
    loggedDays: logged.length,
    explicitZeroDays,
    avgPerCalendarDay: days.length ? total / days.length : 0,
    avgPerLoggedDay: logged.length ? total / logged.length : null,
    medianLoggedDay: median,
    bestDay,
    bestWeekday,
    longestSession: longest,
    completedSessions: completed,
    avgSession: completed ? completedSeconds / completed : null,
  };
}

/**
 * A streak is consecutive local days with any focus time. Today not having
 * started yet does not break the current streak.
 */
export function streaks(u: UserDaily | undefined, today: string): { current: number; longest: number } {
  if (!u) return { current: 0, longest: 0 };
  const active = [...u.entries()].filter(([, c]) => c.total > 0).map(([d]) => d).sort();
  let longest = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of active) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    if (run > longest) longest = run;
    prev = d;
  }
  const has = (d: string) => (u.get(d)?.total ?? 0) > 0;
  let cursor = has(today) ? today : addDays(today, -1);
  let current = 0;
  while (has(cursor)) {
    current += 1;
    cursor = addDays(cursor, -1);
  }
  return { current, longest };
}

/** Fractional change, or null when there is no baseline to compare against. */
export const change = (current: number, previous: number): number | null =>
  previous > 0 ? (current - previous) / previous : null;

export type Comparison = { current: number; previous: number; change: number | null };

/** This week so far vs the same weekdays of last week. */
export function weekToDate(daily: Daily, user: string, today: string): Comparison {
  const from = startOfWeek(today);
  const current = sumRange(daily, user, from, today);
  const previous = sumRange(daily, user, addDays(from, -7), addDays(today, -7));
  return { current, previous, change: change(current, previous) };
}

/** This month so far vs the same days of last month. */
export function monthToDate(daily: Daily, user: string, today: string): Comparison {
  const from = startOfMonth(today);
  const current = sumRange(daily, user, from, today);
  const prevTo = addMonths(today, -1);
  const previous = sumRange(daily, user, startOfMonth(prevTo), prevTo);
  return { current, previous, change: change(current, previous) };
}

// ───────────────────────────── ranges ─────────────────────────────

export type RangeId = "today" | "7d" | "14d" | "30d" | "week" | "month" | "semester" | "all" | "custom";
export const RANGES: { id: RangeId; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "7d", label: "7D" },
  { id: "14d", label: "14D" },
  { id: "30d", label: "30D" },
  { id: "week", label: "Week" },
  { id: "month", label: "Month" },
  { id: "semester", label: "Semester" },
  { id: "all", label: "All" },
  { id: "custom", label: "Custom" },
];

/** Fall back to a typical term start when none is configured. */
export function defaultSemesterStart(today: string): string {
  const y = today.slice(0, 4);
  const md = today.slice(5);
  if (md >= "08-15") return `${y}-08-15`;
  if (md >= "05-15") return `${y}-05-15`;
  return `${y}-01-10`;
}

export function resolveRange(
  id: RangeId,
  today: string,
  ctx: { semesterStart: string | null; firstDay: string | null; custom?: { from: string; to: string } },
): { from: string; to: string } {
  switch (id) {
    case "today":
      return { from: today, to: today };
    case "7d":
      return { from: addDays(today, -6), to: today };
    case "14d":
      return { from: addDays(today, -13), to: today };
    case "30d":
      return { from: addDays(today, -29), to: today };
    case "week":
      return { from: startOfWeek(today), to: today };
    case "month":
      return { from: startOfMonth(today), to: today };
    case "semester": {
      const start = ctx.semesterStart && ctx.semesterStart <= today ? ctx.semesterStart : defaultSemesterStart(today);
      return { from: start, to: today };
    }
    case "all":
      return { from: ctx.firstDay && ctx.firstDay < today ? ctx.firstDay : today, to: today };
    case "custom": {
      const c = ctx.custom ?? { from: addDays(today, -6), to: today };
      return c.from <= c.to ? c : { from: c.to, to: c.from };
    }
  }
}

// ───────────────────────────── weekly recap ─────────────────────────────

export type Recap = {
  weekStart: string;
  weekEnd: string;
  users: {
    user: string;
    total: number;
    previous: number;
    change: number | null;
    bestDay: { day: string; seconds: number } | null;
    longestSession: number | null;
    goalSeconds: number;
    days: number[]; // Mon..Sun
  }[];
  combined: number;
  simultaneous: number;
  sharedGoalSeconds: number;
};

export function weekRecap(
  daily: Daily,
  sessions: Session[],
  members: { user_id: string; weekly_goal_minutes: number }[],
  sharedGoalMinutes: number,
  weekStart: string,
  tz: string,
  now: number,
): Recap {
  const weekEnd = addDays(weekStart, 6);
  const days = daysIn(weekStart, weekEnd);
  const users = members.map((m) => {
    const st = userStats(daily, sessions, m.user_id, weekStart, weekEnd, tz, now);
    const previous = sumRange(daily, m.user_id, addDays(weekStart, -7), addDays(weekStart, -1));
    return {
      user: m.user_id,
      total: st.total,
      previous,
      change: change(st.total, previous),
      bestDay: st.bestDay,
      longestSession: st.longestSession?.seconds ?? null,
      goalSeconds: m.weekly_goal_minutes * 60,
      days: days.map((d) => totalOn(daily, m.user_id, d)),
    };
  });
  const simultaneous =
    members.length >= 2
      ? sumMap(overlapByDay(sessions, members[0].user_id, members[1].user_id, tz, now), weekStart, weekEnd)
      : 0;
  return {
    weekStart,
    weekEnd,
    users,
    combined: users.reduce((a, u) => a + u.total, 0),
    simultaneous,
    sharedGoalSeconds: sharedGoalMinutes * 60,
  };
}

export { monthKey };
