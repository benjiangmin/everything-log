-- 144: a stop is only one of your places on a real sign of it, not just being near.
-- Dec 8, 7:06 PM: 2½ minutes waiting at the East Campus Mall bus stop (on University Ave, poor
-- readings, none of them in Vilas Hall) became a stop at University Theatre (Vilas Hall), and the
-- map put its pin in the middle of the building. Its place's score was 18 of about 100 ("13 m from
-- its building"), and any score above 0 was enough. Being at a place also kept it from being
-- taken for waiting on the way (under 4 minutes), so it stayed a stop, mid-commute.
--   * A place needs a score of 30 or more (a real sign: the phone said its building, inside it, a
--     spot you taught, walked in right by it, or right at its edge). Over the last 30 days every
--     other short stop at one of your places scored 88 or more; only this one was under 30.
--   * The nearest of your places within 60 m of its building, when nothing else says where a
--     stop is: only for a long stay (2 hours+), as it was meant (a short one there was passing or
--     waiting by it).
--   * Stops of the last day tied to a place on less than that lose it (and the building that
--     came with it), so the next send works them out again.
-- Safe to run again.

create or replace function place_scored(p_lat double precision, p_lng double precision, p_radius double precision, p_bldg text,
                                        p_in_lat double precision, p_in_lng double precision)
returns uuid
language sql stable security invoker set search_path = public
as $$ select place_id from place_scores(p_lat, p_lng, p_radius, p_bldg, p_in_lat, p_in_lng) where score >= 30 order by score desc limit 1; $$;

create or replace function sync_one_stop(x lk_stop)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_id uuid;
  v_place uuid;
  v_pinned boolean;
  v_away boolean;
  v_outline jsonb;
  v_edge timestamptz;
  v_was uuid;
  v_keep boolean;
  v_bldg uuid;
  ft record;
  v_misread boolean;
  v_orig uuid;
  v_stale boolean;
  v_here uuid;
  v_middle boolean; -- (136) a long stay whose middle clearly says a place
  v_lat double precision; -- (137) the middle of the stay's own dots
  v_lng double precision;
  v_sm_lat double precision; -- (138) where the stay's still dots sat, and how sure that is
  v_sm_lng double precision;
  v_sm_n int;
  v_unc double precision;
  v_not uuid; -- (138) the place the stay's dots rule out
begin
    -- (137) A long stay goes by the place its dots clearly say, not the spot the phone sent.
    -- Dec 5, home all night: the phone's spot for the stop was inside Hamel Music Center. Its dots
    -- were never there: for hours they sat by your building's west wall, between Hamel's corner and
    -- your room (unclear: could be either), then for an hour in your room (clear: Home!). Where
    -- the still dots clearly say a place (the same 60+ as 136), the place they say most is the
    -- stay's, and its spot is the middle of those dots. Dots that say nothing clearly don't count.
    if coalesce(x.departed, now()) - x.arrived >= interval '15 minutes' then
      with d as (
        select round(p.lat::numeric, 4) as la, round(p.lng::numeric, 4) as ln, count(*) as n,
               avg(p.lat) as lat, avg(p.lng) as lng, avg(coalesce(p.accuracy_m, 20)) as acc
        from points p
        where p.user_id = auth.uid() and p.source = 'locokit' and p.at >= x.arrived and p.at <= coalesce(x.departed, now())
          and coalesce(p.speed_mps, 0) <= 0.8 and coalesce(p.accuracy_m, 0) <= 65
        group by 1, 2
      ), said as (
        select d.*, s.place_id from d
        cross join lateral (select ps.place_id, ps.score from place_scores(d.lat, d.lng, d.acc, null::text) ps order by ps.score desc limit 1) s
        where s.score >= 60
      ), top as (
        select place_id from said group by place_id order by sum(n) desc limit 1
      )
      select sum(lat * n) / sum(n), sum(lng * n) / sum(n) into v_lat, v_lng
        from said where place_id = (select place_id from top);
      if v_lat is not null then
        x.lat := v_lat;
        x.lng := v_lng;
        x.bldg := null;
      end if;
    end if;
    -- (138) Where a long stay's still dots sat, and how sure of it they are: twice the larger of
    -- how far they spread (most of them) and how sure each one was. No fixed distances: a tight
    -- cluster of good readings is sure to a few metres, a wobbly one isn't.
    if coalesce(x.departed, now()) - x.arrived >= interval '15 minutes' then
      select percentile_cont(0.5) within group (order by p.lat), percentile_cont(0.5) within group (order by p.lng),
             count(*), percentile_cont(0.5) within group (order by coalesce(p.accuracy_m, 20))
        into v_sm_lat, v_sm_lng, v_sm_n, v_unc
        from points p
        where p.user_id = auth.uid() and p.source = 'locokit' and p.at >= x.arrived and p.at <= coalesce(x.departed, now())
          and coalesce(p.speed_mps, 0) <= 0.8 and coalesce(p.accuracy_m, 0) <= 65;
      if v_sm_n >= 5 then
        select 2 * greatest(v_unc, percentile_cont(0.9) within group (order by meters_between(p.lat, p.lng, v_sm_lat, v_sm_lng)))
          into v_unc
          from points p
          where p.user_id = auth.uid() and p.source = 'locokit' and p.at >= x.arrived and p.at <= coalesce(x.departed, now())
            and coalesce(p.speed_mps, 0) <= 0.8 and coalesce(p.accuracy_m, 0) <= 65;
      else
        v_sm_lat := null;
      end if;
    end if;
    -- (136) Where you walked in only helps a short stop, whose middle can't be trusted. A stay of
    -- 15 minutes or more, whose middle clearly says a place (60+: inside it, a spot you taught,
    -- the phone said so), is that place. Dec 4, home at 10:30 PM: the walk up from University Ave
    -- passed right by Hamel Music Center's corner, and that one sign (88) beat Home's (84) for two
    -- hours in your own room, flipping back and forth as the arrival moved.
    v_middle := coalesce(x.departed, now()) - x.arrived >= interval '15 minutes'
                and coalesce((select max(score) from place_scores(x.lat, x.lng, x.radius, x.bldg)), 0) >= 60;
    v_here := case when v_middle then place_at(x.lat, x.lng, x.radius, x.bldg)
                   else place_at(x.lat, x.lng, x.radius, x.bldg, x.arrived) end;
    -- (138) A place whose building the stay's own dots clearly sat outside of isn't it, however it
    -- came up (the walk in passed its wall, or it's the nearest of yours). Dec 5: the walk to the
    -- Mitchell Theatre came down East Campus Mall, right along University Square's wall (SAC is in
    -- it); then two and a half hours of tight dots sat inside Vilas Hall, across the mall, 24 m
    -- from University Square, sure to about 14 m. It said SAC. The stop then goes by where its dots
    -- sat (and the building there gives its name).
    if v_sm_lat is not null and v_here is not null
       and exists (select 1 from places pl where pl.id = v_here and pl.outline is not null
                   and outline_distance(pl.outline, v_sm_lat, v_sm_lng) > v_unc) then
      v_not := v_here;
      v_here := null;
    end if;
    -- (103) At one of your bus stops (one you marked, within 50 m: 105): waiting for a ride, not a stop,
    -- however long the wait (up to 45 minutes) and however the ride shows in the dots. The trips
    -- either side join up into one Commute. (Kept if you moved the stop yourself.)
    if x.departed is not null and x.departed - x.arrived < interval '45 minutes'
       and near_bus_stop(x.lat, x.lng)
       -- (105) Never one of your places, or in a building: a bus stop right outside Memorial Union
       -- mustn't swallow half an hour inside it.
       and v_here is null
       and not exists (select 1 from visits vv where vv.user_id = auth.uid() and vv.lk_id = x.id
                       and (vv.place_id is not null or (vv.outline is not null and near_outline(vv.outline, x.lat, x.lng, 0))))
       and not exists (select 1 from visits vv where vv.user_id = auth.uid() and vv.lk_id = x.id and vv.pinned) then
      delete from visits where user_id = auth.uid() and lk_id = x.id;
      return;
    end if;
    -- Waiting on your way, not a stop: somewhere that isn't one of your places (a bus stop, a
    -- crossing, outside a building), and either
    --   - you got on something right there (within 3 minutes of leaving, the dots go 6 m/s+, ~13
    --     mph, a bus or a car, starting within 100 m of where you stood), and it was under 45
    --     minutes (a class, then a walk to the bus, isn't this: the ride starts further away); or
    --   - it was only a few minutes (under 4: a crossing; 046, was 8, which lost real short stops
    --     like 6 minutes in a shop).
    -- The trips either side join up into one Commute. (Kept if it's at one of your places, or you
    -- moved the stop yourself.)
    if x.departed is not null
       and (x.departed - x.arrived < interval '4 minutes'
            or (x.departed - x.arrived < interval '45 minutes'
                and exists (select 1 from points p where p.user_id = auth.uid() and p.source = 'locokit'
                            and p.at > x.departed and p.at < x.departed + interval '3 minutes' and p.speed_mps >= 6
                            and meters_between(p.lat, p.lng, x.lat, x.lng) <= 100)))
       -- (089) Only if you got there on foot. Driven to and driven away from is a place you went
       -- (Culver's, 27 minutes; a friend's place, 35): before, every stop on a drive was dropped.
       and not exists (select 1 from points p where p.user_id = auth.uid() and p.source = 'locokit'
                       and p.at < x.arrived and p.at > x.arrived - interval '3 minutes' and p.speed_mps >= 6)
       and building_place(x.lat, x.lng, 10) is null
       -- (114) Nor inside any building the phone found you in (not only your places'): two
       -- minutes in Walgreens on Lake St (Dec 2) was dropped as waiting on the way.
       and coalesce(x.bldg, 'none') = 'none'
       and not exists (select 1 from places pl where pl.user_id = auth.uid() and pl.outline is null and meters_between(pl.lat, pl.lng, x.lat, x.lng) <= 35)
       and not exists (select 1 from visits vv where vv.user_id = auth.uid() and vv.lk_id = x.id and vv.pinned) then
      delete from visits where user_id = auth.uid() and lk_id = x.id;
      return;
    end if;
    -- (138) Parking, not a stop: a few minutes (the same under 4 as a crossing, above) where you
    -- got out of a car (the dots go 6 m/s+, as above, in the 3 minutes before) and then went on
    -- foot (walking dots in the 3 minutes after, nothing that fast), not at one of your places.
    -- The drive and the walk on are one Commute. Dec 5: parked by Fried & Fabulous on Gorham,
    -- under four minutes sorting out the parking, then walked to SGD on State St; it showed as a
    -- stop at Fried & Fabulous. (089 still holds: driven to and driven away from is a place you
    -- went, and so is anything longer: a shop by where you parked isn't lost.)
    if x.departed is not null and x.departed - x.arrived < interval '4 minutes'
       and exists (select 1 from points p where p.user_id = auth.uid() and p.source = 'locokit'
                   and p.at < x.arrived and p.at > x.arrived - interval '3 minutes' and p.speed_mps >= 6)
       and exists (select 1 from points p where p.user_id = auth.uid() and p.source = 'locokit'
                   and p.at > x.departed and p.at < x.departed + interval '3 minutes' and p.speed_mps between 0.5 and 3)
       and not exists (select 1 from points p where p.user_id = auth.uid() and p.source = 'locokit'
                       and p.at > x.departed and p.at < x.departed + interval '3 minutes' and p.speed_mps >= 6)
       and building_place(x.lat, x.lng, 10) is null
       and place_at(x.lat, x.lng, x.radius, x.bldg) is null
       and not exists (select 1 from visits vv where vv.user_id = auth.uid() and vv.lk_id = x.id and vv.pinned) then
      delete from visits where user_id = auth.uid() and lk_id = x.id;
      return;
    end if;
    select id, place_id, pinned, outline into v_id, v_place, v_pinned, v_outline from visits where user_id = auth.uid() and lk_id = x.id;
    -- (113) A stop you moved yourself, that the phone has since made into a stop somewhere else
    -- (it reuses a stop: Chipotle, then the bus stop by Memorial Union, Dec 1): it keeps its own
    -- times. Before, it took the bus stop's, and the route to Chipotle went on to Langdon St and
    -- back. "Somewhere else": not in or at the stop's building (or, with none, its place's reach).
    v_away := false;
    if coalesce(v_pinned, false) then
      select not case when vv.outline is not null then near_outline(vv.outline, x.lat, x.lng, coalesce(x.radius, 0))
                      else meters_between(vv.lat, vv.lng, x.lat, x.lng) <= place_reach(100, x.radius) end
        into v_away from visits vv where vv.id = v_id;
      v_away := coalesce(v_away, false);
    end if;
    v_orig := v_place;
    -- (058) The building kept from before is only this stop's while the phone's spot is still in
    -- or at it (within the phone's own size for the stop). The phone moved the stop (it caught up:
    -- Theory, not the Book Store across the street): that building, and the place it brought,
    -- are dropped and worked out again from where the phone says now.
    v_stale := false;
    if not coalesce(v_pinned, false) and v_outline is not null
       and not near_outline(v_outline, x.lat, x.lng, coalesce(x.radius, 0)) then
      v_outline := null;
      v_stale := true;
    end if;
    v_was := v_place;
    v_keep := false;
    v_misread := false;
    -- A long stay (2 hours+) somewhere it was already one of your places keeps it while the
    -- phone's spot wobbles within 60 m of the building (overnight it drifts, e.g. across the
    -- alley), unless the spot is now at another of your places. That includes a stop that lost
    -- its place that way before this fix (its building's outline was kept): it gets it back.
    -- (And a new long stay just outside one of your places' buildings, with no place of its own:
    -- that place, the nearest.)
    -- (046: a stop in the same building as one of your places is that place, however short, even
    -- when the phone's spot drifted out onto the street: indoors, GPS wanders. Checked first, so
    -- the phone's spot can't take it away again.)
    if not coalesce(v_pinned, false) and v_outline is not null then
      v_bldg := same_building_place(v_outline);
      -- (136) ...unless that building came from where you walked in, and now you've stayed and
      -- the stop's middle clearly says somewhere else: the building it got at the start (Hamel's,
      -- from the walk past its corner) mustn't hold on to two hours at Home!.
      if v_bldg is not null and v_middle and v_here is not null and v_here <> v_bldg then
        v_bldg := null;
        v_outline := null;
      end if;
      if v_bldg is not null then
        if v_bldg is distinct from v_place then v_was := null; end if; -- (gets the place's spot: see the update)
        v_place := v_bldg;
        v_keep := true;
      end if;
    end if;
    -- (144) Only a long stay (2 hours+), as said above: a short one just outside a building is
    -- someone passing or waiting by it. Dec 8, a 2½-minute wait at the East Campus Mall bus stop
    -- got University Theatre (Vilas Hall, 13 m away), and being at a place kept it from being
    -- taken for waiting on the way.
    if v_place is null and not v_keep and not coalesce(v_pinned, false)
       and coalesce(x.departed, now()) - x.arrived >= interval '2 hours' then
      if v_here is null then
        select id into v_place from places pl where pl.user_id = auth.uid() and pl.outline is not null
          and near_outline(pl.outline, x.lat, x.lng, 60) order by meters_between(pl.lat, pl.lng, x.lat, x.lng) limit 1;
      end if;
    end if;
    if v_keep then
      null; -- (its building's place)
    elsif v_place is not null and not coalesce(v_pinned, false)
       and coalesce(x.departed, now()) - x.arrived >= interval '2 hours'
       and exists (select 1 from places pl where pl.id = v_place and pl.outline is not null
                   and near_outline(pl.outline, x.lat, x.lng, 60))
       and coalesce(v_here, v_place) = v_place then
      v_keep := true;
    elsif v_place is distinct from v_was then
      v_place := v_was;
    end if;
    -- Its place: kept only while it's still close enough (a place given by the old, looser
    -- rule to a stop next door, like Theory for Estacion Inka, is worked out again), unless you
    -- moved the stop yourself.
    if v_place is not null and not coalesce(v_pinned, false) and not v_keep
       and not at_place(v_place, x.lat, x.lng, x.radius) then
      v_place := null;
    end if;
    -- (054) Nothing else says where it is, and it's a spot the phone has misread before: the
    -- place you said it really was (once you corrected a stop there). Its building and spot too.
    if v_place is null and not coalesce(v_pinned, false) and v_here is null then
      v_place := misread_place(x.lat, x.lng, x.radius);
      if v_place is not null then
        v_keep := true;
        v_misread := true;
        v_was := null;
        v_outline := (select outline from places where id = v_place);
      end if;
    end if;
    -- (138) Nor by any of the ways a place gets kept or found below the score (its building from
    -- before, the nearest of yours, a long stay's place): if the stay's dots clearly sat outside
    -- its building, it isn't it, and neither is that building. Unless you moved the stop yourself.
    if v_sm_lat is not null and not coalesce(v_pinned, false) and not v_misread then
      if v_place is not null and exists (select 1 from places pl where pl.id = v_place and pl.outline is not null
                                         and outline_distance(pl.outline, v_sm_lat, v_sm_lng) > v_unc) then
        v_not := v_place;
        v_place := null;
        v_keep := false;
      end if;
      if v_not is not null then
        if v_outline is not null and not near_outline(v_outline, v_sm_lat, v_sm_lng, v_unc) then
          v_outline := null;
        end if;
        x.lat := v_sm_lat;
        x.lng := v_sm_lng;
        x.bldg := null;
      end if;
    end if;
    v_outline := coalesce(v_outline, (select outline from places where id = coalesce(v_place, v_here)));

    if v_misread then
      null; -- (the phone's times: its dots were never inside the real building)
    elsif v_outline is not null then
      -- In a building: when you walked in and out of it.
      ft := outline_times(v_outline, x.arrived, x.departed);
      -- (127) Or, earlier, when your walk ended at its wall: inside, the readings can slide off
      -- before the phone calls it a stop (Subway, Dec 4: you walked in at 10:02, the readings slid
      -- north into Genetics, and the stop began at 10:04; the two minutes in between were drawn as
      -- the walk going on past the door, up and back round to it).
      select w.at into v_edge from walked_in(x.arrived) w
        where w.at < ft.arr and w.at > x.arrived - interval '8 minutes'
          and outline_distance(v_outline, w.lat, w.lng) <= 12;
      x.arrived := coalesce(v_edge, ft.arr);
      x.departed := ft.dep;
      -- (138) Or earlier still, when you'd already been standing still at a spot you taught is this
      -- place (the phone misreads you there): from the first of those still dots, back to the
      -- last time you moved (within the same 15 minutes as 019). Dec 5: home at 6:07, the dots sat
      -- by the building's west wall, the spot you taught is Home!, until 6:16 when they crept
      -- inside; the stop began at 6:16 and the walk home took ten minutes for one block.
      if coalesce(v_place, v_here) is not null then
        select min(p.at) into v_edge from points p
          where p.user_id = auth.uid() and p.source = 'locokit' and p.at < x.arrived and p.at > x.arrived - interval '15 minutes'
            and coalesce(p.speed_mps, 0) <= 0.8
            and exists (select 1 from place_misreads m where m.user_id = auth.uid() and m.place_id = coalesce(v_place, v_here)
                        and meters_between(m.lat, m.lng, p.lat, p.lng) <= 2 * greatest(m.spread_m, coalesce(p.accuracy_m, 0)))
            and not exists (select 1 from points q where q.user_id = auth.uid() and q.source = 'locokit'
              and q.at > p.at and q.at < x.arrived
              and (coalesce(q.speed_mps, 0) > 0.8
                   or (outline_distance(v_outline, q.lat, q.lng) > 0
                       and not exists (select 1 from place_misreads m where m.user_id = auth.uid() and m.place_id = coalesce(v_place, v_here)
                                       and meters_between(m.lat, m.lng, q.lat, q.lng) <= 2 * greatest(m.spread_m, coalesce(q.accuracy_m, 0))))));
        if v_edge is not null then x.arrived := v_edge; end if;
      end if;
    else
      -- Otherwise (as in 019): when the route dots stopped moving close by, and last were still.
      select min(p.at) into v_edge from points p
        where p.user_id = auth.uid() and p.source = 'locokit' and p.at < x.arrived and p.at > x.arrived - interval '15 minutes'
          and meters_between(p.lat, p.lng, x.lat, x.lng) <= 70 and coalesce(p.speed_mps, 0) <= 0.8
          and not exists (select 1 from points q where q.user_id = auth.uid() and q.source = 'locokit'
            and q.at > p.at and q.at < x.arrived and (meters_between(q.lat, q.lng, x.lat, x.lng) > 70 or coalesce(q.speed_mps, 0) > 0.8));
      if v_edge is not null and v_edge < x.arrived - interval '20 seconds' then x.arrived := v_edge; end if;
      -- (051) And the other way: the phone called it while you were still walking up (dots after
      -- its arrival are still 70 m+ away): you arrived at the first dot that's really there.
      select min(p.at) into v_edge from points p
        where p.user_id = auth.uid() and p.source = 'locokit' and p.at >= x.arrived and p.at <= x.arrived + interval '15 minutes'
          and p.at < coalesce(x.departed, 'infinity') and meters_between(p.lat, p.lng, x.lat, x.lng) <= 50;
      if v_edge is not null and v_edge > x.arrived + interval '20 seconds'
         and exists (select 1 from points q where q.user_id = auth.uid() and q.source = 'locokit' and q.at >= x.arrived and q.at < v_edge
                     and meters_between(q.lat, q.lng, x.lat, x.lng) > 70 and (q.accuracy_m is null or q.accuracy_m <= 65)) then
        x.arrived := v_edge;
      end if;
      if x.departed is not null then
        select max(p.at) into v_edge from points p
          where p.user_id = auth.uid() and p.source = 'locokit' and p.at > x.departed and p.at < x.departed + interval '15 minutes'
            and meters_between(p.lat, p.lng, x.lat, x.lng) <= 70 and coalesce(p.speed_mps, 0) <= 0.8
            and not exists (select 1 from points q where q.user_id = auth.uid() and q.source = 'locokit'
              and q.at < p.at and q.at > x.departed and (meters_between(q.lat, q.lng, x.lat, x.lng) > 70 or coalesce(q.speed_mps, 0) > 0.8));
        if v_edge is not null and v_edge > x.departed + interval '20 seconds' then x.departed := v_edge; end if;
      end if;
    end if;

    begin
      if v_id is null then
        insert into visits (arrived_at, departed_at, lat, lng, accuracy_m, place_id, source, lk_id, outline, outline_checked)
          values (x.arrived, x.departed,
                  case when v_keep then (select lat from places where id = v_place) else x.lat end,
                  case when v_keep then (select lng from places where id = v_place) else x.lng end,
                  x.radius, case when v_keep then v_place else v_here end, 'locokit', x.id, v_outline, v_outline is not null);
      else
        -- Its times always follow the phone. Its spot too, unless you moved it or it's a named place.
        update visits set arrived_at = case when v_away then arrived_at else x.arrived end,
            departed_at = case when v_away then departed_at else x.departed end,
            accuracy_m = case when v_away then accuracy_m else x.radius end,
            -- (Got its place back: back on the place's spot.)
            -- (058: a different place than before: its spot too, not the old place's.)
            lat = case when v_pinned then lat when v_place is not null and (v_was is null or v_place is distinct from v_orig) then (select lat from places where id = v_place)
                       when v_place is not null then lat else x.lat end,
            lng = case when v_pinned then lng when v_place is not null and (v_was is null or v_place is distinct from v_orig) then (select lng from places where id = v_place)
                       when v_place is not null then lng else x.lng end,
            place_id = coalesce(v_place, v_here),
            outline = v_outline,
            outline_checked = case when v_stale then v_outline is not null else outline_checked or v_outline is not null end
          where id = v_id;
      end if;
    exception when unique_violation or check_violation then
      -- (086) Another stop starts at the very same moment (one you moved yourself, which stays):
      -- this one a second later, rather than not at all.
      begin
        if v_id is null then
          insert into visits (arrived_at, departed_at, lat, lng, accuracy_m, place_id, source, lk_id, outline, outline_checked)
            values (x.arrived + interval '1 second', x.departed, x.lat, x.lng, x.radius, coalesce(v_place, v_here),
                    'locokit', x.id, v_outline, v_outline is not null);
        end if;
      exception when unique_violation or check_violation then
        null; -- a bad one: skip it, send the rest
      end;
    end;
  -- (126) Worked out as the phone has it now.
  update visits set lk_sig = x.sig where user_id = auth.uid() and lk_id = x.id;
end $function$;

-- The ones already tied on less (the last day, not moved by you): untied, with the building
-- their place brought, to be worked out again on the next send (the phone sends the last 24
-- hours again each time, with what it knows that isn't kept here, like the building it said).
-- (Run as each stop's own user.)
do $$
declare
  v record;
  s double precision;
begin
  for v in select vv.* from visits vv
           where vv.place_id is not null and not vv.pinned and vv.source = 'locokit'
             and vv.arrived_at > now() - interval '1 day'
             and coalesce(vv.departed_at, now()) - vv.arrived_at < interval '2 hours' loop
    perform set_config('request.jwt.claims', json_build_object('sub', v.user_id::text)::text, true);
    select max(ps.score) into s
      from (select 1) one
      left join lateral (select w.lat, w.lng from arrival_spot(v.arrived_at) w limit 1) a on true
      cross join lateral place_scores(v.lat, v.lng, v.accuracy_m, null, a.lat, a.lng) ps
      where ps.place_id = v.place_id;
    if coalesce(s, 0) < 30 then
      update visits set place_id = null,
             outline = case when outline = (select outline from places where id = v.place_id) then null else outline end,
             outline_checked = case when outline = (select outline from places where id = v.place_id) then false else outline_checked end
        where id = v.id;
      raise notice 'untied % (% min) from its place: score %', v.arrived_at, round(extract(epoch from coalesce(v.departed_at, now()) - v.arrived_at) / 60), round(coalesce(s, 0));
    end if;
  end loop;
end $$;

insert into mbm_sql_runs (file) values ('144') on conflict (file) do update set ran_at = now();
