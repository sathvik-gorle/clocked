-- clocked. — initial schema
-- Run once in the Supabase SQL editor (or `supabase db push`).
--
-- Design notes
--   * A focus session is a row with an authoritative start timestamp and a
--     nullable end timestamp. Nothing is ever incremented; elapsed time is
--     always derived from timestamps.
--   * One exclusion constraint guarantees a user can never have two
--     overlapping sessions — which also means at most one running session.
--   * Every table is protected by Row Level Security: members read their
--     workspace, and write only their own rows.

create schema if not exists extensions;
create extension if not exists btree_gist with schema extensions;

-- ───────────────────────────── tables ─────────────────────────────

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  timezone text not null default 'America/New_York',
  shared_weekly_goal_minutes integer not null default 3000
    check (shared_weekly_goal_minutes between 0 and 20160),
  semester_start date,
  invite_code text not null unique
    default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'member' check (role in ('admin', 'member')),
  display_name text not null check (char_length(display_name) between 1 and 40),
  color text not null default '#A3E635' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  daily_goal_minutes integer not null default 240
    check (daily_goal_minutes between 0 and 1440),
  weekly_goal_minutes integer not null default 1500
    check (weekly_goal_minutes between 0 and 10080),
  long_session_minutes integer not null default 180
    check (long_session_minutes between 0 and 1440),
  joined_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index members_user_idx on public.members (user_id);

create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  user_id uuid not null,
  started_at timestamptz not null,
  ended_at timestamptz,
  category text check (category is null or char_length(category) between 1 and 40),
  note text check (note is null or char_length(note) <= 500),
  source text not null default 'timer' check (source in ('timer', 'manual')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (workspace_id, user_id)
    references public.members (workspace_id, user_id) on delete cascade,
  constraint sessions_positive_duration check (ended_at is null or ended_at > started_at),
  -- A null upper bound is unbounded, so a running session blocks everything
  -- after it. This single constraint enforces "no overlaps" and
  -- "at most one running session per user".
  constraint sessions_no_overlap exclude using gist (
    user_id with =,
    tstzrange(started_at, ended_at) with &&
  )
);
create index sessions_workspace_started_idx on public.sessions (workspace_id, started_at desc);

-- Time without timestamps: a daily total read off an external stopwatch, or
-- an imported history. Counts toward totals, never toward time-of-day or
-- simultaneous-focus analysis. A row with seconds = 0 is an explicit zero.
create table public.daily_totals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  user_id uuid not null,
  day date not null,
  seconds integer not null check (seconds between 0 and 86400),
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (workspace_id, user_id)
    references public.members (workspace_id, user_id) on delete cascade,
  unique (workspace_id, user_id, day)
);

-- ───────────────────────────── helpers ─────────────────────────────

create function public.is_member(p_workspace uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.members m
    where m.workspace_id = p_workspace and m.user_id = auth.uid()
  );
$$;

create function public.is_admin(p_workspace uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.members m
    where m.workspace_id = p_workspace and m.user_id = auth.uid() and m.role = 'admin'
  );
$$;

create function public.server_now() returns timestamptz
language sql stable set search_path = '' as $$ select now(); $$;

create function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create function public.guard_session() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.user_id <> old.user_id or new.workspace_id <> old.workspace_id) then
    raise exception 'A session cannot be moved to another user or workspace'
      using errcode = 'check_violation';
  end if;
  if new.started_at > now() + interval '1 minute'
     or (new.ended_at is not null and new.ended_at > now() + interval '1 minute') then
    raise exception 'A session cannot be in the future' using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger sessions_guard before insert or update on public.sessions
  for each row execute function public.guard_session();
create trigger sessions_touch before update on public.sessions
  for each row execute function public.touch_updated_at();
create trigger daily_totals_touch before update on public.daily_totals
  for each row execute function public.touch_updated_at();

-- ───────────────────────────── workspace RPCs ─────────────────────────────

create function public.create_workspace(
  p_name text, p_display_name text, p_timezone text default 'America/New_York'
) returns public.workspaces
language plpgsql security definer set search_path = '' as $$
declare
  w public.workspaces;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = p_timezone) then
    raise exception 'Unknown timezone' using errcode = 'check_violation';
  end if;
  insert into public.workspaces (name, timezone, created_by)
    values (btrim(p_name), p_timezone, auth.uid()) returning * into w;
  insert into public.members (workspace_id, user_id, role, display_name, color)
    values (w.id, auth.uid(), 'admin', btrim(p_display_name), '#A3E635');
  return w;
end $$;

create function public.join_workspace(p_code text, p_display_name text)
returns public.workspaces
language plpgsql security definer set search_path = '' as $$
declare
  w public.workspaces;
  palette text[] := array['#A3E635', '#818CF8', '#FB923C', '#22D3EE', '#F472B6', '#FACC15'];
  picked text;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  select * into w from public.workspaces
    where invite_code = upper(regexp_replace(p_code, '[^0-9A-Za-z]', '', 'g'));
  if not found then
    raise exception 'That invite code is not valid' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.members where workspace_id = w.id and user_id = auth.uid()) then
    return w; -- joining twice is a no-op
  end if;
  select c into picked from unnest(palette) with ordinality as t (c, ord)
    where c not in (select color from public.members where workspace_id = w.id)
    order by ord limit 1;
  insert into public.members (workspace_id, user_id, role, display_name, color)
    values (w.id, auth.uid(), 'member', btrim(p_display_name), coalesce(picked, '#A1A1AA'));
  return w;
end $$;

create function public.rotate_invite_code(p_workspace uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  code text;
begin
  if not public.is_admin(p_workspace) then
    raise exception 'Only a workspace admin can do that' using errcode = '42501';
  end if;
  update public.workspaces
    set invite_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))
    where id = p_workspace returning invite_code into code;
  return code;
end $$;

-- ───────────────────────────── stopwatch RPCs ─────────────────────────────
-- Both are idempotent: double clicks, retries and a second device all
-- converge on the same row. Timestamps come from the database clock.

create function public.start_session(p_workspace uuid, p_category text default null)
returns setof public.sessions
language plpgsql security invoker set search_path = '' as $$
declare
  s public.sessions;
begin
  select * into s from public.sessions where user_id = auth.uid() and ended_at is null;
  if found then
    return next s;
    return;
  end if;
  begin
    insert into public.sessions (workspace_id, user_id, started_at, category, source)
      values (p_workspace, auth.uid(), now(), nullif(btrim(p_category), ''), 'timer')
      returning * into s;
  exception when exclusion_violation then
    -- A concurrent request won the race; hand back its session.
    select * into s from public.sessions where user_id = auth.uid() and ended_at is null;
    if not found then
      raise exception 'This overlaps a session you already logged' using errcode = '23P01';
    end if;
  end;
  return next s;
end $$;

create function public.stop_session(p_ended_at timestamptz default null)
returns setof public.sessions
language plpgsql security invoker set search_path = '' as $$
declare
  s public.sessions;
begin
  update public.sessions
    set ended_at = greatest(
      started_at + interval '1 second',
      least(coalesce(p_ended_at, now()), now())
    )
    where user_id = auth.uid() and ended_at is null
    returning * into s;
  if found then
    return next s;
  end if;
  -- Nothing running: already stopped elsewhere. Not an error.
end $$;

-- ───────────────────────────── row level security ─────────────────────────────

alter table public.workspaces enable row level security;
alter table public.members enable row level security;
alter table public.sessions enable row level security;
alter table public.daily_totals enable row level security;

revoke all on public.workspaces, public.members, public.sessions, public.daily_totals
  from anon, authenticated;

-- workspaces: members read; admins edit settings. Created/joined only via RPC.
grant select on public.workspaces to authenticated;
grant update (name, timezone, shared_weekly_goal_minutes, semester_start)
  on public.workspaces to authenticated;
create policy workspaces_select on public.workspaces for select to authenticated
  using (public.is_member(id));
create policy workspaces_update on public.workspaces for update to authenticated
  using (public.is_admin(id)) with check (public.is_admin(id));

-- members: everyone in the workspace reads; you edit your own profile and
-- goals (never your role); admins can remove others; non-admins can leave.
grant select, delete on public.members to authenticated;
grant update (display_name, color, daily_goal_minutes, weekly_goal_minutes, long_session_minutes)
  on public.members to authenticated;
create policy members_select on public.members for select to authenticated
  using (public.is_member(workspace_id));
create policy members_update on public.members for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy members_delete on public.members for delete to authenticated
  using (
    (user_id = auth.uid() and role <> 'admin')
    or (user_id <> auth.uid() and public.is_admin(workspace_id))
  );

-- sessions and daily totals: workspace reads, owner writes.
grant select, insert, update, delete on public.sessions, public.daily_totals to authenticated;

create policy sessions_select on public.sessions for select to authenticated
  using (public.is_member(workspace_id));
create policy sessions_insert on public.sessions for insert to authenticated
  with check (user_id = auth.uid() and public.is_member(workspace_id));
create policy sessions_update on public.sessions for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy sessions_delete on public.sessions for delete to authenticated
  using (user_id = auth.uid());

create policy daily_totals_select on public.daily_totals for select to authenticated
  using (public.is_member(workspace_id));
create policy daily_totals_insert on public.daily_totals for insert to authenticated
  with check (user_id = auth.uid() and public.is_member(workspace_id));
create policy daily_totals_update on public.daily_totals for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy daily_totals_delete on public.daily_totals for delete to authenticated
  using (user_id = auth.uid());

revoke all on function
  public.create_workspace(text, text, text),
  public.join_workspace(text, text),
  public.rotate_invite_code(uuid),
  public.start_session(uuid, text),
  public.stop_session(timestamptz),
  public.server_now(),
  public.is_member(uuid),
  public.is_admin(uuid)
  from public, anon;
grant execute on function
  public.create_workspace(text, text, text),
  public.join_workspace(text, text),
  public.rotate_invite_code(uuid),
  public.start_session(uuid, text),
  public.stop_session(timestamptz),
  public.server_now(),
  public.is_member(uuid),
  public.is_admin(uuid)
  to authenticated;

-- ───────────────────────────── realtime ─────────────────────────────
-- Realtime respects RLS, so only workspace members receive these changes.

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime
      add table public.sessions, public.daily_totals, public.members, public.workspaces;
  end if;
end $$;
