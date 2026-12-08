// Timezone-aware calendar math with no dependencies. A "day key" is a
// YYYY-MM-DD string naming a calendar day in the workspace timezone; instants
// are epoch milliseconds. Days are never derived from UTC midnight.

const dtfCache = new Map<string, Intl.DateTimeFormat>();
function dtf(tz: string) {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    dtfCache.set(tz, f);
  }
  return f;
}

export type Parts = { y: number; m: number; d: number; h: number; mi: number; s: number };

export function tzParts(ms: number, tz: string): Parts {
  const out: Record<string, number> = {};
  for (const p of dtf(tz).formatToParts(ms)) {
    if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  return { y: out.year, m: out.month, d: out.day, h: out.hour, mi: out.minute, s: out.second };
}

const pad = (n: number) => String(n).padStart(2, "0");
export const keyOf = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

export function dayKey(ms: number, tz: string): string {
  const p = tzParts(ms, tz);
  return keyOf(p.y, p.m, p.d);
}

function offsetMs(ms: number, tz: string): number {
  const p = tzParts(ms, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}

/** The instant at which the wall clock in `tz` reads the given local time. */
export function zonedToUtc(day: string, h: number, mi: number, tz: string): number {
  const [y, m, d] = day.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let r = guess - offsetMs(guess, tz);
  const off2 = offsetMs(r, tz);
  if (guess - off2 !== r) r = guess - off2; // crossed a DST change
  return r;
}

export const startOfDay = (day: string, tz: string) => zonedToUtc(day, 0, 0, tz);

const toUtc = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
const fromUtc = (ms: number) => {
  const d = new Date(ms);
  return keyOf(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
};

export const addDays = (day: string, n: number) => fromUtc(toUtc(day) + n * 86400000);
export const diffDays = (a: string, b: string) => Math.round((toUtc(b) - toUtc(a)) / 86400000);
/** 0 = Monday … 6 = Sunday */
export const weekday = (day: string) => (new Date(toUtc(day)).getUTCDay() + 6) % 7;
export const startOfWeek = (day: string) => addDays(day, -weekday(day));
export const monthKey = (day: string) => day.slice(0, 7);
export const startOfMonth = (day: string) => `${day.slice(0, 7)}-01`;
export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return keyOf(first.getUTCFullYear(), first.getUTCMonth() + 1, Math.min(d, last));
}

/** Inclusive list of day keys. */
export function daysIn(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = toUtc(from), end = toUtc(to); t <= end; t += 86400000) out.push(fromUtc(t));
  return out;
}

/** Split an interval into per-local-day seconds; a session crossing midnight lands on both days. */
export function splitByDay(startMs: number, endMs: number, tz: string): { day: string; seconds: number }[] {
  const out: { day: string; seconds: number }[] = [];
  let cur = startMs;
  while (cur < endMs) {
    const day = dayKey(cur, tz);
    const next = startOfDay(addDays(day, 1), tz);
    const segEnd = Math.min(endMs, next > cur ? next : endMs);
    out.push({ day, seconds: (segEnd - cur) / 1000 });
    cur = segEnd;
  }
  return out;
}

/** Add an interval's seconds into a 24-slot local-hour histogram. */
export function addToHours(hist: number[], startMs: number, endMs: number, tz: string) {
  let cur = startMs;
  while (cur < endMs) {
    const p = tzParts(cur, tz);
    const intoHour = p.mi * 60000 + p.s * 1000 + (cur % 1000);
    const segEnd = Math.min(endMs, cur + (3600000 - intoHour));
    hist[p.h] += (segEnd - cur) / 1000;
    cur = segEnd;
  }
}

// ───────────────────────────── formatting ─────────────────────────────

/** Live stopwatch: 00:00:00 */
export function fmtClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

/** Historical totals: 3h 05m, 42m, 0m */
export function fmtDuration(seconds: number): string {
  const m = Math.floor(Math.max(0, seconds) / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${pad(m % 60)}m`;
}

export function fmtHours(seconds: number, digits = 1): string {
  return `${(seconds / 3600).toFixed(digits)}h`;
}

export function fmtTime(ms: number, tz: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(ms);
}

export function fmtDay(day: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" }): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...opts }).format(toUtc(day));
}

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** "HH:MM" in the workspace timezone, for <input type="time">. */
export function timeInputValue(ms: number, tz: string): string {
  const p = tzParts(ms, tz);
  return `${pad(p.h)}:${pad(p.mi)}`;
}

/** Parse "1:30", "1.5", "1h 30m", "90m", "45" (minutes) → seconds, or null. */
export function parseDuration(input: string): number | null {
  const s = input.trim().toLowerCase();
  if (!s) return null;
  let m = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(s);
  if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0);
  m = /^(?:(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?)?\s*(?:(\d+(?:\.\d+)?)\s*m(?:in(?:utes?|s)?)?)?$/.exec(s);
  if (m && (m[1] || m[2])) return Math.round(Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60);
  if (/^\d+\.\d+$/.test(s)) return Math.round(Number(s) * 3600); // 1.5 → hours
  if (/^\d+$/.test(s)) return Number(s) * 60; // bare integer → minutes
  return null;
}
