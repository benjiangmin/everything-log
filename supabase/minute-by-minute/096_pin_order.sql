-- 096: Stats → pinned jobs in the order you drag them into. Run once; safe to run again.
alter table stat_pins add column if not exists position integer;
