// Your dots over a street and back again, well into the far side, when you never crossed: the
// phone's GPS bouncing between buildings, not you. Russell Labs to Steenbock (Dec 4): you walked
// straight up the west side of Babcock Dr; the dots went 30-40 m over the street, through
// Microbial Sciences, and the line came back over at the end. Those dots are dropped, and that bit
// is drawn along the streets between the dots either side of it (draw.ts).
//
// A stretch counts only if all of these hold, for one street:
//   - the walk starts and ends on the same side of it (so you had no need to cross it at all);
//   - the dots go over it and come back over it;
//   - over there they get 20 m or more from it (past its far sidewalk: into the block);
//   - and it's a short while, 3 minutes or less (not a real visit over the road and back).
// Crossing to walk on the other sidewalk and back stays: that's within 20 m of the street.
import type { Spot } from "./trips";

export type DriftDot = Spot & { t?: number };

const xy = (p: Spot, o: Spot) => {
  const k = Math.cos((o.lat * Math.PI) / 180);
  return { x: (p.lng - o.lng) * k * 111320, y: (p.lat - o.lat) * 110540 };
};

// Which side of a street a spot is on (+1 / -1), and how far from it, or null when it's not
// beside the street (well past either end, or 120 m+ away).
export function sideOf(p: Spot, road: [number, number][]): { side: 1 | -1; dist: number } | null {
  let best: { d: number; cross: number; clamped: boolean } | null = null;
  for (let i = 1; i < road.length; i++) {
    const a = xy({ lat: road[i - 1][0], lng: road[i - 1][1] }, p);
    const b = xy({ lat: road[i][0], lng: road[i][1] }, p);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l = dx * dx + dy * dy;
    if (!l) continue;
    const raw = -(a.x * dx + a.y * dy) / l;
    const u = Math.max(0, Math.min(1, raw));
    const d = Math.hypot(a.x + u * dx, a.y + u * dy);
    // (Which side: the sign of the turn from the segment to the spot.)
    const cross = dx * -a.y - dy * -a.x;
    if (!best || d < best.d) best = { d, cross, clamped: (raw < 0 && i === 1) || (raw > 1 && i === road.length - 1) };
  }
  if (!best || best.d > 120 || (best.clamped && best.d > 15) || best.cross === 0) return null;
  return { side: best.cross > 0 ? 1 : -1, dist: best.d };
}

// The stretches of seq (indexes, inclusive) to drop. seq's first and last are where the walk
// really starts and ends (the stops' walls, or the first and last dot): never dropped.
export function driftRuns(seq: DriftDot[], ways: [number, number][][], names?: (string | null)[]): [number, number][] {
  const runs: [number, number][] = [];
  if (seq.length < 3) return runs;
  for (const road of names ? joinWays(ways, names) : ways) {
    const at = seq.map((p) => sideOf(p, road));
    const start = at.find((s) => s);
    const end = [...at].reverse().find((s) => s);
    if (!start || !end || start.side !== end.side) continue; // (you crossed it for real, or it's not on the way)
    const home = start.side;
    for (let i = 1; i < seq.length - 1; i++) {
      if (at[i]?.side !== -home) continue;
      let j = i;
      while (j + 1 < seq.length - 1 && at[j + 1]?.side === -home) j++;
      // (Back over: the spot after it is on this side again, and the one before it was: past
      // spots beside no part of the street, e.g. round a corner.)
      const before = at.slice(0, i).reverse().find((s) => s);
      const after = at.slice(j + 1).find((s) => s);
      const back = before?.side === home && after?.side === home;
      const far = Math.max(...at.slice(i, j + 1).map((s) => s?.dist ?? 0));
      const t0 = seq[i - 1].t ?? seq[i].t;
      const t1 = seq[j + 1].t ?? seq[j].t;
      const quick = t0 == null || t1 == null || t1 - t0 <= 180_000;
      // (Unless over there your dots go steadily out and steadily back, five or more: you, going
      // over and back. GPS bouncing jumps about. Dec 3: down N Mills St into the parking lot by
      // Dayton and back up, dropped as bounce.)
      const ds = at.slice(i, j + 1).map((s) => s?.dist ?? 0);
      let turns = 0;
      for (let k = 2; k < ds.length; k++) if ((ds[k] - ds[k - 1]) * (ds[k - 1] - ds[k - 2]) < 0 && Math.abs(ds[k] - ds[k - 1]) > 3) turns++;
      const steady = ds.length >= 5 && turns <= 1;
      if (back && far >= 20 && quick && !steady) runs.push([i, j]);
      i = j;
    }
  }
  // (Overlapping ones, for two streets, as one.)
  runs.sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const r of runs) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]);
    else out.push([...r]);
  }
  return out;
}

// Your dots inside a building on the way (not the one you left or the one you went to), cutting
// its corner: QQ's back to Ag Hall (Dec 4), four dots through the corner of the Genetics building
// on the way to Henry Mall. (Only when the way round is hardly longer: draw.ts checks that, so a
// real walk through a building, a long way round outside, stays.)
export function indoorRuns(seq: DriftDot[], buildings: [number, number][][]): [number, number][] {
  const runs: [number, number][] = [];
  if (seq.length < 3) return runs;
  const first = seq[0], last = seq[seq.length - 1];
  const own = (o: [number, number][]) => near(o, first) || near(o, last);
  const others = buildings.filter((o) => !own(o));
  const inOne = seq.map((p) => others.findIndex((o) => inside(o, p)));
  for (let i = 1; i < seq.length - 1; i++) {
    if (inOne[i] < 0) continue;
    let j = i;
    while (j + 1 < seq.length - 1 && inOne[j + 1] === inOne[i]) j++;
    // (Two dots or more, one of them well in, 7 m+ from its walls: a dot or two a few metres
    // inside the shops you walk past is the sidewalk, not a cut through. N Lake St, Nov 10.)
    const deep = Math.max(...seq.slice(i, j + 1).map((p) => wallDistance(others[inOne[i]], p)));
    if (inOne[i - 1] !== inOne[i] && inOne[j + 1] !== inOne[i] && j > i && deep >= 7) runs.push([i, j]);
    i = j;
  }
  return runs;
}

function inside(o: [number, number][], p: Spot) {
  let c = false;
  for (let i = 0, j = o.length - 1; i < o.length; j = i++) {
    const [ya, xa] = o[i];
    const [yb, xb] = o[j];
    if (xa > p.lng !== xb > p.lng && p.lat < ((yb - ya) * (p.lng - xa)) / (xb - xa) + ya) c = !c;
  }
  return c;
}
function wallDistance(o: [number, number][], p: Spot) {
  let best = Infinity;
  for (let i = 1; i < o.length; i++) {
    const a = xy({ lat: o[i - 1][0], lng: o[i - 1][1] }, p);
    const b = xy({ lat: o[i][0], lng: o[i][1] }, p);
    const dx = b.x - a.x, dy = b.y - a.y;
    const l = dx * dx + dy * dy;
    const u = l ? Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / l)) : 0;
    best = Math.min(best, Math.hypot(a.x + u * dx, a.y + u * dy));
  }
  return best;
}
// (In it, or within a few metres of its walls: the building you're leaving or going into.)
function near(o: [number, number][], p: Spot) {
  if (inside(o, p)) return true;
  for (let i = 1; i < o.length; i++) {
    const a = xy({ lat: o[i - 1][0], lng: o[i - 1][1] }, p);
    const b = xy({ lat: o[i][0], lng: o[i][1] }, p);
    const dx = b.x - a.x, dy = b.y - a.y;
    const l = dx * dx + dy * dy;
    const u = l ? Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / l)) : 0;
    if (Math.hypot(a.x + u * dx, a.y + u * dy) <= 5) return true;
  }
  return false;
}

// One street is often several ways on the map, end to end (Babcock Dr is four between Linden and
// Observatory): joined back into one line, when they share an end and a name.
export function joinWays(ways: [number, number][][], names: (string | null)[]): [number, number][][] {
  const key = (p: [number, number]) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;
  const left = ways.map((w, i) => ({ w: [...w], n: names[i] }));
  const out: [number, number][][] = [];
  while (left.length) {
    const cur = left.shift()!;
    let line = cur.w;
    for (let grew = true; grew && cur.n; ) {
      grew = false;
      for (let k = 0; k < left.length; k++) {
        const o = left[k];
        if (o.n !== cur.n) continue;
        const a = key(line[0]), b = key(line[line.length - 1]), c = key(o.w[0]), d = key(o.w[o.w.length - 1]);
        if (b === c) line = [...line, ...o.w.slice(1)];
        else if (b === d) line = [...line, ...[...o.w].reverse().slice(1)];
        else if (a === d) line = [...o.w, ...line.slice(1)];
        else if (a === c) line = [...[...o.w].reverse(), ...line.slice(1)];
        else continue;
        left.splice(k, 1);
        grew = true;
        break;
      }
    }
    out.push(line);
  }
  return out;
}

// (On. Off with ?drift=0 on the day page, or MBM_DRIFT=0 for the route tests, to compare.)
export function driftOn(): boolean {
  try {
    if (typeof process !== "undefined" && process.env?.MBM_DRIFT === "0") return false;
  } catch {}
  try {
    return typeof window === "undefined" || new URLSearchParams(window.location.search).get("drift") !== "0";
  } catch {
    return true;
  }
}
