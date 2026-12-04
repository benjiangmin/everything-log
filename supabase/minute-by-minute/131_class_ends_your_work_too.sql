-- 131: a planned job takes over from a job tied to places even if you started that one yourself.
-- Dec 4: a Work you'd entered yourself (10:12, still going) ran on alongside ENTOM201, because
-- 123 only ended jobs the app had started. A job with places that stops when you commute is
-- about where you are, so it ends (from when you left, 130) when a plan starts somewhere else.
-- Jobs with no places, and a job whose own plan is still on, go on as before.
-- (start_for_you, from 130.)

CREATE OR REPLACE FUNCTION public.start_for_you()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  r record;
  v_block uuid;
  v_job uuid;
  v_start timestamptz;
  v_end timestamptz;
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
      -- (123) Only a job that ended at that stop. Work started at Ag Hall and went on at Russell
      -- Labs (both its places) mustn't be cut back to just the Ag Hall part.
      and b.ended_at <= v.departed_at + interval '2 minutes'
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
      -- (130) Not where a planned job took over as you got there (ENTOM201 at Russell Labs):
      -- the job it took over from ended as you left, and doesn't start again here.
      and not exists (select 1 from blocks o where o.user_id = auth.uid() and o.source = 'calendar' and o.activity_id <> a.id
                      and o.started_at between v.arrived_at - interval '1 minute' and v.arrived_at + interval '5 minutes')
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
      -- (123) What the app started for you gives way to what's next on your calendar, from when
      -- this starts: Work (started at Ag Hall) ends when ENTOM201 starts at Russell Labs, rather
      -- than running on through class. Not something you started yourself, and not one whose
      -- own plan is still on (two things planned at once both go on).
      -- (130) From when you left for it, if you walked in just as it started: Work ends as you
      -- leave Ag Hall, not when you get to Russell Labs, so the walk over is a Commute of its
      -- own between them rather than one tucked under Work. (Already there before it started:
      -- right as it starts, as before.)
      v_end := v_start;
      if v_start = r.arrived_at then
        select max(departed_at) into v_end from visits
          where user_id = auth.uid() and departed_at <= v_start and departed_at > v_start - interval '2 hours';
        v_end := coalesce(v_end, v_start);
      end if;
      update blocks b set ended_at = case when v_end > b.started_at then v_end else v_start end, updated_at = now()
        where b.user_id = auth.uid() and b.ended_at is null and b.id <> v_block and b.activity_id <> v_job
          and b.started_at < v_start and b.source <> 'location'
          -- (131) Or one you started yourself that's tied to its places (Work at Ag Hall and
          -- Russell Labs, stopping when you commute): you can't be at work and in class at once.
          -- Something with no places (music, a call) still goes on alongside.
          and (exists (select 1 from auto_starts s where s.user_id = auth.uid() and s.block_id = b.id)
               or exists (select 1 from job_prefs(b.activity_id) jp where jp.stop_on_commute and cardinality(jp.places) > 0)
               or exists (select 1 from calendar_events e where e.user_id = auth.uid() and e.started_block = b.id
                          and e.ends_at <= v_start + interval '10 minutes'))
          and not exists (select 1 from calendar_events e where e.user_id = auth.uid() and e.started_block = b.id
                          and e.ends_at > v_start + interval '10 minutes');
    end if;
    update calendar_events set started_block = v_block where user_id = auth.uid() and id = r.id;
  end loop;

  perform end_jobs_on_leaving();
  perform end_at_event_end();
  perform tidy_round_trips(now() - interval '36 hours', now());
end $function$;

insert into mbm_sql_runs (file) values ('131') on conflict (file) do update set ran_at = now();
