-- 104: A job started at a stop keeps to the stop (Dec 1).
-- "Grabbing Chipotle" started itself when you named the stop Chimpote, at 12:21–12:31 (what the
-- phone had for it then). The phone then fixed the stop to 12:22–12:23, but the job stayed 10
-- minutes: the walk to the bus stop and the wait were in it, and the Commute after was 4 minutes.
-- Now that job follows its stop's times while you haven't changed it, and one started for a stop
-- that's already over gets the stop's end (not left running). The Commutes either side then
-- fill the rest. Run once; safe to run again. (start_for_you changes, from 075.)
-- Also (rebuild_day, from 089): a Commute follows its stops even when one of your entries runs
-- a little (under 2 minutes) over one of its ends; it starts or ends where yours does. A class
-- running 30 seconds past when you left kept the walk to Chipotle untracked.

alter table auto_starts add column if not exists block_id uuid;
alter table auto_starts add column if not exists visit_id uuid;
alter table auto_starts add column if not exists visit_lk text;
alter table auto_starts add column if not exists block_start timestamptz;
alter table auto_starts add column if not exists block_end timestamptz;

-- Ones from the last 3 days: their job (made in the same moment), and the stop at one of the
-- job's places it was for (the stop's id can change when the phone redoes it).
update auto_starts s set block_id = b.id, block_start = b.started_at, block_end = b.ended_at,
       visit_id = split_part(s.key, ':', 2)::uuid
  from blocks b
  where s.key like 'visit:%:%' and s.block_id is null and s.at > now() - interval '3 days'
    and b.user_id = s.user_id and b.created_at = s.at and b.activity_id::text = split_part(s.key, ':', 3);
update auto_starts s set visit_lk = v.lk_id
  from visits v where s.block_id is not null and s.visit_lk is null and v.id = s.visit_id;
-- (Its stop gone, redone with a new id: the stop at that job's place it overlaps.)
update auto_starts s set visit_id = v.id, visit_lk = v.lk_id
  from blocks b, visits v
  where s.block_id = b.id and s.visit_lk is null
    and not exists (select 1 from visits g where g.id = s.visit_id)
    and v.user_id = s.user_id and v.place_id is not null
    and v.place_id = any (coalesce((select coalesce(a.places, c.places) from activities a
                                     left join categories c on c.id = a.category_id where a.id = b.activity_id), '{}'))
    and v.arrived_at < coalesce(b.ended_at, 'infinity') and coalesce(v.departed_at, 'infinity') > b.started_at;

create or replace function start_for_you()
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  r record;
  v_block uuid;
  v_job uuid;
  v_start timestamptz;
begin
  if auth.uid() is null then return; end if;

  -- (104) A job that started itself at a stop follows the stop when its times change (the phone
  -- or you fixed when you were there): Chipotle went from 12:21–12:31 to 12:22–12:23 on Dec 1,
  -- and its job stayed 10 minutes, keeping the walk and the bus stop out of the Commute. Only
  -- while the job still has the times it was given (you haven't changed it), and only for a stop
  -- that's over.
  for r in
    select s.key, b.id as block, v.arrived_at, v.departed_at from auto_starts s
    join blocks b on b.id = s.block_id and b.user_id = auth.uid()
    cross join lateral (
      select vv.arrived_at, vv.departed_at from visits vv
      where vv.user_id = auth.uid()
        and (vv.id = s.visit_id or (s.visit_lk is not null and vv.lk_id = s.visit_lk))
        -- (Still at the job's place: the phone can reuse a stop for somewhere else entirely, as it
        -- did on Dec 1, and the job mustn't go with it.)
        and vv.place_id = any (coalesce((select jp.places from job_prefs(b.activity_id) jp), '{}'))
      order by (vv.id = s.visit_id) desc limit 1
    ) v
    where s.user_id = auth.uid() and s.key like 'visit:%' and s.at > now() - interval '3 days'
      and v.departed_at is not null and b.ended_at is not null
      and b.started_at = s.block_start and (s.block_end is null or b.ended_at = s.block_end)
      and (b.started_at <> v.arrived_at or b.ended_at <> v.departed_at)
  loop
    update blocks set started_at = r.arrived_at, ended_at = r.departed_at, updated_at = now() where id = r.block;
    update auto_starts set block_start = r.arrived_at, block_end = r.departed_at where user_id = auth.uid() and key = r.key;
  end loop;

  -- Its places.
  for r in
    select v.id as visit, v.arrived_at, v.departed_at, v.lk_id, a.id as job from visits v
    join activities a on a.user_id = auth.uid()
    cross join lateral job_prefs(a.id) jp
    where v.user_id = auth.uid() and v.arrived_at > now() - interval '24 hours' and v.place_id is not null
      and (v.departed_at is null or v.departed_at > v.arrived_at + interval '5 minutes')
      and jp.auto_start and v.place_id = any (jp.places)
      and not exists (select 1 from auto_starts s where s.user_id = auth.uid() and s.key = 'visit:' || v.id || ':' || a.id)
      and not exists (select 1 from blocks b where b.user_id = auth.uid() and b.activity_id = a.id
                      and b.started_at <= v.arrived_at + interval '5 minutes' and coalesce(b.ended_at, 'infinity') >= v.arrived_at)
    order by v.arrived_at
  loop
    insert into auto_starts (key) values ('visit:' || r.visit || ':' || r.job) on conflict do nothing;
    -- (Started a moment ago by an earlier stop in this same list: still going, so not again.)
    if exists (select 1 from blocks b where b.user_id = auth.uid() and b.activity_id = r.job
               and b.started_at <= r.arrived_at + interval '5 minutes' and coalesce(b.ended_at, 'infinity') >= r.arrived_at) then
      continue;
    end if;
    -- (104) A stop that's already over (you named it afterwards): the job is its time there, not
    -- from then on. And it's kept with the stop, to follow it (above).
    begin
      insert into blocks (started_at, ended_at, activity_id, source) values (r.arrived_at, r.departed_at, r.job, 'manual')
        returning id into v_block;
      update auto_starts set block_id = v_block, visit_id = r.visit, visit_lk = r.lk_id, block_start = r.arrived_at, block_end = r.departed_at
        where user_id = auth.uid() and key = 'visit:' || r.visit || ':' || r.job;
    exception when check_violation then null;
    end;
  end loop;

  -- Plans with a place: when you got there (up to 30 minutes early counts; earlier, its start),
  -- if that's before its end and not in the future.
  -- (A plan with no place of its own, for a job with places, e.g. Working out at the gym: it's
  -- at the job's places. That's how "only if it's on my calendar" works: arrive there while it's
  -- planned, and it starts.)
  for r in
    select e.id, e.title, e.starts_at, e.ends_at, v.arrived_at from calendar_events e
    left join lateral (select * from plan_spot(e.lat, e.lng, e.location) limit 1) s on true
    left join lateral (select jp.places from job_prefs(event_job(e.title)) jp) j on true
    join lateral (
      select vv.arrived_at from visits vv
      where vv.user_id = auth.uid() and vv.arrived_at < e.ends_at
        and coalesce(vv.departed_at, 'infinity') > greatest(e.starts_at - interval '30 minutes', vv.arrived_at)
        and (case when s.lat is not null then meters_between(vv.lat, vv.lng, s.lat, s.lng) <= 120
                  else vv.place_id = any (coalesce(j.places, '{}')) end)
      order by vv.arrived_at desc limit 1
    ) v on true
    where e.user_id = auth.uid() and not e.all_day and not e.skipped and e.started_block is null
      -- (Google Calendar's events start jobs unless you've turned that off, whether or not they're
      -- shown. 064: hiding them used to stop them starting too.)
      and (e.id like 'mbm:%' or not coalesce((select ignore_calendar from profiles where user_id = auth.uid()), false))
      and e.ends_at > now() - interval '24 hours' and e.ends_at - e.starts_at <= interval '16 hours'
      and length(btrim(e.title)) >= 1
  loop
    v_start := case when r.arrived_at >= r.starts_at - interval '30 minutes' then r.arrived_at else r.starts_at end;
    if v_start > now() or v_start >= r.ends_at then continue; end if;
    v_job := job_for_event(r.title);
    -- (An event you took off a job, e.g. from a calendar someone shares with you: nothing.)
    if v_job is null then continue; end if;
    -- (Already going, e.g. it started itself at its place: that's the one.)
    select id into v_block from blocks where user_id = auth.uid() and activity_id = v_job
      and started_at <= v_start + interval '10 minutes' and coalesce(ended_at, 'infinity') > v_start limit 1;
    if v_block is null then
      begin
        insert into blocks (started_at, ended_at, activity_id, source) values (v_start, null, v_job, 'calendar') returning id into v_block;
      exception when check_violation then continue;
      end;
    end if;
    update calendar_events set started_block = v_block where user_id = auth.uid() and id = r.id;
  end loop;

  perform end_jobs_on_leaving();
  perform end_at_event_end();
  perform tidy_round_trips(now() - interval '36 hours', now());
end $$;

create or replace function rebuild_day(p_from timestamptz, p_to timestamptz)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  r record;
  c_lat double precision;
  c_lng double precision;
  c_n integer := 0;
  c_at timestamptz[];
  c_sp double precision[];
  b record;
  v_end timestamptz;
  v_commute uuid;
  a record;
  st record;
  have_prev boolean := false;
  pv_e timestamptz;
  pv_lat double precision;
  pv_lng double precision;
  pv_n integer;
  v_lk_since timestamptz;
  v_pieces integer;
  v_start timestamptz;
  v_dist double precision;
  v_dots integer;
  v_s timestamptz;
  v_e timestamptz;
begin
  if auth.uid() is null then return; end if;
  perform set_config('mbm.rebuilding', '1', true); -- (so blocks_keep_yours knows these changes are automatic)
  select min(arrived_at) into v_lk_since from visits where user_id = auth.uid() and source = 'locokit';

  if v_lk_since is not null and p_to > v_lk_since then
    -- LocoKit days. An older stop still "open" from before LocoKit: you left it at the first dot
    -- well away from it (so the trip to the next stop gets its Commute and its route), or else
    -- when the next stop began. Also fixes one that was closed at the next stop before.
    update visits v set departed_at = greatest(v.arrived_at, least(
        (select min(n.arrived_at) from visits n where n.user_id = auth.uid() and n.arrived_at > v.arrived_at),
        (select min(p.at) from points p where p.user_id = auth.uid() and p.at > v.arrived_at
           and p.at < coalesce((select min(n.arrived_at) from visits n where n.user_id = auth.uid() and n.arrived_at > v.arrived_at), 'infinity')
           and meters_between(p.lat, p.lng, v.lat, v.lng) > 150)))
      where v.user_id = auth.uid() and v.source <> 'locokit' and v.arrived_at < p_to
        and coalesce(v.departed_at, 'infinity') > p_from - interval '1 day'
        and exists (select 1 from visits n where n.user_id = auth.uid() and n.source = 'locokit' and n.arrived_at > v.arrived_at)
        and (v.departed_at is null or v.departed_at = (
          select min(n.arrived_at) from visits n where n.user_id = auth.uid() and n.arrived_at > v.arrived_at));
  else
  create temp table if not exists _stays (s timestamptz, e timestamptz, lat double precision, lng double precision, n integer) on commit drop;
  truncate _stays;

  -- 1–2: walk the clean dots in order, grouping them into stays.
  for r in
    with d as (
      select at, lat, lng, speed_mps,
             lag(lat) over w as plat, lag(lng) over w as plng, lead(lat) over w as nlat, lead(lng) over w as nlng
      from points
      where user_id = auth.uid() and at >= p_from - interval '3 hours' and at < p_to
        and (accuracy_m is null or accuracy_m <= 65)
      window w as (order by at)
    )
    select at, lat, lng, speed_mps from d
    where not (plat is not null and nlat is not null
               and meters_between(plat, plng, lat, lng) > 150 and meters_between(lat, lng, nlat, nlng) > 150
               and meters_between(plat, plng, nlat, nlng) < 100)
    order by at
  loop
    if c_n > 0 and meters_between(r.lat, r.lng, c_lat, c_lng) <= 75 then
      c_lat := (c_lat * c_n + r.lat) / (c_n + 1);
      c_lng := (c_lng * c_n + r.lng) / (c_n + 1);
      c_n := c_n + 1;
      c_at := c_at || r.at;
      c_sp := c_sp || r.speed_mps;
      continue;
    end if;
    if c_n > 0 then
      b := stay_bounds(c_at, c_sp);
      v_end := coalesce(b.dep, greatest(c_at[c_n], r.at - make_interval(secs => meters_between(c_lat, c_lng, r.lat, r.lng) / greatest(coalesce(r.speed_mps, 1.4), 1.0))));
      if v_end - b.arr >= interval '5 minutes' then
        insert into _stays values (b.arr, v_end, c_lat, c_lng, c_n);
      end if;
    end if;
    c_lat := r.lat; c_lng := r.lng; c_n := 1; c_at := array[r.at]; c_sp := array[r.speed_mps];
  end loop;
  if c_n > 0 then
    b := stay_bounds(c_at, c_sp);
    if now() - c_at[c_n] < interval '2 hours' and b.dep is null and least(now(), p_to) - b.arr >= interval '5 minutes' then
      insert into _stays values (b.arr, null, c_lat, c_lng, c_n);
    elsif coalesce(b.dep, c_at[c_n]) - b.arr >= interval '5 minutes' then
      insert into _stays values (b.arr, coalesce(b.dep, c_at[c_n]), c_lat, c_lng, c_n);
    end if;
  end if;

  -- 3: the stops, fixed to match each stay.
  for st in select * from _stays order by s loop
    perform apply_stay(st.s, st.e, st.lat, st.lng, st.n);
  end loop;
  for st in select * from _stays order by s loop
    if have_prev and pv_e is not null and st.s > pv_e and st.n >= 2 and pv_n >= 2
       and meters_between(pv_lat, pv_lng, st.lat, st.lng) > 100 then
      update visits set departed_at = pv_e
        where user_id = auth.uid() and meters_between(lat, lng, pv_lat, pv_lng) <= 150
          and departed_at > pv_e and departed_at <= st.s and arrived_at < pv_e;
      begin
        update visits set arrived_at = st.s
          where user_id = auth.uid() and meters_between(lat, lng, st.lat, st.lng) <= 150
            and arrived_at >= pv_e and arrived_at < st.s and coalesce(departed_at, 'infinity') > st.s;
      exception when unique_violation then null;
      end;
    end if;
    have_prev := true;
    pv_e := st.e; pv_lat := st.lat; pv_lng := st.lng; pv_n := st.n;
  end loop;

  -- 3b
  perform close_open_stops(p_to);
  end if;

  -- 4: a Commute for each trip between two stops (somewhere else, within 3 hours; or longer, up to
  -- 16, when the phone has the trip's dots all the way: a 2.5-hour drive went untracked before).
  v_commute := activity_id_for('Commute');
  for a in
    with s as (
      select id, arrived_at, departed_at, lat, lng, source, place_id,
             lead(arrived_at) over w as next_at, lead(lat) over w as next_lat, lead(lng) over w as next_lng,
             lead(source) over w as next_source, lead(place_id) over w as next_place
      from visits where user_id = auth.uid() and arrived_at < p_to and coalesce(departed_at, 'infinity') > p_from - interval '3 hours'
      window w as (order by arrived_at)
    )
    select departed_at as left_at, next_at, source = 'locokit' and next_source = 'locokit' as lk,
           meters_between(lat, lng, next_lat, next_lng) as dist from s
    where departed_at is not null and next_at is not null
      and next_at - departed_at >= interval '30 seconds'
      and (next_at - departed_at <= interval '3 hours'
           or (next_at - departed_at <= interval '16 hours'
               and (select max(gap) from (
                      select t - lag(t) over (order by t) as gap from (
                        select p.at as t from points p where p.user_id = auth.uid() and p.at > departed_at and p.at < next_at
                        union all select departed_at union all select next_at) q) z) <= interval '20 minutes'))
      and (meters_between(lat, lng, next_lat, next_lng) > 100
           -- Next door (under 100 m apart, like home to the Chipotle across the street): still a
           -- trip when they're two different places and the phone saw you walking between them.
           or (place_id is not null and next_place is not null and place_id <> next_place
               and (select count(*) from points p where p.user_id = auth.uid()
                      and p.at > departed_at and p.at < next_at and p.speed_mps >= 0.8) >= 3))
  loop
    if exists (select 1 from dismissed where user_id = auth.uid() and started_at < a.next_at and ended_at > a.left_at) then
      continue;
    end if;
    -- LocoKit: a trip whose Commute got cut in pieces (by a stop LocoKit has since taken back) is
    -- one Commute again. Only automatic pieces, and only if there's nothing of yours in between.
    if a.lk then
      select count(*) into v_pieces from blocks
        where user_id = auth.uid() and activity_id = v_commute and source = 'location'
          and started_at < a.next_at and coalesce(ended_at, 'infinity') > a.left_at;
      if v_pieces >= 2 and not exists (
        select 1 from blocks where user_id = auth.uid() and started_at < a.next_at and coalesce(ended_at, 'infinity') > a.left_at
          and (activity_id is distinct from v_commute or source <> 'location')
      ) then
        delete from blocks where user_id = auth.uid() and activity_id = v_commute and source = 'location'
          and started_at < a.next_at and coalesce(ended_at, 'infinity') > a.left_at;
      end if;
    end if;
    -- When did the trip really start? If the phone has the trip's dots, when you left. If it
    -- missed the trip (no dots: the app wasn't running), the stop "ends" at its last dot, which
    -- can be long before you actually left: then the Commute is only as long as the trip takes
    -- (walking, or a bus for far ones), ending when you got there. The time before stays
    -- untracked, for you to fill in.
    v_start := a.left_at;
    if v_lk_since is not null and a.left_at >= v_lk_since then
      select count(*) into v_dots from points
        where user_id = auth.uid() and at > a.left_at and at < a.next_at and (accuracy_m is null or accuracy_m <= 65);
      if v_dots < 3 then
        v_dist := a.dist * 1.35; -- streets aren't straight
        v_start := greatest(a.left_at, a.next_at - make_interval(secs => greatest(120, v_dist / case when v_dist > 2500 then 5.0 else 1.3 end)));
        -- One made before this was added, covering the whole gap: shortened to match.
        update blocks set started_at = v_start, updated_at = now()
          where user_id = auth.uid() and activity_id = v_commute and source = 'location'
            and started_at >= a.left_at - interval '1 second' and started_at < v_start - interval '1 minute'
            and ended_at > v_start and ended_at <= a.next_at + interval '1 second';
      end if;
    end if;
    -- LocoKit trip with one automatic Commute for it (that you haven't moved), and nothing of
    -- yours in the way: it follows the stops' times as LocoKit fixes them, so the bar and the map agree.
    if a.lk then
      -- (104) One of yours just over an end of it (under 2 minutes: ATMO102 ran on 30 seconds past
      -- when the phone settled you'd left Noland, Dec 1): the Commute starts (or ends) where
      -- yours does, rather than not following at all. That left the walk to Chipotle untracked.
      v_s := greatest(v_start, coalesce((select max(yo.ended_at) from blocks yo where yo.user_id = auth.uid() and yo.source <> 'location'
                and yo.started_at < v_start and yo.ended_at > v_start and yo.ended_at <= v_start + interval '2 minutes'), v_start));
      v_e := least(a.next_at, coalesce((select min(yo.started_at) from blocks yo where yo.user_id = auth.uid() and yo.source <> 'location'
                and yo.started_at < a.next_at and yo.started_at >= a.next_at - interval '2 minutes'
                and coalesce(yo.ended_at, 'infinity') > a.next_at), a.next_at));
      if v_e > v_s then
        update blocks fit set started_at = v_s, ended_at = v_e, updated_at = now()
          where fit.user_id = auth.uid() and fit.activity_id = v_commute and fit.source = 'location' and fit.auto_fit
            and fit.started_at < a.next_at and coalesce(fit.ended_at, 'infinity') > a.left_at
            and (abs(extract(epoch from fit.started_at - v_s)) > 20 or abs(extract(epoch from coalesce(fit.ended_at, now()) - v_e)) > 20)
            and (select count(*) from blocks cc where cc.user_id = auth.uid() and cc.activity_id = v_commute
                   and cc.started_at < a.next_at and coalesce(cc.ended_at, 'infinity') > a.left_at) = 1
            and not exists (select 1 from blocks yo where yo.user_id = auth.uid() and yo.id <> fit.id
                   and yo.started_at < v_e and coalesce(yo.ended_at, 'infinity') > v_s and yo.source <> 'location');
      end if;
    end if;
    if exists (
      select 1 from blocks where user_id = auth.uid() and activity_id = v_commute
        and started_at < a.next_at and coalesce(ended_at, 'infinity') > v_start
    ) then continue; end if;
    update blocks set ended_at = v_start, updated_at = now()
      where user_id = auth.uid() and ended_at is null and started_at < v_start and activity_id is distinct from v_commute;
    insert into blocks (started_at, ended_at, activity_id, source, confirmed, auto_fit)
      values (v_start, a.next_at, v_commute, 'location', true, true);
  end loop;

  -- An entry you started at a stop and that leaving ended (at the phone's first idea of when you
  -- left) follows when the phone settles on a slightly later departure: it ends where that trip's
  -- Commute starts, so no sliver of untracked time sits between them. Only up to 2 minutes, and
  -- only with nothing else in between: one you stopped yourself well before leaving keeps its time.
  update blocks y set ended_at = c.started_at, updated_at = now()
    from visits v, blocks c
    where v.user_id = auth.uid() and v.source = 'locokit' and v.departed_at is not null
      and v.departed_at > p_from - interval '3 hours' and v.departed_at < p_to
      and c.user_id = auth.uid() and c.activity_id = v_commute and c.source = 'location'
      and c.started_at between v.departed_at - interval '2 seconds' and v.departed_at + interval '2 seconds'
      and y.user_id = auth.uid() and y.id <> c.id and y.source <> 'location' and y.activity_id is distinct from v_commute
      and y.started_at >= v.arrived_at - interval '2 minutes'
      and y.ended_at >= c.started_at - interval '2 minutes' and y.ended_at < c.started_at
      and not exists (select 1 from blocks z where z.user_id = auth.uid() and z.id not in (y.id, c.id)
                        and z.started_at < c.started_at and coalesce(z.ended_at, 'infinity') > y.ended_at);

  -- No automatic Commute runs through a stop.
  for a in
    select arrived_at, departed_at from visits
    where user_id = auth.uid() and departed_at is not null and arrived_at < p_to and departed_at > p_from - interval '3 hours'
  loop
    perform split_commute_at_stop(a.arrived_at, a.departed_at);
  end loop;
  perform set_config('mbm.rebuilding', '', true);
end $$;

