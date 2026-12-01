-- 102: Close friends are your own list, of anyone you follow or who follows you (Social →
-- Following or Followers → Close friend). They see your map when it's set to close friends, once
-- they follow you (someone who doesn't follow you sees none of it anyway).
-- The old way (a mark on a follower) carries over. Run once; safe to run again.

create table if not exists close_friends (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  friend_id uuid not null references auth.users on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, friend_id)
);
alter table close_friends enable row level security;
drop policy if exists "own close friends" on close_friends;
create policy "own close friends" on close_friends for all using (user_id = auth.uid()) with check (user_id = auth.uid());

insert into close_friends (user_id, friend_id)
  select followee_id, follower_id from follows where close
  on conflict do nothing;

create or replace function set_close(p_them uuid, p_close boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or p_them = auth.uid() then return; end if;
  if p_close then
    insert into close_friends (user_id, friend_id) values (auth.uid(), p_them) on conflict do nothing;
  else
    delete from close_friends where user_id = auth.uid() and friend_id = p_them;
  end if;
  update follows set close = p_close where follower_id = p_them and followee_id = auth.uid(); -- (the old mark, kept in step)
end $$;

create or replace function social_card(them uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', p.user_id, 'username', p.username, 'name', coalesce(nullif(p.name, ''), p.username), 'avatar', p.avatar,
    'relation', case when p.user_id = auth.uid() then 'self' when social_blocked(auth.uid(), p.user_id) then 'blocked' else 'none' end,
    'following', social_follows(auth.uid(), p.user_id),
    'follows_me', social_follows(p.user_id, auth.uid()),
    'requested', exists (select 1 from follow_requests where from_id = auth.uid() and to_id = p.user_id),
    'requested_me', exists (select 1 from follow_requests where from_id = p.user_id and to_id = auth.uid()),
    'close', exists (select 1 from close_friends where user_id = auth.uid() and friend_id = p.user_id),
    'followers', (select count(*) from follows where followee_id = p.user_id),
    'following_count', (select count(*) from follows where follower_id = p.user_id))
  from profiles p where p.user_id = them;
$$;

create or replace function social_can_see(owner uuid, viewer uuid, item text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  v_set text;
begin
  if owner = viewer then return true; end if;
  if viewer is null or social_blocked(owner, viewer) then return false; end if;
  select coalesce(share->>item, 'nobody') into v_set from profiles where user_id = owner;
  if item = 'map' then
    return (v_set = 'close' and social_follows(viewer, owner) and exists (select 1 from close_friends where user_id = owner and friend_id = viewer))
        or (v_set = 'followers' and social_follows(viewer, owner))
        or (v_set = 'mutuals' and social_follows(viewer, owner) and social_follows(owner, viewer));
  end if;
  return v_set = 'anyone'
      or (v_set = 'followers' and social_follows(viewer, owner))
      or (v_set = 'mutuals' and social_follows(viewer, owner) and social_follows(owner, viewer));
end $$;
