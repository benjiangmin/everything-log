-- 117: One small "last changed" time per person, so the website can ask "anything new?" with a
-- tiny query straight from your browser, instead of rebuilding the whole page every 30 seconds
-- (that was most of the website's server time: an open Day tab re-sent every dot of the day, twice
-- a minute, all day). Bumped by anything the Day page shows changing: entries, stops, dots,
-- places, bus stops, phone use, day locks. Run once; safe to run again.

create table if not exists mbm_changes (
  user_id uuid primary key references auth.users on delete cascade,
  at timestamptz not null default now()
);
alter table mbm_changes enable row level security;
drop policy if exists "own change stamp" on mbm_changes;
create policy "own change stamp" on mbm_changes for select using (user_id = auth.uid());

create or replace function note_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid;
begin
  if tg_op = 'DELETE' then uid := old.user_id; else uid := new.user_id; end if;
  if uid is null then return null; end if;
  -- (At most once every 2 seconds: a sync writes dozens of dots at once.)
  insert into mbm_changes (user_id, at) values (uid, now())
  on conflict (user_id) do update set at = excluded.at
    where mbm_changes.at < excluded.at - interval '2 seconds';
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['blocks', 'visits', 'points', 'places', 'bus_stops', 'phone_use', 'day_locks', 'activities'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists note_change on %I', t);
      execute format('create trigger note_change after insert or update or delete on %I for each row execute function note_change()', t);
    end if;
  end loop;
end $$;
