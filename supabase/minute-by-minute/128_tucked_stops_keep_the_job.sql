-- 128: a job you tucked a stop under keeps going past it.
-- Merging Work, Commute, Getting subway, Commute, Work into one Work (the hover arrow) left Work
-- open from 9:21; the sync then ended it at 9:58 again, because you'd been to QQ's, somewhere
-- that isn't one of Work's places. A stop covered by an entry you wrote yourself, inside the job,
-- no longer ends it.

create or replace function end_jobs_on_leaving()
returns void
language plpgsql
security invoker
set search_path = public
as $function$
declare
  r record;
  nv record;
  v_left timestamptz;
begin
  -- A job with no places of its own (and that stops when commuting): as 027, it ends when you
  -- left the stop where you started it (once you've really gone).
  update blocks b set ended_at = v.departed_at, updated_at = now()
  from visits v
  where b.user_id = auth.uid() and v.user_id = auth.uid() and v.source = 'locokit'
    and v.departed_at is not null and v.departed_at > now() - interval '24 hours'
    and b.ended_at is null and b.source <> 'location'
    and b.started_at >= v.arrived_at - interval '2 minutes' and b.started_at < v.departed_at
    and exists (select 1 from job_prefs(b.activity_id) jp where jp.stop_on_commute and cardinality(jp.places) = 0)
    and exists (select 1 from points p where p.user_id = auth.uid() and p.source = 'locokit'
                and p.at > v.departed_at and p.at < v.departed_at + interval '20 minutes'
                and meters_between(p.lat, p.lng, v.lat, v.lng) > 150);

  -- A job with places: keeps going while you go between them; ends once you arrive somewhere
  -- else, from when you left the last stop before it.
  for r in
    select b.id, b.started_at, jp.places from blocks b cross join lateral job_prefs(b.activity_id) jp
    where b.user_id = auth.uid() and b.ended_at is null and b.source <> 'location'
      and b.started_at > now() - interval '24 hours'
      and jp.stop_on_commute and cardinality(jp.places) > 0
  loop
    select arrived_at into nv from visits
      where user_id = auth.uid() and arrived_at > r.started_at
        and (place_id is null or not (place_id = any (r.places)))
        -- (128) Not a stop you've put under this job: one where you wrote what you did there
        -- yourself (not something the app or your calendar started), after this job began. Work
        -- at Ag Hall, Getting subway at QQ's tucked under it, then Work again: Work goes on.
        and not exists (select 1 from blocks o where o.user_id = auth.uid() and o.source = 'manual'
                        and o.activity_id is distinct from (select activity_id from blocks where id = r.id)
                        and o.started_at >= r.started_at
                        and o.started_at <= visits.arrived_at + interval '2 minutes'
                        and coalesce(o.ended_at, 'infinity') >= coalesce(visits.departed_at, now()) - interval '2 minutes'
                        and not exists (select 1 from auto_starts s where s.user_id = auth.uid() and s.block_id = o.id))
      order by arrived_at limit 1;
    if not found then continue; end if;
    select max(departed_at) into v_left from visits
      where user_id = auth.uid() and departed_at > r.started_at and departed_at <= nv.arrived_at;
    update blocks set ended_at = greatest(coalesce(v_left, nv.arrived_at), started_at + interval '1 minute'), updated_at = now()
      where id = r.id;
  end loop;
end $function$;

insert into mbm_sql_runs (file) values ('128') on conflict (file) do update set ran_at = now();
