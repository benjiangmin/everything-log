-- 142: no second stop beside the phone's on a new phone.
-- Dec 7, a new user's first night: two stops at the same place, both still going, 2.5 seconds apart.
-- The phone sends a stop once you've been there 3 minutes; before that, rebuild_day saw no phone
-- stops at all, took the day for one from before the iPhone tracker, and made a stop of its own
-- from their dots. The phone's stop came 8 seconds later and was saved beside it, and
-- nothing ever took the dots' one away (rebuild_day only ends one of those when a phone stop starts
-- after it; theirs started 2.5 seconds before). Only someone with no phone stops yet goes that way,
-- so only a new phone: never you.
--   * rebuild_day counts you as on the phone tracker from your first phone dot, not only your
--     first phone stop.
--   * A phone stop, saved or changed, takes away any stop made from the dots at the same time and
--     the same spot (within 75 m, or in its building): it's the same stop. Now, and from here on.
-- Safe to run again.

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
  -- (142) Since your first phone stop, or (none yet: just installed) your first phone dot. With
  -- only "since your first stop", a new phone's first few minutes went the old way, making its own
  -- stop from the dots, and the phone's stop came in seconds later beside it: two stops at once.
  v_lk_since := coalesce((select min(arrived_at) from visits where user_id = auth.uid() and source = 'locokit'),
                         (select min(at) from points where user_id = auth.uid() and source = 'locokit'));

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
      -- (111) Between two of your places, any walk counts, however quick (the Book Store to
      -- home across the street: 27 seconds, Dec 2, and it was left untracked).
      and (next_at - departed_at >= interval '30 seconds'
           or (place_id is not null and next_place is not null and place_id <> next_place))
      and (next_at - departed_at <= interval '3 hours'
           or (next_at - departed_at <= interval '16 hours'
               and (select max(gap) from (
                      select t - lag(t) over (order by t) as gap from (
                        select p.at as t from points p where p.user_id = auth.uid() and p.at > departed_at and p.at < next_at
                        union all select departed_at union all select next_at) q) z) <= interval '20 minutes'))
      and (meters_between(lat, lng, next_lat, next_lng) > 100
           -- Next door (under 100 m apart, like home to the Chipotle across the street): still a
           -- trip when they're two different places and the phone saw you walking between them.
           -- (111) Any dot on the move will do (it sends one every 10 m on the way: a quick walk
           -- has only one or two), not three.
           or (place_id is not null and next_place is not null and place_id <> next_place
               and exists (select 1 from points p where p.user_id = auth.uid()
                             and p.at > departed_at and p.at < next_at and p.speed_mps >= 0.5)))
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

  -- (115) No sliver of untracked time between a Commute and the stop it gets to (or leaves from):
  -- up to 5 minutes, with nothing else in it, and the Commute reaches the stop. (Dec 2: home from
  -- Haven ended at the last dot, 8:28, but you were home at 8:30; the minute and a half between
  -- showed as "Untracked, on the way".)
  update blocks c set ended_at = n.arrived_at, updated_at = now()
    from visits n
    where c.user_id = auth.uid() and c.activity_id = v_commute and c.source = 'location' and c.ended_at is not null
      and c.ended_at > p_from - interval '3 hours' and c.ended_at < p_to
      and n.user_id = auth.uid() and n.arrived_at > c.ended_at and n.arrived_at <= c.ended_at + interval '5 minutes'
      and n.arrived_at = (select min(m.arrived_at) from visits m where m.user_id = auth.uid() and m.arrived_at > c.started_at)
      and not exists (select 1 from blocks z where z.user_id = auth.uid() and z.id <> c.id
                        and z.started_at < n.arrived_at and coalesce(z.ended_at, 'infinity') > c.ended_at);
  update blocks c set started_at = v.departed_at, updated_at = now()
    from visits v
    where c.user_id = auth.uid() and c.activity_id = v_commute and c.source = 'location'
      and c.started_at > p_from - interval '3 hours' and c.started_at < p_to
      and v.user_id = auth.uid() and v.departed_at < c.started_at and v.departed_at >= c.started_at - interval '5 minutes'
      and v.departed_at = (select max(m.departed_at) from visits m where m.user_id = auth.uid() and m.departed_at <= c.started_at)
      and not exists (select 1 from blocks z where z.user_id = auth.uid() and z.id <> c.id
                        and z.started_at < c.started_at and coalesce(z.ended_at, 'infinity') > v.departed_at);

  -- No automatic Commute runs through a stop.
  for a in
    select arrived_at, departed_at from visits
    where user_id = auth.uid() and departed_at is not null and arrived_at < p_to and departed_at > p_from - interval '3 hours'
  loop
    perform split_commute_at_stop(a.arrived_at, a.departed_at);
  end loop;
  perform set_config('mbm.rebuilding', '', true);
end $$;

create or replace function drop_dot_twins()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  delete from visits v
    where v.user_id = new.user_id and v.id <> new.id and v.source = 'dots' and not v.pinned
      and v.arrived_at < coalesce(new.departed_at, 'infinity') and coalesce(v.departed_at, 'infinity') > new.arrived_at
      and (meters_between(v.lat, v.lng, new.lat, new.lng) <= 75
           or (new.outline is not null and outline_distance(new.outline, v.lat, v.lng) <= 0));
  return null;
end $$;

drop trigger if exists visits_drop_dot_twins on visits;
create trigger visits_drop_dot_twins
  after insert or update of arrived_at, departed_at, lat, lng, outline on visits
  for each row when (new.source = 'locokit')
  execute function drop_dot_twins();

-- The ones already there.
delete from visits v
  where v.source = 'dots' and not v.pinned
    and exists (select 1 from visits n where n.user_id = v.user_id and n.source = 'locokit'
                  and n.arrived_at < coalesce(v.departed_at, 'infinity') and coalesce(n.departed_at, 'infinity') > v.arrived_at
                  and (meters_between(v.lat, v.lng, n.lat, n.lng) <= 75
                       or (n.outline is not null and outline_distance(n.outline, v.lat, v.lng) <= 0)));

insert into mbm_sql_runs (file) values ('142') on conflict (file) do update set ran_at = now();
