-- 101: Screen time can be pinned too (What others see → Pinned stats): your whole screen time,
-- or time in one app, for today / this week / month / year / all time. Run after 100; safe to
-- run again.

alter table profile_stats add column if not exists app text check (app is null or length(app) <= 80);
alter table profile_stats alter column ref drop not null;
alter table profile_stats drop constraint if exists profile_stats_kind_check;
alter table profile_stats add constraint profile_stats_kind_check check (kind in ('job', 'category', 'place_visits', 'place_time', 'screen', 'app_time'));
-- (Each kind with what it needs: a job / category / place, or an app's name; screen time, neither.)
alter table profile_stats drop constraint if exists profile_stats_what;
alter table profile_stats add constraint profile_stats_what check (
  (kind in ('job', 'category', 'place_visits', 'place_time') and ref is not null)
  or (kind = 'app_time' and app is not null)
  or kind = 'screen');

-- The apps you've used (for picking one to pin).
create or replace function my_screen_apps() returns jsonb
language sql stable security invoker set search_path = public as $$
  select coalesce(jsonb_agg(app order by app), '[]'::jsonb)
  from (select distinct app from phone_use where user_id = auth.uid() and kind = 'app' and app is not null) t;
$$;

create or replace function social_pinned_stats(p_user uuid, p_tz text default 'America/Chicago') returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  tz text := coalesce(nullif(p_tz, ''), 'America/Chicago');
  today date := (now() at time zone tz)::date;
  out jsonb := '[]'::jsonb;
  s record;
  d_from date;
  t_from timestamptz;
  step interval;
  n int;
  first_bucket timestamp;
  v_name text;
  v_color text;
  v_outline jsonb;
  v_value numeric;
  v_buckets jsonb;
begin
  if me is null or social_blocked(me, p_user) or not social_can_see(p_user, me, 'pins') then return null; end if;
  for s in select * from profile_stats where user_id = p_user order by position nulls last, created_at loop
    d_from := case s.span
      when 'day' then today
      when 'week' then today - extract(dow from today)::int
      when 'month' then date_trunc('month', today)::date
      when 'year' then date_trunc('year', today)::date
      else (date_trunc('month', today) - interval '11 months')::date end;
    t_from := case when s.span = 'all' then '-infinity'::timestamptz else (d_from::timestamp) at time zone tz end;
    -- The chart's buckets (local time).
    step := case s.span when 'day' then interval '1 hour' when 'year' then interval '1 month' when 'all' then interval '1 month' else interval '1 day' end;
    n := case s.span when 'day' then 24 when 'week' then 7 when 'month' then extract(day from (date_trunc('month', today) + interval '1 month - 1 day'))::int else 12 end;
    first_bucket := d_from::timestamp;
    v_name := null; v_color := null; v_outline := null; v_value := 0; v_buckets := '[]'::jsonb;

    if s.kind in ('job', 'category') then
      if s.kind = 'job' then
        select a.name, a.color into v_name, v_color from activities a left join categories c on c.id = a.category_id
          where a.id = s.ref and a.user_id = p_user and not a.private and not coalesce(c.private, false);
      else
        select c.name, c.color into v_name, v_color from categories c where c.id = s.ref and c.user_id = p_user and not c.private;
      end if;
      if v_name is null then continue; end if;
      with b as (
        select greatest(bl.started_at, t_from) as a, least(coalesce(bl.ended_at, now()), now()) as z
        from blocks bl join activities a on a.id = bl.activity_id
        where bl.user_id = p_user and coalesce(bl.ended_at, now()) > t_from
          and ((s.kind = 'job' and a.id = s.ref) or (s.kind = 'category' and a.category_id = s.ref and not a.private))
      ), g as (
        select i, (first_bucket + step * i) at time zone tz as ga, (first_bucket + step * (i + 1)) at time zone tz as gz
        from generate_series(0, n - 1) i
      )
      select coalesce(sum(extract(epoch from (b.z - b.a))) filter (where b.z > b.a), 0),
             (select coalesce(jsonb_agg(round(x)::int order by i), '[]'::jsonb) from (
                select g.i, coalesce(sum(extract(epoch from least(b2.z, g.gz) - greatest(b2.a, g.ga))) filter (where least(b2.z, g.gz) > greatest(b2.a, g.ga)), 0) as x
                from g left join b b2 on true group by g.i) q)
        into v_value, v_buckets
      from b;
    elsif s.kind in ('screen', 'app_time') then
      -- Screen time (018): the phone unlocked, all of it; or one app (its Shortcuts automation).
      v_name := case when s.kind = 'screen' then 'Screen time' else s.app end;
      if v_name is null then continue; end if;
      with b as (
        select greatest(u.started_at, t_from) as a, least(coalesce(u.ended_at, now()), now()) as z
        from phone_use u
        where u.user_id = p_user and coalesce(u.ended_at, now()) > t_from
          and ((s.kind = 'screen' and u.kind = 'phone') or (s.kind = 'app_time' and u.kind = 'app' and u.app = s.app))
      ), g as (
        select i, (first_bucket + step * i) at time zone tz as ga, (first_bucket + step * (i + 1)) at time zone tz as gz
        from generate_series(0, n - 1) i
      )
      select coalesce(sum(extract(epoch from (b.z - b.a))) filter (where b.z > b.a), 0),
             (select coalesce(jsonb_agg(round(x)::int order by i), '[]'::jsonb) from (
                select g.i, coalesce(sum(extract(epoch from least(b2.z, g.gz) - greatest(b2.a, g.ga))) filter (where least(b2.z, g.gz) > greatest(b2.a, g.ga)), 0) as x
                from g left join b b2 on true group by g.i) q)
        into v_value, v_buckets
      from b;
    else
      select p.name, p.outline, null into v_name, v_outline, v_color from places p where p.id = s.ref and p.user_id = p_user;
      if v_name is null then continue; end if;
      with b as (
        select v.arrived_at, greatest(v.arrived_at, t_from) as a, least(coalesce(v.departed_at, now()), now()) as z
        from visits v
        where v.user_id = p_user and v.place_id = s.ref and coalesce(v.departed_at, now()) > t_from
          and coalesce(v.departed_at, now()) - v.arrived_at >= interval '3 minutes'
      ), g as (
        select i, (first_bucket + step * i) at time zone tz as ga, (first_bucket + step * (i + 1)) at time zone tz as gz
        from generate_series(0, n - 1) i
      )
      select case when s.kind = 'place_visits' then count(*)::numeric else coalesce(sum(extract(epoch from (b.z - b.a))), 0) end,
             (select coalesce(jsonb_agg(round(x)::int order by i), '[]'::jsonb) from (
                select g.i, case when s.kind = 'place_visits'
                         then count(b2.arrived_at) filter (where b2.arrived_at >= g.ga and b2.arrived_at < g.gz)::numeric
                         else coalesce(sum(extract(epoch from least(b2.z, g.gz) - greatest(b2.a, g.ga))) filter (where least(b2.z, g.gz) > greatest(b2.a, g.ga)), 0) end as x
                from g left join b b2 on true group by g.i) q)
        into v_value, v_buckets
      from b;
    end if;

    out := out || jsonb_build_array(jsonb_build_object(
      'id', s.id, 'kind', s.kind, 'ref', s.ref, 'app', s.app, 'span', s.span, 'name', v_name, 'color', v_color,
      'outline', v_outline, 'value', round(v_value), 'buckets', v_buckets));
  end loop;
  return out;
end $$;
revoke all on function social_pinned_stats(uuid, text) from public, anon;
grant execute on function social_pinned_stats(uuid, text) to authenticated;
