// Notification wording for session start/stop pushes. Pure, so it can be
// unit-tested and shared by the sender route.
import { fmtDuration } from "./time";

export type PushEvent = "start" | "stop";

export type PushMessageInput = {
  event: PushEvent;
  /** The recipient is the person whose session this is. */
  self: boolean;
  actorName: string | null;
  category: string | null;
  startedAt: string;
  endedAt: string | null;
  timezone: string | null;
};

export type PushMessage = { title: string; body: string };

function validZone(tz: string | null): string {
  if (!tz) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

/** "9:14 pm" in the given timezone. */
export function fmtPushTime(ms: number, tz: string | null): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: validZone(tz),
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(ms);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("hour")}:${get("minute")} ${get("dayPeriod").toLowerCase()}`;
}

export function pushMessage(input: PushMessageInput): PushMessage {
  const name = input.actorName?.trim().slice(0, 40) || "Your roommate";
  const who = input.self ? "You" : name;
  const category = input.category?.trim() || null;
  const start = Date.parse(input.startedAt);

  if (input.event === "start") {
    const at = Number.isFinite(start) ? `Started at ${fmtPushTime(start, input.timezone)}` : "Started just now";
    return { title: `${who} clocked in`, body: category ? `${at} · ${category}` : at };
  }

  const end = input.endedAt ? Date.parse(input.endedAt) : NaN;
  const seconds = Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, (end - start) / 1000) : null;
  const length = seconds === null ? null : seconds < 60 ? "Under a minute" : fmtDuration(seconds);
  let body: string;
  if (length && category) body = `${length} of ${category}`;
  else if (length) body = length;
  else body = category ? `Finished ${category}` : "Session ended";
  return { title: `${who} clocked out`, body };
}

// ───────────────────────────── webhook body ─────────────────────────────
// Shape posted by public.notify_session_push() (supabase/migrations/0003_push.sql).

export const MAX_PUSH_TARGETS = 50;

export type PushTarget = { endpoint: string; p256dh: string; auth: string; self: boolean };
export type PushRequest = {
  event: PushEvent;
  session: { user_id: string; category: string | null; started_at: string; ended_at: string | null };
  actorName: string | null;
  timezone: string | null;
  targets: PushTarget[];
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);
const optStr = (v: unknown, max: number): string | null | undefined =>
  v === null || v === undefined ? null : typeof v === "string" && v.length <= max ? v : undefined;

// Only the browsers' own push services: the sender never posts anywhere else,
// whatever a stored subscription claims its endpoint is.
const PUSH_HOSTS =
  /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;

function httpsUrl(v: unknown): string | null {
  const s = str(v, 1024);
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === "https:" && PUSH_HOSTS.test(u.hostname) ? s : null;
  } catch {
    return null;
  }
}

/** Defensive parse of the trigger's JSON. Returns null when the shape is wrong. */
export function parsePushRequest(raw: unknown): PushRequest | null {
  if (!isObj(raw)) return null;
  const event = raw.event;
  if (event !== "start" && event !== "stop") return null;
  const s = raw.session;
  if (!isObj(s)) return null;
  const user_id = str(s.user_id, 64);
  const started_at = str(s.started_at, 64);
  const ended_at = optStr(s.ended_at, 64);
  const category = optStr(s.category, 80);
  if (!user_id || !started_at || ended_at === undefined || category === undefined) return null;
  if (event === "stop" && !ended_at) return null;
  const actorName = optStr(raw.actor_name, 80);
  const timezone = optStr(raw.timezone, 64);
  if (actorName === undefined || timezone === undefined) return null;
  if (!Array.isArray(raw.targets)) return null;

  const targets: PushTarget[] = [];
  for (const t of raw.targets) {
    if (targets.length >= MAX_PUSH_TARGETS) break;
    if (!isObj(t)) continue;
    const endpoint = httpsUrl(t.endpoint);
    const p256dh = str(t.p256dh, 256);
    const auth = str(t.auth, 64);
    if (!endpoint || !p256dh || !auth || typeof t.self !== "boolean") continue;
    targets.push({ endpoint, p256dh, auth, self: t.self });
  }
  return { event, session: { user_id, category, started_at, ended_at }, actorName, timezone, targets };
}
