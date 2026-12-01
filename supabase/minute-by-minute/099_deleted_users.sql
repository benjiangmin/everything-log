-- 099: People whose accounts are deleted stop showing up anywhere (search, followers, following,
-- requests). Their profile and social rows are cleared out if any were left behind, and every
-- social table is tied to the account, so deleting an account always takes them with it.
-- Run once; safe to run again. The last result lists what was cleared (empty: nothing was left).

create temp table if not exists _gone (what text, who uuid, username text);
truncate _gone;

insert into _gone select 'profile', p.user_id, p.username from profiles p where not exists (select 1 from auth.users u where u.id = p.user_id);
delete from profiles p where not exists (select 1 from auth.users u where u.id = p.user_id);

insert into _gone select 'follow', f.follower_id, null from follows f
  where not exists (select 1 from auth.users u where u.id = f.follower_id) or not exists (select 1 from auth.users u where u.id = f.followee_id);
delete from follows f where not exists (select 1 from auth.users u where u.id = f.follower_id) or not exists (select 1 from auth.users u where u.id = f.followee_id);

insert into _gone select 'request', r.from_id, null from follow_requests r
  where not exists (select 1 from auth.users u where u.id = r.from_id) or not exists (select 1 from auth.users u where u.id = r.to_id);
delete from follow_requests r where not exists (select 1 from auth.users u where u.id = r.from_id) or not exists (select 1 from auth.users u where u.id = r.to_id);

delete from user_blocks b where not exists (select 1 from auth.users u where u.id = b.user_id) or not exists (select 1 from auth.users u where u.id = b.blocked_id);
delete from shared_days d where not exists (select 1 from auth.users u where u.id = d.user_id);

-- Profiles tied to the account (if the table was made before 038 without it).
do $$
begin
  if not exists (
    select 1 from pg_constraint c
    where c.conrelid = 'public.profiles'::regclass and c.contype = 'f' and c.confrelid = 'auth.users'::regclass
  ) then
    alter table profiles add constraint profiles_user_fk foreign key (user_id) references auth.users on delete cascade;
  end if;
end $$;

-- Search: only people whose accounts exist.
create or replace function search_users(p_q text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  q text := lower(btrim(coalesce(p_q, ''), ' @'));
begin
  if auth.uid() is null or length(q) < 2 then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(social_card(p.user_id) order by (lower(p.username) = q) desc, (lower(p.username) like q || '%') desc, p.username)
    from profiles p
    where p.username is not null and p.user_id <> auth.uid() and not social_blocked(auth.uid(), p.user_id)
      and exists (select 1 from auth.users u where u.id = p.user_id)
      and (lower(p.username) like q || '%' or p.name ilike '%' || q || '%')
    limit 20
  ), '[]'::jsonb);
end $$;

-- What was cleared, and whether @benjatest's account still exists (a row with an email: it does,
-- so it wasn't really deleted).
select what, who, username from _gone
union all
select 'account still exists: ' || coalesce(u.email, '(no email)'), u.id, p.username
from profiles p join auth.users u on u.id = p.user_id where lower(p.username) = 'benjatest';
