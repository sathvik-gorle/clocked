// GET /api/v1/changes?cursor=<next_cursor>&limit=<1-500>
// Sessions of the token's account that were created, edited or deleted after
// the cursor, oldest first. Start with no cursor (or 0) for the full history.
import { bearer, fail, rpc } from "@/lib/akasa-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const token = bearer(request);
  if (!token) return fail(401, "unauthorized", "Send the device token as: Authorization: Bearer <token>");
  const q = new URL(request.url).searchParams;
  const cursor = q.get("cursor") ?? "0";
  const limit = q.get("limit") ?? "200";
  if (!/^\d{1,18}$/.test(cursor)) return fail(400, "invalid", "cursor must be the next_cursor from an earlier response.");
  if (!/^\d{1,4}$/.test(limit)) return fail(400, "invalid", "limit must be a number from 1 to 500.");
  // The cursor is passed as a string so large revisions never lose precision.
  return rpc("akasa_changes", { p_token: token, p_cursor: cursor, p_limit: Number(limit) });
}
