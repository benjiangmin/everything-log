-- 119: A spot you've taught us beats a guess by distance (Dec 3).
-- Indoors at Theory the phone drifts west, onto Lake St by Hamel's corner. You'd said before that
-- a stop there was really Home! (054: a learned misread), and that's how those stops got Home!.
-- Then you named a stop at Hamel Music Center (Dec 3, 10 pm), and Hamel's building being a few
-- metres from that spot was enough to call two afternoon stops at home Hamel: the "near a
-- place" guess came before what you'd taught. Now, for a spot that isn't inside any of your
-- places' buildings, a misread you taught there comes first; inside a building still wins.
-- Run once; safe to run again. (Also puts Dec 3's two stops back at Home!.)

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
    -- (119) Not inside any: a spot you said was really one of your places, before any guess.
    misread_place(p_lat, p_lng, p_radius),
    -- In some other building: only a place with no building of its own, by its pin.
    case when p_bldg like 'osm:%' then
      (select id from places where user_id = auth.uid() and outline is null
         and meters_between(lat, lng, p_lat, p_lng) <= place_reach(radius_m, p_radius)
       order by meters_between(lat, lng, p_lat, p_lng) limit 1)
    -- Outdoors, or not known: as before (by the pin: a stop at the door is that place).
    else place_for_stop(p_lat, p_lng, p_radius) end
  ), p_lat, p_lng);
$$;

-- Dec 3, 3:18 and 4:07 pm: home, not Hamel.
update visits v set place_id = h.id, outline = h.outline, lat = h.lat, lng = h.lng
  from places h
  where (v.id::text like '764032fa%' or v.id::text like '18ce0055%')
    and h.user_id = v.user_id and h.name = 'Home!' and not v.pinned;
