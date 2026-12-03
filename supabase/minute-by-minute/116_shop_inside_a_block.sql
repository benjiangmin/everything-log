-- 116: A shop inside a bigger building is the shop. Naf Naf's outline is its whole block (555 State
-- St, OpenStreetMap's), and Haven (one of your places, a little one) is in that block too: an hour at
-- Haven on Dec 2 was put at Naf Naf, and its route went all the way to Naf Naf's pin. Now, when the
-- place a stop falls in has a building far bigger (5x+) than one of your other places whose pin is
-- inside it, and the stop is within 25 m of that smaller place, it's the smaller place.
-- Run once; safe to run again. (Also puts Dec 2's stop back at Haven.)

create or replace function outline_area(o jsonb)
returns double precision
language sql
immutable
as $$
  -- Square metres, flat enough for a building: the shoelace formula on [[lat, lng], ...].
  select coalesce(abs(sum(
           ((p.v->>1)::float8 * 111320 * cos(radians((o->0->>0)::float8))) * ((q.v->>0)::float8 * 110540)
         - ((q.v->>1)::float8 * 111320 * cos(radians((o->0->>0)::float8))) * ((p.v->>0)::float8 * 110540)
         )) / 2, 0)
  from jsonb_array_elements(o) with ordinality p(v, i)
  join jsonb_array_elements(o) with ordinality q(v, j) on q.j = case when p.i = jsonb_array_length(o) then 1 else p.i + 1 end;
$$;

create or replace function smaller_place_inside(p_place uuid, p_lat double precision, p_lng double precision)
returns uuid
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce((
    select a.id from places a, places b
    where b.id = p_place and b.user_id = auth.uid() and b.outline is not null
      and a.user_id = auth.uid() and a.id <> b.id
      and near_outline(b.outline, a.lat, a.lng, 0)
      and coalesce(outline_area(a.outline), 0) * 5 < outline_area(b.outline)
      and (meters_between(a.lat, a.lng, p_lat, p_lng) <= 25
           or (a.outline is not null and near_outline(a.outline, p_lat, p_lng, 15)))
    order by meters_between(a.lat, a.lng, p_lat, p_lng)
    limit 1), p_place);
$$;

create or replace function place_at(p_lat double precision, p_lng double precision, p_radius double precision, p_bldg text)
returns uuid
language sql
stable
security invoker
set search_path = public
as $$
  select smaller_place_inside(coalesce(
    -- In one of your places' buildings (the phone saw it, or it's inside the outline).
    (select id from places where user_id = auth.uid() and p_bldg like 'place:%' and id::text = substr(p_bldg, 7)),
    (select id from places where user_id = auth.uid() and outline is not null and near_outline(outline, p_lat, p_lng, 0)
      order by meters_between(lat, lng, p_lat, p_lng) limit 1),
    -- In some other building: only a place with no building of its own, by its pin.
    case when p_bldg like 'osm:%' then
      (select id from places where user_id = auth.uid() and outline is null
         and meters_between(lat, lng, p_lat, p_lng) <= place_reach(radius_m, p_radius)
       order by meters_between(lat, lng, p_lat, p_lng) limit 1)
    -- Outdoors, or not known: as before (by the pin: a stop at the door is that place).
    else place_for_stop(p_lat, p_lng, p_radius) end
  ), p_lat, p_lng);
$$;

-- Dec 2's hour at Haven (it was put at Naf Naf).
update visits v set place_id = h.id, outline = h.outline
  from places h, places n
  where v.id::text like 'd885a3d4%' and h.user_id = v.user_id and h.name = 'Haven'
    and n.user_id = v.user_id and n.name = 'Naf Naf' and v.place_id = n.id;
