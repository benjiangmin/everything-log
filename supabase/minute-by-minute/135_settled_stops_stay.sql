-- 135: a stop that's over and done with (left 6 hours ago or more) isn't taken away by a send.
-- Dec 3: the afternoon at Ag Hall (12:41-3:10 PM) disappeared on Dec 4 between 2:42 and 3:27 PM,
-- right as it reached 24 hours old, the edge of what the phone sends. The phone goes by when
-- LocoKit says the stop ended (just before 3 PM); we keep when you really left (3:10 PM). For
-- those few minutes the phone no longer sent it but we still counted it as in the window, and a
-- send that doesn't list a stop (or lists it as taken back) removes it. Settled stops (the same
-- 6 hours 126 uses to skip them) now stay. The phone's late reshuffles of an old stop are far
-- more likely to be an artifact than a real correction.
-- (drop_gone_stops, from 126.)

create or replace function settled_stop(p_departed timestamptz)
returns boolean
language sql
stable
as $$ select p_departed is not null and p_departed < now() - interval '6 hours' $$;

create or replace function drop_gone_stops(p_from timestamptz, p_visits jsonb, p_sent text[], p_gone text[])
returns void
language plpgsql
security invoker
set search_path = public
as $function$
declare
  v_sent text[] := p_sent;
begin

  -- (086) The pieces joined into a later one: their own rows go (the joined stop takes over, from
  -- the first piece's arrival). Left in, the first piece kept the arrival time, so the joined stop
  -- couldn't be saved (two stops can't start at the same moment) and was skipped: Home! from
  -- 12:26 AM showed as ending at 12:40 AM, and the rest of the day at home was missing (Nov 25).
  delete from visits v
    where v.user_id = auth.uid() and v.source = 'locokit' and not v.pinned
      and v.lk_id = any(v_sent)
      and not exists (select 1 from jsonb_array_elements(coalesce(p_visits, '[]')) e where e->>'id' = v.lk_id);

  -- (087) A stop the phone folded into another one (it does that all the time: a few minutes'
  -- "new stop" at home gets merged back into the long one) disappears from the phone without
  -- ever being listed as taken back, so its row stayed, open, forever: two "Home!" stops still
  -- going at once, you never "left" home, and the job you started there never stopped (Nov 25).
  -- So: a stop of ours the phone no longer sends, overlapping one it does send (what it was folded
  -- into), goes. (One that overlaps nothing it sends stays, as 069 wants: missing by chance.)
  delete from visits v
    where v.user_id = auth.uid() and v.source = 'locokit' and not v.pinned
      and coalesce(v.departed_at, 'infinity') > p_from
      and not (v.lk_id = any(v_sent))
      and not settled_stop(v.departed_at)
      and exists (select 1 from jsonb_array_elements(coalesce(p_visits, '[]')) e
                  where (e->>'arrived')::timestamptz < coalesce(v.departed_at, 'infinity')
                    and coalesce((e->>'departed')::timestamptz, 'infinity') > v.arrived_at);

  -- (069) Only the stops the phone says it took back (p_gone) go. Before, any stop of the last
  -- day the phone didn't list was deleted, so a stop missing from one send for any reason (the
  -- phone mid-way through redoing it) was gone for good: SAC and an evening at home, Nov 22.
  -- (A phone app from before this sends no p_gone: as before.)
  delete from visits v
    where v.user_id = auth.uid() and v.source = 'locokit' and coalesce(v.departed_at, 'infinity') > p_from
      and not settled_stop(v.departed_at)
      and case when p_gone is null
               then not exists (select 1 from jsonb_array_elements(coalesce(p_visits, '[]')) e where e->>'id' = v.lk_id)
               else v.lk_id = any(p_gone) end;

  -- (089) A walk-around found before that isn't found any more: gone. (110) And a short stay the
  -- phone found in a building, likewise.
  delete from visits v
    where v.user_id = auth.uid() and v.source = 'locokit' and not v.pinned and (v.lk_id like 'walk:%' or v.lk_id like 'short:%')
      and coalesce(v.departed_at, 'infinity') > p_from and not (v.lk_id = any(v_sent));
end $function$;

insert into mbm_sql_runs (file) values ('135') on conflict (file) do update set ran_at = now();
