-- 106: A bus stop keeps the stop it was made from (Dec 1).
-- "Not a bus stop" used to let the phone send the stop back: it came back as the phone had it
-- by then, which wasn't always the stop you'd had (a white dot with no route to it, and once
-- not at all). Now the stop is kept with the bus stop and put back just as it was.
-- Run once; safe to run again.

alter table bus_stops add column if not exists from_visit jsonb;
