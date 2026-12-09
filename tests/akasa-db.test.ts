// Runs the Akasa migration (0004) in PGlite on top of 0001/0002: tokens,
// idempotent writes, the change feed, and isolation between accounts.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { beforeAll, describe, expect, it } from "vitest";

const A = "00000000-0000-0000-0000-00000000000a";
const B = "00000000-0000-0000-0000-00000000000b";
const TA = "clk_" + "a".repeat(64);
const TB = "clk_" + "b".repeat(64);
const sha = (t: string) => createHash("sha256").update(t).digest("hex");
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

let db: PGlite;
let ws: string;

async function as<T>(user: string | null, fn: () => Promise<T>): Promise<T> {
  await db.exec(`set role ${user ? "authenticated" : "anon"}; set request.jwt.claim.sub = '${user ?? ""}';`);
  try {
    return await fn();
  } finally {
    await db.exec(`reset role; set request.jwt.claim.sub = '';`);
  }
}
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;

type Item = { id: string; revision: number; deleted: boolean; started_at?: string; ended_at?: string; label?: string | null };
type Put = { status: string; session: Item };
type Feed = { changes: Item[]; next_cursor: string; has_more: boolean };

// The API functions are called the way the routes call them: as anon, with only a token.
const put = async (token: string, sid: string, start: string, end: string, label: string | null = null) =>
  (await as(null, () => q<{ r: Put }>(`select akasa_put_session($1,$2,$3,$4,$5) as r`, [token, sid, start, end, label])))[0].r;
const del = (token: string, sid: string) => as(null, () => q(`select akasa_delete_session($1,$2)`, [token, sid]));
const feed = async (token: string, cursor: number | string = 0, limit = 200) =>
  (await as(null, () => q<{ r: Feed }>(`select akasa_changes($1,$2,$3) as r`, [token, cursor, limit])))[0].r;
const code = (p: Promise<unknown>) => p.then(() => "ok", (e: { code?: string }) => e.code);

beforeAll(async () => {
  db = new PGlite({ extensions: { btree_gist } });
  await db.exec(`
    create role anon nologin; create role authenticated nologin;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated;
    grant usage on schema public to anon, authenticated;
    create schema extensions;
    grant usage on schema extensions to anon, authenticated;
    set search_path = public, extensions;
    insert into auth.users values ('${A}'), ('${B}');
  `);
  for (const f of ["0001_init.sql", "0002_rotate_invite_on_removal.sql"])
    await db.exec(readFileSync(join(__dirname, "../supabase/migrations", f), "utf8"));

  const [w] = await as(A, () => q<{ id: string; invite_code: string }>(`select * from create_workspace('Dorm', 'Sam', 'America/Chicago')`));
  ws = w.id;
  await as(B, () => q(`select * from join_workspace($1, 'Riya')`, [w.invite_code]));
  // A session from before the integration existed must survive the migration.
  await db.exec(`insert into sessions (id, workspace_id, user_id, started_at, ended_at, category)
    values ('${id(1)}', '${ws}', '${A}', '2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z', 'Study')`);

  await db.exec(readFileSync(join(__dirname, "../supabase/migrations/0004_akasa.sql"), "utf8"));

  await db.exec(readFileSync(join(__dirname, "../supabase/migrations/0005_akasa_me.sql"), "utf8"));
  await as(A, () => q(`select create_api_token($1, 'Akasa', $2)`, [ws, sha(TA)]));
  await as(B, () => q(`select create_api_token($1, 'Akasa', $2)`, [ws, sha(TB)]));
});

describe("akasa integration", () => {
  it("keeps sessions that existed before the migration and gives them a revision", async () => {
    const f = await feed(TA);
    expect(f.changes).toHaveLength(1);
    expect(f.changes[0]).toMatchObject({ id: id(1), deleted: false, label: "Study", started_at: "2026-12-01T10:00:00.000Z" });
    expect(f.changes[0].revision).toBeGreaterThan(0);
  });

  it("akasa_me names the account without leaking the global revision counter", async () => {
    const [{ r }] = await as(null, () => q<{ r: Record<string, unknown> }>(`select akasa_me($1) as r`, [TA]));
    expect(r).toMatchObject({ display_name: "Sam", token_name: "Akasa" });
    expect(r).not.toHaveProperty("latest_revision");
  });

  it("rejects a missing, wrong or revoked token", async () => {
    expect(await code(feed("clk_" + "c".repeat(64)))).toBe("AK401");
    expect(await code(feed(""))).toBe("AK401");
    const T = "clk_" + "d".repeat(64);
    const [{ tid }] = await as(A, () => q<{ tid: string }>(`select create_api_token($1, 'Temp', $2) as tid`, [ws, sha(T)]));
    expect((await feed(T)).changes.length).toBeGreaterThan(0);
    await as(B, () => q(`select revoke_api_token($1)`, [tid])); // someone else's revoke does nothing
    expect(await code(feed(T))).toBe("ok");
    await as(A, () => q(`select revoke_api_token($1)`, [tid]));
    expect(await code(feed(T))).toBe("AK401");
  });

  it("never exposes token hashes, and only lists your own tokens", async () => {
    expect(await code(as(A, () => q(`select token_hash from api_tokens`)))).toBe("42501");
    const mine = await as(A, () => q<{ user_id: string }>(`select user_id from api_tokens`));
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((r) => r.user_id === A)).toBe(true);
    expect(await code(as(A, () => q(`select * from session_deletions`)))).toBe("42501");
    // A signed-in user cannot mint a token for a workspace they are not in.
    expect(await code(as(A, () => q(`select create_api_token(gen_random_uuid(), 'x', $1)`, [sha("x".repeat(30))])))).toBe("42501");
  });

  it("creates a session the website can see, and a retry changes nothing", async () => {
    const first = await put(TA, id(2), "2026-12-02T10:00:00Z", "2026-12-02T10:45:00Z", "Deep work");
    expect(first.status).toBe("created");
    const retry = await put(TA, id(2), "2026-12-02T10:00:00Z", "2026-12-02T10:45:00Z", "Deep work");
    expect(retry.status).toBe("unchanged");
    expect(retry.session.revision).toBe(first.session.revision);
    // Same row the website reads, owned by the token's account.
    const rows = await as(B, () => q<{ user_id: string; workspace_id: string; category: string }>(`select * from sessions where id = $1`, [id(2)]));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ user_id: A, workspace_id: ws, category: "Deep work" });
  });

  it("reports edits and deletions in the feed, from either app, in revision order", async () => {
    const start = Number((await feed(TA)).next_cursor);
    const edited = await put(TA, id(2), "2026-12-02T10:00:00Z", "2026-12-02T11:00:00Z", null);
    expect(edited.status).toBe("updated");
    // An edit made on the website (plain RLS update) and a deletion made there.
    await as(A, () => q(`update sessions set category = 'Reading' where id = $1`, [id(1)]));
    await put(TA, id(3), "2026-12-03T10:00:00Z", "2026-12-03T10:30:00Z");
    await as(A, () => q(`delete from sessions where id = $1`, [id(3)]));

    const f = await feed(TA, start);
    expect(f.changes.map((c) => [c.id, c.deleted])).toEqual([
      [id(2), false],
      [id(1), false],
      [id(3), true],
    ]);
    expect(f.changes[0]).toMatchObject({ ended_at: "2026-12-02T11:00:00.000Z", label: null });
    expect(f.changes[1].label).toBe("Reading");
    const revs = f.changes.map((c) => c.revision);
    expect([...revs].sort((a, b) => a - b)).toEqual(revs);
    expect(f.next_cursor).toBe(String(revs[2]));
    expect((await feed(TA, f.next_cursor)).changes).toEqual([]);
  });

  it("pages with limit and has_more", async () => {
    const page = await feed(TA, 0, 1);
    expect(page.changes).toHaveLength(1);
    expect(page.has_more).toBe(true);
    const rest = await feed(TA, page.next_cursor);
    expect(rest.has_more).toBe(false);
    expect(rest.changes.some((c) => c.id === page.changes[0].id)).toBe(false);
  });

  it("deleting is idempotent and a deleted id cannot come back", async () => {
    await put(TA, id(4), "2026-12-04T10:00:00Z", "2026-12-04T10:30:00Z");
    await del(TA, id(4));
    expect(await code(del(TA, id(4)))).toBe("ok");
    expect(await code(put(TA, id(4), "2026-12-04T10:00:00Z", "2026-12-04T10:30:00Z"))).toBe("AK410");
    expect(await code(del(TA, id(99)))).toBe("AK404");
  });

  it("keeps two accounts apart", async () => {
    await put(TB, id(5), "2026-12-02T10:00:00Z", "2026-12-02T10:45:00Z", "Riya's");
    const a = await feed(TA);
    const b = await feed(TB);
    expect(b.changes.map((c) => c.id)).toEqual([id(5)]);
    expect(a.changes.some((c) => c.id === id(5))).toBe(false);
    // B's token cannot edit or delete A's session, and A's row is untouched.
    expect(await code(put(TB, id(2), "2026-12-05T10:00:00Z", "2026-12-05T10:30:00Z", "hijack"))).toBe("AK409");
    expect(await code(del(TB, id(2)))).toBe("AK404");
    const [row] = await q<{ user_id: string; category: string | null }>(`select user_id, category from sessions where id = $1`, [id(2)]);
    expect(row).toMatchObject({ user_id: A, category: null });
  });

  it("refuses overlaps, bad times and writes to a running session", async () => {
    expect(await code(put(TA, id(6), "2026-12-02T10:30:00Z", "2026-12-02T10:50:00Z"))).toBe("23P01");
    expect(await code(put(TA, id(6), "2026-12-06T10:30:00Z", "2026-12-06T10:00:00Z"))).toBe("23514");
    expect(await code(put(TA, id(6), "2999-01-01T10:00:00Z", "2999-01-01T11:00:00Z"))).toBe("23514");
    const [run] = await as(A, () => q<{ id: string }>(`select * from start_session($1, 'Study')`, [ws]));
    expect((await feed(TA)).changes.some((c) => c.id === run.id)).toBe(false);
    expect(await code(put(TA, run.id, "2026-12-06T10:00:00Z", "2026-12-06T10:30:00Z"))).toBe("AK409");
    await as(A, () => q(`select * from stop_session()`));
    expect((await feed(TA)).changes.some((c) => c.id === run.id)).toBe(true);
  });

  it("stops working when the member leaves the workspace", async () => {
    await db.exec(`delete from members where workspace_id = '${ws}' and user_id = '${B}'`);
    expect(await code(feed(TB))).toBe("AK401");
  });
});
