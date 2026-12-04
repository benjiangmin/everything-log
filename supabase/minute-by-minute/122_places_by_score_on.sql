-- 122: Which place a stop is at, by the score (step 2 of 2; 121 has how it's scored).
-- Checked first (Dec 4): over your stops of the last 30 days, the score and the old chain agreed
-- on every one, and on every stop case in the tests. From now on it's the score: one place for
-- what counts and how much, and place_scores(lat, lng, size, building) says why.
-- The old chain stays as place_at_chain, for comparing. Run once; safe to run again.

create or replace function place_at_chain(p_lat double precision, p_lng double precision, p_radius double precision, p_bldg text)
returns uuid
language sql
stable
security invoker
set search_path = public
as $$
  select smaller_place_inside(coalesce(
    (select id from places where user_id = auth.uid() and p_bldg like 'place:%' and id::text = substr(p_bldg, 7)),
    (select id from places where user_id = auth.uid() and outline is not null and near_outline(outline, p_lat, p_lng, 0)
      order by meters_between(lat, lng, p_lat, p_lng) limit 1),
    misread_place(p_lat, p_lng, p_radius),
    case when p_bldg like 'osm:%' then
      (select id from places where user_id = auth.uid() and outline is null
         and meters_between(lat, lng, p_lat, p_lng) <= place_reach(radius_m, p_radius)
       order by meters_between(lat, lng, p_lat, p_lng) limit 1)
    else place_for_stop(p_lat, p_lng, p_radius) end
  ), p_lat, p_lng);
$$;

create or replace function place_at(p_lat double precision, p_lng double precision, p_radius double precision, p_bldg text)
returns uuid
language sql
stable
security invoker
set search_path = public
as $$
  select place_scored(p_lat, p_lng, p_radius, p_bldg);
$$;

-- (Comparing now means the old chain against the score.)
create or replace function compare_place_scoring(p_days integer default 30)
returns table (arrived timestamptz, now_at text, chain_says text, score_says text, why text)
language sql
stable
security invoker
set search_path = public
as $$
  with s as (
    select v.arrived_at, v.place_id, v.accuracy_m,
           (select percentile_cont(0.5) within group (order by p.lat) from points p
              where p.user_id = auth.uid() and p.source = 'locokit' and p.at between v.arrived_at and coalesce(v.departed_at, now()) and coalesce(p.speed_mps, 0) <= 0.8) as lat,
           (select percentile_cont(0.5) within group (order by p.lng) from points p
              where p.user_id = auth.uid() and p.source = 'locokit' and p.at between v.arrived_at and coalesce(v.departed_at, now()) and coalesce(p.speed_mps, 0) <= 0.8) as lng
    from visits v
    where v.user_id = auth.uid() and v.arrived_at > now() - make_interval(days => p_days)
  ), both_ as (
    select s.*, place_at_chain(s.lat, s.lng, s.accuracy_m, null) as a, place_scored(s.lat, s.lng, s.accuracy_m, null) as b
    from s where s.lat is not null
  )
  select x.arrived_at, (select name from places where id = x.place_id), (select name from places where id = x.a), (select name from places where id = x.b),
         (select string_agg(format('%s %s: %s', q.name, round(q.score::numeric), q.why), ' | ') from (select * from place_scores(x.lat, x.lng, x.accuracy_m, null) limit 3) q)
  from both_ x
  where x.a is distinct from x.b
  order by x.arrived_at desc;
$$;
