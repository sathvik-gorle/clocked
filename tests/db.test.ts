// Runs the real migration against in-process Postgres (PGlite) with a minimal
// stand-in for Supabase's auth schema, then exercises constraints, RPCs and RLS.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { beforeAll, describe, expect, it } from "vitest";

const A = "00000000-0000-0000-0000-00000000000a";
const B = "00000000-0000-0000-0000-00000000000b";
const C = "00000000-0000-0000-0000-00000000000c";

let db: PGlite;
let ws: string;
let code: string;

async function as<T>(user: string | null, fn: () => Promise<T>): Promise<T> {
  await db.exec(`set role ${user ? "authenticated" : "anon"}; set request.jwt.claim.sub = '${user ?? ""}';`);
  try {
    return await fn();
  } finally {
    await db.exec(`reset role; set request.jwt.claim.sub = '';`);
  }
}
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await db.query<T>(sql, params)).rows;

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
    insert into auth.users values ('${A}'), ('${B}'), ('${C}');
  `);
  for (const f of ["0001_init.sql", "0002_rotate_invite_on_removal.sql"])
    await db.exec(readFileSync(join(__dirname, "../supabase/migrations", f), "utf8"));
});

describe("workspace + invite flow", () => {
  it("creates a workspace and makes the creator admin", async () => {
    const [w] = await as(A, () =>
      q<{ id: string; invite_code: string; timezone: string }>(
        `select * from create_workspace('Dorm 4B', 'Sam', 'America/New_York')`,
      ),
    );
    ws = w.id;
    code = w.invite_code;
    expect(w.timezone).toBe("America/New_York");
    expect(code).toMatch(/^[0-9A-F]{12}$/);
    const members = await as(A, () => q(`select role, color from members`));
    expect(members).toEqual([{ role: "admin", color: "#A3E635" }]);
  });

  it("hides the workspace from non-members and anonymous users", async () => {
    expect(await as(B, () => q(`select * from workspaces`))).toEqual([]);
    expect(await as(B, () => q(`select * from members`))).toEqual([]);
    await expect(as(null, () => q(`select * from workspaces`))).rejects.toThrow(/permission denied/);
  });

  it("rejects a wrong code and accepts the right one, idempotently", async () => {
    await expect(as(B, () => q(`select * from join_workspace('NOPE', 'Riya')`))).rejects.toThrow(/not valid/);
    // Codes are forgiving about case and separators.
    const pretty = `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`.toLowerCase();
    await as(B, () => q(`select * from join_workspace($1, 'Riya')`, [pretty]));
    await as(B, () => q(`select * from join_workspace($1, 'Riya')`, [code]));
    const members = await as(B, () => q(`select display_name, role, color from members order by joined_at`));
    expect(members).toEqual([
      { display_name: "Sam", role: "admin", color: "#A3E635" },
      { display_name: "Riya", role: "member", color: "#818CF8" },
    ]);
  });

  it("only lets admins rotate the code or edit workspace settings", async () => {
    await expect(as(B, () => q(`select rotate_invite_code($1)`, [ws]))).rejects.toThrow(/admin/);
    await as(B, () => q(`update workspaces set name = 'hijacked'`));
    expect((await q<{ name: string }>(`select name from workspaces`))[0].name).toBe("Dorm 4B");
    await as(A, () => q(`update workspaces set shared_weekly_goal_minutes = 2400`));
    expect(
      (await q<{ g: number }>(`select shared_weekly_goal_minutes g from workspaces`))[0].g,
    ).toBe(2400);
    await expect(as(A, () => q(`update workspaces set invite_code = 'X'`))).rejects.toThrow(/permission denied/);
  });

  it("lets members edit their own profile but never their role or someone else's row", async () => {
    await as(B, () => q(`update members set daily_goal_minutes = 300 where user_id = $1`, [B]));
    await expect(as(B, () => q(`update members set role = 'admin' where user_id = $1`, [B]))).rejects.toThrow(
      /permission denied/,
    );
    await as(B, () => q(`update members set display_name = 'pwned' where user_id = $1`, [A]));
    const rows = await q<{ display_name: string; daily_goal_minutes: number }>(
      `select display_name, daily_goal_minutes from members order by joined_at`,
    );
    expect(rows).toEqual([
      { display_name: "Sam", daily_goal_minutes: 240 },
      { display_name: "Riya", daily_goal_minutes: 300 },
    ]);
  });
});

describe("stopwatch", () => {
  it("start is idempotent and stop is idempotent", async () => {
    const [s1] = await as(A, () => q<{ id: string }>(`select * from start_session($1, 'Deep work')`, [ws]));
    const [s2] = await as(A, () => q<{ id: string }>(`select * from start_session($1, null)`, [ws]));
    expect(s2.id).toBe(s1.id);
    expect((await q(`select 1 from sessions where user_id = $1`, [A])).length).toBe(1);

    const [stopped] = await as(A, () => q<{ id: string; ended_at: Date }>(`select * from stop_session()`));
    expect(stopped.id).toBe(s1.id);
    expect(stopped.ended_at).toBeTruthy();
    expect(await as(A, () => q(`select * from stop_session()`))).toEqual([]);
  });

  it("refuses a second running session inserted directly", async () => {
    await db.exec(`delete from sessions`);
    await as(A, () => q(`select * from start_session($1, null)`, [ws]));
    await expect(
      as(A, () =>
        q(`insert into sessions (workspace_id, user_id, started_at) values ($1, $2, now())`, [ws, A]),
      ),
    ).rejects.toThrow(/sessions_no_overlap/);
    await as(A, () => q(`select * from stop_session()`));
  });

  it("refuses overlapping manual sessions but allows adjacent ones", async () => {
    await db.exec(`delete from sessions`);
    const ins = (from: string, to: string) =>
      as(A, () =>
        q(
          `insert into sessions (workspace_id, user_id, started_at, ended_at, source)
           values ($1, $2, $3, $4, 'manual')`,
          [ws, A, from, to],
        ),
      );
    await ins("2026-03-01T14:00:00Z", "2026-03-01T15:00:00Z");
    await ins("2026-03-01T15:00:00Z", "2026-03-01T16:00:00Z"); // touching is fine
    await expect(ins("2026-03-01T14:30:00Z", "2026-03-01T14:45:00Z")).rejects.toThrow(/sessions_no_overlap/);
    await expect(ins("2026-03-01T13:00:00Z", "2026-03-01T17:00:00Z")).rejects.toThrow(/sessions_no_overlap/);
    await expect(ins("2026-03-01T18:00:00Z", "2026-03-01T17:00:00Z")).rejects.toThrow(/positive_duration/);
    await expect(ins("2999-01-01T00:00:00Z", "2999-01-01T01:00:00Z")).rejects.toThrow(/future/);
  });

  it("clamps a back-dated stop between the start and now", async () => {
    await db.exec(`delete from sessions`);
    await db.query(
      `insert into sessions (workspace_id, user_id, started_at) values ($1, $2, now() - interval '5 hours')`,
      [ws, A],
    );
    const [s] = await as(A, () =>
      q<{ secs: number }>(
        `select extract(epoch from ended_at - started_at)::int secs
         from stop_session(now() - interval '3 hours')`,
      ),
    );
    expect(s.secs).toBe(2 * 3600);

    await db.exec(`delete from sessions`);
    await db.query(
      `insert into sessions (workspace_id, user_id, started_at) values ($1, $2, now() - interval '1 hour')`,
      [ws, A],
    );
    const [early] = await as(A, () =>
      q<{ secs: number }>(
        `select extract(epoch from ended_at - started_at)::int secs
         from stop_session(now() - interval '9 hours')`,
      ),
    );
    expect(early.secs).toBe(1); // never before the start
  });
});

describe("row level security on sessions", () => {
  it("lets the roommate read but not modify", async () => {
    await db.exec(`delete from sessions`);
    await as(A, () => q(`select * from start_session($1, null)`, [ws]));
    expect((await as(B, () => q(`select * from sessions`))).length).toBe(1);

    await as(B, () => q(`update sessions set note = 'tampered'`));
    await as(B, () => q(`delete from sessions`));
    const rows = await q<{ note: string | null }>(`select note from sessions`);
    expect(rows).toEqual([{ note: null }]);
  });

  it("blocks writing sessions as someone else", async () => {
    await expect(
      as(B, () =>
        q(
          `insert into sessions (workspace_id, user_id, started_at, ended_at, source)
           values ($1, $2, now() - interval '2 days', now() - interval '47 hours', 'manual')`,
          [ws, A],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("gives outsiders nothing, and no way in", async () => {
    expect(await as(C, () => q(`select * from sessions`))).toEqual([]);
    expect(await as(C, () => q(`select * from daily_totals`))).toEqual([]);
    await expect(as(C, () => q(`select * from start_session($1, null)`, [ws]))).rejects.toThrow(
      /row-level security/,
    );
    await expect(as(null, () => q(`select * from sessions`))).rejects.toThrow(/permission denied/);
    await expect(as(null, () => q(`select * from start_session($1, null)`, [ws]))).rejects.toThrow(
      /permission denied/,
    );
  });

  it("keeps daily totals unique per day and owner-writable only", async () => {
    await as(B, () =>
      q(`insert into daily_totals (workspace_id, user_id, day, seconds) values ($1, $2, '2026-02-01', 7200)`, [
        ws,
        B,
      ]),
    );
    await expect(
      as(B, () =>
        q(`insert into daily_totals (workspace_id, user_id, day, seconds) values ($1, $2, '2026-02-01', 60)`, [
          ws,
          B,
        ]),
      ),
    ).rejects.toThrow(/unique/);
    await as(A, () => q(`update daily_totals set seconds = 1`));
    expect((await q<{ seconds: number }>(`select seconds from daily_totals`))[0].seconds).toBe(7200);
  });

  it("lets an admin remove a member, cascading their data; admins cannot be removed by members", async () => {
    await as(B, () => q(`delete from members where user_id = $1`, [A]));
    expect((await q(`select 1 from members`)).length).toBe(2);
    const before = (await q(`select invite_code from workspaces`))[0].invite_code;
    await as(A, () => q(`delete from members where user_id = $1`, [B]));
    expect((await q(`select 1 from members`)).length).toBe(1);
    // The code the removed member joined with no longer works.
    expect((await q(`select invite_code from workspaces`))[0].invite_code).not.toBe(before);
    expect((await q(`select 1 from daily_totals`)).length).toBe(0);
  });
});
