-- 121: Which place a stop is at, by one score (step 1 of 2: nothing changes yet).
-- Until now it's been a chain, first match wins: the building the phone said, then a building
-- the spot is inside, then a spot you taught, then a place nearby by its pin. Each link was right
-- on its own, but a new place could jump the queue in ways nobody meant (Dec 3: naming Hamel
-- flipped two stops at home to Hamel). Here every place gets points for each thing that says
-- you were there, and the most points wins:
--   100  the phone said you were in its building
--    92  a little place inside a big building, and you were right by it (Haven, in Naf Naf's block)
--    90  inside its building (+ up to 5 for the smaller building, when you're inside two)
--  60-80 a spot you taught was really this place (closer = more)
--   0-50 close to its building (within 15-40 m, by how sure the phone was), or to its pin when it
--        has no building (within its reach); none for a place with a building when the phone says
--        you were inside some other building
--   0-8  how much time you've spent there in the last 60 days (a tie-breaker between near ones)
-- No points at all: no place. The order of the old chain is kept (the points never let a weaker
-- kind of sign beat a stronger one), so it should agree almost everywhere; where it doesn't,
-- compare_place_scoring shows it. Step 2 (122) makes place_at use the score.
--
-- Try it:  select * from place_scores(43.07396, -89.39764, 10, 'none');   (every place's points, and why)
--          select * from compare_place_scoring(30);                      (stops of the last 30 days the two disagree on)
-- Run once; safe to run again.

-- Metres from a spot to a building (0 inside it).
create or replace function outline_distance(o jsonb, plat double precision, plng double precision)
returns double precision
language plpgsql
immutable
set search_path = public
as $$
declare
  n integer;
  j integer;
  k double precision := cos(radians(plat));
  ax double precision; ay double precision; bx double precision; by_ double precision;
  dx double precision; dy double precision; l double precision; u double precision;
  inside boolean := false;
  best double precision := 'infinity';
begin
  if o is null or jsonb_typeof(o) <> 'array' then return null; end if;
  n := jsonb_array_length(o);
  if n < 3 then return null; end if;
  j := n - 1;
  for i in 0 .. n - 1 loop
    ax := ((o->i->>1)::float8 - plng) * k * 111320;  ay := ((o->i->>0)::float8 - plat) * 110540;
    bx := ((o->j->>1)::float8 - plng) * k * 111320;  by_ := ((o->j->>0)::float8 - plat) * 110540;
    if (ay > 0) <> (by_ > 0) and ax + (0 - ay) * (bx - ax) / (by_ - ay) > 0 then inside := not inside; end if;
    dx := bx - ax; dy := by_ - ay; l := dx * dx + dy * dy;
    u := case when l > 0 then greatest(0, least(1, -(ax * dx + ay * dy) / l)) else 0 end;
    best := least(best, sqrt((ax + u * dx) ^ 2 + (ay + u * dy) ^ 2));
    j := i;
  end loop;
  return case when inside then 0 else best end;
end $$;

-- Every place's points for a stop at this spot (the phone's size for it, and the building it said).
create or replace function place_scores(p_lat double precision, p_lng double precision, p_radius double precision, p_bldg text)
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
           meters_between(p.lat, p.lng, p_lat, p_lng) as d_pin
    from places p where p.user_id = auth.uid()
  ), signs as (
    select pl.*,
      -- The phone said you were in its building.
      case when p_bldg = 'place:' || pl.id::text then 100 else 0 end as by_phone,
      -- Inside its building (the smaller of two you're inside gets a little more).
      case when pl.d_out = 0 then 90 + 5 * (1 - least(1, coalesce(pl.area, 0) / 20000)) else 0 end as inside,
      -- A little place inside a big building you're in, and you're right by it (116).
      case when exists (select 1 from pl b where b.id <> pl.id and b.d_out = 0 and b.outline is not null
                          and near_outline(b.outline, pl.lat, pl.lng, 0) and coalesce(pl.area, 0) * 5 < b.area)
                and (pl.d_pin <= 25 or coalesce(pl.d_out, 'infinity') <= 15) then 92 else 0 end as tucked_in,
      -- A spot you taught was really this place (054): the closest of them, by how sure both readings were.
      coalesce((select max(80 - 20 * meters_between(m.lat, m.lng, p_lat, p_lng) / (2 * greatest(m.spread_m, coalesce(p_radius, 0))))
                from place_misreads m
                where m.user_id = auth.uid() and m.place_id = pl.id
                  and meters_between(m.lat, m.lng, p_lat, p_lng) <= 2 * greatest(m.spread_m, coalesce(p_radius, 0))), 0) as taught,
      -- Close to its building, or its pin (no building). Not a place with a building when the
      -- phone says you were inside another one.
      case
        when pl.outline is not null and pl.d_out > 0 and coalesce(p_bldg, '') like 'osm:%' then 0
        when pl.outline is not null and pl.d_out > 0 then
          greatest(0, 50 * (1 - pl.d_out / greatest(15, least(40, coalesce(p_radius, 20)))))
        when pl.outline is null then greatest(0, 50 * (1 - pl.d_pin / place_reach(pl.radius_m, p_radius)))
        else 0 end as near,
      -- How much you've been there lately (hours in the last 60 days), a little.
      least(8, 2 * log(2, 1 + coalesce((select extract(epoch from sum(least(coalesce(v.departed_at, now()), now()) - v.arrived_at)) / 3600
                                        from visits v where v.user_id = auth.uid() and v.place_id = pl.id
                                          and v.arrived_at > now() - interval '60 days'), 0) / 5)) as known
    from pl
  )
  select s.id, s.name,
         greatest(s.by_phone, s.inside, s.tucked_in, s.taught, s.near) + case when greatest(s.by_phone, s.inside, s.tucked_in, s.taught, s.near) > 0 then s.known else 0 end,
         concat_ws(', ',
           case when s.by_phone > 0 then 'the phone said its building' end,
           case when s.inside > 0 then 'inside its building' end,
           case when s.tucked_in > 0 then 'right by it, inside a bigger building' end,
           case when s.taught > 0 then format('a spot you taught (%s)', round(s.taught::numeric)) end,
           case when s.near > 0 then format('%s m from its %s (%s)', round(coalesce(nullif(s.d_out, 0), s.d_pin)::numeric), case when s.outline is null then 'pin' else 'building' end, round(s.near::numeric)) end,
           case when s.known >= 1 then format('been there lately (+%s)', round(s.known::numeric)) end)
  from signs s
  where greatest(s.by_phone, s.inside, s.tucked_in, s.taught, s.near) > 0
  order by 3 desc;
$$;

-- The place with the most points, or none.
create or replace function place_scored(p_lat double precision, p_lng double precision, p_radius double precision, p_bldg text)
returns uuid
language sql
stable
security invoker
set search_path = public
as $$
  select place_id from place_scores(p_lat, p_lng, p_radius, p_bldg) where score > 0 order by score desc limit 1;
$$;

-- Your stops of the last few days the old chain (place_at) and the score disagree on: where the
-- phone had you (the middle of its still dots then), what each says, and the score's reasons.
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
    select s.*, place_at(s.lat, s.lng, s.accuracy_m, null) as a, place_scored(s.lat, s.lng, s.accuracy_m, null) as b
    from s where s.lat is not null
  )
  select x.arrived_at, (select name from places where id = x.place_id), (select name from places where id = x.a), (select name from places where id = x.b),
         (select string_agg(format('%s %s: %s', q.name, round(q.score::numeric), q.why), ' | ') from (select * from place_scores(x.lat, x.lng, x.accuracy_m, null) limit 3) q)
  from both_ x
  where x.a is distinct from x.b
  order by x.arrived_at desc;
$$;
