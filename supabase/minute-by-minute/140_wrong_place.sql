-- 140: "Wrong place" on a stop. You say where you really were (a place you pick from the search,
-- one of yours, or just a name), and only the stop moves there. The place it was wrongly at is
-- never changed: set_stop_place could turn it into the place you picked (it reused your place if
-- it had no Google link yet, or any of yours within 40 m), so correcting Chipotle to Mochi Mochi
-- across the street could have made your Chipotle into Mochi Mochi. A new place gets your name for
-- it, if you gave one; one you already have keeps its own.

create or replace function stop_was_really(p_visit uuid, p_own text, p_place uuid, p_real jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v visits%rowtype;
  v_place uuid;
  v_new boolean := false;
  g text := nullif(btrim(p_real->>'google_id'), '');
  nm text := left(nullif(btrim(p_real->>'name'), ''), 200);
  la double precision := (p_real->>'lat')::double precision;
  ln double precision := (p_real->>'lng')::double precision;
  own text := nullif(btrim(coalesce(p_own, '')), '');
  pl record;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select * into v from visits where id = p_visit and user_id = auth.uid();
  if v.id is null then raise exception 'That stop is gone'; end if;

  if p_place is not null then
    select id into v_place from places where id = p_place and user_id = auth.uid();
    if v_place is null then raise exception 'That place is gone'; end if;
  elsif p_real is not null then
    if nm is null or la is null or ln is null then raise exception 'That place has no location.'; end if;
    -- (The same actual place you already have: that one. Never the one it was wrongly at.)
    if g is not null then
      select id into v_place from places where user_id = auth.uid() and google_id = g and id is distinct from v.place_id;
    end if;
    if v_place is null then
      insert into places (name, own_name, real_name, real_address, google_id, lat, lng, outline, outline_checked)
        values (left(coalesce(own, nm), 80), own, nm, p_real->>'address', g, la, ln, known_outline(la, ln), known_outline(la, ln) is not null)
        returning id into v_place;
      v_new := true;
    end if;
  else
    if own is null then raise exception 'Search for where you were, or type a name.'; end if;
    -- (Just a name: one of yours nearby already called that, else a new place where the stop is.)
    select id into v_place from places
      where user_id = auth.uid() and lower(name) = lower(own) and id is distinct from v.place_id
        and meters_between(lat, lng, v.lat, v.lng) <= 300
      order by meters_between(lat, lng, v.lat, v.lng) limit 1;
    if v_place is null then
      insert into places (name, own_name, lat, lng, radius_m) values (own, own, v.lat, v.lng, 100) returning id into v_place;
      v_new := true;
    end if;
  end if;
  if v_place = v.place_id then raise exception 'That''s the place it''s at already.'; end if;

  select * into pl from places where id = v_place;
  -- The stop is there now, and stays (the phone's next guess doesn't move it).
  update visits set place_id = v_place, lat = pl.lat, lng = pl.lng, outline = pl.outline,
         outline_checked = pl.outline is not null, pinned = true
    where id = v.id;
  return v_place;
end $$;

insert into mbm_sql_runs (file) values ('140') on conflict (file) do update set ran_at = now();
