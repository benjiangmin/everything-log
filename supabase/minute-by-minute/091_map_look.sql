-- 091: The map's look (profile menu → Map: clean, poster or google), saved to your profile so the
-- phone app's map uses it too. Run once; safe to run again.
alter table profiles add column if not exists map_look text check (map_look in ('clean', 'poster', 'google'));
