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
- `npm test`: both. Run before pushing a change to how stops or routes work.
