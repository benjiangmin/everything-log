-- 134: the door you use, for a place.
-- Dec 4: into Steenbock the line went to its south-east corner; you go in the door facing Babcock
-- Dr. A place can now keep the door you use (door_lat, door_lng): the route goes in by it, unless
-- your dots clearly went in somewhere else that time. Left empty, doors are picked as before
-- (OpenStreetMap's, the one nearest your way).

alter table places add column if not exists door_lat double precision;
alter table places add column if not exists door_lng double precision;

insert into mbm_sql_runs (file) values ('134') on conflict (file) do update set ran_at = now();
