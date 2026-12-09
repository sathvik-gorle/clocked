-- clocked. — opt-in Akasa integration
--
-- Akasa (a separate macOS app) writes completed sessions into the same
-- public.sessions table the website uses, and reads back a change feed. It
-- authenticates with a device token created in clocked. Settings; nothing here
-- does anything for an account that never creates one.
--
--   * Every session row gets a server revision from one global sequence, bumped
--     on every insert and update. Deletions leave a marker with its own
--     revision. The change feed is "everything with a revision above my
--     cursor", so it carries creations, edits and deletions.
--   * Only the SHA-256 of a token is stored. The token-authenticated functions
--     derive the user and workspace from the token and never accept them as
--     input.
--   * Purely additive: existing sessions are kept and simply receive a
--     revision number.

-- ───────────────────────────── revisions ─────────────────────────────

create sequence public.sessions_revision_seq;

alter table public.sessions
  add column revision bigint not null default nextval('public.sessions_revision_seq');
-- The default above only numbers the rows that already exist. From here on the
-- trigger below assigns every revision, so signed-in users never need
-- permission on the sequence itself.
alter table public.sessions alter column revision set default 0;
revoke all on sequence public.sessions_revision_seq from public, anon, authenticated;
create index sessions_user_revision_idx on public.sessions (user_id, revision);

create table public.session_deletions (
  id uuid primary key,
  workspace_id uuid not null,
  user_id uuid not null,
  revision bigint not null,
  deleted_at timestamptz not null default now()
);
create index session_deletions_user_revision_idx on public.session_deletions (user_id, revision);
alter table public.session_deletions enable row level security;
revoke all on public.session_deletions from public, anon, authenticated;

-- Writes for one user are serialised while a revision is assigned, so a
-- reader can never see revision N+1 committed before revision N for the same
-- account.
create function public.stamp_session_revision() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    perform pg_advisory_xact_lock(hashtextextended(old.user_id::text, 0));
    insert into public.session_deletions (id, workspace_id, user_id, revision)
      values (old.id, old.workspace_id, old.user_id, nextval('public.sessions_revision_seq'))
      on conflict (id) do nothing;
    return old;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 0));
  new.revision := nextval('public.sessions_revision_seq');
  return new;
end $$;

create trigger sessions_revision before insert or update on public.sessions
  for each row execute function public.stamp_session_revision();
create trigger sessions_revision_delete after delete on public.sessions
  for each row execute function public.stamp_session_revision();

-- ───────────────────────────── device tokens ─────────────────────────────

create table public.api_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  workspace_id uuid not null,
  name text not null check (char_length(name) between 1 and 60),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  foreign key (workspace_id, user_id)
    references public.members (workspace_id, user_id) on delete cascade
);
create index api_tokens_user_idx on public.api_tokens (user_id);

alter table public.api_tokens enable row level security;
revoke all on public.api_tokens from public, anon, authenticated;
-- The hash is never readable through the API.
grant select (id, user_id, workspace_id, name, created_at, last_used_at, revoked_at)
  on public.api_tokens to authenticated;
create policy api_tokens_select on public.api_tokens for select to authenticated
  using (user_id = auth.uid());

-- The browser generates the token and sends only its SHA-256.
create function public.create_api_token(p_workspace uuid, p_name text, p_token_hash text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  if not exists (select 1 from public.members m
                 where m.workspace_id = p_workspace and m.user_id = auth.uid()) then
    raise exception 'Not a member of that workspace' using errcode = '42501';
  end if;
  if (select count(*) from public.api_tokens t
      where t.user_id = auth.uid() and t.revoked_at is null) >= 10 then
    raise exception 'Too many active tokens. Revoke one first.' using errcode = 'check_violation';
  end if;
  insert into public.api_tokens (user_id, workspace_id, name, token_hash)
    values (auth.uid(), p_workspace, btrim(p_name), lower(p_token_hash))
    returning id into v_id;
  return v_id;
end $$;

create function public.revoke_api_token(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  update public.api_tokens set revoked_at = now()
    where id = p_id and user_id = auth.uid() and revoked_at is null;
end $$;

-- ───────────────────────────── token-authenticated API ─────────────────────────────
-- Called by the /api/v1 routes. Error codes: AK401 bad or revoked token,
-- AK409 the id belongs to a session this token cannot write, AK410 the id was
-- deleted. Overlaps surface as 23P01 and invalid times as 23514.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create function private.akasa_auth(p_token text) returns public.api_tokens
language plpgsql security definer set search_path = '' as $$
declare
  t public.api_tokens;
begin
  if p_token is null or char_length(p_token) not between 20 and 200 then
    raise exception 'Invalid token' using errcode = 'AK401';
  end if;
  select * into t from public.api_tokens
    where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') and revoked_at is null;
  if not found then
    raise exception 'Invalid token' using errcode = 'AK401';
  end if;
  update public.api_tokens set last_used_at = now()
    where id = t.id and (last_used_at is null or last_used_at < now() - interval '1 minute');
  return t;
end $$;
revoke all on function private.akasa_auth(text) from public, anon, authenticated;

create function private.akasa_session_json(s public.sessions) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', s.id,
    'revision', s.revision,
    'deleted', false,
    'started_at', to_char(s.started_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'ended_at', to_char(s.ended_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'label', s.category,
    'updated_at', to_char(s.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );
$$;
revoke all on function private.akasa_session_json(public.sessions) from public, anon, authenticated;

create function public.akasa_me(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t public.api_tokens;
begin
  t := private.akasa_auth(p_token);
  return (
    select jsonb_build_object(
      'workspace', jsonb_build_object('id', w.id, 'name', w.name, 'timezone', w.timezone),
      'display_name', m.display_name,
      'token_name', t.name,
      'latest_revision', (select last_value from public.sessions_revision_seq),
      'server_time', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    from public.members m join public.workspaces w on w.id = m.workspace_id
    where m.workspace_id = t.workspace_id and m.user_id = t.user_id);
end $$;

-- Create or edit one completed session. Sending the same body again changes
-- nothing and returns the same revision.
create function public.akasa_put_session(
  p_token text, p_id uuid, p_started_at timestamptz, p_ended_at timestamptz, p_label text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t public.api_tokens;
  s public.sessions;
  v_label text := nullif(btrim(p_label), '');
  v_status text;
begin
  t := private.akasa_auth(p_token);
  if p_id is null or p_started_at is null or p_ended_at is null then
    raise exception 'id, started_at and ended_at are required' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(t.user_id::text, 0));

  select * into s from public.sessions where id = p_id;
  if found then
    if s.user_id <> t.user_id or s.workspace_id <> t.workspace_id or s.ended_at is null then
      raise exception 'That session id cannot be written with this token' using errcode = 'AK409';
    end if;
    if s.started_at = p_started_at and s.ended_at = p_ended_at and s.category is not distinct from v_label then
      v_status := 'unchanged';
    else
      update public.sessions set started_at = p_started_at, ended_at = p_ended_at, category = v_label
        where id = p_id returning * into s;
      v_status := 'updated';
    end if;
  else
    if exists (select 1 from public.session_deletions d where d.id = p_id) then
      raise exception 'That session was deleted' using errcode = 'AK410';
    end if;
    insert into public.sessions (id, workspace_id, user_id, started_at, ended_at, category, source)
      values (p_id, t.workspace_id, t.user_id, p_started_at, p_ended_at, v_label, 'manual')
      returning * into s;
    v_status := 'created';
  end if;
  return jsonb_build_object('status', v_status, 'session', private.akasa_session_json(s));
end $$;

create function public.akasa_delete_session(p_token text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t public.api_tokens;
  v_rev bigint;
begin
  t := private.akasa_auth(p_token);
  perform pg_advisory_xact_lock(hashtextextended(t.user_id::text, 0));
  delete from public.sessions
    where id = p_id and user_id = t.user_id and workspace_id = t.workspace_id and ended_at is not null;
  select d.revision into v_rev from public.session_deletions d
    where d.id = p_id and d.user_id = t.user_id and d.workspace_id = t.workspace_id;
  if v_rev is null then
    raise exception 'No such session' using errcode = 'AK404';
  end if;
  return jsonb_build_object('id', p_id, 'revision', v_rev, 'deleted', true);
end $$;

-- Everything of this account's that changed after p_cursor, oldest first.
-- Running sessions are left out; they show up once stopped.
create function public.akasa_changes(p_token text, p_cursor bigint, p_limit integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t public.api_tokens;
  v_cursor bigint := greatest(coalesce(p_cursor, 0), 0);
  v_limit integer := least(greatest(coalesce(p_limit, 200), 1), 500);
  v_rows jsonb;
  v_n integer;
begin
  t := private.akasa_auth(p_token);
  -- Wait out any write of this account that already holds a revision.
  perform pg_advisory_xact_lock(hashtextextended(t.user_id::text, 0));
  select coalesce(jsonb_agg(c.item order by c.revision), '[]'::jsonb) into v_rows
  from (
    select x.revision, x.item from (
      select s.revision, private.akasa_session_json(s) as item
        from public.sessions s
        where s.user_id = t.user_id and s.workspace_id = t.workspace_id
          and s.ended_at is not null and s.revision > v_cursor
      union all
      select d.revision, jsonb_build_object(
          'id', d.id, 'revision', d.revision, 'deleted', true,
          'deleted_at', to_char(d.deleted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
        from public.session_deletions d
        where d.user_id = t.user_id and d.workspace_id = t.workspace_id and d.revision > v_cursor
    ) x
    order by x.revision
    limit v_limit + 1
  ) c;
  v_n := jsonb_array_length(v_rows);
  if v_n > v_limit then
    v_rows := v_rows - v_limit;
  end if;
  return jsonb_build_object(
    'changes', v_rows,
    'next_cursor', case when jsonb_array_length(v_rows) = 0 then v_cursor::text
                        else (v_rows -> -1 ->> 'revision') end,
    'has_more', v_n > v_limit);
end $$;

-- ───────────────────────────── grants ─────────────────────────────

revoke all on function
  public.stamp_session_revision(),
  public.create_api_token(uuid, text, text),
  public.revoke_api_token(uuid),
  public.akasa_me(text),
  public.akasa_put_session(text, uuid, timestamptz, timestamptz, text),
  public.akasa_delete_session(text, uuid),
  public.akasa_changes(text, bigint, integer)
  from public, anon, authenticated;
grant execute on function
  public.create_api_token(uuid, text, text),
  public.revoke_api_token(uuid)
  to authenticated;
grant execute on function
  public.akasa_me(text),
  public.akasa_put_session(text, uuid, timestamptz, timestamptz, text),
  public.akasa_delete_session(text, uuid),
  public.akasa_changes(text, bigint, integer)
  to anon, authenticated;
