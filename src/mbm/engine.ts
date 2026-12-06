// Which way routes are drawn (DayMapInner.tsx): bumped whenever that changes, so lines drawn the
// old way aren't reused (and the route tests know a saved day was drawn the same way).
import { roadsOn } from "./roads";

// (Simpler routes, roads.ts: on by default; ?roads=0 for the old way.)
const SIDEWALKS_ENGINE = "legs+trails+match-v31 (2026-12-04: rides stay on the road, not moved to the side their dots were on; dots over a street and back, or through a building's corner, left out; a short hop between buildings your dots wandered well off: by the walking route; your last dots past where the match stopped are kept; no over a street and straight back by the stops; 2026-12-03: the last stretch on the stop's side unless your dots steadily weren't; no jog at a seam; 2026-12-03: sidewalk sides weighed along the whole walk, crossing costs, the stops' sides count; 2026-12-03: wobbles inside buildings are just GPS; 2026-12-03: the right side of the street where your dots steadily were; 2026-12-02: sidewalks meet where they really do at shallow corners; one crossing per street where your dots crossed; sidewalk side by any clear lean; hop next door by the crosswalk; up and back is one line; one side per street, clean corners; little loops you made kept; into stops from the spot in front, across by the crosswalk, out-and-backs you walked kept; no spike where a leg starts up a side street; no doors round the back; no out-and-back spurs where you turned round, standing still is one dot; walks on the sidewalk, crossing at corners; 2026-12-01: your dots' own way across, e.g. the far crosswalk; into buildings where you turned in)";

export const PATH_ENGINE = roadsOn()
  ? "roads-v1 (2026-12-05: walks down the street's middle, one line per street, sidewalks mapped on their own moved onto their street; footpaths still followed; ends at the stop's building's outline; saved sidewalk lines not reused) on " + SIDEWALKS_ENGINE
  : SIDEWALKS_ENGINE;
