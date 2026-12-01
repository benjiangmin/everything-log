-- 104: A job started at a stop keeps to the stop (Dec 1).
-- "Grabbing Chipotle" started itself when you named the stop Chimpote, at 12:21–12:31 (what the
-- phone had for it then). The phone then fixed the stop to 12:22–12:23, but the job stayed 10
-- minutes: the walk to the bus stop and the wait were in it, and the Commute after was 4 minutes.
-- Now that job follows its stop's times while you haven't changed it, and one started for a stop
-- that's already over gets the stop's end (not left running). The Commutes either side then
-- fill the rest. Run once; safe to run again. (start_for_you changes, from 075.)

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


