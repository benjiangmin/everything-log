-- Minute by Minute: merging two jobs that are really one (LG and Large group). The one you're on
-- stays, with its settings; the other one's entries, pins, place matches and calendar names come
-- over to it, and the other one goes. Then it takes the name you chose (either one's, or new).
-- Safe to run again.

create or replace function merge_jobs(p_keep uuid, p_gone uuid, p_name text)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  me uuid := auth.uid();
  gone activities%rowtype;
  v_name text := btrim(coalesce(p_name, ''));
begin
  if me is null then raise exception 'Not signed in'; end if;
  if p_keep = p_gone then raise exception 'Pick another job to merge with.'; end if;
  select * into gone from activities where id = p_gone and user_id = me;
  if not found or not exists (select 1 from activities where id = p_keep and user_id = me) then
    raise exception 'That job is gone.';
  end if;
  if v_name = '' then raise exception 'Give it a name.'; end if;
  if exists (select 1 from activities where user_id = me and id not in (p_keep, p_gone) and lower(btrim(name)) = lower(v_name)) then
    raise exception 'You already have a job called %.', v_name;
  end if;

  -- Everything of the other one's, to this one.
  update blocks set activity_id = p_keep, updated_at = now() where user_id = me and activity_id = p_gone;
  -- (Tables some setups never made: only where they're there.)
  if to_regclass('public.suggestion_dismissals') is not null then
    update suggestion_dismissals set activity_id = p_keep where user_id = me and activity_id = p_gone;
  end if;
  if to_regclass('public.place_job_matches') is not null then
    update place_job_matches set activity_id = p_keep where user_id = me and activity_id = p_gone;
  end if;
  if to_regclass('public.profile_stats') is not null then
    update profile_stats set ref = p_keep where user_id = me and kind = 'job' and ref = p_gone;
    delete from profile_stats a using profile_stats b
      where a.user_id = me and b.user_id = me and a.kind = 'job' and b.kind = 'job' and a.ref = p_keep and b.ref = p_keep
        and a.span = b.span and a.id > b.id; -- (pinned twice now, same span: once)
  end if;
  update profiles set pinned_jobs = (select coalesce(array_agg(distinct x), '{}') from unnest(array_replace(pinned_jobs, p_gone, p_keep)) x)
    where user_id = me and p_gone = any(pinned_jobs);
  -- (Its calendar names too, so its events still find it. And its old name, if it was synced.)
  update activities a set
    calendar_names = (select coalesce(array_agg(distinct x), '{}') from unnest(a.calendar_names || gone.calendar_names
                       || case when cardinality(gone.calendar_names) > 0 then array[gone.name] else '{}'::text[] end) x),
    calendar_ignore = (select coalesce(array_agg(distinct x), '{}') from unnest(coalesce(a.calendar_ignore, '{}') || coalesce(gone.calendar_ignore, '{}')) x)
    where a.id = p_keep and a.user_id = me;

  delete from activities where id = p_gone and user_id = me;
  update activities set name = v_name where id = p_keep and user_id = me;
end $$;

grant execute on function merge_jobs(uuid, uuid, text) to authenticated;
