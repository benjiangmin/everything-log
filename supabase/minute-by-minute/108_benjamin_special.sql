-- 108: A seventh map look, "benjamin" (The Benjamin Special: Settings → Display → Map), saved to
-- your profile like the others. Run once; safe to run again.
alter table profiles drop constraint if exists profiles_map_look_check;
alter table profiles add constraint profiles_map_look_check
  check (map_look in ('clean', 'poster', 'pedromap', 'benjamin', 'outlined', 'lightblue', 'google'));
