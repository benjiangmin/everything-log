-- 094: A bigger part for the AI (Settings → AI).
-- 1. What the AI may do: off, suggest, or suggest and start jobs by itself (ai_mode; the old
--    on/off switch, ai_suggestions, follows it). And whether it may suggest jobs you don't have
--    yet ("Shopping" at Target): ai_new_jobs. Those are only made when used.
-- 2. Entries the AI started: blocks.by_ai (shown with a ✦). Changing one to another job, or
--    deleting it, is written down (ai_feedback) so the AI learns where it was wrong, and it's
--    yours from then on (no ✦).
-- Run once; safe to run again.

alter table profiles add column if not exists ai_mode text;
alter table profiles drop constraint if exists profiles_ai_mode_check;
alter table profiles add constraint profiles_ai_mode_check check (ai_mode in ('off', 'suggest', 'start'));
update profiles set ai_mode = case when ai_suggestions then 'suggest' else 'off' end where ai_mode is null;
alter table profiles add column if not exists ai_new_jobs boolean not null default true;

alter table blocks add column if not exists by_ai boolean not null default false;

create table if not exists ai_feedback (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  at timestamptz not null default now(),
  started_at timestamptz not null, -- (when the AI's entry began)
  place text, -- where you were then
  ai_job text, -- what the AI started
  your_job text -- what you changed it to (null: you deleted it)
);
alter table ai_feedback enable row level security;
drop policy if exists "own ai feedback" on ai_feedback;
create policy "own ai feedback" on ai_feedback for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create index if not exists ai_feedback_recent on ai_feedback (user_id, at desc);

-- (Where you were at a moment: your name for the place, or the phone's.)
create or replace function place_at(p_user uuid, p_at timestamptz) returns text
language sql stable security invoker set search_path = public as $$
  select coalesce(p.name, v.auto_name) from visits v left join places p on p.id = v.place_id
  where v.user_id = p_user and v.arrived_at <= p_at and coalesce(v.departed_at, 'infinity') > p_at
  order by v.arrived_at desc limit 1;
$$;

create or replace function ai_feedback_note() returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.by_ai then
      insert into ai_feedback (user_id, started_at, place, ai_job, your_job)
      values (old.user_id, old.started_at, place_at(old.user_id, old.started_at),
              (select name from activities where id = old.activity_id), null);
    end if;
    return old;
  end if;
  if old.by_ai and new.by_ai and new.activity_id is distinct from old.activity_id then
    insert into ai_feedback (user_id, started_at, place, ai_job, your_job)
    values (old.user_id, old.started_at, place_at(old.user_id, old.started_at),
            (select name from activities where id = old.activity_id), (select name from activities where id = new.activity_id));
    new.by_ai := false;
  end if;
  return new;
end $$;
drop trigger if exists blocks_ai_feedback_update on blocks;
create trigger blocks_ai_feedback_update before update of activity_id on blocks for each row execute function ai_feedback_note();
drop trigger if exists blocks_ai_feedback_delete on blocks;
create trigger blocks_ai_feedback_delete after delete on blocks for each row execute function ai_feedback_note();
