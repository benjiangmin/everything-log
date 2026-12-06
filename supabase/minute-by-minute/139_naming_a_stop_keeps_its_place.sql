-- 139: naming a stop names that stop, not the place it was at. Before, typing a new name for a
-- stop that had a place renamed the place itself, everywhere: naming the stop at Mochi Mochi
-- (which the app had put at your Chipotle) would have turned every Chipotle visit into Mochi
-- Mochi. Now the stop gets a place of that name: the one it's already at if the name's the same,
-- one of yours nearby already called that, or a new one where the stop is. And it's yours now
-- (pinned): the phone's next send won't put it back. Renaming a place itself is on the Places page.

create or replace function name_place(p_visit_id uuid, p_name text, p_radius integer default 100)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v visits%rowtype;
  v_place uuid;
  v_name text := btrim(coalesce(p_name, ''));
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select * into v from visits where id = p_visit_id and user_id = auth.uid();
  if v.id is null then raise exception 'That stop is gone'; end if;
  if v_name = '' then raise exception 'What is this place called?'; end if;

  -- (Already there, by that name: nothing to change but making it yours.)
  select id into v_place from places where id = v.place_id and lower(name) = lower(v_name);
  if v_place is null then
    select id into v_place from places
      where user_id = auth.uid() and lower(name) = lower(v_name) and meters_between(lat, lng, v.lat, v.lng) <= 300
      order by meters_between(lat, lng, v.lat, v.lng)
      limit 1;
  end if;
  if v_place is null then
    insert into places (name, lat, lng, radius_m) values (v_name, v.lat, v.lng, coalesce(p_radius, 100)) returning id into v_place;
  end if;

  update visits set place_id = v_place, pinned = true where id = p_visit_id and user_id = auth.uid();
  -- (Stops nearby with no place yet: this one too, as before.)
  update visits set place_id = v_place
    where user_id = auth.uid() and id <> p_visit_id and place_id is null and at_place(v_place, lat, lng, accuracy_m);
  return v_place;
end $$;

insert into mbm_sql_runs (file) values ('139') on conflict (file) do update set ran_at = now();
