// Web Push sender. Called by the database (pg_net, from the
// notify_session_push trigger in supabase/migrations/0003_push.sql) whenever a
// session starts or stops. Authenticated by a shared secret header; signs the
// pushes with the VAPID private key, which only this server knows.
import { createHash, timingSafeEqual } from "node:crypto";
import { sendNotification, WebPushError } from "web-push";
import { parsePushRequest, pushMessage } from "../../../lib/push-message"; // relative so the route is importable from tests

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 64 * 1024;
const TTL_SECONDS = 60 * 60;

function sameSecret(given: string | null, expected: string): boolean {
  if (!given) return false;
  // Hash both so the comparison is constant-time regardless of length.
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

async function prune(secret: string, endpoints: string[]): Promise<boolean> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key || endpoints.length === 0) return false;
  const headers: Record<string, string> = { "content-type": "application/json", apikey: key };
  // Legacy anon keys are JWTs and go in Authorization too; new publishable keys only in apikey.
  if (key.startsWith("eyJ")) headers.authorization = `Bearer ${key}`;
  try {
    const res = await fetch(`${url.replace(/\/+$/, "")}/rest/v1/rpc/prune_push_subscriptions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ p_secret: secret, p_endpoints: endpoints }),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) console.warn(`push: prune failed with status ${res.status}`);
    return res.ok;
  } catch {
    console.warn("push: prune request failed");
    return false;
  }
}

export async function POST(request: Request) {
  const secret = process.env.PUSH_WEBHOOK_SECRET;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || "https://clocked-navy.vercel.app";
  if (!secret || !publicKey || !privateKey) return json({ error: "Push is not configured" }, 503);

  if (!sameSecret(request.headers.get("x-clocked-secret"), secret)) return json({ error: "Unauthorized" }, 401);

  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return json({ error: "Too large" }, 413);
  let raw: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return json({ error: "Too large" }, 413);
    raw = JSON.parse(text);
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const req = parsePushRequest(raw);
  if (!req) return json({ error: "Invalid body" }, 400);

  const vapidDetails = { subject, publicKey, privateKey };
  const tag = `clocked-session-${req.session.user_id}`;
  const gone: string[] = [];
  let sent = 0;
  let failed = 0;

  await Promise.all(
    req.targets.map(async (t) => {
      const { title, body } = pushMessage({
        event: req.event,
        self: t.self,
        actorName: req.actorName,
        category: req.session.category,
        startedAt: req.session.started_at,
        endedAt: req.session.ended_at,
        timezone: req.timezone,
      });
      try {
        await sendNotification(
          { endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } },
          JSON.stringify({ title, body, tag, url: "/" }),
          { vapidDetails, TTL: TTL_SECONDS, urgency: "high", timeout: 10000 },
        );
        sent++;
      } catch (e) {
        failed++;
        const status = e instanceof WebPushError ? e.statusCode : undefined;
        if (status === 404 || status === 410) {
          gone.push(t.endpoint);
        } else {
          // Host only: the full endpoint is a capability URL.
          let host = "unknown";
          try {
            host = new URL(t.endpoint).host;
          } catch {}
          console.warn(`push: send to ${host} failed${status ? ` with status ${status}` : ""}`);
        }
      }
    }),
  );

  const pruned = gone.length > 0 ? await prune(secret, gone) : false;
  return json({ sent, failed, gone: gone.length, pruned });
}
