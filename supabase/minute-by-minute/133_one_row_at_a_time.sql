-- 133: merging moves one entry down one row, and nothing else; rows can stack as deep as you like.
-- Dec 4: Getting subway went under a Commute (row 2), then that Commute under Work, and Getting
-- subway was pushed down to row 3 with it. Now each ↓ moves just the one entry: the Commute goes
-- to row 2 and splits back around Getting subway, which stays on row 2 beside it. (To put Getting
-- subway on row 3, its own ↓ again.) ↑ brings an entry (and what's right next to it on its row)
-- up one row: the entry it's under is cut around them.
-- Also: any entry between two of the same job can go under them, Commutes and long ones too (132's
-- half-hour limit is gone: you asked for it).
--
-- Rows: an entry's row is one below the smallest entry it's inside (block_parent). Two entries
-- are side by side on a row when they're inside the same one (or neither is inside anything).

create or replace function block_parent(p_block uuid)
returns uuid
language sql
stable
security invoker
set search_path = public
as $$
  select o.id from blocks x
  join blocks o on o.user_id = x.user_id and o.id <> x.id
    and o.started_at <= x.started_at and coalesce(o.ended_at, 'infinity') >= coalesce(x.ended_at, 'infinity')
    -- (Two with the very same times: the older id is the outer one, so they're never each other's.)
    and not (o.started_at = x.started_at and o.ended_at is not distinct from x.ended_at and o.id > x.id)
  where x.id = p_block and x.user_id = auth.uid()
  order by coalesce(o.ended_at, 'infinity') - o.started_at, o.started_at desc
  limit 1
$$;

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
  c record;
  v_parent uuid;
  v_cur timestamptz;
  v_pieces tstzrange[] := '{}';
  i int;
begin
  select * into m from blocks where id = p_block and user_id = auth.uid();
  if not found or m.ended_at is null then return false; end if;
  v_parent := block_parent(m.id);
  -- Right before it on its row: ends as it starts. (If a few do, the biggest.)
  select * into b from blocks
    where user_id = auth.uid() and id <> m.id and activity_id is not null
      and activity_id is distinct from m.activity_id and ended_at is not null
      and ended_at between m.started_at - interval '1 minute' and m.started_at + interval '1 minute'
      and started_at < m.started_at
      and block_parent(id) is not distinct from v_parent
    order by ended_at - started_at desc limit 1;
  if not found then return false; end if;
  -- Right after it on its row, the same job: starts as it ends.
  select * into a from blocks
    where user_id = auth.uid() and id not in (m.id, b.id) and activity_id = b.activity_id
      and started_at between m.ended_at - interval '1 minute' and m.ended_at + interval '1 minute'
      and coalesce(ended_at, 'infinity') > m.ended_at
      and block_parent(id) is not distinct from v_parent
    order by coalesce(ended_at, 'infinity') - started_at desc limit 1;
  if not found then return false; end if;

  -- What's under it stays on its row: it's cut around them (a Commute joined over Getting subway
  -- goes back to the two Commutes either side of it).
  v_cur := m.started_at;
  for c in
    select started_at, ended_at from blocks
    where user_id = auth.uid() and id <> m.id and ended_at is not null
      and started_at >= m.started_at and ended_at <= m.ended_at and block_parent(id) = m.id
    order by started_at
  loop
    if c.started_at > v_cur + interval '1 second' then v_pieces := v_pieces || tstzrange(v_cur, c.started_at); end if;
    v_cur := greatest(v_cur, c.ended_at);
  end loop;
  if m.ended_at > v_cur + interval '1 second' then v_pieces := v_pieces || tstzrange(v_cur, m.ended_at); end if;
  if cardinality(v_pieces) = 0 then
    delete from blocks where id = m.id;
  else
    -- (Yours now, if it was an automatic Commute: else the next sync would redraw it.)
    update blocks set started_at = lower(v_pieces[1]), ended_at = upper(v_pieces[1]),
        source = case when source = 'location' then 'manual' else source end, updated_at = now()
      where id = m.id;
    for i in 2..cardinality(v_pieces) loop
      insert into blocks (started_at, ended_at, activity_id, note, source, confirmed, place_id)
        values (lower(v_pieces[i]), upper(v_pieces[i]), m.activity_id, m.note,
                case when m.source = 'location' then 'manual' else m.source end, m.confirmed, m.place_id);
    end loop;
  end if;

  -- The two either side become one, over it. (Automatic Commutes being joined become yours.)
  update blocks set source = 'manual', updated_at = now() where id in (b.id, a.id) and source = 'location';
  update blocks set ended_at = a.ended_at, note = nullif(concat_ws(' · ', b.note, a.note), ''), updated_at = now() where id = b.id;
  delete from blocks where id = a.id;
  return true;
end $$;

create or replace function lift_out(p_block uuid)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  m record;
  w record;
  v_from timestamptz;
  v_to timestamptz;
  nf timestamptz;
  nt timestamptz;
begin
  select * into m from blocks where id = p_block and user_id = auth.uid();
  if not found or m.ended_at is null then return false; end if;
  -- The entry it's right under (the smallest it's inside).
  select * into w from blocks where id = block_parent(m.id);
  if not found or w.activity_id is not distinct from m.activity_id then return false; end if;
  -- …and what's next to it on its row (5 minutes apart or less), e.g. the Commutes either side.
  v_from := m.started_at;
  v_to := m.ended_at;
  for i in 1..50 loop
    select least(v_from, coalesce(min(started_at), v_from)), greatest(v_to, coalesce(max(ended_at), v_to)) into nf, nt from blocks
      where user_id = auth.uid() and id <> w.id and ended_at is not null
        and started_at >= w.started_at and ended_at <= coalesce(w.ended_at, 'infinity')
        and started_at <= v_to + interval '5 minutes' and ended_at >= v_from - interval '5 minutes'
        and block_parent(id) = w.id;
    exit when nf = v_from and nt = v_to;
    v_from := nf;
    v_to := nt;
  end loop;
  -- The one it was under: up to the first of them, and again from the last (or just one side,
  -- when they reach its start or its end).
  update blocks set source = 'manual', updated_at = now() where id = w.id and source = 'location';
  if v_from <= w.started_at + interval '1 second' and w.ended_at is not null and v_to >= w.ended_at - interval '1 second' then
    delete from blocks where id = w.id;
  elsif v_from <= w.started_at + interval '1 second' then
    update blocks set started_at = v_to, updated_at = now() where id = w.id;
  elsif w.ended_at is not null and v_to >= w.ended_at - interval '1 second' then
    update blocks set ended_at = v_from, updated_at = now() where id = w.id;
  else
    insert into blocks (started_at, ended_at, activity_id, note, source, confirmed, place_id)
      values (v_to, w.ended_at, w.activity_id, w.note, case when w.source = 'location' then 'manual' else w.source end, w.confirmed, w.place_id);
    update blocks set ended_at = v_from, updated_at = now() where id = w.id;
  end if;
  return true;
end $$;

insert into mbm_sql_runs (file) values ('133') on conflict (file) do update set ran_at = now();
