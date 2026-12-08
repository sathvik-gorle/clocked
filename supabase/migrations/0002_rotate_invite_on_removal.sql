-- When an admin removes someone, the invite code they joined with must stop working,
-- otherwise the removed person could simply join again.
create function public.rotate_invite_on_removal() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Only when someone else removed the member (leaving on your own keeps the code).
  if auth.uid() is not null and old.user_id <> auth.uid() then
    update public.workspaces
      set invite_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))
      where id = old.workspace_id;
  end if;
  return old;
end $$;

revoke execute on function public.rotate_invite_on_removal() from public, anon, authenticated;

create trigger members_rotate_invite
  after delete on public.members
  for each row execute function public.rotate_invite_on_removal();
