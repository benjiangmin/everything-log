# Tests

Two sets, both offline, both run on your own days, so their data never goes in this repository
(it's where you went). It lives in a folder of its own, `MBM_FIXTURES` (default `../mbm-fixtures`):

```
mbm-fixtures/
  routes/YYYY-MM-DD.json   a day saved from the Day page (window.__mbmCapture())
  routes/checks.json       what really happened: "went past here", "never here"
  routes/_baseline/        the last drawing accepted for each day
  stops/*.json             stop cases: places, dots, the phone's send, what each stop should be
```

- `npm run test:stops`: every SQL file in `supabase/minute-by-minute` loaded into a real Postgres
  (PGlite, in memory), then each stop case played in. `MBM_SQL_UPTO=118` loads only up to that file,
  to see a case fail the way it did before a fix.
- `npm run test:routes`: each saved day drawn from scratch (`drawDayFresh` in `src/mbm/draw.ts`,
  what the map runs), compared with its baseline (how far each trip moved) and its checks.
  `--accept` takes the run as the new baseline, once you've looked at what moved.
- `npm run test:speed`: how long the phone's send takes on each route-test day (sent twice:
  everything, then only what's new). A change that makes it slow fails here, not on your phone.
- `npm test`: all three. Run before pushing a change to how stops or routes work.

New SQL files end with `insert into mbm_sql_runs (file) values ('NNN') on conflict (file) do update
set ran_at = now();`, so the database says which have been run (the stop tests check for it).

## Adding a day

1. Open the day on the Day page (signed in), then in the browser's console run `__mbmCapture()`.
   It draws the day from scratch and downloads `mbm-fixture-YYYY-MM-DD.json` (a minute or two:
   the route server is asked slowly).
2. Put it in `mbm-fixtures/routes/` as `YYYY-MM-DD.json` (`collect.py` there does it from Downloads).
3. `npm run test:routes`: it's a new day, so it has no baseline yet. Look at it on the map, add any
   checks to `checks.json` for what you know really happened, then `--accept`.

A saved day also holds what the browser drew. While the drawing engine (`src/mbm/engine.ts`) is
the one it was saved with, the tests check they draw exactly the same thing outside a browser.

## What a change shows

- `moved up to N m`: a trip's line is different from the baseline. Fine if it's what the change
  was for: look, then `--accept`.
- `FAILED`: a check, something you said really happened, is broken. Don't push.
- `answers missing`: the route server or Google was busy when the day was saved, so that bit is
  drawn as it would be when they're busy. Save the day again to fill it in.
