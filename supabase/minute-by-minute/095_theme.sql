-- 095: Day / Night / Sun (Settings → Display), saved to your profile so every browser matches.
-- Run once; safe to run again.
alter table profiles add column if not exists theme text;
alter table profiles drop constraint if exists profiles_theme_check;
alter table profiles add constraint profiles_theme_check check (theme in ('day', 'night', 'sun'));
