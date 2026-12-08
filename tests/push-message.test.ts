import { describe, expect, it } from "vitest";
import { fmtPushTime, MAX_PUSH_TARGETS, parsePushRequest, pushMessage } from "../src/lib/push-message";

// 2026-03-02 03:14 UTC = 9:14 pm on Mar 1 in Chicago (CST, UTC-6).
const START = "2026-03-02T03:14:05.123+00:00";
const base = { actorName: "Riya", category: "Study", startedAt: START, endedAt: null, timezone: "America/Chicago" };

describe("pushMessage", () => {
  it("words a roommate's start with time in the workspace timezone", () => {
    expect(pushMessage({ ...base, event: "start", self: false })).toEqual({
      title: "Riya clocked in",
      body: "Started at 9:14 pm · Study",
    });
  });

  it("says You for your own sessions", () => {
    expect(pushMessage({ ...base, event: "start", self: true }).title).toBe("You clocked in");
    expect(pushMessage({ ...base, event: "stop", self: true, endedAt: "2026-03-02T04:26:06Z" }).title).toBe("You clocked out");
  });

  it("drops the category when there is none", () => {
    expect(pushMessage({ ...base, category: null, event: "start", self: false }).body).toBe("Started at 9:14 pm");
  });

  it("words a stop with the duration", () => {
    const stop = (endedAt: string, category: string | null = "Study") =>
      pushMessage({ ...base, category, event: "stop", self: false, endedAt });
    expect(stop("2026-03-02T04:26:06Z")).toEqual({ title: "Riya clocked out", body: "1h 12m of Study" });
    expect(stop("2026-03-02T03:56:30Z").body).toBe("42m of Study");
    expect(stop("2026-03-02T03:56:30Z", null).body).toBe("42m");
    expect(stop("2026-03-02T03:14:40Z").body).toBe("Under a minute of Study");
  });

  it("uses morning times and other zones correctly", () => {
    expect(fmtPushTime(Date.parse("2026-07-01T13:05:00Z"), "America/New_York")).toBe("9:05 am");
    expect(fmtPushTime(Date.parse("2026-07-01T12:00:00Z"), "Asia/Kolkata")).toBe("5:30 pm");
    expect(fmtPushTime(Date.parse("2026-07-01T00:00:00Z"), "Not/AZone")).toBe("12:00 am"); // falls back to UTC
  });

  it("falls back gracefully on a missing name", () => {
    expect(pushMessage({ ...base, actorName: null, event: "start", self: false }).title).toBe("Your roommate clocked in");
  });
});

describe("parsePushRequest", () => {
  const target = (n: number, extra: object = {}) => ({
    endpoint: `https://web.push.apple.com/${n}`,
    p256dh: "k",
    auth: "a",
    self: false,
    ...extra,
  });
  const body = (extra: object = {}) => ({
    event: "start",
    session: { id: "s", user_id: "u", category: null, started_at: START, ended_at: null },
    actor_name: "Riya",
    timezone: "America/Chicago",
    targets: [target(1)],
    ...extra,
  });

  it("accepts the trigger's shape", () => {
    const r = parsePushRequest(body());
    expect(r?.event).toBe("start");
    expect(r?.targets).toEqual([target(1)]);
  });

  it("rejects malformed bodies", () => {
    expect(parsePushRequest(null)).toBeNull();
    expect(parsePushRequest(body({ event: "pause" }))).toBeNull();
    expect(parsePushRequest(body({ session: "nope" }))).toBeNull();
    expect(parsePushRequest(body({ targets: "nope" }))).toBeNull();
    expect(parsePushRequest(body({ event: "stop" }))).toBeNull(); // stop without ended_at
  });

  it("drops non-https or incomplete targets and caps the count", () => {
    const r = parsePushRequest(
      body({
        targets: [
          target(1, { endpoint: "http://web.push.apple.com/insecure" }),
          target(2, { endpoint: "javascript:alert(1)" }),
          target(3, { auth: "" }),
          target(4, { self: "yes" }),
          ...Array.from({ length: 80 }, (_, i) => target(100 + i)),
        ],
      }),
    );
    expect(r?.targets).toHaveLength(MAX_PUSH_TARGETS);
    expect(r?.targets.every((t) => t.endpoint.startsWith("https://"))).toBe(true);
  });
});
