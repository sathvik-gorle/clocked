// The /api/push sender, with web-push and fetch mocked: no network.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sent: { endpoint: string; payload: unknown; options: Record<string, unknown> }[] = [];

vi.mock("web-push", () => {
  class WebPushError extends Error {
    constructor(
      message: string,
      public statusCode: number,
    ) {
      super(message);
    }
  }
  return {
    WebPushError,
    sendNotification: vi.fn(async (sub: { endpoint: string }, payload: string, options: Record<string, unknown>) => {
      if (sub.endpoint.includes("gone")) throw new WebPushError("Gone", 410);
      if (sub.endpoint.includes("flaky")) throw new WebPushError("Server error", 500);
      sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload), options });
      return { statusCode: 201, body: "", headers: {} };
    }),
  };
});

const { POST } = await import("../src/app/api/push/route");

const SECRET = "test-webhook-secret";
const body = {
  event: "stop",
  session: {
    id: "s1",
    user_id: "u-riya",
    category: "Study",
    started_at: "2026-03-02T03:14:05+00:00",
    ended_at: "2026-03-02T04:26:06+00:00",
  },
  actor_name: "Riya",
  timezone: "America/Chicago",
  targets: [
    { endpoint: "https://web.push.apple.com/mate", p256dh: "k", auth: "a", self: false },
    { endpoint: "https://web.push.apple.com/own", p256dh: "k", auth: "a", self: true },
    { endpoint: "https://web.push.apple.com/gone", p256dh: "k", auth: "a", self: false },
    { endpoint: "https://web.push.apple.com/flaky", p256dh: "k", auth: "a", self: false },
  ],
};
const call = (secret: string | null, payload: unknown = body) =>
  POST(
    new Request("http://localhost/api/push", {
      method: "POST",
      headers: { "content-type": "application/json", ...(secret ? { "x-clocked-secret": secret } : {}) },
      body: typeof payload === "string" ? payload : JSON.stringify(payload),
    }),
  );

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response("1", { status: 200 }));

beforeEach(() => {
  sent.length = 0;
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubEnv("PUSH_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "pub");
  vi.stubEnv("VAPID_PRIVATE_KEY", "priv");
  vi.stubEnv("VAPID_SUBJECT", "");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://proj.supabase.example");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "sb_publishable_test");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /api/push", () => {
  it("is unavailable until configured", async () => {
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    expect((await call(SECRET)).status).toBe(503);
  });

  it("rejects a missing or wrong secret", async () => {
    expect((await call(null)).status).toBe(401);
    expect((await call("nope")).status).toBe(401);
    expect(sent).toHaveLength(0);
  });

  it("rejects malformed bodies", async () => {
    expect((await call(SECRET, "{not json")).status).toBe(400);
    expect((await call(SECRET, { ...body, event: "explode" })).status).toBe(400);
  });

  it("sends per-target wording and prunes gone endpoints", async () => {
    const res = await call(SECRET);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: 2, failed: 2, gone: 1, pruned: true });

    const byEndpoint = Object.fromEntries(sent.map((s) => [s.endpoint, s]));
    expect(byEndpoint["https://web.push.apple.com/mate"].payload).toEqual({
      title: "Riya clocked out",
      body: "1h 12m of Study",
      tag: "clocked-session-u-riya",
      url: "/",
    });
    expect((byEndpoint["https://web.push.apple.com/own"].payload as { title: string }).title).toBe("You clocked out");
    expect(byEndpoint["https://web.push.apple.com/own"].options).toMatchObject({
      TTL: 3600,
      urgency: "high",
      vapidDetails: { subject: "https://clocked-navy.vercel.app", publicKey: "pub", privateKey: "priv" },
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://proj.supabase.example/rest/v1/rpc/prune_push_subscriptions");
    expect(JSON.parse(init.body as string)).toEqual({ p_secret: SECRET, p_endpoints: ["https://web.push.apple.com/gone"] });
    expect((init.headers as Record<string, string>).authorization).toBeUndefined();
  });
});
