-- 145: Route colours.
-- 1. Pink, as a route colour (Settings → Display).
-- 2. Someone's map, seen by you, in their own route colour (not yours): social_route_color(),
--    for anyone allowed to see their map. (Before: everyone's routes were drawn in the viewer's
--    colour.)

alter table profiles drop constraint if exists profiles_map_route_check;
alter table profiles add constraint profiles_map_route_check
  check (map_route in ('mocha', 'black', 'white', 'red', 'orange', 'blue', 'green', 'purple', 'pink'));

create or replace function social_route_color(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select p.map_route from profiles p
  where p.user_id = p_user
    and auth.uid() is not null
    and not social_blocked(auth.uid(), p_user)
    and social_can_see(p_user, auth.uid(), 'map');
$$;
revoke all on function social_route_color(uuid) from public, anon;
grant execute on function social_route_color(uuid) to authenticated;
