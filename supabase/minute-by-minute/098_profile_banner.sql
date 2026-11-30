-- 098: A background picture for your profile (the top of it, behind your picture and name).
-- Everyone who can see your name and picture sees it. A wide JPEG, as a data: address.
-- Run once; safe to run again.
alter table profiles add column if not exists banner text;
alter table profiles drop constraint if exists profiles_banner_size;
alter table profiles add constraint profiles_banner_size check (banner is null or length(banner) <= 400000);

-- Someone's background (not in the lists of people: it's big). Nothing for someone either of you
-- blocked.
create or replace function social_banner(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select p.banner from profiles p
  where p.user_id = p_user and auth.uid() is not null and not social_blocked(auth.uid(), p_user);
$$;
revoke all on function social_banner(uuid) from public, anon;
grant execute on function social_banner(uuid) to authenticated;
