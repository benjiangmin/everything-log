-- 147: a place's building looked up again every two weeks (Dec 15). Run after 146. Safe to run again.
--
-- A place's building outline was looked up once and kept as it was that day, while
-- OpenStreetMap's buildings keep being redrawn: two places in the same building could end up with
-- two versions of it. Now each place knows when its building was last looked up (outline_at), and
-- the server looks it up again when that's more than two weeks ago (the phone's background
-- check-in, a couple of places at a time). Not one you picked by hand (outline_by_hand). A look
-- that finds nothing keeps the building it had.

alter table places add column if not exists outline_at timestamptz;

-- (As in 032, and now noting when.)
create or replace function set_place_outline(p_place uuid, p_outline jsonb)
returns void
language sql
security invoker
set search_path = public
as $$
  update places set outline = case when jsonb_typeof(p_outline) = 'array' and jsonb_array_length(p_outline) >= 3 then p_outline else null end,
                    outline_checked = true,
                    outline_at = now()
  where id = p_place and user_id = auth.uid();
$$;

-- Looked up again: the new outline if one was found, else the one it had; never one picked by hand.
create or replace function refresh_place_outline(p_place uuid, p_outline jsonb)
returns void
language sql
security invoker
set search_path = public
as $$
  update places set outline = case when jsonb_typeof(p_outline) = 'array' and jsonb_array_length(p_outline) >= 3 then p_outline else outline end,
                    outline_checked = true,
                    outline_at = now()
  where id = p_place and user_id = auth.uid() and not outline_by_hand;
$$;

grant execute on function set_place_outline(uuid, jsonb) to authenticated;
grant execute on function refresh_place_outline(uuid, jsonb) to authenticated;
