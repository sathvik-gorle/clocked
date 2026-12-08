-- clocked. — lock-screen push notifications (Web Push)
--
-- How it fits together
--   * Each device that turns notifications on stores its Web Push
--     subscription in public.push_subscriptions (one row per endpoint).
--   * When a session starts (a running row is inserted) or stops (ended_at
--     goes from null to a value), a trigger posts the event plus the matching
--     subscriptions to the app's /api/push route through pg_net. The route
--     signs and sends the pushes with the VAPID private key, which never
--     touches the database.
--   * Where to post, and the shared secret, live in private.push_config. That
--     row is filled by hand after deploying (see README → Notifications); it
--     is deliberately not in this file. Without it the trigger does nothing.
--   * A failure anywhere in here is swallowed: notifications can never stop
--     anyone from starting or stopping a timer.

create extension if not exists pg_net with schema extensions;

-- ───────────────────────────── subscriptions ─────────────────────────────

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint text not null unique
    check (endpoint like 'https://%' and char_length(endpoint) <= 1024),
  p256dh text not null check (char_length(p256dh) between 1 and 256),
  auth text not null check (char_length(auth) between 1 and 64),
  notify_others boolean not null default true,
  notify_self boolean not null default true,
  created_at timestamptz default now()
);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;
grant select, insert, delete on public.push_subscriptions to authenticated;
grant update (p256dh, auth, notify_others, notify_self) on public.push_subscriptions to authenticated;

create policy push_subscriptions_select on public.push_subscriptions for select to authenticated
  using (user_id = auth.uid());
create policy push_subscriptions_insert on public.push_subscriptions for insert to authenticated
  with check (user_id = auth.uid());
create policy push_subscriptions_update on public.push_subscriptions for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy push_subscriptions_delete on public.push_subscriptions for delete to authenticated
  using (user_id = auth.uid());

-- An endpoint identifies a browser on a device, and that device can sign into
-- a different account. Saving therefore upserts on the endpoint and hands the
-- row to whoever saved it last.
create function public.save_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_notify_others boolean default true,
  p_notify_self boolean default true
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  if p_endpoint is null or p_endpoint not like 'https://%' or char_length(p_endpoint) > 1024 then
    raise exception 'That push endpoint is not valid' using errcode = 'check_violation';
  end if;
  if coalesce(char_length(p_p256dh), 0) not between 1 and 256
     or coalesce(char_length(p_auth), 0) not between 1 and 64 then
    raise exception 'That push subscription is not valid' using errcode = 'check_violation';
  end if;

  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, notify_others, notify_self)
    values (auth.uid(), p_endpoint, p_p256dh, p_auth,
            coalesce(p_notify_others, true), coalesce(p_notify_self, true))
  on conflict (endpoint) do update
    set user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        notify_others = excluded.notify_others,
        notify_self = excluded.notify_self;

  -- Keep at most 10 devices per person; stale ones are normally pruned by the
  -- sender when the push service reports them gone.
  delete from public.push_subscriptions
    where user_id = auth.uid()
      and id not in (
        select id from public.push_subscriptions
        where user_id = auth.uid()
        order by created_at desc nulls last
        limit 10
      );
end $$;

create function public.delete_push_subscription(p_endpoint text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
end $$;

-- ───────────────────────────── private config ─────────────────────────────
-- Not in an API-exposed schema, and no grants to anon/authenticated.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.push_config (
  id boolean primary key default true check (id),
  url text not null,
  secret text not null
);
revoke all on private.push_config from public, anon, authenticated;

-- ───────────────────────────── trigger ─────────────────────────────

create function public.notify_session_push() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  cfg private.push_config;
  v_event text;
  v_targets jsonb;
  v_name text;
  v_tz text;
begin
  if tg_op = 'INSERT' and new.ended_at is null then
    v_event := 'start';
  elsif tg_op = 'UPDATE' and old.ended_at is null and new.ended_at is not null then
    v_event := 'stop';
  else
    return null;
  end if;

  begin
    select * into cfg from private.push_config where id;
    if not found then
      return null;
    end if;

    select coalesce(jsonb_agg(t.target), '[]'::jsonb) into v_targets
    from (
      select jsonb_build_object(
               'endpoint', p.endpoint,
               'p256dh', p.p256dh,
               'auth', p.auth,
               'self', p.user_id = new.user_id
             ) as target
      from public.members m
      join public.push_subscriptions p on p.user_id = m.user_id
      where m.workspace_id = new.workspace_id
        and case when p.user_id = new.user_id then p.notify_self else p.notify_others end
      order by p.created_at desc nulls last
      limit 50
    ) t;

    if jsonb_array_length(v_targets) = 0 then
      return null;
    end if;

    select m.display_name into v_name
      from public.members m
      where m.workspace_id = new.workspace_id and m.user_id = new.user_id;
    select w.timezone into v_tz from public.workspaces w where w.id = new.workspace_id;

    perform net.http_post(
      url := cfg.url,
      body := jsonb_build_object(
        'event', v_event,
        'session', jsonb_build_object(
          'id', new.id,
          'user_id', new.user_id,
          'category', new.category,
          'started_at', new.started_at,
          'ended_at', new.ended_at
        ),
        'actor_name', v_name,
        'timezone', v_tz,
        'targets', v_targets
      ),
      headers := jsonb_build_object(
        'content-type', 'application/json',
        'x-clocked-secret', cfg.secret
      ),
      timeout_milliseconds := 15000
    );
  exception when others then
    raise warning 'clocked push notification skipped: %', sqlerrm;
  end;
  return null;
end $$;

create trigger sessions_push_start
  after insert on public.sessions
  for each row when (new.ended_at is null)
  execute function public.notify_session_push();

create trigger sessions_push_stop
  after update on public.sessions
  for each row when (old.ended_at is null and new.ended_at is not null)
  execute function public.notify_session_push();

-- ───────────────────────────── pruning ─────────────────────────────
-- The sender calls this with the shared secret to drop subscriptions the push
-- service reported as gone (404/410). No service-role key needed.

create function public.prune_push_subscriptions(p_secret text, p_endpoints text[])
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_secret text;
  n integer;
begin
  select c.secret into v_secret from private.push_config c where c.id;
  if v_secret is null or p_secret is null or p_secret <> v_secret then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_endpoints is null or cardinality(p_endpoints) = 0 then
    return 0;
  end if;
  if cardinality(p_endpoints) > 100 then
    raise exception 'Too many endpoints' using errcode = 'check_violation';
  end if;
  delete from public.push_subscriptions where endpoint = any (p_endpoints);
  get diagnostics n = row_count;
  return n;
end $$;

-- ───────────────────────────── grants ─────────────────────────────

revoke all on function
  public.save_push_subscription(text, text, text, boolean, boolean),
  public.delete_push_subscription(text),
  public.notify_session_push(),
  public.prune_push_subscriptions(text, text[])
  from public, anon, authenticated;
grant execute on function
  public.save_push_subscription(text, text, text, boolean, boolean),
  public.delete_push_subscription(text)
  to authenticated;
grant execute on function public.prune_push_subscriptions(text, text[]) to anon, authenticated;
