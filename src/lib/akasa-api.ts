// Shared by the /api/v1 routes (the Akasa integration). Each route is a thin,
// on-demand proxy: it validates the request, then calls a token-authenticated
// database function with the public anon key. Ownership is derived from the
// device token inside the database (supabase/migrations/0004_akasa.sql).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// UTC only: 2026-12-09T14:05:00Z, with optional fractional seconds.
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;

export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
export const isUtc = (v: unknown): v is string => typeof v === "string" && UTC.test(v) && !Number.isNaN(Date.parse(v));

export const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
export const fail = (status: number, code: string, message: string) => json({ error: { code, message } }, status);

/** The device token from `Authorization: Bearer clk_…`, or null. */
export function bearer(request: Request): string | null {
  const m = /^Bearer\s+(\S{20,200})$/i.exec(request.headers.get("authorization") ?? "");
  return m ? m[1] : null;
}

const ERRORS: Record<string, [number, string, string]> = {
  AK401: [401, "unauthorized", "The token is missing, wrong or revoked."],
  AK404: [404, "not_found", "No such session."],
  AK409: [409, "conflict", "That session id belongs to a session this token cannot write."],
  AK410: [410, "deleted", "That session was deleted. Use a new id to record it again."],
  "23P01": [409, "overlap", "The session overlaps another session on this account."],
  "23514": [422, "invalid", "The session times are not valid."],
};

/** Calls a database function and turns its result or error into a Response. */
export async function rpc(fn: string, args: Record<string, unknown>, okStatus: (data: unknown) => number = () => 200) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return fail(503, "not_configured", "This deployment has no database.");
  const headers: Record<string, string> = { "content-type": "application/json", apikey: key };
  if (key.startsWith("eyJ")) headers.authorization = `Bearer ${key}`;
  let res: Response;
  try {
    res = await fetch(`${url.replace(/\/+$/, "")}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers,
      body: JSON.stringify(args),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return fail(503, "unavailable", "The database did not answer. Try again.");
  }
  const data: unknown = await res.json().catch(() => null);
  if (res.ok) return json(data, okStatus(data));
  const code = data && typeof data === "object" && "code" in data ? String((data as { code: unknown }).code) : "";
  const known = ERRORS[code];
  if (known) {
    const dbMessage = (data as { message?: unknown }).message;
    // For validation errors the database's own sentence is the useful one.
    return fail(known[0], known[1], code === "23514" && typeof dbMessage === "string" ? dbMessage : known[2]);
  }
  console.warn(`akasa api: ${fn} failed with status ${res.status} code ${code || "none"}`);
  return fail(502, "upstream", "The request could not be completed.");
}
