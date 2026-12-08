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
  const psegs: { a: XY; b: XY }[] = [];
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
    if (map?.known)
      for (const r of map.paths) {
        const key = "p" + r.map(([a, b]) => `${a},${b}`).join(";");
        if (seen.has(key)) continue;
        seen.add(key);
        for (let k = 1; k < r.length; k++) psegs.push({ a: xy(r[k - 1][0], r[k - 1][1]), b: xy(r[k][0], r[k][1]) });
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
  // (Nearest the corner within the run's first (or last) 40 m: a run down a street and back up it
  // passes the corner twice, and cutting at the far pass dropped the walk down and back. Dec 3,
  // down N Mills St to the parking lot and back.)
  const nearest = (pts: XY[], c: XY, fromEnd = false) => {
    const order = pts.map((_, k) => (fromEnd ? pts.length - 1 - k : k));
    let b = order[0], run = 0;
    for (let n = 1; n < order.length && run <= 40; n++) {
      const k = order[n];
      run += Math.hypot(pts[k].x - pts[order[n - 1]].x, pts[k].y - pts[order[n - 1]].y);
      if (Math.hypot(pts[k].x - c.x, pts[k].y - c.y) < Math.hypot(pts[b].x - c.x, pts[b].y - c.y)) b = k;
    }
    return b;
  };
  for (let k = 1; k < runs.length; k++) {
    const A = runs[k - 1], B = runs[k];
    if (A.road === null || B.road === null) continue;
    const c = meet(segs[A.seg1], segs[B.seg0]);
    if (!c) continue;
    const ea = A.pts[A.pts.length - 1], sb = B.pts[0];
    if (Math.hypot(c.x - ea.x, c.y - ea.y) > 45 || Math.hypot(c.x - sb.x, c.y - sb.y) > 45) continue;
    A.pts = [...A.pts.slice(0, nearest(A.pts, c, true) + 1), c];
    B.pts = [c, ...B.pts.slice(nearest(B.pts, c))];
  }
  // (Leaving a street, or coming onto one, the line off it joins where it comes nearest the
  // street's end, within its first (or last) 40 m: the sidewalk was moved to the street's middle,
  // and the line off it still started back on the sidewalk, a stub out and back. Dec 7, the south
  // side of University Ave and across to East Campus Mall.)
  // (Only what's beside that street: a real way off it and back (into a courtyard) stays.)
  const beside = (pts: XY[], st: XY[]) => pts.every((p) => st.some((q, k) => k > 0 && segDist(p, st[k - 1], q) <= BESIDE_M));
  for (let k = 1; k < runs.length; k++) {
    const A = runs[k - 1], B = runs[k];
    if (A.road !== null && B.road === null && B.pts.length > 1) {
      const j = nearest(B.pts, A.pts[A.pts.length - 1]);
      if (beside(B.pts.slice(0, j), A.pts)) B.pts = B.pts.slice(j);
    } else if (A.road === null && B.road !== null && A.pts.length > 1) {
      const j = nearest(A.pts, B.pts[0], true);
      if (beside(A.pts.slice(j + 1), B.pts)) A.pts = A.pts.slice(0, j + 1);
    }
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
  // (Off the streets: along the map's footpaths, parking aisles and driveways where they go the way
  // the line does (the quad's paths, McDonald's driveway, Dec 6: the line cut straight across).)
  for (const r of runs) if (r.road === null && len(r.pts) >= 15) r.pts = alongPaths(r.pts, [...segs, ...psegs]) ?? r.pts;
  const out: (XY & { st: boolean })[] = runs.flatMap((r) => r.pts.map((p) => ({ ...p, st: r.road !== null })));
  const kept = tidy(simplify(out, 0.8).map((p) => ({ ...back(p), st: p.st })));
  return { path: kept.map(({ lat, lng }) => ({ lat, lng })), street: kept.map((p) => p.st), unknown };
}

// A line off the streets, along the map's ways instead where they go the way it does: the way
// through the map's footpaths and streets from its start to its end that stays closest to it (each
// metre counts more the further it is from the line). Only when that way keeps to the line (within
// 30 m all along, both ways) and isn't much longer: otherwise the line, as it was. Its ends stay.
const NEAR_M = 8; // (how far off the line a way can be before each metre of it costs double)
function alongPaths(pts: XY[], ways: { a: XY; b: XY }[]): XY[] | null {
  const x0 = Math.min(...pts.map((p) => p.x)) - 40, x1 = Math.max(...pts.map((p) => p.x)) + 40;
  const y0 = Math.min(...pts.map((p) => p.y)) - 40, y1 = Math.max(...pts.map((p) => p.y)) + 40;
  const near = ways.filter((g) => Math.max(g.a.x, g.b.x) >= x0 && Math.min(g.a.x, g.b.x) <= x1 && Math.max(g.a.y, g.b.y) >= y0 && Math.min(g.a.y, g.b.y) <= y1);
  if (!near.length) return null;
  const off = (q: XY) => {
    let d = Infinity;
    for (let k = 1; k < pts.length; k++) d = Math.min(d, segDist(q, pts[k - 1], pts[k]));
    return d;
  };
  // The graph: the ways' points (the same point where ways meet), each way's pieces both ways.
  const id = new Map<string, number>();
  const node: XY[] = [];
  const edges: { to: number; cost: number }[][] = [];
  const nodeOf = (p: XY) => {
    const k = `${Math.round(p.x * 2)},${Math.round(p.y * 2)}`;
    let i = id.get(k);
    if (i === undefined) {
      i = node.length;
      id.set(k, i);
      node.push(p);
      edges.push([]);
    }
    return i;
  };
  const cost = (a: XY, b: XY) => {
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(1, Math.ceil(l / 5));
    let c = 0;
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const d = off({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      c += (l / n) * (1 + (d / NEAR_M) ** 2);
    }
    return c;
  };
  const link = (i: number, j: number) => {
    if (i === j) return;
    const c = cost(node[i], node[j]);
    edges[i].push({ to: j, cost: c });
    edges[j].push({ to: i, cost: c });
  };
  for (const g of near) link(nodeOf(g.a), nodeOf(g.b));
  // The line's ends, joined to the nearest way.
  const end = (p: XY) => {
    const i = nodeOf(p);
    let best: { g: { a: XY; b: XY }; q: XY; d: number } | null = null;
    for (const g of near) {
      const q = closestOn(p, g.a, g.b);
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d <= 40 && (!best || d < best.d)) best = { g, q, d };
    }
    if (!best) return null;
    const qi = nodeOf(best.q);
    link(i, qi);
    link(qi, nodeOf(best.g.a));
    link(qi, nodeOf(best.g.b));
    return i;
  };
  const s0 = end(pts[0]), s1 = end(pts[pts.length - 1]);
  if (s0 === null || s1 === null || s0 === s1) return null;
  // Cheapest way from one end to the other.
  const dist = new Array(node.length).fill(Infinity), prev = new Array(node.length).fill(-1), done = new Array(node.length).fill(false);
  dist[s0] = 0;
  for (;;) {
    let u = -1;
    for (let k = 0; k < node.length; k++) if (!done[k] && dist[k] < Infinity && (u < 0 || dist[k] < dist[u])) u = k;
    if (u < 0 || u === s1) break;
    done[u] = true;
    for (const e of edges[u]) if (dist[u] + e.cost < dist[e.to]) {
      dist[e.to] = dist[u] + e.cost;
      prev[e.to] = u;
    }
  }
  if (dist[s1] === Infinity) return null;
  const way: XY[] = [];
  for (let k = s1; k >= 0; k = prev[k]) way.unshift(node[k]);
  // (Keeps to the line, both ways, and not much longer.)
  const L = (q: XY[]) => q.slice(1).reduce((t, p, k) => t + Math.hypot(p.x - q[k].x, p.y - q[k].y), 0);
  const wayOff = (p: XY) => {
    let d = Infinity;
    for (let k = 1; k < way.length; k++) d = Math.min(d, segDist(p, way[k - 1], way[k]));
    return d;
  };
  if (L(way) > L(pts) * 1.4 + 20) return null;
  if (way.some((p) => off(p) > 30) || pts.some((p) => wayOff(p) > 30)) return null;
  return way;
}
function segDist(p: XY, a: XY, b: XY): number {
  const q = closestOn(p, a, b);
  return Math.hypot(q.x - p.x, q.y - p.y);
}
function closestOn(p: XY, a: XY, b: XY): XY {
  const vx = b.x - a.x, vy = b.y - a.y, l2 = vx * vx + vy * vy;
  const t = l2 < 1e-9 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / l2));
  return { x: a.x + t * vx, y: a.y + t * vy };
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
  // (A short trip out and back of a few points, after which the line comes back past where it
  // left: Dec 5, up off University Ave, along, and back down past the same spot to Vilas.)
  for (let i = 0; i + 3 < out.length; i++)
    for (let k = i + 2; k <= Math.min(i + 3, out.length - 2); k++) {
      let arc = 0;
      for (let m = i + 1; m <= k; m++) arc += metres(out[m - 1], out[m]);
      const back = metres(out[i], nearestOnSeg(out[k], out[k + 1], out[i]));
      if (arc < 45 && back * 3 < arc) {
        out = [...out.slice(0, i + 1), ...out.slice(k + 1)];
        break;
      }
    }
  // (Or on past a corner along a long straight, and back to the corner: the line comes back onto
  // the straight it came along. Cut where it gets back to it. Dec 4, north up Mills St 26 m past
  // Spring St and back to turn east along it.)
  for (let i = 1; i + 1 < out.length; i++)
    for (let k = i + 1; k <= Math.min(i + 3, out.length - 1); k++) {
      let arc = 0;
      for (let m = i + 1; m <= k; m++) arc += metres(out[m - 1], out[m]);
      const q = nearestOnSeg(out[i - 1], out[i], out[k]);
      if (arc < 45 && metres(q, out[k]) < 6 && metres(q, out[i]) >= 5 && metres(q, out[i]) <= 30) {
        out = [...out.slice(0, i), { ...out[i], ...q }, ...out.slice(k + (metres(q, out[k]) < 0.5 ? 1 : 0))];
        break;
      }
    }
  return out;
}

function nearestOnSeg(a: Spot, b: Spot, p: Spot): Spot {
  const kx = kLng(p.lat);
  const vx = (b.lng - a.lng) * kx, vy = (b.lat - a.lat) * K_LAT;
  const l2 = vx * vx + vy * vy;
  const t = l2 < 1e-9 ? 0 : Math.max(0, Math.min(1, (((p.lng - a.lng) * kx) * vx + (p.lat - a.lat) * K_LAT * vy) / l2));
  return { lat: a.lat + (t * vy) / K_LAT, lng: a.lng + (t * vx) / kx };
}

// ---------- Into and out of stops ----------

// The streets and buildings this browser has already looked up (mapIn keeps them), for joining
// a line to its stop. (Read again only when more have been looked up.)
let known: { n: number; segs: { a: Spot; b: Spot }[]; ways: { a: Spot; b: Spot }[]; blds: [number, number][][] } = { n: -1, segs: [], ways: [], blds: [] };
function knownMap(): typeof known {
  try {
    const keys: string[] = [];
    for (let k = 0; k < localStorage.length; k++) {
      const key = localStorage.key(k);
      if (key?.startsWith("mbm-map:v7:")) keys.push(key);
    }
    if (keys.length === known.n) return known;
    const segs: { a: Spot; b: Spot }[] = [];
    const ways: { a: Spot; b: Spot }[] = [];
    const blds: [number, number][][] = [];
    const seenWay = new Set<string>();
    const seen = new Set<string>();
    for (const key of keys) {
      const v = JSON.parse(localStorage.getItem(key) ?? "{}") as { o?: [number, number][][]; r?: [number, number][][]; w?: [number, number][][]; p?: [number, number][][] };
      for (const r of [...(v.r ?? []), ...(v.w ?? [])])
        for (let k = 1; k < r.length; k++) segs.push({ a: { lat: r[k - 1][0], lng: r[k - 1][1] }, b: { lat: r[k][0], lng: r[k][1] } });
      // (Every way you can walk or drive: streets, footpaths, driveways, for the way in to a stop.)
      for (const r of [...(v.r ?? []), ...(v.w ?? []), ...(v.p ?? [])]) {
        const id = r.map(([a, b]) => `${a},${b}`).join(";");
        if (seenWay.has(id)) continue;
        seenWay.add(id);
        for (let k = 1; k < r.length; k++) ways.push({ a: { lat: r[k - 1][0], lng: r[k - 1][1] }, b: { lat: r[k][0], lng: r[k][1] } });
      }
      for (const o of v.o ?? []) {
        const id = `${o[0]?.[0]},${o[0]?.[1]},${o.length}`;
        if (o.length >= 3 && !seen.has(id)) {
          seen.add(id);
          blds.push(o);
        }
      }
    }
    known = { n: keys.length, segs, ways, blds };
    return known;
  } catch {
    return known;
  }
}


// The shortest way between two spots along the map's ways (streets, footpaths, driveways), each
// end joined straight to the nearest way within 30 m. Null if there's none.
function wayBetween(a: Spot, b: Spot): Spot[] | null {
  const { ways } = knownMap();
  const lo = { lat: Math.min(a.lat, b.lat) - 0.0008, lng: Math.min(a.lng, b.lng) - 0.0011 }, hi = { lat: Math.max(a.lat, b.lat) + 0.0008, lng: Math.max(a.lng, b.lng) + 0.0011 };
  const near = ways.filter((g) => Math.max(g.a.lat, g.b.lat) >= lo.lat && Math.min(g.a.lat, g.b.lat) <= hi.lat && Math.max(g.a.lng, g.b.lng) >= lo.lng && Math.min(g.a.lng, g.b.lng) <= hi.lng);
  if (!near.length) return null;
  const id = new Map<string, number>();
  const node: Spot[] = [];
  const edges: { to: number; c: number }[][] = [];
  const at = (p: Spot) => {
    const k = `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
    let i = id.get(k);
    if (i === undefined) {
      i = node.length;
      id.set(k, i);
      node.push(p);
      edges.push([]);
    }
    return i;
  };
  const link = (i: number, j: number) => {
    if (i === j) return;
    const c = metres(node[i], node[j]);
    edges[i].push({ to: j, c });
    edges[j].push({ to: i, c });
  };
  for (const g of near) link(at(g.a), at(g.b));
  const join = (p: Spot) => {
    let best: { g: { a: Spot; b: Spot }; q: Spot; d: number } | null = null;
    for (const g of near) {
      const q = nearestOn([[g.a.lat, g.a.lng], [g.b.lat, g.b.lng]], p);
      const d = metres(p, q);
      if (d <= 30 && (!best || d < best.d)) best = { g, q, d };
    }
    if (!best) return null;
    const i = at(p), qi = at(best.q);
    link(i, qi);
    link(qi, at(best.g.a));
    link(qi, at(best.g.b));
    return i;
  };
  const s0 = join(a), s1 = join(b);
  if (s0 === null || s1 === null) return null;
  const dist = new Array(node.length).fill(Infinity), prev = new Array(node.length).fill(-1), done = new Array(node.length).fill(false);
  dist[s0] = 0;
  for (;;) {
    let u = -1;
    for (let k = 0; k < node.length; k++) if (!done[k] && dist[k] < Infinity && (u < 0 || dist[k] < dist[u])) u = k;
    if (u < 0 || u === s1) break;
    done[u] = true;
    for (const e of edges[u]) if (dist[u] + e.c < dist[e.to]) {
      dist[e.to] = dist[u] + e.c;
      prev[e.to] = u;
    }
  }
  if (dist[s1] === Infinity) return null;
  const out: Spot[] = [];
  for (let k = s1; k >= 0; k = prev[k]) out.unshift(node[k]);
  return out;
}
const lengthOf = (q: Spot[]) => q.reduce((t, p, k) => t + (k ? metres(q[k - 1], p) : 0), 0);

// Where the ways come up to a stop's building: the point of the map's ways nearest its pin, outside
// it and within 25 m of its walls (a driveway up to McDonald's, the path up to Ag Hall's door).
function wayUpTo(stop: Stop, toward?: Spot): Spot | null {
  const o = stop.outline;
  if (!o || o.length < 3) return null;
  let best: { q: Spot; d: number } | null = null;
  for (const g of knownMap().ways) {
    if (Math.abs(g.a.lat - stop.lat) > 0.002 || Math.abs(g.a.lng - stop.lng) > 0.003) continue;
    // (Of those, the one nearest where your way comes by: McDonald's, out its east side to Mills
    // St, not round its drive-through on the far side.)
    const q = nearestOn([[g.a.lat, g.a.lng], [g.b.lat, g.b.lng]], toward ?? stop);
    if (inside(o, q) || metres(q, nearestOn(o, q)) > 25) continue;
    const d = metres(q, toward ?? stop);
    if (!best || d < best.d) best = { q, d };
  }
  return best?.q ?? null;
}

// Whether a straight bit goes through a building other than the stop's own (the stop's: any
// building the pin's in, or that's mostly inside the stop's outline).
function throughOthers(a: Spot, b: Spot, stop: Spot, o: [number, number][] | null): boolean {
  const cross = (p: Spot, q: Spot, r: [number, number], s2: [number, number]) => {
    const f = (x: { lat: number; lng: number }, y: { lat: number; lng: number }, z: { lat: number; lng: number }) => (y.lng - x.lng) * (z.lat - x.lat) - (y.lat - x.lat) * (z.lng - x.lng);
    const R = { lat: r[0], lng: r[1] }, S2 = { lat: s2[0], lng: s2[1] };
    return f(p, q, R) * f(p, q, S2) < 0 && f(R, S2, p) * f(R, S2, q) < 0;
  };
  const lo = { lat: Math.min(a.lat, b.lat), lng: Math.min(a.lng, b.lng) }, hi = { lat: Math.max(a.lat, b.lat), lng: Math.max(a.lng, b.lng) };
  for (const B of knownMap().blds) {
    if (!B.some(([la, ln]) => la >= lo.lat - 0.0005 && la <= hi.lat + 0.0005 && ln >= lo.lng - 0.0005 && ln <= hi.lng + 0.0005)) continue;
    if (inside(B, stop)) continue;
    if (o && B.filter(([la, ln]) => inside(o, { lat: la, lng: ln })).length * 2 >= B.length) continue;
    // (Through it: across two of its walls, a few metres in, not grazing a corner.)
    let n = 0;
    for (let k = 1; k < B.length; k++) if (cross(a, b, B[k - 1], B[k])) n++;
    if (n >= 2) {
      const mid = { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
      if (inside(B, mid) || metres(a, b) > 8) return true;
    }
  }
  return false;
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
type Stop = { lat: number; lng: number; outline?: [number, number][] | null; placeDoor?: Spot; doors?: { lat: number; lng: number; n: number }[] };
function intoStop(path: Spot[], stop: Stop, by?: Spot[]): Spot[] {
  const c = cutIn(path, stop, by);
  return [...path.slice(0, c.keep), ...unturn(c.tail)];
}

// No turning back on itself over a few metres (a step over to a door 4 m off the path, and back
// on to the pin past it): that point left out.
function unturn(q: Spot[]): Spot[] {
  const out: Spot[] = [];
  for (const p of q) {
    if (out.length && metres(out[out.length - 1], p) < 0.5) continue;
    out.push(p);
    while (out.length >= 3) {
      const [a, b, c] = out.slice(-3);
      const kx = kLng(b.lat);
      const ux = (a.lng - b.lng) * kx, uy = (a.lat - b.lat) * K_LAT, vx = (c.lng - b.lng) * kx, vy = (c.lat - b.lat) * K_LAT;
      const back = (ux * vx + uy * vy) / ((Math.hypot(ux, uy) * Math.hypot(vx, vy)) || 1) > Math.cos((35 * Math.PI) / 180);
      if (back && Math.min(Math.hypot(ux, uy), Math.hypot(vx, vy)) < 10) out.splice(out.length - 2, 1);
      else break;
    }
  }
  return out;
}

// (The same, as where the line's cut (its first keep points stay) and what's added after.)
function cutIn(path: Spot[], stop: Stop, by?: Spot[]): { keep: number; tail: Spot[] } {
  if (path.length < 2) return { keep: path.length, tail: [] };
  const o = stop.outline && stop.outline.length >= 3 ? stop.outline : null;
  // (The line ends at the stop's pin, straight in from the street: Dec 6, not at the outline.)
  const middle: Spot = { lat: stop.lat, lng: stop.lng };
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
  if (!out.length) return { keep: path.length, tail: [] };
  const least = Math.min(...out.map((x) => x.d));
  // (The last run of points that near: the line's final pass by the building.)
  let end = out.length - 1;
  while (end >= 0 && out[end].d > least + 8) end--;
  let start = end;
  while (start > 0 && out[start - 1].d <= least + 8) start--;
  let pickAt = end;
  for (let k = start; k <= end; k++) if (metres(out[k].p, middle) < metres(out[pickAt].p, middle)) pickAt = k;
  const pick = out[pickAt];
  // (From there straight in to the pin: where your dots came by the building is where you went in,
  // Dec 6. The street level with the pin, or round a corner to the street nearest the building,
  // drew lines where you never were: QQ's from Campus Dr, Morgridge through its annex.)
  // (Your dots walking on beside the building to where you went in (by, trips.ts: QQ's, along
  // University Ave to its door): on along the line's way to level with the last of them, then in.)
  // (The doors you use here, learned from your comings and goings (doors.ts), or the one you set
  // (134): in by the one your way passes closest, from that point of it. Only the doors you use
  // most, a quarter as often as the top one or more. And only when that's clear of other
  // buildings and near your way (60 m).)
  const clear = (q: Spot[]) => q.every((x, k) => k === 0 || !throughOthers(q[k - 1], x, middle, o));
  const used = stop.placeDoor ? [{ ...stop.placeDoor, n: Infinity }] : (stop.doors ?? []);
  // (Your dots walking on by the building to where you went in (by, trips.ts), when the line stops
  // short of them: along the map's ways to the last of them, then by the door there if there's one
  // within 40 m, then in. Home to SAC, Nov 21: down Lake St, then west along University Ave by SAC's
  // north side; the line stopped at the corner and went in from there.)
  const lastBy = by?.length ? by[by.length - 1] : null;
  if (o && lastBy && metres(out[end].p, lastBy) > 15) {
    const c = out[end];
    const w1 = wayBetween(c.p, lastBy);
    if (w1 && lengthOf(w1) <= 1.4 * metres(c.p, lastBy) + 20) {
      const tail = [c.p, ...w1.slice(1, -1)];
      const at = tail[tail.length - 1];
      const near = used.filter((d) => metres(d, at) <= 40).sort((a, b) => metres(a, at) - metres(b, at))[0];
      if (near) {
        const w2 = wayBetween(at, near);
        if (w2 && lengthOf(w2) <= 1.4 * metres(at, near) + 15) tail.push(...w2.slice(1));
      }
      tail.push(middle);
      if (clear(tail)) return { keep: c.seg, tail };
    }
  }
  // (Not when your way ends right at the building's wall (10 m), well away from every door you
  // use (25 m+): that time you came out or went in right there. Theory, Nov 22: out its east side,
  // drawn round to its west door.)
  const atWall = out[end].d <= 10 && used.every((d) => metres(d, out[end].p) > 25);
  if (o && used.length && !atWall) {
    const top = Math.max(...used.map((d) => d.n));
    let from = end, back = 0;
    while (from > 0 && back < 150) {
      back += metres(out[from - 1].p, out[from].p);
      from--;
    }
    // (The door: the one your way comes nearest, counting a door you use more as that much nearer
    // (10 m nearer for each doubling): Theory's main door over its side ones, unless you clearly
    // came by a side one.)
    let best: { k: number; d: Spot; m: number; score: number } | null = null;
    for (const d of used.filter((x) => x.n * 4 >= top)) {
      const bonus = Number.isFinite(d.n) ? 10 * Math.log2(d.n) : 0;
      for (let k = from; k <= end; k++) {
        const m = metres(out[k].p, d);
        if (!best || m - bonus < best.score) best = { k, d: { lat: d.lat, lng: d.lng }, m, score: m - bonus };
      }
    }
    // (From there along the map's ways to it (the path up to the door), when that's hardly round
    // about. Or, when your way never comes near it (60 m+), on from where your way ends, along the
    // streets and paths, up to 250 m: Home to SAC, Nov 21, your way stopped at Lake St and University
    // Ave, and its door's round on East Campus Mall.)
    // (Only a door your way comes near (25 m), or, when your way stops short of the building
    // altogether (40 m+), the door it'd go on to. Otherwise you went in elsewhere that time.)
    if (best && (best.m <= 25 || least > 40)) {
      const k = best.m <= 25 ? best.k : end;
      const c = out[k];
      const way = wayBetween(c.p, best.d);
      const straight = metres(c.p, best.d);
      if (way && lengthOf(way) <= 1.25 * straight + 15 && lengthOf(way) <= 250) {
        const tail = [c.p, ...way.slice(1), best.d, middle];
        if (clear(tail)) return { keep: c.seg, tail };
      }
    }
    // (Further, when it's on from where your way ends: the line stopped short, at the end of the
    // street it came down, and the door's on past it. SAC, Nov 23: down East Campus Mall to its
    // west door.)
    if (best && (best.m <= 60 || (best.k === end && best.m <= 120))) {
      const at = out[best.k];
      const tail = [at.p, best.d, middle];
      if (clear(tail)) return { keep: at.seg, tail };
    }
  }
  const door = by?.length ? by[by.length - 1] : null;
  let way = { keep: pick.seg, tail: [pick.p, middle] };
  // (No door known: along the map's ways to where they come up to the building (a driveway, the
  // path to its door), when that's hardly longer than straight. McDonald's from Mills St, Dec 4.)
  const up = o ? wayUpTo(stop, pick.p) : null;
  if (up && metres(pick.p, up) > 3) {
    const w = wayBetween(pick.p, up);
    if (w && lengthOf(w) <= 1.2 * metres(pick.p, up) + 8) {
      const tail = [pick.p, ...w.slice(1), up, middle];
      if (clear(tail)) way = { keep: pick.seg, tail };
    }
  }
  if (o && door) {
    let k0 = pickAt;
    while (k0 > 0 && metres(out[k0].p, pick.p) < 20) k0--;
    if (k0 < pickAt && metres(out[k0].p, pick.p) >= 10) {
      const a = out[k0].p, kx = kLng(a.lat);
      const v = { x: (pick.p.lng - a.lng) * kx, y: (pick.p.lat - a.lat) * K_LAT };
      const l = Math.hypot(v.x, v.y);
      const t = ((door.lng - a.lng) * kx * v.x + (door.lat - a.lat) * K_LAT * v.y) / l;
      const foot: Spot = { lat: a.lat + (t * v.y) / l / K_LAT, lng: a.lng + (t * v.x) / l / kx };
      if (t > l + 2 && t - l <= 80 && !inside(o, foot)) way = { keep: pick.seg, tail: [pick.p, foot, middle] };
    }
  }
  // (Straight in would go through another building (Theory's neighbours, Dec 5: the line came along
  // University Ave, and in from there cut through the apartments between): round the corner to the
  // street that runs by the stop's building, and in from that street, level with the pin.)
  if (o && !clear(way.tail)) {
    const { segs } = knownMap();
    const kx = kLng(pick.p.lat);
    const XY = (q: Spot) => ({ x: (q.lng - pick.p.lng) * kx, y: (q.lat - pick.p.lat) * K_LAT });
    const back = (q: XY): Spot => ({ lat: pick.p.lat + q.y / K_LAT, lng: pick.p.lng + q.x / kx });
    // (The street the line ends on: the one through its last point.)
    let st: { a: Spot; b: Spot } | null = null, bd = 6;
    for (const g of segs) {
      const d = metres(pick.p, nearestOn([[g.a.lat, g.a.lng], [g.b.lat, g.b.lng]], pick.p));
      if (d < bd) {
        bd = d;
        st = g;
      }
    }
    const by2: { g: { a: Spot; b: Spot }; d: number }[] = [];
    for (const g of segs) {
      if (g === st) continue;
      const q = nearestOn([[g.a.lat, g.a.lng], [g.b.lat, g.b.lng]], middle);
      if (inside(o, q)) continue;
      const d = metres(q, nearestOn(o, q));
      if (d <= 30) by2.push({ g, d });
    }
    by2.sort((x, y) => x.d - y.d);
    for (const { g } of st ? by2 : []) {
      const c = meet({ a: XY(st!.a), b: XY(st!.b) }, { a: XY(g.a), b: XY(g.b) });
      if (!c) continue;
      const corner = back(c);
      const ga = XY(g.a), gb = XY(g.b), m0 = XY(middle);
      const vx = gb.x - ga.x, vy = gb.y - ga.y, l2 = vx * vx + vy * vy;
      if (l2 < 1) continue;
      const u = ((m0.x - ga.x) * vx + (m0.y - ga.y) * vy) / l2;
      const level = back({ x: ga.x + u * vx, y: ga.y + u * vy });
      if (metres(corner, pick.p) > 80 || metres(corner, level) > 120 || inside(o, corner) || inside(o, level)) continue;
      // (Cut where the line passes the corner, when it went on a bit past it: no stub.)
      let near = pickAt;
      for (let k = start; k < out.length; k++) if (metres(out[k].p, corner) < metres(out[near].p, corner)) near = k;
      const cut = metres(out[near].p, corner) <= 10 ? out[near] : pick;
      const tryWay = [cut.p, corner, level, middle];
      if (clear(tryWay)) return { keep: cut.seg, tail: tryWay };
    }
  }
  return way;
}

// A trip's line ends at the stop's building and starts at the one it left (intoStop, both ways).
export function toOutlines<T extends { pieces: { path: Spot[]; missing?: boolean; by?: { from?: Spot[]; to?: Spot[] } }[]; fromId?: string | null; toId?: string | null }>(
  trips: T[],
  visits: (Stop & { id: string })[],
): T[] {
  const byId = new Map(visits.map((v) => [v.id, v]));
  return trips.map((t) => {
    if (!t.pieces.length) return t;
    const pieces = t.pieces.map((p) => ({ ...p, path: [...p.path] }));
    const to = t.toId ? byId.get(t.toId) : undefined;
    const from = t.fromId ? byId.get(t.fromId) : undefined;
    const last = pieces[pieces.length - 1];
    const first = pieces[0];
    // (A hop next door the phone never saw (no dots, one gap): out by one's door, along the streets
    // and paths, in by the other's. Walgreens to the Book Store, Dec 2: straight through the shops.)
    if (pieces.length === 1 && first.missing && from && to) {
      const doorOf = (s: Stop) => (s.placeDoor ? s.placeDoor : s.doors?.length ? s.doors[0] : wayUpTo(s));
      const a = doorOf(from), b = doorOf(to);
      const way = a && b ? wayBetween(a, b) : null;
      if (way && lengthOf(way) <= 2 * metres(a!, b!) + 60) {
        first.path = unturn([{ lat: from.lat, lng: from.lng }, a!, ...way, b!, { lat: to.lat, lng: to.lng }]);
        return { ...t, pieces };
      }
    }
    // (One piece, both ends: each cut on the line as drawn, not one after the other: the first end
    // joined would count as the line's last pass by the other building, when a walk goes out and
    // back home (Nov 21's loop round campus, drawn as just its two ends).)
    if (first === last && from && to && last.path.length >= 2) {
      const p = last.path, n = p.length;
      const e = cutIn(p, to, last.by?.to);
      const s0 = cutIn([...p].reverse(), from, first.by?.from ? [...first.by.from].reverse() : undefined);
      const a = n - s0.keep;
      if (a < e.keep) {
        last.path = [...unturn([...s0.tail].reverse()), ...p.slice(a, e.keep), ...unturn(e.tail)];
        return { ...t, pieces };
      }
    }
    if (to && last.path.length >= 2) last.path = intoStop(last.path, to, last.by?.to);
    if (from && first.path.length >= 2) first.path = intoStop([...first.path].reverse(), from, first.by?.from ? [...first.by.from].reverse() : undefined).reverse();
    return { ...t, pieces };
  });
}
