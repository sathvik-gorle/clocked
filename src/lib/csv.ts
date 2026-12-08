import type { Daily } from "./analytics";
import { dayKey, keyOf, parseDuration, tzParts } from "./time";
import type { Snapshot } from "./types";

const cell = (v: string | number | null) => {
  let s = v === null ? "" : String(v);
  // Text that a spreadsheet would run as a formula is exported as plain text.
  // Leading whitespace is skipped by spreadsheets, and `;` or a tab can split the cell in some locales.
  if (typeof v === "string" && /^\s*[=+\-@]/.test(s)) s = "'" + s;
  return /[",;\t\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (rows: (string | number | null)[][]) => rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";

const pad = (n: number) => String(n).padStart(2, "0");
function localStamp(ms: number, tz: string) {
  const p = tzParts(ms, tz);
  return `${keyOf(p.y, p.m, p.d)} ${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}`;
}

/** One row per timestamped session. `onlyUser` limits the export to one person. */
export function sessionsCsv(snap: Snapshot, now: number, onlyUser?: string): string {
  const tz = snap.workspace.timezone;
  const name = new Map(snap.members.map((m) => [m.user_id, m.display_name]));
  const rows: (string | number | null)[][] = [
    ["person", "date", "start", "end", "minutes", "category", "note", "source", "timezone"],
  ];
  for (const s of snap.sessions) {
    if (onlyUser && s.user_id !== onlyUser) continue;
    const a = Date.parse(s.started_at);
    const b = s.ended_at ? Date.parse(s.ended_at) : now;
    rows.push([
      name.get(s.user_id) ?? s.user_id,
      dayKey(a, tz),
      localStamp(a, tz),
      s.ended_at ? localStamp(b, tz) : "",
      ((b - a) / 60000).toFixed(1),
      s.category,
      s.note,
      s.ended_at ? s.source : "running",
      tz,
    ]);
  }
  return toCsv(rows);
}

/** One row per person per day with any record, splitting timed from untimed minutes. */
export function dailyCsv(snap: Snapshot, daily: Daily, onlyUser?: string): string {
  const rows: (string | number | null)[][] = [["person", "date", "total_minutes", "timed_minutes", "untimed_minutes"]];
  for (const m of snap.members) {
    if (onlyUser && m.user_id !== onlyUser) continue;
    const days = [...(daily.get(m.user_id)?.entries() ?? [])].sort(([a], [b]) => a.localeCompare(b));
    for (const [day, c] of days)
      rows.push([m.display_name, day, Math.round(c.total / 60), Math.round(c.timed / 60), Math.round(c.untimed / 60)]);
  }
  return toCsv(rows);
}

export function download(filename: string, text: string, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ───────────────────────────── import ─────────────────────────────

function parseRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === "," || ch === "\t" || ch === ";") {
      row.push(cur);
      cur = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cur);
      cur = "";
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cur += ch;
  }
  row.push(cur);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

function parseDate(raw: string): string | null {
  const s = raw.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  let y: number, mo: number, d: number;
  if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(s))) {
    [mo, d, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (y < 100) y += 2000;
  } else return null;
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return keyOf(y, mo, d);
}

export type ImportResult = {
  rows: { day: string; seconds: number }[];
  errors: string[];
};

/**
 * Parse a CSV of daily totals. Needs a date column and one of: `hours`,
 * `minutes`, or a duration column (`total`/`duration`/`time`) such as 3:30,
 * 3.5 or "3h 30m". Without a header: column 1 is the date, column 2 hours.
 * Repeated dates are summed.
 */
export function parseDailyCsv(text: string, today: string): ImportResult {
  const rows = parseRows(text.replace(/^﻿/, ""));
  const errors: string[] = [];
  if (rows.length === 0) return { rows: [], errors: ["The file is empty."] };

  const header = rows[0].map((h) => h.trim().toLowerCase());
  const hasHeader = parseDate(rows[0][0] ?? "") === null;
  let dateCol = 0;
  let valueCol = 1;
  let unit: "hours" | "minutes" | "duration" = "hours";
  if (hasHeader) {
    dateCol = header.findIndex((h) => h === "date" || h === "day");
    const find = (names: string[]) => header.findIndex((h) => names.some((n) => h === n || h.startsWith(`${n}_`) || h.endsWith(`_${n}`)));
    const hoursCol = find(["hours", "hrs"]);
    const minutesCol = find(["minutes", "mins", "total_minutes"]);
    const durationCol = find(["total", "duration", "time"]);
    if (hoursCol >= 0) [valueCol, unit] = [hoursCol, "hours"];
    else if (minutesCol >= 0) [valueCol, unit] = [minutesCol, "minutes"];
    else if (durationCol >= 0) [valueCol, unit] = [durationCol, "duration"];
    else valueCol = -1;
    if (dateCol < 0 || valueCol < 0)
      return { rows: [], errors: ['Expected a "date" column and an "hours", "minutes" or "duration" column.'] };
  }

  const byDay = new Map<string, number>();
  rows.slice(hasHeader ? 1 : 0).forEach((r, i) => {
    const line = i + (hasHeader ? 2 : 1);
    const day = parseDate(r[dateCol] ?? "");
    const raw = (r[valueCol] ?? "").trim();
    if (!day) return errors.push(`Line ${line}: "${r[dateCol] ?? ""}" is not a date.`);
    if (day > today) return errors.push(`Line ${line}: ${day} is in the future.`);
    let seconds: number | null;
    if (unit === "duration") seconds = parseDuration(raw);
    else {
      const num = Number(raw);
      seconds = raw === "" || Number.isNaN(num) ? parseDuration(raw) : Math.round(num * (unit === "hours" ? 3600 : 60));
    }
    if (seconds === null || seconds < 0) return errors.push(`Line ${line}: "${raw}" is not a duration.`);
    byDay.set(day, (byDay.get(day) ?? 0) + seconds);
  });

  const out: ImportResult["rows"] = [];
  for (const [day, seconds] of [...byDay].sort(([a], [b]) => a.localeCompare(b))) {
    if (seconds > 86400) errors.push(`${day}: more than 24 hours.`);
    else out.push({ day, seconds });
  }
  return { rows: out, errors };
}
