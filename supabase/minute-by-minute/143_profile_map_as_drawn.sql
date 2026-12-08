-- 143: someone's map on their profile, drawn the same as on their own Day page.
-- Their profile drew the routes again from scratch, without what their Day page goes by (the place
-- as Google knows it, the door they use, their bus stops, trails and rated routes), so the two
-- didn't match (Dec 7: the walk home came in round the far side of the building on the profile).
--   * day_drawn: the routes as your Day page drew them, saved by it (today: whenever they change).
--     A profile shows these when they cover the day's trips; otherwise it draws them itself.
--   * For that, the profile's stops also carry the place as Google knows it and the door you use.
-- Safe to run again.

create table if not exists day_drawn (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  day date not null,
  trips jsonb not null,
  version text,
  drawn_at timestamptz not null default now(),
  primary key (user_id, day)
);
alter table day_drawn enable row level security;
drop policy if exists "own day_drawn" on day_drawn;
create policy "own day_drawn" on day_drawn for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create or replace function social_profile(p_user uuid, p_day date default null, p_tz text default 'America/Chicago') returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  tz text := coalesce(nullif(p_tz, ''), 'America/Chicago');
  today date := (now() at time zone tz)::date;
  d date := coalesce(p_day, today);
  d_from timestamptz;
  d_to timestamptz;
  out jsonb;
  pinned jsonb := '[]'::jsonb;
  can_days boolean;
  names boolean;
  routes boolean;
begin
  if me is null or social_blocked(me, p_user) or not exists (select 1 from profiles where user_id = p_user) then return null; end if;
  can_days := social_can_see(p_user, me, 'days');
  if can_days then
    select coalesce(jsonb_agg(day order by day desc), '[]'::jsonb) into pinned from shared_days where user_id = p_user and day < today;
  end if;
  -- Another day: only one they pinned, and only if they share pinned days with you (you: any day).
  if d <> today and me <> p_user and not (can_days and exists (select 1 from shared_days where user_id = p_user and day = d)) then
    d := today;
  end if;
  d_from := (d::timestamp) at time zone tz;
  d_to := ((d + 1)::timestamp) at time zone tz;
  select coalesce(share->>'map_names', 'on') <> 'off', coalesce(share->>'map_routes', 'on') <> 'off' into names, routes
    from profiles where user_id = p_user;
  out := social_card(p_user) || jsonb_build_object('day', d, 'today', d = today, 'pinned', pinned,
           'sees', jsonb_build_object('now', social_can_see(p_user, me, 'now'), 'bar', social_can_see(p_user, me, 'bar'),
                                      'stats', social_can_see(p_user, me, 'stats'), 'map', social_can_see(p_user, me, 'map'),
                                      'names', names, 'routes', routes));

  if d = today and social_can_see(p_user, me, 'now') then
    out := out || jsonb_build_object('now', (
      select jsonb_build_object('name', case when a.private or c.private then 'Busy' else coalesce(a.name, 'Something') end,
                                'color', case when a.private or c.private then '#b9ab9b' else coalesce(a.color, '#b9ab9b') end,
                                'since', b.started_at)
      from blocks b left join activities a on a.id = b.activity_id left join categories c on c.id = a.category_id
      where b.user_id = p_user and b.ended_at is null order by b.started_at desc limit 1));
    if out->'now' is null or out->'now' = 'null'::jsonb then
      out := out || jsonb_build_object('idle_since', (
        select max(b.ended_at) from blocks b where b.user_id = p_user and b.ended_at <= now() and b.ended_at > now() - interval '2 days'));
    end if;
  end if;

  if social_can_see(p_user, me, 'bar') then
    out := out || jsonb_build_object('bar', coalesce((
      select jsonb_agg(jsonb_build_object('start', greatest(b.started_at, d_from), 'end', least(coalesce(b.ended_at, now()), d_to),
                                          'name', case when a.private or c.private then 'Busy' else coalesce(a.name, 'Something') end,
                                          'color', case when a.private or c.private then '#b9ab9b' else coalesce(a.color, '#b9ab9b') end)
                       order by b.started_at)
      from blocks b left join activities a on a.id = b.activity_id left join categories c on c.id = a.category_id
      where b.user_id = p_user and b.started_at < d_to and coalesce(b.ended_at, now()) > d_from), '[]'::jsonb));
  end if;

  if social_can_see(p_user, me, 'stats') then
    out := out || jsonb_build_object('stats', coalesce((
      select jsonb_agg(jsonb_build_object('name', name, 'color', color, 'seconds', seconds) order by seconds desc)
      from (
        select case when a.private or c.private then 'Busy' else coalesce(a.name, 'Something') end as name,
               min(case when a.private or c.private then '#b9ab9b' else coalesce(a.color, '#b9ab9b') end) as color,
               sum(extract(epoch from least(coalesce(b.ended_at, now()), d_to) - greatest(b.started_at, d_from)))::int as seconds
        from blocks b left join activities a on a.id = b.activity_id left join categories c on c.id = a.category_id
        where b.user_id = p_user and b.started_at < d_to and coalesce(b.ended_at, now()) > d_from
        group by 1
      ) t where seconds > 0), '[]'::jsonb));
  end if;

  -- The map, as their own Day map draws it: stops (at their place's pin, with its building when
  -- names are shown), every route dot, a finished day's saved routes (034), and the routes as their
  -- Day page last drew them (143).
  if social_can_see(p_user, me, 'map') then
    out := out || jsonb_build_object(
      'stops', coalesce((
        select jsonb_agg(jsonb_build_object('id', v.id, 'arrived', v.arrived_at, 'departed', v.departed_at,
                                            'lat', coalesce(pl.lat, v.lat), 'lng', coalesce(pl.lng, v.lng),
                                            'name', case when names then coalesce(pl.name, v.auto_name) end,
                                            'outline', case when names then coalesce(pl.outline, v.outline) end,
                                            -- (143) What their own map routes by: the place as Google knows it, and the door they use.
                                            'google_id', case when names then pl.google_id end,
                                            'address', case when names then pl.real_address end,
                                            'door', case when names and pl.door_lat is not null then jsonb_build_array(pl.door_lat, pl.door_lng) end) order by v.arrived_at)
        from visits v left join places pl on pl.id = v.place_id
        where v.user_id = p_user and v.arrived_at < d_to and coalesce(v.departed_at, now()) > d_from), '[]'::jsonb));
    if routes then
      out := out || jsonb_build_object(
        'route', coalesce((
          select jsonb_agg(jsonb_build_array(round(lat::numeric, 6), round(lng::numeric, 6), at, accuracy_m, speed_mps, motion) order by at)
          from (select lat, lng, at, accuracy_m, speed_mps, motion from points
                where user_id = p_user and at >= d_from and at < d_to order by at limit 20000) t), '[]'::jsonb),
        'locked', (select trips from day_locks where user_id = p_user and day = d),
        -- (143) The routes as their own Day page last drew them.
        'drawn', (select jsonb_build_object('trips', trips, 'version', version, 'at', drawn_at) from day_drawn where user_id = p_user and day = d));
    end if;
  end if;
  return out;
end $$;

insert into mbm_sql_runs (file) values ('143') on conflict (file) do update set ran_at = now();
