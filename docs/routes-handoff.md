# Routes: handoff notes (Minute by Minute)

For the next session working on how trips are drawn on the day map. Read this first.

## House rules
- Ask before every `git push`.
- Check your own work before showing it: render every changed trip and look at it yourself.
- Never say a guess as a fact. If you haven't checked against the data, say "I don't know yet".
- When the user asks a question, explain and wait. Don't change code until they say so.
- No location data in this repo (it's public). Test data lives outside it.
- Prefer general rules over rules that fit one trip.
- Use the browser tool only when it's really needed, and close tabs after.

## Getting a day's data
- The user can export a day from the phone app, or download reports from the day page on the web.
  Ask them to attach the file. Don't pull whole days through the browser.
- Test data (one JSON per day: visits, points, blocks, cells, saved network answers) is kept
  outside the repo. A new session starts with none: ask for the files.

## The new engine (`?routes=google` on the day page)
- Files: `src/mbm/groutes.ts` (core), `drawWithRoutes` in `src/mbm/draw.ts`, map in
  `src/mbm/components/DayMapInner.tsx`. Engine name prefix `routes-v2 ` (`src/mbm/engine.ts`).
- Idea: a trip is Google's route from stop A to stop B. The stops go to Google as places
  (Google place id, else address, else the pin), so every route meets a linked stop at the same
  spot. Dots only pick which of Google's routes, or add up to 3 pass-through points where clear
  dots went another way. Nothing fits: smoothed dots, marked as a guess (star popup).
- A ride with no driving route that fits (bus-only roads): the route server's bus match instead.
- A ride straight out of / into a stop: the walk between the stop and the ride is added.
- Clean-up (`noCrossings`): crosswalk steps, small jogs, ticks and back-and-forth stubs removed.
  It never moves a line's own ends.
- Google's answers are cached in the browser (`mbm-groutes:v2:...` in localStorage).
- With the flag on, locked days and saved drawings are skipped (drawn fresh every time).
- Default engine is still the old one (roads-v17, `match.ts`). Switching the default, and SQL to
  clean old saved routes, wait until the user says the new engine works well.

## Testing
- `MBM_GOOGLE=1 MBM_DUMP=<out dir> MBM_FIXTURES=<test data dir> npx tsx tests/routes/run.mts <day> ...`
- Missing network answers are listed in `<test data dir>/routes/_wanted.json`; saved answers go
  in `_extra.json`. Google answers have to be fetched from the live site's page (its API key is
  only valid there).
- Render before/after and look at every changed trip, with the dotted joins to the pins drawn.

## Status (Dec 6, 2026)
- Dec 4 and Dec 5 look good to the user.
- Open: Dec 6 evening trips draw badly (lines start/end at points near the dots instead of at
  the stops, little boxes where pieces meet, hooks near Home). Cause not found yet. Get the day's
  data from the user first. One idea, unconfirmed: a trip that comes in as several pieces only
  has its first and last piece tied to the stops, so the middle pieces route dot-to-dot. The phone
  also missed a stop that evening (a grocery store), which may have cut a walk in an odd place.
- A linked stop's routes end where Google says the place meets the street (e.g. a building
  linked to a different Google place than expected moves its routes).
