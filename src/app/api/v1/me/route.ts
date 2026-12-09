// GET /api/v1/me — checks a device token and says which account it writes to.
import { bearer, fail, rpc } from "@/lib/akasa-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const token = bearer(request);
  if (!token) return fail(401, "unauthorized", "Send the device token as: Authorization: Bearer <token>");
  return rpc("akasa_me", { p_token: token });
}
