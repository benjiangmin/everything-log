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
export function driftRuns(seq: DriftDot[], roads: [number, number][][]): [number, number][] {
  const runs: [number, number][] = [];
  if (seq.length < 3) return runs;
  for (const road of roads) {
    const at = seq.map((p) => sideOf(p, road));
    const start = at.find((s) => s);
    const end = [...at].reverse().find((s) => s);
    if (!start || !end || start.side !== end.side) continue; // (you crossed it for real, or it's not on the way)
    const home = start.side;
    for (let i = 1; i < seq.length - 1; i++) {
      if (at[i]?.side !== -home) continue;
      let j = i;
      while (j + 1 < seq.length - 1 && at[j + 1]?.side === -home) j++;
      // (Back over: the spot after it is on this side again.)
      const back = at[j + 1]?.side === home && at[i - 1]?.side === home;
      const far = Math.max(...at.slice(i, j + 1).map((s) => s?.dist ?? 0));
      const t0 = seq[i - 1].t ?? seq[i].t;
      const t1 = seq[j + 1].t ?? seq[j].t;
      const quick = t0 == null || t1 == null || t1 - t0 <= 180_000;
      if (back && far >= 20 && quick) runs.push([i, j]);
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

// (On while it's being tried out: ?drift=1 on the day page, or MBM_DRIFT=1 for the route tests.)
export function driftOn(): boolean {
  try {
    if (typeof process !== "undefined" && process.env?.MBM_DRIFT === "1") return true;
  } catch {}
  try {
    return typeof window !== "undefined" && new URLSearchParams(window.location.search).get("drift") === "1";
  } catch {
    return false;
  }
}
