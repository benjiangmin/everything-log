-- Minute by Minute: closing a few gaps found in a review (Dec 19). Safe to run again.
--
-- 1. The helpers that answer "does A follow B", "has A blocked B", "can B see A's map" took any two
--    people and were open to every signed-in user: anyone could ask them about anyone else (who
--    follows whom, who blocked whom, who has an exception). Only the database's own functions
--    use them (they run as the owner, so they still can); no one calls them directly.
--    (Only the ones that are there: social_relation went with friends, Dec 19's first try failed on it.)
do $$
declare f text;
begin
  foreach f in array array['social_can_see(uuid,uuid,text)', 'social_follows(uuid,uuid)', 'social_blocked(uuid,uuid)', 'social_relation(uuid,uuid)'] loop
    if to_regprocedure(f) is not null then
      execute format('revoke all on function %s from public, anon, authenticated', f);
    end if;
  end loop;
end $$;

-- 2. The list of SQL files run (126) had no row level security: anyone with the site's public key
--    could read or change it. Now only the database itself.
alter table if exists mbm_sql_runs enable row level security;

-- 3. Your picture and background are checked when you save them on the site, but a row could be
--    written straight through the database's API with anything in them (a link to someone else's
--    server, say, which would see who looks at your profile). Now they have to be a picture
--    held in the row itself (data:image/…), as the site saves them.
--    (not valid: what's there already isn't checked, only what's saved from now on.)
alter table profiles drop constraint if exists profiles_avatar_picture;
alter table profiles add constraint profiles_avatar_picture
  check (avatar is null or avatar ~ '^data:image/(jpeg|jpg|png|webp|heic);base64,') not valid;
alter table profiles drop constraint if exists profiles_banner_picture;
alter table profiles add constraint profiles_banner_picture
  check (banner is null or banner ~ '^data:image/(jpeg|jpg|png|webp|heic);base64,') not valid;

-- 4. Newer functions that only make sense signed in: not for the public key.
revoke all on function my_share_exceptions() from public, anon;
revoke all on function set_share_exception(uuid, jsonb) from public, anon;
grant execute on function my_share_exceptions() to authenticated;
grant execute on function set_share_exception(uuid, jsonb) to authenticated;
revoke all on function merge_jobs(uuid, uuid, text) from public, anon;
grant execute on function merge_jobs(uuid, uuid, text) to authenticated;

insert into mbm_sql_runs (file) values ('152') on conflict (file) do update set ran_at = now();
