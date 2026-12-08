// Runs the push migration (0003) against PGlite on top of 0001/0002.
//
// PGlite has no pg_net, so this file strips the single
// `create extension if not exists pg_net ...` line from 0003 and instead
// provides a stand-in `net.http_post` with the same named parameters that
// records every call into a table. Everything else in 0003 runs unchanged.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

const A = "00000000-0000-0000-0000-00000000000a";
const B = "00000000-0000-0000-0000-00000000000b";
const C = "00000000-0000-0000-0000-00000000000c";

let db: PGlite;
let ws: string;
let other: string;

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

type Call = {
  url: string;
  headers: Record<string, string>;
  body: {
    event: string;
    actor_name: string;
    timezone: string;
    session: { id: string; user_id: string; category: string | null; started_at: string; ended_at: string | null };
    targets: { endpoint: string; p256dh: string; auth: string; self: boolean }[];
  };
};
const calls = () => q<Call>(`select url, headers, body from net_calls order by id`);
const endpoints = (c: Call) => c.body.targets.map((t) => `${t.endpoint}:${t.self}`).sort();

const save = (user: string, endpoint: string, others = true, self = true) =>
  as(user, () =>
    q(`select save_push_subscription($1, 'p256dh-key', 'auth-key', $2, $3)`, [endpoint, others, self]),
  );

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

    -- pg_net stand-in
    create schema net;
    create table public.net_calls (id serial primary key, url text, headers jsonb, body jsonb);
    create function net.http_post(
      url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
      headers jsonb default '{}'::jsonb, timeout_milliseconds integer default 5000
    ) returns bigint language plpgsql as $$
    declare v_id bigint;
    begin
      insert into public.net_calls (url, headers, body)
        values (http_post.url, http_post.headers, http_post.body) returning net_calls.id into v_id;
      return v_id;
    end $$;
  `);
  for (const f of ["0001_init.sql", "0002_rotate_invite_on_removal.sql"])
    await db.exec(readFileSync(join(__dirname, "../supabase/migrations", f), "utf8"));
  const push = readFileSync(join(__dirname, "../supabase/migrations/0003_push.sql"), "utf8");
  const stripped = push.replace(/^create extension if not exists pg_net.*$/m, "-- (pg_net stubbed in test)");
  expect(stripped).not.toBe(push);
  await db.exec(stripped);

  const [w] = await as(A, () => q<{ id: string; invite_code: string }>(`select * from create_workspace('Dorm', 'Sam', 'America/Chicago')`));
  ws = w.id;
  await as(B, () => q(`select * from join_workspace($1, 'Riya')`, [w.invite_code]));
  // C lives in a different workspace and must never hear about Dorm.
  const [w2] = await as(C, () => q<{ id: string }>(`select * from create_workspace('Elsewhere', 'Max')`));
  other = w2.id;
});

beforeEach(async () => {
  await db.exec(`delete from sessions; delete from push_subscriptions; delete from net_calls; delete from private.push_config;`);
  await db.exec(`insert into private.push_config (url, secret) values ('https://app.example/api/push', 's3cret')`);
});

describe("session push trigger", () => {
  it("posts one call on start with the right targets, self flags and payload", async () => {
    await save(A, "https://push.example/a1");
    await save(B, "https://push.example/b1");
    await save(C, "https://push.example/c1");
    await as(B, () => q(`select * from start_session($1, 'Study')`, [ws]));

    const all = await calls();
    expect(all).toHaveLength(1);
    const [c] = all;
    expect(c.url).toBe("https://app.example/api/push");
    expect(c.headers).toEqual({ "content-type": "application/json", "x-clocked-secret": "s3cret" });
    expect(c.body.event).toBe("start");
    expect(c.body.actor_name).toBe("Riya");
    expect(c.body.timezone).toBe("America/Chicago");
    expect(c.body.session.user_id).toBe(B);
    expect(c.body.session.category).toBe("Study");
    expect(c.body.session.ended_at).toBeNull();
    expect(endpoints(c)).toEqual(["https://push.example/a1:false", "https://push.example/b1:true"]);
    expect(c.body.targets[0]).toMatchObject({ p256dh: "p256dh-key", auth: "auth-key" });
  });

  it("posts on stop, and not again for later edits", async () => {
    await save(A, "https://push.example/a1");
    await as(B, () => q(`select * from start_session($1, null)`, [ws]));
    await as(B, () => q(`select * from stop_session()`));
    let all = await calls();
    expect(all.map((c) => c.body.event)).toEqual(["start", "stop"]);
    expect(all[1].body.session.ended_at).not.toBeNull();

    await as(B, () => q(`update sessions set note = 'edited'`));
    await as(B, () => q(`select * from stop_session()`)); // nothing running: no-op
    all = await calls();
    expect(all).toHaveLength(2);
  });

  it("stays quiet for manual sessions entered already ended", async () => {
    await save(A, "https://push.example/a1");
    await as(B, () =>
      q(
        `insert into sessions (workspace_id, user_id, started_at, ended_at, source)
         values ($1, $2, now() - interval '3 hours', now() - interval '2 hours', 'manual')`,
        [ws, B],
      ),
    );
    expect(await calls()).toHaveLength(0);
  });

  it("respects notify_self and notify_others", async () => {
    await save(A, "https://push.example/a-others-only", true, false);
    await save(A, "https://push.example/a-self-only", false, true);
    await save(B, "https://push.example/b-none", false, false);

    await as(A, () => q(`select * from start_session($1, null)`, [ws]));
    await as(B, () => q(`select * from start_session($1, null)`, [ws]));
    const [mine, theirs] = await calls();
    expect(endpoints(mine)).toEqual(["https://push.example/a-self-only:true"]);
    expect(endpoints(theirs)).toEqual(["https://push.example/a-others-only:false"]);
  });

  it("does not call out when nobody wants the push", async () => {
    await save(C, "https://push.example/c1");
    await as(B, () => q(`select * from start_session($1, null)`, [ws]));
    expect(await calls()).toHaveLength(0);
  });

  it("does nothing without a config row", async () => {
    await db.exec(`delete from private.push_config`);
    await save(A, "https://push.example/a1");
    await as(B, () => q(`select * from start_session($1, null)`, [ws]));
    expect(await calls()).toHaveLength(0);
  });

  it("never blocks the timer when the push call fails", async () => {
    await save(A, "https://push.example/a1");
    await db.exec(`alter function net.http_post rename to http_post_ok`);
    try {
      const rows = await as(B, () => q(`select * from start_session($1, null)`, [ws]));
      expect(rows).toHaveLength(1);
      expect(await as(B, () => q(`select * from stop_session()`))).toHaveLength(1);
    } finally {
      await db.exec(`alter function net.http_post_ok rename to http_post`);
    }
  });
});

describe("push subscription access", () => {
  it("keeps subscriptions private to their owner", async () => {
    await save(A, "https://push.example/a1");
    expect(await as(B, () => q(`select * from push_subscriptions`))).toEqual([]);
    expect(await as(A, () => q(`select endpoint from push_subscriptions`))).toEqual([{ endpoint: "https://push.example/a1" }]);
    await as(B, () => q(`delete from push_subscriptions`));
    await as(B, () => q(`update push_subscriptions set notify_self = false`));
    expect(await q(`select notify_self from push_subscriptions`)).toEqual([{ notify_self: true }]);
    await expect(as(null, () => q(`select * from push_subscriptions`))).rejects.toThrow(/permission denied/);
    await expect(as(B, () => q(`select * from private.push_config`))).rejects.toThrow(/permission denied/);
  });

  it("blocks inserting a subscription for someone else", async () => {
    await expect(
      as(B, () =>
        q(`insert into push_subscriptions (user_id, endpoint, p256dh, auth) values ($1, 'https://x.example/1', 'k', 'a')`, [A]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("reassigns an endpoint to whoever saved it last and updates prefs", async () => {
    await save(A, "https://push.example/shared");
    await save(B, "https://push.example/shared", false, true);
    const rows = await q<{ user_id: string; notify_others: boolean }>(`select user_id, notify_others from push_subscriptions`);
    expect(rows).toEqual([{ user_id: B, notify_others: false }]);
  });

  it("validates endpoints and requires sign-in", async () => {
    await expect(save(A, "http://push.example/plain")).rejects.toThrow(/not valid/);
    await expect(save(A, `https://push.example/${"x".repeat(1100)}`)).rejects.toThrow(/not valid/);
    await expect(
      as(null, () => q(`select save_push_subscription('https://push.example/z', 'k', 'a', true, true)`)),
    ).rejects.toThrow(/permission denied/);
  });

  it("deletes only your own row", async () => {
    await save(A, "https://push.example/a1");
    await as(B, () => q(`select delete_push_subscription('https://push.example/a1')`));
    expect(await q(`select 1 from push_subscriptions`)).toHaveLength(1);
    await as(A, () => q(`select delete_push_subscription('https://push.example/a1')`));
    expect(await q(`select 1 from push_subscriptions`)).toHaveLength(0);
  });

  it("prunes only with the right secret", async () => {
    await save(A, "https://push.example/a1");
    await save(B, "https://push.example/b1");
    await expect(
      as(null, () => q(`select prune_push_subscriptions('wrong', array['https://push.example/a1'])`)),
    ).rejects.toThrow(/Not allowed/);
    expect(await q(`select 1 from push_subscriptions`)).toHaveLength(2);
    const [r] = await as(null, () =>
      q<{ n: number }>(`select prune_push_subscriptions('s3cret', array['https://push.example/a1']) n`),
    );
    expect(r.n).toBe(1);
    expect(await q(`select endpoint from push_subscriptions`)).toEqual([{ endpoint: "https://push.example/b1" }]);

    await db.exec(`delete from private.push_config`);
    await expect(
      as(null, () => q(`select prune_push_subscriptions('s3cret', array['https://push.example/b1'])`)),
    ).rejects.toThrow(/Not allowed/);
  });

  it("does not leak another workspace's sessions to C", async () => {
    await save(C, "https://push.example/c1");
    await as(C, () => q(`select * from start_session($1, null)`, [other]));
    const [c] = await calls();
    expect(endpoints(c)).toEqual(["https://push.example/c1:true"]);
    expect(c.body.actor_name).toBe("Max");
  });
});
