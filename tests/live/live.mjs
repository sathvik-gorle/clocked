// Live integration check against the real Supabase project. Creates two throwaway users,
// exercises every rule, and (with `cleanup`) deletes them again. Not part of `npm test`.
// usage: node tests/live/live.mjs setup|cleanup   (needs SUPABASE_SERVICE_KEY in the environment)
import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const env = Object.fromEntries(readFileSync(".env.local", "utf8").trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const URL_ = env.NEXT_PUBLIC_SUPABASE_URL, ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY, SERVICE = process.env.SUPABASE_SERVICE_KEY;
const STATE = process.env.LIVE_STATE ?? "/tmp/clocked-live.json";
const admin = createClient(URL_, SERVICE, { auth: { persistSession: false } });
const client = () => createClient(URL_, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
let fails = 0;
const ok = (c, what) => { console.log(c ? "  ok   " : "  FAIL ", what); if (!c) fails++; };

if (process.argv[2] === "cleanup") {
  if (existsSync(STATE)) {
    const s = JSON.parse(readFileSync(STATE, "utf8"));
    if (s.ws) await admin.from("workspaces").delete().eq("id", s.ws);
    for (const id of s.users) await admin.auth.admin.deleteUser(id);
    rmSync(STATE);
  }
  const { data } = await admin.auth.admin.listUsers();
  console.log("users left:", data.users.length);
  process.exit(0);
}

const mk = async (tag) => {
  const email = `clocked-live-${tag}-${randomBytes(4).toString("hex")}@example.com`, password = randomBytes(18).toString("base64url");
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const c = client();
  const s = await c.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  return { id: data.user.id, email, password, c, refresh: s.data.session.refresh_token };
};
const a = await mk("a"), b = await mk("b");
const state = { users: [a.id, b.id], a: { email: a.email, password: a.password, refresh: a.refresh }, b: { email: b.email, password: b.password } };
writeFileSync(STATE, JSON.stringify(state), { mode: 0o600 });

const now = await a.c.rpc("server_now");
ok(!now.error && typeof now.data === "string" && Math.abs(Date.parse(now.data) - Date.now()) < 60000, `server_now returns a timestamp string (${now.data})`);
const pre = await a.c.from("workspaces").select("*");
ok(!pre.error && pre.data.length === 0, "a new user sees no workspaces");

const ws = await a.c.rpc("create_workspace", { p_name: "Live test", p_display_name: "Ana", p_timezone: "America/New_York" });
ok(!ws.error, "create_workspace " + (ws.error?.message ?? ""));
const W = (await a.c.from("workspaces").select("*").single()).data;
state.ws = W.id; writeFileSync(STATE, JSON.stringify(state), { mode: 0o600 });
ok((await b.c.from("workspaces").select("*")).data.length === 0, "outsider cannot see the workspace");
ok(!!(await b.c.rpc("join_workspace", { p_code: "WRONGCODE000", p_display_name: "Ben" })).error, "wrong invite code is rejected");
const j = await b.c.rpc("join_workspace", { p_code: W.invite_code, p_display_name: "Ben" });
ok(!j.error, "join_workspace with the invite code " + (j.error?.message ?? ""));
const mem = await b.c.from("members").select("*").eq("workspace_id", W.id);
ok(mem.data?.length === 2, "both members visible to the roommate");
ok(mem.data?.find((m) => m.user_id === b.id)?.role === "member", "joiner is a plain member");
const esc = await b.c.from("members").update({ role: "admin" }).eq("user_id", b.id).select();
const role = (await b.c.from("members").select("role").eq("user_id", b.id).single()).data.role;
ok(role === "member", "member cannot make themselves admin");
const wsUpd = await b.c.from("workspaces").update({ name: "Hacked" }).eq("id", W.id).select();
ok(!wsUpd.data?.length, "member cannot change workspace settings");

// Realtime: B listens, A starts.
let events = 0;
const ch = b.c.channel("live").on("postgres_changes", { event: "*", schema: "public", table: "sessions" }, () => events++);
await new Promise((res, rej) => { ch.subscribe((st) => st === "SUBSCRIBED" ? res() : (st === "CHANNEL_ERROR" || st === "TIMED_OUT") && rej(new Error(st))); setTimeout(() => rej(new Error("subscribe timeout")), 15000); }).catch((e) => ok(false, "realtime subscribe: " + e.message));

const row = (r) => (Array.isArray(r.data) ? r.data[0] : r.data);
const s1 = await a.c.rpc("start_session", { p_workspace: W.id, p_category: "Coding" });
const s2 = await a.c.rpc("start_session", { p_workspace: W.id, p_category: null });
ok(!s1.error && !s2.error && !!row(s1)?.id && row(s1).id === row(s2).id, "start_session is idempotent (same row twice) " + (s1.error?.message ?? s2.error?.message ?? ""));
await new Promise((r) => setTimeout(r, 3000));
ok(events >= 1, `roommate got a realtime event when the timer started (${events})`);
ok((await b.c.from("sessions").select("*").is("ended_at", null)).data?.length === 1, "roommate can read the running session");
const steal = await b.c.from("sessions").update({ category: "x" }).eq("id", row(s1).id).select();
ok(!steal.data?.length, "roommate cannot edit my session");
const del = await b.c.from("sessions").delete().eq("id", row(s1).id).select();
ok(!del.data?.length, "roommate cannot delete my session");
const forge = await b.c.from("sessions").insert({ workspace_id: W.id, user_id: a.id, started_at: new Date(Date.now() - 7200e3).toISOString(), ended_at: new Date(Date.now() - 3600e3).toISOString(), source: "manual" }).select();
ok(!!forge.error, "roommate cannot insert a session as me");
const overlap = await a.c.from("sessions").insert({ workspace_id: W.id, user_id: a.id, started_at: new Date(Date.now() - 600e3).toISOString(), ended_at: new Date(Date.now() + 30e3).toISOString(), source: "manual" }).select();
ok(!!overlap.error, "overlapping manual session is rejected (" + (overlap.error?.code ?? "") + ")");
const manual = await a.c.from("sessions").insert({ workspace_id: W.id, user_id: a.id, started_at: new Date(Date.now() - 7200e3).toISOString(), ended_at: new Date(Date.now() - 3600e3).toISOString(), source: "manual", category: "Reading" }).select();
ok(!manual.error, "non-overlapping manual session is accepted " + (manual.error?.message ?? ""));
await new Promise((r) => setTimeout(r, 1500));
const st1 = await a.c.rpc("stop_session", {});
const st2 = await a.c.rpc("stop_session", {});
ok(!st1.error && row(st1)?.ended_at && !st2.error && !row(st2), "stop_session works and a second stop is harmless " + (st1.error?.message ?? st2.error?.message ?? ""));
ok((await a.c.from("sessions").select("*").is("ended_at", null)).data?.length === 0, "nothing left running");
const dt = await a.c.from("daily_totals").upsert({ workspace_id: W.id, user_id: a.id, day: "2026-12-01", seconds: 3600 }, { onConflict: "workspace_id,user_id,day" }).select();
ok(!dt.error, "daily total upsert " + (dt.error?.message ?? ""));
const anon = await client().from("sessions").select("*");
ok(!anon.data?.length, "signed-out client reads nothing");
// Leave the roommate focusing so the menu bar self-test has something to see.
const rb = await b.c.rpc("start_session", { p_workspace: W.id, p_category: "Study" });
ok(!rb.error && !!row(rb)?.id, "roommate starts a session");
await b.c.removeAllChannels();
console.log(fails ? `FAILED (${fails})` : "all live checks passed");
process.exit(fails ? 1 : 0);
