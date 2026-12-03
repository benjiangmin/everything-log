-- Your trails, counted by ground covered, not by dots. From Dec 2026 the phone sends a dot every
-- 4 m or 10 s on foot (was 10 m or 30 s): the same walk would count 2-3x as often, and pull new
-- walks onto it too hard. Each dot now counts for the ground (or time) since the one before, 10 m
-- or 30 s being one dot (as src/mbm/dotworth.ts does on the map). Old dots still count about 1.

drop function if exists trail_cells(double precision, double precision, double precision, double precision, timestamptz, integer);
create or replace function trail_cells(
  p_min_lat double precision, p_max_lat double precision,
  p_min_lng double precision, p_max_lng double precision,
  p_before timestamptz,
  p_days integer default 120
)
returns jsonb -- [[lat, lng, n, c2, s2], …] (one value, so it isn't cut off at 1000 rows)
language sql
stable
security invoker
set search_path = public
as $$
  with walk as (
    -- Walking-pace dots the phone was sure about, with the way you were heading (from the dot
    -- before, if it was close in time).
    select p.lat, p.lng,
           lag(p.lat) over w as plat, lag(p.lng) over w as plng, lag(p.at) over w as pat, p.at
    from points p
    where p.user_id = auth.uid() and p.source = 'locokit'
      and p.at < p_before and p.at > p_before - make_interval(days => greatest(1, least(p_days, 730)))
      and p.lat between p_min_lat and p_max_lat and p.lng between p_min_lng and p_max_lng
      and coalesce(p.accuracy_m, 99) <= 20
      and p.speed_mps between 0.6 and 2.6
    window w as (order by p.at)
  ), dir as (
    select lat, lng,
           -- The path's direction, doubled (so there and back count as the same path).
           atan2((lat - plat) * 110540, (lng - plng) * 111320 * cos(radians(lat))) * 2 as a2,
           meters_between(lat, lng, plat, plng) as step,
           extract(epoch from at - pat) as secs
    from walk
    where pat is not null and at - pat < interval '40 seconds'
  ), cell as (
    select floor(lat * 110540 / 6) as gy, floor(lng * 111320 * cos(radians(p_min_lat)) / 6) as gx,
           lat, lng, a2,
           least(1, greatest(step / 10, secs / 30)) as w
    from dir
    where step between 2 and 40
  )
  select coalesce(jsonb_agg(jsonb_build_array(round(la::numeric, 7), round(ln::numeric, 7), n, round(c2::numeric, 3), round(s2::numeric, 3))), '[]'::jsonb)
  from (
    select sum(w * lat) / sum(w) as la, sum(w * lng) / sum(w) as ln, round(sum(w)::numeric, 1) as n,
           sum(w * cos(a2)) / sum(w) as c2, sum(w * sin(a2)) / sum(w) as s2
    from cell
    group by gy, gx
    having sum(w) >= 1.75
    limit 30000
  ) t;
$$;
