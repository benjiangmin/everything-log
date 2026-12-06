// Simpler routes (Dec 5-6): a walk along a street is drawn down the middle of the street, one line
// however many times you went that way and whichever sidewalk you were on. Before, each walk was
// put on the sidewalk side its dots were on, crossing at corners and crosswalks: Lake St by your
// place became a bundle of near-parallel lines nobody needs.
//
// How: the walk is matched to the map's streets and paths as before (snap.ts), then every bit of
// the line that runs alongside a street (within a street's width of it, going the same way) is put
// on that street's middle. Bits that run alongside no street (a path across a quad, between
// buildings, through a park) stay where they are. Where the line leaves one street for another
// (a corner, a crosswalk), it goes through the corner, not round the crosswalks. A divided street
// (N Park St, a median down the middle) has two halves on the map: each walk goes on the half
// it was beside.
//
// Done on the line's shape alone, after everything else, so no step before it can leave a bit
// of sidewalk behind (Dec 6: little jogs off N Mills St at each block, a divot at State and Lake).
//
// Into and out of stops: the line meets the stop's building at the point of the street nearest
// the building's middle, then straight in to its wall. Every trip along the same street comes in
// at the same place; from another street, on that side. (The building's outline is drawn on the
// map.) A stop with no building: its pin.

import { mapIn } from "./buildings";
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

const K_LAT = 110540;
const kLng = (lat: number) => 111320 * Math.cos((lat * Math.PI) / 180);
type XY = { x: number; y: number };

// How near a street a line has to run to be on it: a wide street's half (University Ave: four
// lanes, parking, a bus lane) and its sidewalk. Same way: within about 35°.
const BESIDE_M = 25;
const SAME_WAY = 0.82;
// A bit off every street between two bits on streets, shorter than this, is a crossing or a
// corner (put through the corner); longer is a path of its own (kept).
const CROSSING_M = 40;
const STEP_M = 3;

export async function ontoStreets(line: Spot[]): Promise<Spot[]> {
  return (await ontoStreetsMarked(line)).path;
}

// The same, and which points of it are on a street (street[i]).
// (unknown: some of the map couldn't be had just now, so this isn't the line to keep.)
// (noise: how far off the phone was here, in metres (its dots' usual accuracy): off the streets the
// line follows your dots, and wiggles smaller than half that are the GPS, not you: smoothed out.)
export async function ontoStreetsMarked(line: Spot[], noise = 0): Promise<{ path: Spot[]; street: boolean[]; unknown?: boolean }> {
  let unknown = false;
  const as = (path: Spot[], on: boolean) => ({ path, street: path.map(() => on), unknown });
  if (line.length < 2) return as(line, false);
  const lat0 = line[0].lat, lng0 = line[0].lng, kx = kLng(lat0);
  const xy = (la: number, ln: number): XY => ({ x: (ln - lng0) * kx, y: (la - lat0) * K_LAT });
  const back = (p: XY): Spot => ({ lat: lat0 + p.y / K_LAT, lng: lng0 + p.x / kx });

  // The line, every few metres, with how far along it each point is.
  const P = line.map((s) => xy(s.lat, s.lng));
  const S: (XY & { s: number })[] = [{ ...P[0], s: 0 }];
  let run = 0;
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.01) continue;
    const n = Math.max(1, Math.ceil(len / STEP_M));
    for (let k = 1; k <= n; k++) S.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n, s: run + (len * k) / n });
    run += len;
  }
  if (run < 10) return as(line, false);

  // The streets around it, asked by fixed squares of the map (about 330 by 330 m), so every trip
  // through the same part of town asks for the same ones and they're kept for next time.
  // (A street is one street by its name, however many pieces the map has it in.)
  const segs: { a: XY; b: XY; road: string }[] = [];
  const seen = new Set<string>();
  let roadId = 0;
  // (Buildings: a street's middle that's inside one (a lane under a museum, a loading dock) isn't
  // where a walk beside it went.)
  const blds: { pts: XY[]; x0: number; x1: number; y0: number; y1: number }[] = [];
  const seenB = new Set<string>();
  const TILE_LAT = 0.003, TILE_LNG = 0.004;
  const tiles = new Set<string>();
  for (const p of S) {
    const g = back(p);
    tiles.add(`${Math.floor(g.lat / TILE_LAT)},${Math.floor(g.lng / TILE_LNG)}`);
  }
  for (const tile of tiles) {
    const [ti, tj] = tile.split(",").map(Number);
    const map = await mapIn(ti * TILE_LAT, tj * TILE_LNG, (ti + 1) * TILE_LAT, (tj + 1) * TILE_LNG).catch(() => null);
    if (!map?.known) unknown = true;
    if (map?.known)
      for (const o of map.buildings) {
        const key = `${o[0][0]},${o[0][1]},${o.length}`;
        if (seenB.has(key)) continue;
        seenB.add(key);
        const pts = o.map(([la, ln]) => xy(la, ln));
        blds.push({ pts, x0: Math.min(...pts.map((p) => p.x)), x1: Math.max(...pts.map((p) => p.x)), y0: Math.min(...pts.map((p) => p.y)), y1: Math.max(...pts.map((p) => p.y)) });
      }
    if (map?.known)
      for (const [r, name] of [...map.roads.map((r, k) => [r, map.roadNames[k]] as const), ...map.walks.map((r, k) => [r, map.walkNames[k]] as const)]) {
        const key = r.map(([a, b]) => `${a},${b}`).join(";");
        if (seen.has(key)) continue;
        seen.add(key);
        const id = name ? `name:${name}` : `way:${roadId++}`;
        for (let k = 1; k < r.length; k++) segs.push({ a: xy(r[k - 1][0], r[k - 1][1]), b: xy(r[k][0], r[k][1]), road: id });
      }
  }
  if (!segs.length) return as(line, false);

  // Each point: the street it's beside, if any (its way over 20 m of the line, so a wobble or a
  // corner doesn't count as going a new way), and where on that street.
  const at = (s: number): XY => {
    let lo = 0, hi = S.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (S[mid].s < s) lo = mid + 1;
      else hi = mid;
    }
    return S[Math.max(0, Math.min(S.length - 1, lo))];
  };
  const inBuilding = (q: XY) =>
    blds.some((b) => {
      if (q.x < b.x0 || q.x > b.x1 || q.y < b.y0 || q.y > b.y1) return false;
      let c = false;
      for (let i = 0, j = b.pts.length - 1; i < b.pts.length; j = i++) {
        const pi = b.pts[i], pj = b.pts[j];
        if (pi.y > q.y !== pj.y > q.y && q.x < ((pj.x - pi.x) * (q.y - pi.y)) / (pj.y - pi.y) + pi.x) c = !c;
      }
      return c;
    });
  const on: ({ road: string; q: XY; seg: number } | null)[] = S.map((p) => {
    const a = at(p.s - 10), b = at(p.s + 10);
    const dl = Math.hypot(b.x - a.x, b.y - a.y);
    if (dl < 5) return null; // (turning round, or standing: no way to go by)
    const d = { x: (b.x - a.x) / dl, y: (b.y - a.y) / dl };
    let best: { road: string; q: XY; seg: number; dist: number } | null = null;
    for (let gi = 0; gi < segs.length; gi++) {
      const g = segs[gi];
      const vx = g.b.x - g.a.x, vy = g.b.y - g.a.y;
      const len = Math.hypot(vx, vy);
      if (len < 0.5) continue;
      if (Math.abs((vx * d.x + vy * d.y) / len) < SAME_WAY) continue;
      const t = Math.max(0, Math.min(1, ((p.x - g.a.x) * vx + (p.y - g.a.y) * vy) / (len * len)));
      const q = { x: g.a.x + t * vx, y: g.a.y + t * vy };
      const dist = Math.hypot(p.x - q.x, p.y - q.y);
      if (dist <= BESIDE_M && (!best || dist < best.dist) && !inBuilding(q)) best = { road: g.road, q, seg: gi, dist };
    }
    return best;
  });

  // The line again, as runs: along one street (its middle), or off every street (as it was).
  // A short bit off between two streets is a crossing or a corner: dropped, the two runs meeting
  // where the streets do. Two runs on different streets are cut back to where those streets meet
  // (the line used to go a few metres past the corner and back: a divot, Dec 6, State and Lake).
  type Run = { road: string | null; pts: XY[]; raw: XY[]; seg0: number; seg1: number };
  const runs: Run[] = [];
  for (let i = 0; i < S.length; ) {
    let j = i;
    if (on[i]) {
      while (j + 1 < S.length && on[j + 1] && on[j + 1]!.road === on[i]!.road) j++;
      runs.push({ road: on[i]!.road, pts: on.slice(i, j + 1).map((x) => x!.q), raw: S.slice(i, j + 1).map(({ x, y }) => ({ x, y })), seg0: on[i]!.seg, seg1: on[j]!.seg });
    } else {
      while (j + 1 < S.length && !on[j + 1]) j++;
      const raw = S.slice(i, j + 1).map(({ x, y }) => ({ x, y }));
      runs.push({ road: null, pts: raw, raw, seg0: -1, seg1: -1 });
    }
    i = j + 1;
  }
  const len = (pts: XY[]) => pts.slice(1).reduce((t, p, k) => t + Math.hypot(p.x - pts[k].x, p.y - pts[k].y), 0);
  // (A few metres "along" a street between other things is just passing its end at a corner (the
  // bit of East Campus Mall north of University Ave, Dec 5): not along it.)
  for (let k = 0; k < runs.length; k++)
    if (runs[k].road !== null && len(runs[k].pts) < 12 && (k > 0 || k + 1 < runs.length)) {
      runs[k] = { road: null, pts: runs[k].raw, raw: runs[k].raw, seg0: -1, seg1: -1 };
    }
  for (let k = 1; k < runs.length; k++)
    if (runs[k].road === null && runs[k - 1].road === null) {
      runs[k - 1] = { ...runs[k - 1], pts: [...runs[k - 1].pts, ...runs[k].pts], raw: [...runs[k - 1].raw, ...runs[k].raw] };
      runs.splice(k--, 1);
    }
  // (Short bits off between two streets go.)
  for (let k = 1; k + 1 < runs.length; k++)
    if (runs[k].road === null && runs[k - 1].road !== null && runs[k + 1].road !== null && len(runs[k].pts) <= CROSSING_M) runs.splice(k--, 1);
  // (Runs on the same street, now next to each other: one.)
  for (let k = 1; k < runs.length; k++)
    if (runs[k].road !== null && runs[k].road === runs[k - 1].road) {
      runs[k - 1] = { ...runs[k - 1], pts: [...runs[k - 1].pts, ...runs[k].pts], raw: [...runs[k - 1].raw, ...runs[k].raw], seg1: runs[k].seg1 };
      runs.splice(k--, 1);
    }
  // (Corners: each pair of streets cut back to where they meet.)
  const nearest = (pts: XY[], c: XY) => {
    let b = 0;
    for (let k = 1; k < pts.length; k++) if (Math.hypot(pts[k].x - c.x, pts[k].y - c.y) < Math.hypot(pts[b].x - c.x, pts[b].y - c.y)) b = k;
    return b;
  };
  for (let k = 1; k < runs.length; k++) {
    const A = runs[k - 1], B = runs[k];
    if (A.road === null || B.road === null) continue;
    const c = meet(segs[A.seg1], segs[B.seg0]);
    if (!c) continue;
    const ea = A.pts[A.pts.length - 1], sb = B.pts[0];
    if (Math.hypot(c.x - ea.x, c.y - ea.y) > 30 || Math.hypot(c.x - sb.x, c.y - sb.y) > 30) continue;
    A.pts = [...A.pts.slice(0, nearest(A.pts, c) + 1), c];
    B.pts = [c, ...B.pts.slice(nearest(B.pts, c))];
  }
  const cross = (a: XY, b: XY, c: XY, d: XY) => {
    const o = (p: XY, q: XY, r: XY) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
  };
  const throughBuilding = (a: XY, b: XY) =>
    blds.some(
      (B) =>
        Math.max(a.x, b.x) >= B.x0 && Math.min(a.x, b.x) <= B.x1 && Math.max(a.y, b.y) >= B.y0 && Math.min(a.y, b.y) <= B.y1 &&
        B.pts.some((q, k) => k > 0 && cross(a, b, B.pts[k - 1], q)),
    );
  for (const r of runs) if (r.road === null && noise > 1.6) r.pts = simplify(r.pts, noise / 2, throughBuilding);
  const out: (XY & { st: boolean })[] = runs.flatMap((r) => r.pts.map((p) => ({ ...p, st: r.road !== null })));
  const kept = tidy(simplify(out, 0.8).map((p) => ({ ...back(p), st: p.st })));
  return { path: kept.map(({ lat, lng }) => ({ lat, lng })), street: kept.map((p) => p.st), unknown };
}

// A stop's end of the line: a short bit off the street right at the end (the GPS by the door, a
// few steps up to the building) is left off, so the line ends on the street and is joined to the
// building the same way every time (toOutlines). A long one is a path of its own up to it: kept.
export function offStreetEnds(path: Spot[], street: boolean[], start: boolean, end: boolean): Spot[] {
  let a = 0, b = path.length - 1;
  const arc = (i: number, j: number) => {
    let t = 0;
    for (let k = i + 1; k <= j; k++) t += metres(path[k - 1], path[k]);
    return t;
  };
  if (end) {
    let l = b;
    while (l > 0 && !street[l]) l--;
    if (street[l] && arc(l, b) <= CROSSING_M) b = l;
  }
  if (start) {
    let f = 0;
    while (f < b && !street[f]) f++;
    if (street[f] && arc(0, f) <= CROSSING_M) a = f;
  }
  return b - a >= 1 ? path.slice(a, b + 1) : path;
}

// Where two streets' lines (carried on past their ends) meet.
function meet(g: { a: XY; b: XY }, h: { a: XY; b: XY }): XY | null {
  const r = { x: g.b.x - g.a.x, y: g.b.y - g.a.y };
  const s = { x: h.b.x - h.a.x, y: h.b.y - h.a.y };
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < 1e-6) return null;
  const t = ((h.a.x - g.a.x) * s.y - (h.a.y - g.a.y) * s.x) / den;
  return { x: g.a.x + t * r.x, y: g.a.y + t * r.y };
}

// Fewer points, the same shape (within tol metres).
function simplify<T extends XY>(p: T[], tol: number, blocked?: (a: XY, b: XY) => boolean): T[] {
  if (p.length < 3) return p;
  const keep = new Array(p.length).fill(false);
  keep[0] = keep[p.length - 1] = true;
  const stack: [number, number][] = [[0, p.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let far = -1, fd = tol;
    const vx = p[b].x - p[a].x, vy = p[b].y - p[a].y;
    const len = Math.hypot(vx, vy);
    for (let k = a + 1; k < b; k++) {
      const d = len < 1e-6 ? Math.hypot(p[k].x - p[a].x, p[k].y - p[a].y) : Math.abs((p[k].x - p[a].x) * vy - (p[k].y - p[a].y) * vx) / len;
      if (d > fd) {
        fd = d;
        far = k;
      }
    }
    // (Never straightened through a building: split there anyway.)
    if (far < 0 && b - a > 1 && blocked?.(p[a], p[b])) {
      let fd2 = -1;
      for (let k = a + 1; k < b; k++) {
        const d = len < 1e-6 ? Math.hypot(p[k].x - p[a].x, p[k].y - p[a].y) : Math.abs((p[k].x - p[a].x) * vy - (p[k].y - p[a].y) * vx) / len;
        if (d > fd2) {
          fd2 = d;
          far = k;
        }
      }
    }
    if (far >= 0) {
      keep[far] = true;
      stack.push([a, far], [far, b]);
    }
  }
  return p.filter((_, k) => keep[k]);
}

// No point doubling back on itself a few metres (where a street's middle and a corner met), no
// point on top of another.
function tidy<T extends Spot>(path: T[]): T[] {
  let out = path.filter((s, i) => i === 0 || metres(s, path[i - 1]) > 0.5);
  for (let pass = 0; pass < 4; pass++) {
    const next: T[] = [];
    for (let i = 0; i < out.length; i++) {
      if (i > 0 && i < out.length - 1) {
        const a = next[next.length - 1], s = out[i], b = out[i + 1];
        const there = metres(a, s) + metres(s, b);
        // (Or out a few metres and straight back the way it came, before a long way on: Dec 5, up
        // off University Ave and back down between the buildings to Vilas.)
        const kx = kLng(s.lat);
        const ax = (a.lng - s.lng) * kx, ay = (a.lat - s.lat) * K_LAT, bx = (b.lng - s.lng) * kx, by = (b.lat - s.lat) * K_LAT;
        const sharp = (ax * bx + ay * by) / ((Math.hypot(ax, ay) * Math.hypot(bx, by)) || 1) > Math.cos((35 * Math.PI) / 180);
        if (there > 0 && (metres(a, b) < there * 0.5 || sharp) && Math.min(metres(a, s), metres(s, b)) < 15) continue;
      }
      next.push(out[i]);
    }
    if (next.length === out.length) break;
    out = next;
  }
  return out;
}

// ---------- Into and out of stops ----------

// The streets this browser has already looked up (mapIn keeps them), for joining a line to a
// building along the street it came by. (Read again only when more have been looked up.)
let known: { n: number; segs: { a: Spot; b: Spot }[] } = { n: -1, segs: [] };
function knownStreets(): { a: Spot; b: Spot }[] {
  try {
    const keys: string[] = [];
    for (let k = 0; k < localStorage.length; k++) {
      const key = localStorage.key(k);
      if (key?.startsWith("mbm-map:v5:")) keys.push(key);
    }
    if (keys.length === known.n) return known.segs;
    const segs: { a: Spot; b: Spot }[] = [];
    for (const key of keys) {
      const v = JSON.parse(localStorage.getItem(key) ?? "{}") as { r?: [number, number][][]; w?: [number, number][][] };
      for (const r of [...(v.r ?? []), ...(v.w ?? [])])
        for (let k = 1; k < r.length; k++) segs.push({ a: { lat: r[k - 1][0], lng: r[k - 1][1] }, b: { lat: r[k][0], lng: r[k][1] } });
    }
    known = { n: keys.length, segs };
    return segs;
  } catch {
    return [];
  }
}

// The street segment a spot is on (within a few metres), as a line carried on past its ends.
function streetAt(p: Spot): { a: Spot; b: Spot } | null {
  let best: { a: Spot; b: Spot } | null = null, bd = 4;
  for (const g of knownStreets()) {
    const q = nearestOn([[g.a.lat, g.a.lng], [g.b.lat, g.b.lng]], p);
    const d = metres(p, q);
    if (d < bd) {
      bd = d;
      best = g;
    }
  }
  return best;
}

// Nearest point on a building's outline.
function nearestOn(o: [number, number][], p: Spot): Spot {
  let best: Spot = { lat: o[0][0], lng: o[0][1] }, bd = Infinity;
  const kx = kLng(p.lat);
  for (let k = 1; k < o.length; k++) {
    const a = { x: (o[k - 1][1] - p.lng) * kx, y: (o[k - 1][0] - p.lat) * K_LAT };
    const b = { x: (o[k][1] - p.lng) * kx, y: (o[k][0] - p.lat) * K_LAT };
    const vx = b.x - a.x, vy = b.y - a.y;
    const l2 = vx * vx + vy * vy;
    const t = l2 < 1e-9 ? 0 : Math.max(0, Math.min(1, -(a.x * vx + a.y * vy) / l2));
    const q = { x: a.x + t * vx, y: a.y + t * vy };
    const d = Math.hypot(q.x, q.y);
    if (d < bd) {
      bd = d;
      best = { lat: p.lat + q.y / K_LAT, lng: p.lng + q.x / kx };
    }
  }
  return best;
}

function inside(o: [number, number][], p: Spot): boolean {
  let c = false;
  for (let i = 0, j = o.length - 1; i < o.length; j = i++) {
    const [yi, xi] = o[i], [yj, xj] = o[j];
    if (yi > p.lat !== yj > p.lat && p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

// The line, ending at the stop: where it comes by the building, at the point nearest the
// building's middle, then straight to the wall (or the pin, with no building). "Comes by": the
// line's last stretch that's about as near the building as it gets (within 8 m of its nearest).
function intoStop(path: Spot[], stop: { lat: number; lng: number; outline?: [number, number][] | null }): Spot[] {
  if (path.length < 2) return path;
  const o = stop.outline && stop.outline.length >= 3 ? stop.outline : null;
  const middle: Spot = o ? { lat: o.reduce((t, p) => t + p[0], 0) / o.length, lng: o.reduce((t, p) => t + p[1], 0) / o.length } : { lat: stop.lat, lng: stop.lng };
  const distTo = (p: Spot) => (o ? (inside(o, p) ? 0 : metres(p, nearestOn(o, p))) : metres(p, middle));
  // (Every few metres along the line, outside the building.)
  const pts: { p: Spot; seg: number }[] = [];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    const n = Math.max(1, Math.ceil(metres(a, b) / STEP_M));
    for (let k = 0; k < n; k++) pts.push({ p: { lat: a.lat + ((b.lat - a.lat) * k) / n, lng: a.lng + ((b.lng - a.lng) * k) / n }, seg: i });
  }
  pts.push({ p: path[path.length - 1], seg: path.length - 1 });
  const out = pts.map((x) => ({ ...x, d: distTo(x.p) })).filter((x) => !o || x.d > 0);
  if (!out.length) return path;
  const least = Math.min(...out.map((x) => x.d));
  // (The last run of points that near: the line's final pass by the building.)
  let end = out.length - 1;
  while (end >= 0 && out[end].d > least + 8) end--;
  let start = end;
  while (start > 0 && out[start - 1].d <= least + 8) start--;
  let pickAt = end;
  for (let k = start; k <= end; k++) if (metres(out[k].p, middle) < metres(out[pickAt].p, middle)) pickAt = k;
  const pick = out[pickAt];
  // Where on the building: the middle of the side facing the street the line came along, and the
  // point of that street level with it (the street itself, as the map has it, carried on along it
  // if the line ended short of there). Every trip along that street comes in at the same spot.
  const st = o ? streetAt(pick.p) : null;
  if (o && st) {
    const kx = kLng(st.a.lat);
    const v = { x: (st.b.lng - st.a.lng) * kx, y: (st.b.lat - st.a.lat) * K_LAT };
    const l2 = v.x * v.x + v.y * v.y;
    if (l2 > 1) {
      const onSt = (q: Spot): Spot => {
        const t = ((q.lng - st.a.lng) * kx * v.x + (q.lat - st.a.lat) * K_LAT * v.y) / l2;
        return { lat: st.a.lat + (t * v.y) / K_LAT, lng: st.a.lng + (t * v.x) / kx };
      };
      const wall = wallMiddle(o, nearestOn(o, onSt(middle)));
      // (The street's own point nearest that, where the map bends it a little: the same for every
      // trip, whichever piece of the street it came along.)
      let street = onSt(wall);
      const dirOf = (g: { a: Spot; b: Spot }) => {
        const x = (g.b.lng - g.a.lng) * kx, y = (g.b.lat - g.a.lat) * K_LAT;
        const l = Math.hypot(x, y) || 1;
        return { x: x / l, y: y / l };
      };
      const d0 = dirOf(st);
      for (const g of knownStreets()) {
        const d = dirOf(g);
        if (Math.abs(d.x * d0.x + d.y * d0.y) < SAME_WAY) continue;
        const q = nearestOn([[g.a.lat, g.a.lng], [g.b.lat, g.b.lng]], wall);
        if (metres(q, wall) < metres(street, wall) - 0.5) street = q;
      }
      if (!inside(o, street) && metres(street, wall) <= pick.d + 15 && metres(street, pick.p) <= 80) {
        // (Passed it already: cut there. Not yet: on along the street to it.)
        let near = start;
        for (let k = start; k <= end; k++) if (metres(out[k].p, street) < metres(out[near].p, street)) near = k;
        if (metres(out[near].p, street) <= 3) return [...path.slice(0, out[near].seg), street, wall];
        return [...path.slice(0, pick.seg), pick.p, street, wall];
      }
    }
  }
  // (The street the line came along doesn't run by the building (Fitch Ct, ending at Lake St across
  // from it): on to the street nearest the building, round the corner where they meet, and in from
  // that one.)
  if (o && st) {
    const kx = kLng(st.a.lat);
    const line = (g: { a: Spot; b: Spot }) => ({ a: { x: 0, y: 0 }, b: { x: (g.b.lng - g.a.lng) * kx, y: (g.b.lat - g.a.lat) * K_LAT }, o: g.a });
    const toXY = (q: Spot, o0: Spot) => ({ x: (q.lng - o0.lng) * kx, y: (q.lat - o0.lat) * K_LAT });
    // (Streets by the building, nearest first; the first one this street meets close by.)
    const by: { g: { a: Spot; b: Spot }; d: number }[] = [];
    for (const g of knownStreets()) {
      if (g === st) continue;
      const q = nearestOn([[g.a.lat, g.a.lng], [g.b.lat, g.b.lng]], middle);
      if (inside(o, q)) continue;
      const d = metres(q, nearestOn(o, q));
      if (d <= 30) by.push({ g, d });
    }
    by.sort((x, y) => x.d - y.d);
    for (const { g } of by) {
      const L1 = line(st), L2 = line(g);
      const ga = toXY(g.a, st.a);
      const c0 = meet({ a: { x: 0, y: 0 }, b: L1.b }, { a: ga, b: { x: ga.x + L2.b.x, y: ga.y + L2.b.y } });
      if (!c0) continue;
      const corner: Spot = { lat: st.a.lat + c0.y / K_LAT, lng: st.a.lng + c0.x / kx };
      const v = { x: (g.b.lng - g.a.lng) * kx, y: (g.b.lat - g.a.lat) * K_LAT };
      const l2 = v.x * v.x + v.y * v.y;
      if (l2 < 1) continue;
      const onG = (q: Spot): Spot => {
        const t = ((q.lng - g.a.lng) * kx * v.x + (q.lat - g.a.lat) * K_LAT * v.y) / l2;
        return { lat: g.a.lat + (t * v.y) / K_LAT, lng: g.a.lng + (t * v.x) / kx };
      };
      const wall = wallMiddle(o, nearestOn(o, onG(middle)));
      const street = onG(wall);
      if (metres(corner, pick.p) <= 80 && metres(corner, street) <= 120 && !inside(o, corner) && !inside(o, street) && metres(street, wall) <= 30)
        return [...path.slice(0, pick.seg), pick.p, corner, street, wall];
    }
  }
  // (No street known here: the same, along the line's own way.)
  // Where on the building: the middle of the wall facing the street the line came along (so every
  // trip along that street comes in at the same spot), and the point of the street level with it.
  // (Past where the line ended, when the phone called the stop at the corner by the door: on along
  // the same street to there. The street's way: the last 20 m of the line up to here.)
  let k0 = pickAt;
  while (k0 > 0 && metres(out[k0].p, pick.p) < 20) k0--;
  if (o && k0 < pickAt && metres(out[k0].p, pick.p) >= 10) {
    const a = out[k0].p, kx = kLng(a.lat);
    const v = { x: (pick.p.lng - a.lng) * kx, y: (pick.p.lat - a.lat) * K_LAT };
    const l2 = v.x * v.x + v.y * v.y;
    const along = (q: Spot) => ((q.lng - a.lng) * kx * v.x + (q.lat - a.lat) * K_LAT * v.y) / l2;
    const onLine = (t: number): Spot => ({ lat: a.lat + (t * v.y) / K_LAT, lng: a.lng + (t * v.x) / kx });
    const level = onLine(Math.max(0, along(middle)));
    const wall = wallMiddle(o, nearestOn(o, level));
    const t = along(wall);
    const street = onLine(t);
    const ok = !inside(o, street) && metres(street, wall) <= pick.d + 15;
    if (ok && t >= 1 && metres(street, pick.p) <= 80) return [...path.slice(0, pick.seg), pick.p, street, wall];
    if (ok && t >= 0 && t < 1) return [...path.slice(0, out[k0].seg), out[k0].p, street, wall];
  }
  // (Otherwise: the middle of the side it comes to.)
  const wall = o ? wallMiddle(o, nearestOn(o, pick.p)) : middle;
  return [...path.slice(0, pick.seg), pick.p, wall];
}

// The middle of the building's side that a spot on it is on. A side: one of the four sides of the
// box the building sits square in (turned the way its walls mostly run), so a wall with steps and
// notches in it (Vilas Hall's east side, Dec 5) is still one side, and every trip that comes to
// that side comes in at the same point. The point: where the wall is, straight in from the middle
// of that side of the box.
function wallMiddle(o: [number, number][], at: Spot): Spot {
  const lat0 = o[0][0], lng0 = o[0][1], kx = kLng(lat0);
  const pts = o.map(([la, ln]) => ({ x: (ln - lng0) * kx, y: (la - lat0) * K_LAT }));
  // (The way the walls mostly run: their directions, folded to a quarter turn, weighed by length.)
  let sx = 0, sy = 0;
  for (let k = 1; k < pts.length; k++) {
    const dx = pts[k].x - pts[k - 1].x, dy = pts[k].y - pts[k - 1].y;
    const l = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
    sx += l * Math.cos(4 * a);
    sy += l * Math.sin(4 * a);
  }
  const th = Math.atan2(sy, sx) / 4;
  const ux = Math.cos(th), uy = Math.sin(th);
  const U = (p: XY) => p.x * ux + p.y * uy, V = (p: XY) => -p.x * uy + p.y * ux;
  const us = pts.map(U), vs = pts.map(V);
  const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
  const q = { x: (at.lng - lng0) * kx, y: (at.lat - lat0) * K_LAT };
  const qu = U(q), qv = V(q);
  // (Which side: the one it's nearest, for the box's own size.)
  const sides = [
    { d: (qu - u0) / (u1 - u0 || 1), m: { u: u0, v: (v0 + v1) / 2 }, n: { u: 1, v: 0 } },
    { d: (u1 - qu) / (u1 - u0 || 1), m: { u: u1, v: (v0 + v1) / 2 }, n: { u: -1, v: 0 } },
    { d: (qv - v0) / (v1 - v0 || 1), m: { u: (u0 + u1) / 2, v: v0 }, n: { u: 0, v: 1 } },
    { d: (v1 - qv) / (v1 - v0 || 1), m: { u: (u0 + u1) / 2, v: v1 }, n: { u: 0, v: -1 } },
  ];
  const side = sides.reduce((x, y) => (y.d < x.d ? y : x));
  const toXY = (u: number, v: number) => ({ x: u * ux - v * uy, y: u * uy + v * ux });
  const from = toXY(side.m.u, side.m.v), dir = toXY(side.n.u, side.n.v);
  // (In from there to the first wall.)
  let best = Infinity;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k];
    const ex = b.x - a.x, ey = b.y - a.y;
    const den = dir.x * ey - dir.y * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((a.x - from.x) * ey - (a.y - from.y) * ex) / den;
    const s2 = ((a.x - from.x) * dir.y - (a.y - from.y) * dir.x) / den;
    if (t >= -0.01 && s2 >= 0 && s2 <= 1 && t < best) best = t;
  }
  const hit = Number.isFinite(best) ? { x: from.x + dir.x * best, y: from.y + dir.y * best } : null;
  const back = (p: XY): Spot => ({ lat: lat0 + p.y / K_LAT, lng: lng0 + p.x / kx });
  return hit ? back(hit) : nearestOn(o, back(from));
}

// A trip's line ends at the stop's building and starts at the one it left (intoStop, both ways).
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
    const last = pieces[pieces.length - 1];
    if (to && last.path.length >= 2) last.path = intoStop(last.path, to);
    const first = pieces[0];
    if (from && first.path.length >= 2) first.path = intoStop([...first.path].reverse(), from).reverse();
    return { ...t, pieces };
  });
}
