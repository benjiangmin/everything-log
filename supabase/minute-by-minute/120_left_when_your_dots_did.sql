-- 120: You left when your dots did (Dec 3). The phone ended the stop at Hamel Music Center at
-- 8:39, but your dots sat inside Hamel till 9:09, so the walk home looked like 45 minutes. A stop
-- in a building now runs on while your dots stay inside it (and keep coming), not just 15 minutes.
-- Run once; safe to run again. (Also ends Dec 3's Hamel stop at 9:09.)

create or replace function outline_times(o jsonb, p_arr timestamptz, p_dep timestamptz, out arr timestamptz, out dep timestamptz)
language plpgsql
stable
security invoker
set search_path = public
as $$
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
    if first_out is null or (select count(*) from points where user_id = auth.uid() and at > p_dep and at < first_out and near_outline(o, lat, lng)) > 0 then
      with after as (
        select at, near_outline(o, lat, lng) as inside, at - lag(at, 1, p_dep) over (order by at) as gap
        from points
        where user_id = auth.uid() and source = 'locokit' and at > p_dep and at <= p_dep + interval '6 hours'
      ), stop_at as (
        select min(at) as at from after where not inside or gap > interval '10 minutes'
      )
      select max(a.at) into t from after a, stop_at s where a.inside and (s.at is null or a.at < s.at);
      if t is not null and t > dep then dep := t; end if;
    end if;
  end if;
  if dep is not null and dep <= arr then
    arr := p_arr;
    dep := p_dep;
  end if;
end $$;

-- Dec 3, Hamel: till your last dot inside (9:09:03 pm, checked by hand: every dot from 8:39 till then
-- was inside, a minute or less apart).
update visits set departed_at = '2026-12-04T03:09:03Z'
  where id::text like '250f31cf%' and departed_at < '2026-12-04T03:09:03Z';
