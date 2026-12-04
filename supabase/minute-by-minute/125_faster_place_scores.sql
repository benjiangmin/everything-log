-- 125: Faster place scores (Dec 4). Since 10:14 this morning nothing the phone sent got in:
-- "canceling statement due to statement timeout". Each send redoes the last day's stops, and
-- each stop asks which place it's at several times; the score (121, 124) worked out every one of
-- your places each time (its building's distance, the hours you've spent there), so a send took
-- longer than the database allows, and the stops, the Commutes after them and the jobs that start
-- themselves (Work, back at Ag Hall at 10:12) all waited. Now only the places that could be it
-- are scored, each stop asks once, and "still inside after the phone ended it" (120) reads
-- forward only until you'd left. Same answers. Run once; safe to run again.

create or replace function place_scores(p_lat double precision, p_lng double precision, p_radius double precision, p_bldg text,
                                        p_in_lat double precision, p_in_lng double precision)
returns table (place_id uuid, name text, score double precision, why text)
language sql
stable
security invoker
set search_path = public
as $$
  with pl as (
    select p.id, p.name, p.lat, p.lng, p.radius_m, p.outline,
           outline_area(p.outline) as area,
           outline_distance(p.outline, p_lat, p_lng) as d_out,
           meters_between(p.lat, p.lng, p_lat, p_lng) as d_pin,
           case when p_in_lat is null then null
                when p.outline is not null then outline_distance(p.outline, p_in_lat, p_in_lng)
                else greatest(0, meters_between(p.lat, p.lng, p_in_lat, p_in_lng) - 8) end as d_in
    from places p where p.user_id = auth.uid()
      -- (125) Only places that could be it: within about 400 m of the stop or where you walked
      -- in, the one the phone named, or one you taught at a spot right here. Working out every
      -- place's distances (and hours there) for every stop, on every send, ran past the
      -- database's time limit (Dec 4, 10:14 on: nothing the phone sent got in for an hour).
      and (abs(p.lat - p_lat) < 0.0036 and abs(p.lng - p_lng) < 0.005
           or p_in_lat is not null and abs(p.lat - p_in_lat) < 0.0036 and abs(p.lng - p_in_lng) < 0.005
           or p_bldg = 'place:' || p.id::text
           or exists (select 1 from place_misreads m where m.user_id = auth.uid() and m.place_id = p.id
                      and abs(m.lat - p_lat) < 0.002 and abs(m.lng - p_lng) < 0.003))
  ), signs as (
    select pl.*,
      case when p_bldg = 'place:' || pl.id::text then 100 else 0 end as by_phone,
      case when pl.d_out = 0 then 90 + 5 * (1 - least(1, coalesce(pl.area, 0) / 20000)) else 0 end as inside,
      case when exists (select 1 from pl b where b.id <> pl.id and b.d_out = 0 and b.outline is not null
                          and near_outline(b.outline, pl.lat, pl.lng, 0) and coalesce(pl.area, 0) * 5 < b.area)
                and (pl.d_pin <= 25 or coalesce(pl.d_out, 'infinity') <= 15) then 92 else 0 end as tucked_in,
      coalesce((select max(80 - 20 * meters_between(m.lat, m.lng, p_lat, p_lng) / (2 * greatest(m.spread_m, coalesce(p_radius, 0))))
                from place_misreads m
                where m.user_id = auth.uid() and m.place_id = pl.id
                  and meters_between(m.lat, m.lng, p_lat, p_lng) <= 2 * greatest(m.spread_m, coalesce(p_radius, 0))), 0) as taught,
      -- (124) You walked in by it.
      case when pl.d_in <= 12 then 88 - pl.d_in / 2 else 0 end as walked_in,
      case
        when pl.outline is not null and pl.d_out > 0 and coalesce(p_bldg, '') like 'osm:%' then 0
        when pl.outline is not null and pl.d_out > 0 then
          greatest(0, 50 * (1 - pl.d_out / greatest(15, least(40, coalesce(p_radius, 20)))))
        when pl.outline is null then greatest(0, 50 * (1 - pl.d_pin / place_reach(pl.radius_m, p_radius)))
        else 0 end as near,
      least(8, 2 * log(2, 1 + coalesce((select extract(epoch from sum(least(coalesce(v.departed_at, now()), now()) - v.arrived_at)) / 3600
                                        from visits v where v.user_id = auth.uid() and v.place_id = pl.id
                                          and v.arrived_at > now() - interval '60 days'), 0) / 5)) as known
    from pl
  ), totals as (
    select s.*,
           greatest(s.by_phone, s.inside, s.tucked_in, s.taught, s.walked_in, s.near) as best,
           -- (124) Two kinds of sign agreeing: a little more.
           (select count(*) from unnest(array[s.by_phone, s.inside, s.tucked_in, s.taught, s.walked_in, s.near]) x where x >= 50) as agree
    from signs s
  )
  select t.id, t.name,
         t.best + t.known + case when t.agree >= 2 then 5 else 0 end,
         concat_ws(', ',
           case when t.by_phone > 0 then 'the phone said its building' end,
           case when t.inside > 0 then 'inside its building' end,
           case when t.tucked_in > 0 then 'right by it, inside a bigger building' end,
           case when t.taught > 0 then format('a spot you taught (%s)', round(t.taught::numeric)) end,
           case when t.walked_in > 0 then format('you walked in %s m from it (%s)', round(t.d_in::numeric), round(t.walked_in::numeric)) end,
           case when t.near > 0 then format('%s m from its %s (%s)', round(coalesce(nullif(t.d_out, 0), t.d_pin)::numeric), case when t.outline is null then 'pin' else 'building' end, round(t.near::numeric)) end,
           case when t.agree >= 2 then 'two signs agree (+5)' end,
           case when t.known >= 1 then format('been there lately (+%s)', round(t.known::numeric)) end)
  from totals t
  where t.best > 0
  order by 3 desc;
$$;


-- (125) The phone's send: which place each stop is at, asked once per stop, not at every step.
CREATE OR REPLACE FUNCTION public.sync_locokit_visits(p_from timestamp with time zone, p_visits jsonb, p_gone text[] DEFAULT NULL::text[])
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  x record;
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
  v_sent text[];
  v_walks jsonb;
  v_here uuid; -- (125) which place this stop's at, asked once per stop
begin
  if auth.uid() is null then return; end if;

  -- (089) Walking around one spot, between drives or right next to a stop: you were there. The
  -- phone files it as part of the trip (it only calls a stop when you stay still): Target, 15
  -- minutes walking the aisles between two drives, wasn't a stop at all; Mayfair Mall was three
  -- short stops with an hour of walking between them. So, from the route dots the phone sent: a
  -- stretch of 4 minutes+ with no driving (a ride: 2 of 3 dots in a row 6 m/s+), where you were
  -- moving about (a quarter of the dots 0.5 m/s+) but going back and forth (it ended less than half
  -- as far from where it began as the way walked: a walk somewhere goes one way), with a drive or
  -- a stop on each side (within 3 minutes). It's sent along with the phone's stops, as a stop of
  -- its own ("walk:" + when it began), and joins the stop next to it (below).
  with stops as (
    select (e->>'arrived')::timestamptz as a, coalesce((e->>'departed')::timestamptz, now()) as d,
           -- (112) The phone's building, else one of your places' buildings it's at (as for joining
           -- below): without it, Target and the Book Store looked like one spot to walk around.
           coalesce(nullif(nullif(e->>'bldg', ''), 'none'),
                    'place:' || building_place((e->>'lat')::float8, (e->>'lng')::float8,
                                               greatest(15, least(40, coalesce((e->>'radius')::float8, 20))))) as bld
    from jsonb_array_elements(coalesce(p_visits, '[]')) e
    where e->>'arrived' is not null
  ), pts as (
    select p.at, p.lat, p.lng, coalesce(p.speed_mps, 0) as sp, p.accuracy_m as acc
    from points p
    where p.user_id = auth.uid() and p.source = 'locokit' and p.at > p_from
      and (p.accuracy_m is null or p.accuracy_m <= 65)
      and not exists (select 1 from stops s where p.at between s.a and s.d)
  ), r as (
    select *, (coalesce(lag(sp) over w, 0) >= 6)::int + (sp >= 6)::int + (coalesce(lead(sp) over w, 0) >= 6)::int >= 2 as ride,
           lag(at) over w as pat
    from pts window w as (order by at)
  ), r2 as (
    select *, lag(ride) over w as pride from r window w as (order by at)
  ), g as (
    select *, sum(case when pat is null or ride is distinct from pride or at - pat > interval '10 minutes'
                            or exists (select 1 from stops s where s.a > pat and s.a < at) then 1 else 0 end)
                over (order by at) as grp
    from r2
  ), g2 as (
    select *, lag(lat) over (partition by grp order by at) as qlat, lag(lng) over (partition by grp order by at) as qlng from g
  ), isl as (
    select grp, bool_and(ride) as ride, min(at) as a, max(at) as b,
           sum(case when qlat is null then 0 else meters_between(qlat, qlng, lat, lng) end) as path,
           avg((sp >= 0.5)::int) as walk,
           percentile_cont(0.5) within group (order by lat) as lat,
           percentile_cont(0.5) within group (order by lng) as lng,
           percentile_cont(0.5) within group (order by acc) as acc,
           (array_agg(lat order by at))[1] as flat, (array_agg(lng order by at))[1] as flng,
           (array_agg(lat order by at desc))[1] as llat, (array_agg(lng order by at desc))[1] as llng
    from g2 group by grp
  ), around as (
    select *, lag(ride) over o as before_ride, lag(b) over o as before_end, lead(ride) over o as after_ride, lead(a) over o as after_start
    from isl window o as (order by a)
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', 'walk:' || floor(extract(epoch from i.a))::bigint, 'arrived', i.a, 'departed', i.b,
                                               'lat', i.lat, 'lng', i.lng, 'radius', coalesce(i.acc, 20), 'walk', true)), '[]')
    into v_walks
  from around i
  where not i.ride and i.b - i.a >= interval '4 minutes' and i.walk >= 0.25
    -- (110) Around one spot, not from one building to another: the stops on either side, when
    -- the phone knows their buildings, are in the same one (Target, then up State St and back,
    -- then the Book Store: two buildings, so a walk between, not a stop).
    and not exists (select 1 from stops s1, stops s2
                    where s1.d <= i.a and s1.d >= i.a - interval '3 minutes'
                      and s2.a >= i.b and s2.a <= i.b + interval '3 minutes'
                      and s1.bld is not null and s2.bld is not null and s1.bld <> s2.bld)
    and meters_between(i.flat, i.flng, i.llat, i.llng) < 0.5 * i.path
    and (exists (select 1 from stops s where s.d <= i.a and s.d >= i.a - interval '3 minutes')
         or (i.before_ride and i.a - i.before_end <= interval '3 minutes'))
    and (exists (select 1 from stops s where s.a >= i.b and s.a <= i.b + interval '3 minutes')
         or (i.after_ride and i.after_start - i.b <= interval '3 minutes'))
    and not exists (select 1 from lk_removed r where r.user_id = auth.uid() and r.lk_id = 'walk:' || floor(extract(epoch from i.a))::bigint);
  p_visits := coalesce(p_visits, '[]') || v_walks;
  v_sent := array(select left(e->>'id', 64) from jsonb_array_elements(coalesce(p_visits, '[]')) e where e->>'id' is not null);

  -- One stop the phone split in two: back to one, from the first one's arrival (the joined stop
  -- keeps the later one's id and spot). Split when you moved a bit inside (a 10-second "trip"),
  -- or when the phone stopped recording for hours and started a new stop on waking up.
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'arrived', arrived, 'departed', departed, 'lat', lat, 'lng', lng, 'radius', radius, 'bldg', bldg) order by arrived), '[]')
    into p_visits
  from (
    -- (090) A piece you set yourself (its place, or moved it) is the one that stays: before, it
    -- couldn't be replaced, so the joined stop showed next to it (Mayfair twice).
    select (array_agg(id order by pin desc, arrived desc))[1] as id, min(arrived) as arrived,
           (array_agg(departed order by arrived desc))[1] as departed,
           -- Its spot: the piece inside one of your places' buildings, else the longest one (not
           -- the latest: a short piece on waking up can be across the street).
           (array_agg(lat order by (bid is not null) desc, coalesce(departed, now()) - arrived desc))[1] as lat,
           (array_agg(lng order by (bid is not null) desc, coalesce(departed, now()) - arrived desc))[1] as lng,
           (array_agg(radius order by arrived desc))[1] as radius,
           (array_agg(bld order by (bid is not null) desc, coalesce(departed, now()) - arrived desc))[1] as bldg
    from (
      -- (Joined when: less than 3 minutes apart, and either within 60 m, or both inside the same
      -- building of one of your places, however big. A place's 100 m radius isn't enough.)
      select *, sum(case when pdep is null then 1
                          -- (110) Two different buildings: two stops, however close or big (Target and
                          -- the Book Store, both on State St, Dec 2). By the buildings themselves,
                          -- not distances: the phone says which building each stop was in.
                          when bld is not null and pbld is not null and bld <> 'none' and pbld <> 'none' and bld <> pbld then 1
                          -- The same building, no drive between: one stay, whatever its size.
                          when bld is not null and bld <> 'none' and bld = pbld
                               and not exists (select 1 from points p where p.user_id = auth.uid() and p.source = 'locokit'
                                               and p.at > pdep and p.at < arrived and p.speed_mps >= 6) then 0
                          when (meters_between(lat, lng, plat, plng) > 60 and (bid is null or bid is distinct from pbid)
                                -- (089) A walk around right next to a stop is part of it. (090) So is
                                -- another stop you walked to (no drive in between), when neither is
                                -- one of your places and it's close (150 m: Walmart's far end).
                                -- Never across a drive: Target and Walmart were joined into one.
                                and not ((walk or pwalk or (bid is null and pbid is null and meters_between(lat, lng, plat, plng) <= 150))
                                         and arrived - pdep <= interval '3 minutes'
                                         and not exists (select 1 from points p where p.user_id = auth.uid() and p.source = 'locokit'
                                                         and p.at > pdep and p.at < arrived and p.speed_mps >= 6)))
                          -- Apart for a while: a new stop only if the dots show you went somewhere
                          -- in between (150 m+ away). None (the phone stopped recording while it
                          -- sat still, e.g. overnight) or only wobble: you never left. Up to 16 h.
                          -- (109) Or walked somewhere: dots on the move (walking pace) 60 m+ away.
                          -- Up and down State St between three shops never went 150 m from the
                          -- first, and all three were one stop.
                          or (arrived - pdep > interval '3 minutes'
                              and (arrived - pdep > interval '16 hours'
                                   or exists (select 1 from points p where p.user_id = auth.uid() and p.source = 'locokit'
                                              and p.at > pdep and p.at < arrived
                                              and (meters_between(p.lat, p.lng, plat, plng) > 150
                                                   or (meters_between(p.lat, p.lng, plat, plng) > 60 and coalesce(p.speed_mps, 0) >= 0.5
                                                       and (p.accuracy_m is null or p.accuracy_m <= 30)))))) then 1 else 0 end)
                  over (order by arrived) as grp
      from (
        select s0.*, lag(departed) over w as pdep, lag(lat) over w as plat, lag(lng) over w as plng, lag(bid) over w as pbid, lag(bld) over w as pbld,
               coalesce(lag(walk) over w, false) as pwalk
        from (
          select left(e->>'id', 64) as id, (e->>'arrived')::timestamptz as arrived, (e->>'departed')::timestamptz as departed,
                 (e->>'lat')::float8 as lat, (e->>'lng')::float8 as lng, (e->>'radius')::float8 as radius,
                 coalesce((e->>'walk')::boolean, false) as walk,
                 -- (110) Its building, as the phone found it: one of your places ("place:…"), a
                 -- building on the map ("osm:way/…"), or none (outdoors). Else one of your places'
                 -- buildings it's at, as before.
                 coalesce(nullif(e->>'bldg', ''),
                          'place:' || building_place((e->>'lat')::float8, (e->>'lng')::float8, greatest(15, least(40, coalesce((e->>'radius')::float8, 20))))) as bld,
                 exists (select 1 from visits vv where vv.user_id = auth.uid() and vv.lk_id = left(e->>'id', 64) and vv.pinned) as pin,
                 building_place((e->>'lat')::float8, (e->>'lng')::float8, greatest(15, least(40, coalesce((e->>'radius')::float8, 20)))) as bid
          from jsonb_array_elements(coalesce(p_visits, '[]')) e
          where e->>'id' is not null and e->>'lat' is not null and e->>'lng' is not null and e->>'arrived' is not null
            and not exists (select 1 from lk_removed r where r.user_id = auth.uid() and r.lk_id = e->>'id')
        ) s0
        window w as (order by arrived)
      ) s
    ) g
    group by grp
  ) m;

  -- (086) The pieces joined into a later one: their own rows go (the joined stop takes over, from
  -- the first piece's arrival). Left in, the first piece kept the arrival time, so the joined stop
  -- couldn't be saved (two stops can't start at the same moment) and was skipped: Home! from
  -- 12:26 AM showed as ending at 12:40 AM, and the rest of the day at home was missing (Nov 25).
  delete from visits v
    where v.user_id = auth.uid() and v.source = 'locokit' and not v.pinned
      and v.lk_id = any(v_sent)
      and not exists (select 1 from jsonb_array_elements(coalesce(p_visits, '[]')) e where e->>'id' = v.lk_id);

  -- (087) A stop the phone folded into another one (it does that all the time: a few minutes'
  -- "new stop" at home gets merged back into the long one) disappears from the phone without
  -- ever being listed as taken back, so its row stayed, open, forever: two "Home!" stops still
  -- going at once, you never "left" home, and the job you started there never stopped (Nov 25).
  -- So: a stop of ours the phone no longer sends, overlapping one it does send (what it was folded
  -- into), goes. (One that overlaps nothing it sends stays, as 069 wants: missing by chance.)
  delete from visits v
    where v.user_id = auth.uid() and v.source = 'locokit' and not v.pinned
      and coalesce(v.departed_at, 'infinity') > p_from
      and not (v.lk_id = any(v_sent))
      and exists (select 1 from jsonb_array_elements(coalesce(p_visits, '[]')) e
                  where (e->>'arrived')::timestamptz < coalesce(v.departed_at, 'infinity')
                    and coalesce((e->>'departed')::timestamptz, 'infinity') > v.arrived_at);

  -- (069) Only the stops the phone says it took back (p_gone) go. Before, any stop of the last
  -- day the phone didn't list was deleted, so a stop missing from one send for any reason (the
  -- phone mid-way through redoing it) was gone for good: SAC and an evening at home, Nov 22.
  -- (A phone app from before this sends no p_gone: as before.)
  delete from visits v
    where v.user_id = auth.uid() and v.source = 'locokit' and coalesce(v.departed_at, 'infinity') > p_from
      and case when p_gone is null
               then not exists (select 1 from jsonb_array_elements(coalesce(p_visits, '[]')) e where e->>'id' = v.lk_id)
               else v.lk_id = any(p_gone) end;

  -- (089) A walk-around found before that isn't found any more: gone. (110) And a short stay the
  -- phone found in a building, likewise.
  delete from visits v
    where v.user_id = auth.uid() and v.source = 'locokit' and not v.pinned and (v.lk_id like 'walk:%' or v.lk_id like 'short:%')
      and coalesce(v.departed_at, 'infinity') > p_from and not (v.lk_id = any(v_sent));

  for x in
    -- (060) A stop's spot: the middle of its own still dots (median: where you spent most of it),
    -- when there are enough of them; else the phone's. The phone's own center can stay where the
    -- stop began: sitting outside Theory for a bit, then two hours inside, it stayed on the
    -- sidewalk, and was named for the Book Store across the street.
    select left(e->>'id', 64) as id, (e->>'arrived')::timestamptz as arrived, (e->>'departed')::timestamptz as departed,
           coalesce(m.lat, (e->>'lat')::float8) as lat, coalesce(m.lng, (e->>'lng')::float8) as lng, (e->>'radius')::float8 as radius,
           nullif(e->>'bldg', '') as bldg
    from jsonb_array_elements(coalesce(p_visits, '[]')) e
    left join lateral (
      select percentile_cont(0.5) within group (order by p.lat) as lat,
             percentile_cont(0.5) within group (order by p.lng) as lng
      from points p
      where p.user_id = auth.uid() and p.source = 'locokit'
        and p.at >= (e->>'arrived')::timestamptz and p.at <= coalesce((e->>'departed')::timestamptz, now())
        and coalesce(p.speed_mps, 0) <= 0.8 and p.accuracy_m is not null
      having count(*) >= 5
    ) m on true
    where e->>'id' is not null and e->>'lat' is not null and e->>'lng' is not null
      and not exists (select 1 from lk_removed r where r.user_id = auth.uid() and r.lk_id = e->>'id')
    order by 2
  loop
    if x.departed is not null and x.departed < x.arrived then continue; end if;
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
      continue;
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
      continue;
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
      x.arrived := ft.arr;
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
  end loop;

  -- What starts for you here, and what you leaving stops (043).
  perform start_for_you();
end $function$;

-- (125) A stop in a building runs on while your dots stay inside (120), read until the first one out.
CREATE OR REPLACE FUNCTION public.outline_times(o jsonb, p_arr timestamp with time zone, p_dep timestamp with time zone, OUT arr timestamp with time zone, OUT dep timestamp with time zone)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare
  first_in timestamptz;
  last_out timestamptz;
  last_in timestamptz;
  first_out timestamptz;
  t timestamptz;
begin
  arr := p_arr;
  dep := p_dep;
  if o is null then return; end if;

  -- Arriving. (If the phone called the stop while you were still outside, the first dot in it
  -- within 10 minutes.)
  select min(at) into first_in from points
    where user_id = auth.uid() and at >= p_arr and at <= p_arr + interval '10 minutes' and at < coalesce(p_dep, 'infinity')
      and near_outline(o, lat, lng);
  select max(at) into last_out from points
    where user_id = auth.uid() and at >= p_arr - interval '15 minutes' and at <= coalesce(first_in, p_arr)
      and not near_outline(o, lat, lng);
  if last_out is not null then
    select min(at) into t from points
      where user_id = auth.uid() and at > last_out and at <= p_arr + interval '10 minutes' and at < coalesce(p_dep, 'infinity')
        and near_outline(o, lat, lng);
    if t is not null then arr := t; end if;
  end if;

  -- Leaving.
  if p_dep is not null then
    select max(at) into last_in from points
      where user_id = auth.uid() and at <= p_dep and at >= p_dep - interval '10 minutes' and at > arr
        and near_outline(o, lat, lng);
    select min(at) into first_out from points
      where user_id = auth.uid() and at >= coalesce(last_in, p_dep) and at <= p_dep + interval '15 minutes'
        and not near_outline(o, lat, lng);
    if first_out is not null then
      select max(at) into t from points
        where user_id = auth.uid() and at < first_out and at >= p_dep - interval '10 minutes' and at > arr
          and near_outline(o, lat, lng);
      if t is not null then dep := t; end if;
    end if;
    -- (120) Still in there well after the phone ended it (half an hour at Hamel after the recital,
    -- Dec 3: the phone called it over at 8:39, your dots sat inside till 9:09): you left at the
    -- last dot inside before the first one out, as long as the dots kept coming (no gap over 10
    -- minutes: a phone asleep says nothing), up to 6 hours on.
    -- (125) Read forward one dot at a time and stop at the first one outside (or a gap): it
    -- used to check every dot of the next 6 hours, for every stop, on every send, and with the
    -- rest that ran past the database's time limit (Dec 4).
    t := null;
    declare
      prev timestamptz := p_dep;
      pt record;
    begin
      for pt in
        select at, lat, lng from points
        where user_id = auth.uid() and source = 'locokit' and at > p_dep and at <= p_dep + interval '6 hours'
        order by at
      loop
        exit when pt.at - prev > interval '10 minutes' or not near_outline(o, pt.lat, pt.lng);
        t := pt.at;
        prev := pt.at;
      end loop;
    end;
    if t is not null and t > dep then dep := t; end if;
  end if;
  if dep is not null and dep <= arr then
    arr := p_arr;
    dep := p_dep;
  end if;
end $function$;
