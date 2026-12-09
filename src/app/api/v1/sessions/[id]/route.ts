// PUT    /api/v1/sessions/{id} — create or edit one completed session. Idempotent:
//                                the client picks the id, so a retry is safe.
// DELETE /api/v1/sessions/{id} — delete it. Also idempotent.
import { bearer, fail, isUtc, isUuid, rpc } from "@/lib/akasa-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY = 4096;
type Ctx = { params: Promise<{ id: string }> };
const NO_TOKEN = () => fail(401, "unauthorized", "Send the device token as: Authorization: Bearer <token>");

export async function PUT(request: Request, { params }: Ctx) {
  const token = bearer(request);
  if (!token) return NO_TOKEN();
  const { id } = await params;
  if (!isUuid(id)) return fail(400, "invalid", "The session id must be a UUID.");

  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return fail(413, "invalid", "The body is too large.");
  let body: unknown;
  try {
    // Read at most MAX_BODY bytes, whatever the client claims or sends.
    const reader = request.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) {
        await reader.cancel();
        return fail(413, "invalid", "The body is too large.");
      }
      chunks.push(value);
    }
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return fail(400, "invalid", "The body must be JSON.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return fail(400, "invalid", "The body must be a JSON object.");
  const { started_at, ended_at, label } = body as Record<string, unknown>;
  if (!isUtc(started_at) || !isUtc(ended_at))
    return fail(422, "invalid", "started_at and ended_at must be UTC timestamps like 2026-12-09T14:05:00Z.");
  if (Date.parse(ended_at) <= Date.parse(started_at)) return fail(422, "invalid", "ended_at must be after started_at.");
  if (label !== undefined && label !== null && (typeof label !== "string" || label.trim().length > 40))
    return fail(422, "invalid", "label must be text of at most 40 characters.");

  return rpc(
    "akasa_put_session",
    { p_token: token, p_id: id.toLowerCase(), p_started_at: started_at, p_ended_at: ended_at, p_label: label ?? null },
    (data) => ((data as { status?: string } | null)?.status === "created" ? 201 : 200),
  );
}

export async function DELETE(request: Request, { params }: Ctx) {
  const token = bearer(request);
  if (!token) return NO_TOKEN();
  const { id } = await params;
  if (!isUuid(id)) return fail(400, "invalid", "The session id must be a UUID.");
  return rpc("akasa_delete_session", { p_token: token, p_id: id.toLowerCase() });
}
