-- 093: The map's look (now six) and your routes' color (Settings → Display), saved to your profile
-- so the phone app's map uses them too. Covers 091 and 092. Run once; safe to run again.
alter table profiles add column if not exists map_look text;
alter table profiles add column if not exists map_route text;
alter table profiles drop constraint if exists profiles_map_look_check;
alter table profiles add constraint profiles_map_look_check
  check (map_look in ('clean', 'poster', 'pedromap', 'outlined', 'lightblue', 'google'));
alter table profiles drop constraint if exists profiles_map_route_check;
alter table profiles add constraint profiles_map_route_check
  check (map_route in ('mocha', 'black', 'white', 'red', 'orange', 'blue', 'green', 'purple'));
