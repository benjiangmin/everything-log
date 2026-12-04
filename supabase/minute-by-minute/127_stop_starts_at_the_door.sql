-- 127: A stop begins when your walk ended at its building (Dec 4).
-- You walked to Subway and in at 10:02; inside, the phone's readings slid 40 m north before it
-- called it a stop at 10:04. The stop (124 put it at Subway, by where you walked in) still began
-- at 10:04, so the walk ran on two more minutes through the slid readings: past the door, up
-- the street and back round to it, a loop that was never walked. Now a stop in a building begins
-- where your walking ended, when that was at its wall (within 12 m) in the 8 minutes before.
--   walked_in(arrived): when and where your last real walking before then ended (124's
--   arrival_spot is its spot).
-- (sync_one_stop, from 126.) Run once; safe to run again. Today's stops are worked out again at
-- the next send (they're from the last 6 hours).

create or replace function walked_in(p_arrived timestamptz)
returns table (at timestamptz, lat double precision, lng double precision)
language sql
stable
security invoker
set search_path = public
as $$
  with w as (
    select p.at, p.lat, p.lng, coalesce(p.speed_mps, 0) >= 0.6 as walking from points p
    where p.user_id = auth.uid() and p.source = 'locokit'
      and p.at between p_arrived - interval '8 minutes' and p_arrived + interval '2 minutes'
  ), runs as (
    select at, walking and (lag(walking) over o and lead(walking) over o
                            or lag(walking) over o and lag(walking, 2) over o
                            or lead(walking) over o and lead(walking, 2) over o) as really
    from w window o as (order by at)
  ), last_walk as (
    select max(at) as t from runs where really and at <= p_arrived
  )
  select max(last_walk.t), percentile_cont(0.5) within group (order by w.lat), percentile_cont(0.5) within group (order by w.lng)
  from w, last_walk
  where last_walk.t is not null and w.at >= last_walk.t and w.at <= last_walk.t + interval '90 seconds'
  having count(*) >= 2;
$$;

create or replace function arrival_spot(p_arrived timestamptz)
returns table (lat double precision, lng double precision)
language sql stable security invoker set search_path = public
as $$ select lat, lng from walked_in(p_arrived); $$;

CREATE OR REPLACE FUNCTION public.sync_one_stop(x lk_stop)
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
begin
    if x.departed is not null and x.departed < x.arrived then return; end if;
    v_here := place_at(x.lat, x.lng, x.radius, x.bldg, x.arrived);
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
      if v_bldg is not null then
        if v_bldg is distinct from v_place then v_was := null; end if; -- (gets the place's spot: see the update)
        v_place := v_bldg;
        v_keep := true;
      end if;
    end if;
    if v_place is null and not v_keep and not coalesce(v_pinned, false) then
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

insert into mbm_sql_runs (file) values ('127') on conflict (file) do update set ran_at = now();
