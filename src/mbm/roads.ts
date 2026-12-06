// Simpler routes (Dec 5): a walk along a street is drawn down the middle of the street, one line
// however many times you went that way and whichever sidewalk you were on. Before, each walk was
// put on the sidewalk side its dots were on, crossing at corners and crosswalks: Lake St by your
// place became a bundle of near-parallel lines nobody needs. Footpaths of their own (across a quad,
// between buildings) are still followed; a divided street (N Park St, a median down the middle)
// has two halves on the map, and each walk goes on the half it was on. Where your dots clearly
// leave every road and path, the line still goes where they went (snap.ts).
//
// The route server matches a walk to streets and paths; most of Madison's sidewalks are a note on
// the street, so those come back as the street already. Sidewalks drawn as lines of their own
// (and the crosswalks between them) are moved onto the street they run beside: the nearest street
// running the same way.
//
// Into and out of stops: the line ends where it meets the stop's building (its outline is drawn
// on the map), not at a door or the pin. A stop with no building: its pin.

import { mapIn } from "./buildings";
import type { Edge } from "./sidewalks";
import { metres, type Spot } from "./trips";

// (On. Off with ?roads=0 on the day page, or MBM_ROADS=0 for the route tests, to compare.)
export function roadsOn(): boolean {
  try {
    if (typeof process !== "undefined" && process.env?.MBM_ROADS === "0") return false;
  } catch {}
  try {
    return typeof window === "undefined" || new URLSearchParams(window.location.search).get("roads") !== "0";
  } catch {
    return true;
  }
}

// The kinds of path that can be just the street's edge: moved onto the street when there's one
// running alongside (ontoStreets). The route server calls a sidewalk drawn as its own line a
// "footway", the same as a path across a quad; the quad path has no street running beside it, so
// it stays. (Dec 5: the walk to Chapter went down a line of its own along Lake St's west side.)
const BESIDE = new Set(["sidewalk", "footway", "pedestrian_crossing", "crossing"]);

export type RoadSpot = Spot & { beside?: boolean };

// The matched line, each point marked when it's on a sidewalk or crosswalk mapped on its own.
export function markBeside(line: Spot[], edges: Edge[]): RoadSpot[] {
  return line.map((s, i) => {
    const e = edges.find((e) => (e.begin_shape_index ?? -1) <= i && i <= (e.end_shape_index ?? -1));
    return e && BESIDE.has(e.use ?? "") ? { ...s, beside: true } : { ...s };
  });
}

const K_LAT = 110540;
const kLng = (lat: number) => 111320 * Math.cos((lat * Math.PI) / 180);

// Each sidewalk point onto the nearest street running the same way as the line there (within
// about a street's width: the sidewalk's own street, not one a block over). Then tidied: no
// little jog where a crosswalk met the corner, no point doubling back.
export async function ontoStreets(line: RoadSpot[]): Promise<Spot[]> {
  const marked = line.filter((s) => s.beside);
  if (!marked.length) return line.map(({ lat, lng }) => ({ lat, lng }));
  const lats = marked.map((s) => s.lat), lngs = marked.map((s) => s.lng);
  const map = await mapIn(Math.min(...lats), Math.min(...lngs), Math.max(...lats), Math.max(...lngs)).catch(() => null);
  if (!map?.known || !map.roads.length) return line.map(({ lat, lng }) => ({ lat, lng }));
  const lat0 = line[0].lat, lng0 = line[0].lng, kx = kLng(lat0);
  const xy = (p: { lat: number; lng: number } | [number, number]) =>
    Array.isArray(p) ? { x: (p[1] - lng0) * kx, y: (p[0] - lat0) * K_LAT } : { x: (p.lng - lng0) * kx, y: (p.lat - lat0) * K_LAT };
  const back = (p: { x: number; y: number }): Spot => ({ lat: lat0 + p.y / K_LAT, lng: lng0 + p.x / kx });
  const segs: { a: { x: number; y: number }; b: { x: number; y: number } }[] = [];
  for (const r of map.roads) for (let k = 1; k < r.length; k++) segs.push({ a: xy(r[k - 1]), b: xy(r[k]) });
  const P = line.map(xy);
  const dirAt = (i: number) => {
    const a = P[Math.max(0, i - 2)], b = P[Math.min(P.length - 1, i + 2)];
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    return l < 1 ? null : { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
  };
  const out: Spot[] = line.map((s, i) => {
    if (!s.beside) return { lat: s.lat, lng: s.lng };
    const p = P[i];
    const d = dirAt(i);
    let best: { q: { x: number; y: number }; dist: number } | null = null;
    for (const g of segs) {
      const vx = g.b.x - g.a.x, vy = g.b.y - g.a.y;
      const len = Math.hypot(vx, vy);
      if (len < 0.5) continue;
      // (The same way as you were going: within about 35°.)
      if (d && Math.abs((vx * d.x + vy * d.y) / len) < 0.82) continue;
      const t = Math.max(0, Math.min(1, ((p.x - g.a.x) * vx + (p.y - g.a.y) * vy) / (len * len)));
      const q = { x: g.a.x + t * vx, y: g.a.y + t * vy };
      const dist = Math.hypot(p.x - q.x, p.y - q.y);
      // (A sidewalk is beside its street: half a wide street and a bit.)
      if (dist <= 30 && (!best || dist < best.dist)) best = { q, dist };
    }
    return best ? back(best.q) : { lat: s.lat, lng: s.lng };
  });
  return tidy(out);
}

// Points that double back or jog out and straight back (a crosswalk's end landing a few metres up
// the side street): left out. Points on top of each other: one.
function tidy(path: Spot[]): Spot[] {
  let out = path.filter((s, i) => i === 0 || metres(s, path[i - 1]) > 0.5);
  for (let pass = 0; pass < 3; pass++) {
    const next: Spot[] = [];
    for (let i = 0; i < out.length; i++) {
      if (i > 0 && i < out.length - 1) {
        const a = next[next.length - 1], s = out[i], b = out[i + 1];
        const there = metres(a, s) + metres(s, b);
        if (there > 0 && metres(a, b) < there * 0.5 && Math.min(metres(a, s), metres(s, b)) < 20) continue;
      }
      next.push(out[i]);
    }
    if (next.length === out.length) break;
    out = next;
  }
  return out;
}

// Where a line first crosses a building's outline, from its start (in or out). null: it never does.
function entry(path: Spot[], o: [number, number][]): { at: number; spot: Spot } | null {
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    for (let k = 1; k < o.length; k++) {
      const hit = cross(a, b, { lat: o[k - 1][0], lng: o[k - 1][1] }, { lat: o[k][0], lng: o[k][1] });
      if (hit !== null) {
        // (The nearest crossing along this segment.)
        let best = hit;
        for (let m = k + 1; m < o.length; m++) {
          const h = cross(a, b, { lat: o[m - 1][0], lng: o[m - 1][1] }, { lat: o[m][0], lng: o[m][1] });
          if (h !== null && h < best) best = h;
        }
        return { at: i, spot: { lat: a.lat + (b.lat - a.lat) * best, lng: a.lng + (b.lng - a.lng) * best } };
      }
    }
  }
  return null;
}

// Where segment a→b crosses segment c→d: how far along a→b (0-1), or null.
function cross(a: Spot, b: Spot, c: Spot, d: Spot): number | null {
  const r = { x: b.lng - a.lng, y: b.lat - a.lat };
  const s = { x: d.lng - c.lng, y: d.lat - c.lat };
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < 1e-14) return null;
  const qp = { x: c.lng - a.lng, y: c.lat - a.lat };
  const t = (qp.x * s.y - qp.y * s.x) / den;
  const u = (qp.x * r.y - qp.y * r.x) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}

// A trip's line ends where it meets the stop's building, and starts where it leaves the one it
// came from. (Pieces are cut by where in the whole line that falls.)
export function toOutlines<T extends { pieces: { path: Spot[] }[]; fromId?: string | null; toId?: string | null }>(
  trips: T[],
  visits: { id: string; lat: number; lng: number; outline?: [number, number][] | null }[],
): T[] {
  const byId = new Map(visits.map((v) => [v.id, v]));
  return trips.map((t) => {
    if (!t.pieces.length) return t;
    const pieces = t.pieces.map((p) => ({ ...p, path: [...p.path] }));
    const to = t.toId ? byId.get(t.toId) : undefined;
    const from = t.fromId ? byId.get(t.fromId) : undefined;
    // (Into the stop: the crossing nearest the end. Out of the last one: nearest the start. A walk
    // out of a building and back into it is cut at both.)
    const last = pieces[pieces.length - 1];
    if (to?.outline && to.outline.length >= 3 && last.path.length >= 2) {
      const n = last.path.length;
      const e = entry([...last.path].reverse(), to.outline);
      if (e) last.path = [...last.path.slice(0, n - e.at), e.spot];
    }
    const first = pieces[0];
    if (from?.outline && from.outline.length >= 3 && first.path.length >= 2) {
      const e = entry(first.path, from.outline);
      if (e) first.path = [e.spot, ...first.path.slice(e.at)];
    }
    return { ...t, pieces };
  });
}
