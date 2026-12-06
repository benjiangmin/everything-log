-- 141: the doors you use, learned from your own dots.
-- Dec 6: routes went into SAC from the north (no door there: you go in from the west), into the
-- Nick from the west, out of McDonald's the wrong side. OpenStreetMap's doors don't say which one
-- you use (it has them on every side of SAC). This hands the website your dots round your last
-- 60 arrivals at and departures from each place (6 minutes before to 4 after arriving, 4 before
-- to 6 after leaving); it works out where you crossed each building's wall (src/mbm/doors.ts) and
-- the route goes in and out by the doors you use. Nothing is saved: it's worked out each time.
-- Safe to run again.

create index if not exists visits_place_arrival on visits (place_id, arrived_at desc);

create or replace function door_dots(p_places uuid[])
returns table (place_id uuid, visit_id uuid, kind text, at timestamptz, lat double precision, lng double precision, acc double precision)
language sql
stable
security invoker
set search_path = public
as $$
  with recent as (
    select v.id, v.place_id, v.arrived_at, v.departed_at,
           row_number() over (partition by v.place_id order by v.arrived_at desc) as k
    from visits v
    where v.user_id = auth.uid() and v.place_id = any(p_places)
  ),
  windows as (
    select id, place_id, 'in'::text as kind, arrived_at - interval '6 minutes' as a, arrived_at + interval '4 minutes' as b from recent where k <= 60
    union all
    select id, place_id, 'out', departed_at - interval '4 minutes', departed_at + interval '6 minutes' from recent where k <= 60 and departed_at is not null
  )
  select w.place_id, w.id, w.kind, p.at, p.lat, p.lng, p.accuracy_m
  from windows w
  join points p on p.user_id = auth.uid() and p.at between w.a and w.b
  where p.accuracy_m is null or p.accuracy_m <= 30
  order by w.place_id, w.id, w.kind, p.at;
$$;

grant execute on function door_dots(uuid[]) to authenticated;

insert into mbm_sql_runs (file) values ('141') on conflict (file) do update set ran_at = now();
