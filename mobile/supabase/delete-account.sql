-- NexusCut — self-serve account deletion for the mobile app.
--
-- Run this once in the Supabase SQL editor (Dashboard -> SQL -> New query).
-- After it exists, the app's Settings -> Delete Account button calls
-- supabase.rpc('delete_account') and the signed-in user removes their own
-- account. No service-role key is needed anywhere in the app or the website.
--
-- SECURITY DEFINER is required: `authenticated` cannot delete from auth.users
-- directly. auth.uid() guarantees a caller can only ever delete themselves,
-- and no argument is accepted, so there is nothing to tamper with.

create or replace function public.delete_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  -- Remove the user's own cloud projects first so this works whether or not
  -- the projects table has an ON DELETE CASCADE to auth.users.
  delete from public.projects where user_id = uid;

  -- Deleting the auth user invalidates sessions, refresh tokens and the
  -- password hash along with it.
  delete from auth.users where id = uid;
end;
$$;

revoke all on function public.delete_account() from public;
grant execute on function public.delete_account() to authenticated;
