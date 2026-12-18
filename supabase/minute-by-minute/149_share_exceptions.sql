-- Minute by Minute: exceptions to what others see, person by person (Settings → What others see →
-- Exceptions). For one person, each part of your profile can be shown or hidden whatever your
-- general setting says; a part left out follows it. A block still wins over all of it.
--   share: {"now": "show" | "hide", "bar": …, "days": …, "pins": …, "map": …}

create table if not exists share_exceptions (
  user_id uuid not null references auth.users on delete cascade,
  viewer_id uuid not null references auth.users on delete cascade,
  share jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, viewer_id),
  check (user_id <> viewer_id)
);
alter table share_exceptions enable row level security;
drop policy if exists "your own exceptions" on share_exceptions;
create policy "your own exceptions" on share_exceptions for select using (user_id = auth.uid());

-- Who sees a part of your profile: 102's rules, with this person's exception first.
create or replace function social_can_see(owner uuid, viewer uuid, item text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  v_set text;
  v_ex text;
begin
  if owner = viewer then return true; end if;
  if viewer is null or social_blocked(owner, viewer) then return false; end if;
  select share->>item into v_ex from share_exceptions where user_id = owner and viewer_id = viewer;
  if v_ex = 'show' then return true; end if;
  if v_ex = 'hide' then return false; end if;
  select coalesce(share->>item, 'nobody') into v_set from profiles where user_id = owner;
  if item = 'map' then
    return (v_set = 'close' and social_follows(viewer, owner) and exists (select 1 from close_friends where user_id = owner and friend_id = viewer))
        or (v_set = 'followers' and social_follows(viewer, owner))
        or (v_set = 'mutuals' and social_follows(viewer, owner) and social_follows(owner, viewer));
  end if;
  return v_set = 'anyone'
      or (v_set = 'followers' and social_follows(viewer, owner))
      or (v_set = 'mutuals' and social_follows(viewer, owner) and social_follows(owner, viewer));
end $$;

-- Your exceptions: each person (as on Social) with theirs, newest first.
create or replace function my_share_exceptions() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(social_card(e.viewer_id) || jsonb_build_object('exceptions', e.share) order by e.created_at desc), '[]'::jsonb)
  from share_exceptions e
  where e.user_id = auth.uid() and exists (select 1 from profiles p where p.user_id = e.viewer_id);
$$;

-- Add someone, or change theirs (p_share: only show / hide for the parts above; anything else is
-- dropped, so that part follows your general setting). p_share null: take them off.
create or replace function set_share_exception(p_viewer uuid, p_share jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  clean jsonb := '{}'::jsonb;
  k text;
begin
  if me is null then raise exception 'not signed in'; end if;
  if p_viewer is null or p_viewer = me then raise exception 'not found'; end if;
  if p_share is null then
    delete from share_exceptions where user_id = me and viewer_id = p_viewer;
    return;
  end if;
  if not exists (select 1 from profiles where user_id = p_viewer) then raise exception 'not found'; end if;
  foreach k in array array['now', 'bar', 'days', 'pins', 'map'] loop
    if p_share->>k in ('show', 'hide') then clean := clean || jsonb_build_object(k, p_share->>k); end if;
  end loop;
  insert into share_exceptions (user_id, viewer_id, share) values (me, p_viewer, clean)
  on conflict (user_id, viewer_id) do update set share = excluded.share;
end $$;

grant execute on function my_share_exceptions() to authenticated;
grant execute on function set_share_exception(uuid, jsonb) to authenticated;
