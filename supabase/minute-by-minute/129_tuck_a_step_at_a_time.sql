-- 129: tucking goes a step at a time, and Commutes count.
-- Before, hovering an entry looked past Commutes for the job around it, and never put anything
-- under a Commute: Work, Commute, Getting subway, Commute, Work went under Work all at once. Now
-- it's only the two entries right next to it (a minute's slack each side), whatever they are:
-- Getting subway between two Commutes goes under one Commute; then that Commute, between two
-- Works, goes under one Work. Automatic Commutes that get joined (or tucked) become yours, so
-- the next sync doesn't redraw them.

create or replace function tuck_between(p_block uuid)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  m record;
  b record;
  a record;
begin
  select * into m from blocks where id = p_block and user_id = auth.uid();
  if not found or m.ended_at is null then return false; end if;
  -- Right before it: ends as it starts. (If a few do, the biggest: the one on top, not one
  -- already under it.)
  select * into b from blocks
    where user_id = auth.uid() and id <> m.id and activity_id is not null
      and activity_id is distinct from m.activity_id and ended_at is not null
      and ended_at between m.started_at - interval '1 minute' and m.started_at + interval '1 minute'
      and started_at < m.started_at
    order by ended_at - started_at desc limit 1;
  if not found then return false; end if;
  -- Right after it, the same job: starts as it ends.
  select * into a from blocks
    where user_id = auth.uid() and id not in (m.id, b.id) and activity_id = b.activity_id
      and started_at between m.ended_at - interval '1 minute' and m.ended_at + interval '1 minute'
      and coalesce(ended_at, 'infinity') > m.ended_at
    order by coalesce(ended_at, 'infinity') - started_at desc limit 1;
  if not found then return false; end if;
  -- What's between stays, under it, and automatic Commutes there (or being joined) become yours.
  update blocks set source = 'manual', updated_at = now()
    where user_id = auth.uid() and source = 'location' and started_at < a.started_at and coalesce(ended_at, 'infinity') > b.ended_at;
  update blocks set source = 'manual', updated_at = now() where id = b.id and source = 'location';
  update blocks set ended_at = a.ended_at, note = nullif(concat_ws(' · ', b.note, a.note), ''), updated_at = now() where id = b.id;
  delete from blocks where id = a.id;
  return true;
end $$;

insert into mbm_sql_runs (file) values ('129') on conflict (file) do update set ran_at = now();
