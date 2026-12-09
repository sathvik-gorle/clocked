-- akasa_me no longer reports the global revision counter, which hinted at how
-- active other accounts are. Clients get revisions from the change feed.
create or replace function public.akasa_me(p_token text) returns jsonb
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
      'server_time', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    from public.members m join public.workspaces w on w.id = m.workspace_id
    where m.workspace_id = t.workspace_id and m.user_id = t.user_id);
end $$;
