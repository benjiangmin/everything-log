-- 092: A fourth map look, "pedromap" (Settings → Display → Map). Run once; safe to run again.
alter table profiles add column if not exists map_look text;
alter table profiles drop constraint if exists profiles_map_look_check;
alter table profiles add constraint profiles_map_look_check check (map_look in ('clean', 'poster', 'pedromap', 'google'));
