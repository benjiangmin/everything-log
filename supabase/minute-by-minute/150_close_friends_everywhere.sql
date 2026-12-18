-- Minute by Minute: "Close friends" as a choice for every part of your profile (what you're doing
-- now, your day bar, pinned days, pinned stats), not just your map. A close friend: someone on
-- your close friends who follows you (102). Needs 149 (exceptions) run first.

create or replace function set_share(p_share jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v jsonb := '{}'::jsonb;
  k text;
begin
  if auth.uid() is null then return; end if;
  foreach k in array array['now', 'bar', 'stats', 'days', 'pins'] loop
    v := v || jsonb_build_object(k, case when p_share->>k in ('close', 'mutuals', 'followers', 'anyone') then p_share->>k else 'nobody' end);
  end loop;
  v := v || jsonb_build_object('map', case when p_share->>'map' in ('close', 'mutuals', 'followers') then p_share->>'map' else 'nobody' end);
  v := v || jsonb_build_object('map_names', case when p_share->>'map_names' = 'off' then 'off' else 'on' end);
  v := v || jsonb_build_object('map_routes', case when p_share->>'map_routes' = 'off' then 'off' else 'on' end);
  insert into profiles (user_id, share) values (auth.uid(), v)
    on conflict (user_id) do update set share = excluded.share, updated_at = now();
end $$;

-- 149's, with "close" for every part.
create or replace function social_can_see(owner uuid, viewer uuid, item text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  v_set text;
  v_ex text;
begin
  if owner = viewer then return true; end if;
  if viewer is null or social_blocked(owner, viewer) then return false; end if;
  select share->>item into v_ex from share_exceptions where user_id = owner and viewer_id = viewer;
  if v_ex = 'show' then return true; end if;
  if v_ex = 'hide' then return false; end if;
  select coalesce(share->>item, 'nobody') into v_set from profiles where user_id = owner;
  if v_set = 'close' then
    return social_follows(viewer, owner) and exists (select 1 from close_friends where user_id = owner and friend_id = viewer);
  end if;
  return (v_set = 'anyone' and item <> 'map')
      or (v_set = 'followers' and social_follows(viewer, owner))
      or (v_set = 'mutuals' and social_follows(viewer, owner) and social_follows(owner, viewer));
end $$;
