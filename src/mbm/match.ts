// Routes the way a map app draws directions (Dec 6): only ever along the map's streets and paths,
// down their middles. Your dots don't shape the line; they only pick which streets and paths you
// took. Where the phone missed a bit, the shortest way along the map fills it. Nothing crosses a
// building, nothing runs beside a street, and every walk down the same street is the same line.
//
// How it picks: every few metres of your walk, the streets and paths near that dot are the
// candidates (nearer is likelier, by how sure the phone was). Going from one dot's candidate to
// the next costs how much longer the way along the map is than the straight step between the dots
// (you walk the short way; GPS noise doesn't). The likeliest chain wins (the usual "hidden Markov"
// map matching), and the line is the map's own way between the picks.
//
// The map: OpenStreetMap's streets, named walks and footpaths (mapIn). Sidewalks are their street,
// so a footpath running right beside a street and along it is left out (an untagged sidewalk).
// A path that stops short of the next one (the map leaves out the crosswalk or the bit of sidewalk
// between) is joined to it, up to 30 m.

import { mapIn } from "./buildings";
import { metres, type Spot } from "./trips";

const K_LAT = 110540;
const kLng = (lat: number) => 111320 * Math.cos((lat * Math.PI) / 180);
type XY = { x: number; y: number };

// One thing the walk was seen near: a spot, how sure (sd, metres) and how far to look (r).
export type Seen = { p: Spot; sd: number; r: number };

const TILE_LAT = 0.003, TILE_LNG = 0.004; // (the same squares as roads.ts, so they're shared)
const BESIDE = 12; // (a footpath this near a street, along it, is its sidewalk)
const JOIN = 30; // (a path's loose end this near another way is joined to it)
const BETA = 12; // (metres of extra way that make a step e times less likely)
// Going from one way onto another (a street onto a path, a path onto the next street) costs a
// little on its own: you keep to a way unless your dots say you left it. Without it, dots a few
// metres off a street made the line hop onto a path beside it and back, a box (Dec 6).
const SWITCH = 3;

type Graph = {
  pts: XY[];
  adj: { to: number; len: number; way: string }[][];
  edges: { u: number; v: number; len: number; way: string }[];
  grid: Map<string, number[]>; // edges by 40 m cell
  back: (p: XY) => Spot;
  xy: (s: Spot) => XY;
};

const CELL = 40;
const cellOf = (p: XY) => `${Math.floor(p.x / CELL)},${Math.floor(p.y / CELL)}`;

async function graphAround(spots: Spot[], roadsOnly: boolean, noPaths = false): Promise<{ g: Graph | null; unknown: boolean }> {
  const lat0 = spots[0].lat, lng0 = spots[0].lng, kx = kLng(lat0);
  const xy = (s: Spot): XY => ({ x: (s.lng - lng0) * kx, y: (s.lat - lat0) * K_LAT });
  const back = (p: XY): Spot => ({ lat: lat0 + p.y / K_LAT, lng: lng0 + p.x / kx });
  // The map's squares along the way (and 80 m either side of it).
  const tiles = new Set<string>();
  const add = (s: Spot) => {
    for (const dy of [-80, 0, 80])
      for (const dx of [-80, 0, 80]) {
        const la = s.lat + dy / K_LAT, ln = s.lng + dx / kx;
        tiles.add(`${Math.floor(la / TILE_LAT)},${Math.floor(ln / TILE_LNG)}`);
      }
  };
  for (let i = 0; i < spots.length; i++) {
    add(spots[i]);
    if (i) {
      const n = Math.ceil(metres(spots[i - 1], spots[i]) / 60);
      for (let k = 1; k < n; k++) add({ lat: spots[i - 1].lat + ((spots[i].lat - spots[i - 1].lat) * k) / n, lng: spots[i - 1].lng + ((spots[i].lng - spots[i - 1].lng) * k) / n });
    }
  }
  let unknown = false;
  const roads: { pts: XY[]; way: string }[] = [];
  const paths: { pts: XY[]; way: string }[] = [];
  const sides: XY[][] = [];
  const seen = new Set<string>();
  for (const tile of tiles) {
    const [ti, tj] = tile.split(",").map(Number);
    const map = await mapIn(ti * TILE_LAT, tj * TILE_LNG, (ti + 1) * TILE_LAT, (tj + 1) * TILE_LNG).catch(() => null);
    if (!map?.known) {
      unknown = true;
      continue;
    }
    // (Each way known by its name, a street being one street however many pieces the map has it in.)
    const take = (r: [number, number][], into: { pts: XY[]; way: string }[], name?: string | null) => {
      const key = r.map(([a, b]) => `${a},${b}`).join(";");
      if (seen.has(key)) return;
      seen.add(key);
      into.push({ pts: r.map(([la, ln]) => xy({ lat: la, lng: ln })), way: name ? `n:${name}` : `w:${seen.size}` });
    };
    map.roads.forEach((r, k) => take(r, roads, map.roadNames[k]));
    if (!roadsOnly) {
      map.walks.forEach((r, k) => take(r, roads, map.walkNames[k]));
      if (!noPaths) for (const r of map.paths) take(r, paths);
      for (const r of map.sides ?? []) {
        const key = "s" + r.map(([a, b]) => `${a},${b}`).join(";");
        if (seen.has(key)) continue;
        seen.add(key);
        sides.push(r.map(([la, ln]) => xy({ lat: la, lng: ln })));
      }
    }
  }
  if (!roads.length && !paths.length) return { g: null, unknown };

  // Segments: every street; every footpath segment that isn't a sidewalk in all but name.
  type Seg = { a: XY; b: XY; way: string };
  const roadSegs: Seg[] = [];
  for (const r of roads) for (let k = 1; k < r.pts.length; k++) roadSegs.push({ a: r.pts[k - 1], b: r.pts[k], way: r.way });
  const rGrid = new Map<string, number[]>();
  roadSegs.forEach((s, i) => cellsOf(s.a, s.b).forEach((c) => (rGrid.get(c) ?? rGrid.set(c, []).get(c)!).push(i)));
  const besideStreet = (a: XY, b: XY) => {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.5) return false;
    const ids = new Set<number>();
    for (const c of cellsOf(a, b)) for (const i of rGrid.get(c) ?? []) ids.add(i);
    for (const i of ids) {
      const s = roadSegs[i];
      const sl = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
      if (sl < 0.5) continue;
      const cos = Math.abs(((b.x - a.x) * (s.b.x - s.a.x) + (b.y - a.y) * (s.b.y - s.a.y)) / (len * sl));
      if (cos < 0.9) continue;
      if (segDist(a, s.a, s.b) <= BESIDE && segDist(b, s.a, s.b) <= BESIDE) return true;
    }
    return false;
  };
  const segs: Seg[] = [...roadSegs];
  for (const r of paths) for (let k = 1; k < r.pts.length; k++) if (!besideStreet(r.pts[k - 1], r.pts[k])) segs.push({ a: r.pts[k - 1], b: r.pts[k], way: r.way });

  // Everything joined up. The map leaves out sidewalks and crosswalks (they're their street), and
  // those were what joined a footpath to the street: without them the footpaths are islands.
  //   - ways that cross without meeting on the map meet where they cross;
  //   - a loose end (a path that stops) is joined to the nearest way within 30 m, another network's
  //     first (the street it ran up to, not the next bit of its own path);
  //   - a network still on its own is joined where it comes nearest another, within 30 m.
  const key = (p: XY) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`;
  const parent = new Map<string, string>();
  const root = (k: string): string => {
    let r = k;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    parent.set(k, r);
    return r;
  };
  const unite = (x: string, y: string) => {
    const rx = root(x), ry = root(y);
    if (rx !== ry) parent.set(rx, ry);
  };
  const degree = new Map<string, number>();
  for (const sg of segs) {
    for (const p of [sg.a, sg.b]) degree.set(key(p), (degree.get(key(p)) ?? 0) + 1);
    unite(key(sg.a), key(sg.b));
  }
  const sGrid = new Map<string, number[]>();
  segs.forEach((sg, i) => cellsOf(sg.a, sg.b).forEach((c) => (sGrid.get(c) ?? sGrid.set(c, []).get(c)!).push(i)));
  const splits = new Map<number, XY[]>();
  const extra: Seg[] = [];
  const splitAt = (i: number, q: XY) => (splits.get(i) ?? splits.set(i, []).get(i)!).push(q);
  segs.forEach((sg, i) => {
    const near = new Set<number>();
    for (const c of cellsOf(sg.a, sg.b)) for (const j of sGrid.get(c) ?? []) if (j > i) near.add(j);
    for (const j of near) {
      const t = segs[j];
      const q = crossing(sg.a, sg.b, t.a, t.b);
      if (!q) continue;
      splitAt(i, q);
      splitAt(j, q);
      unite(key(sg.a), key(t.a));
    }
  });
  const segsNear = (p: XY) => {
    const near = new Set<number>();
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) for (const i of sGrid.get(`${Math.floor(p.x / CELL) + dx},${Math.floor(p.y / CELL) + dy}`) ?? []) near.add(i);
    return near;
  };
  const nearest = (p: XY, other: boolean) => {
    const k = key(p);
    let best: { i: number; q: XY; d: number } | null = null;
    for (const i of segsNear(p)) {
      const t = segs[i];
      if (key(t.a) === k || key(t.b) === k) continue;
      if (other && root(key(t.a)) === root(k)) continue;
      const q = closestOn(p, t.a, t.b);
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d <= JOIN && (!best || d < best.d)) best = { i, q, d };
    }
    return best;
  };
  // (A join is part of the way it joins on from.)
  const link = (p: XY, best: { i: number; q: XY }, way: string) => {
    extra.push({ a: p, b: best.q, way });
    splitAt(best.i, best.q);
    unite(key(p), key(segs[best.i].a));
  };
  // A footpath that met a sidewalk or a crosswalk met the street there: joined to the street.
  const onSide = new Set<string>();
  for (const r of sides) for (const p of r) onSide.add(key(p));
  const nearestRoad = (p: XY) => {
    let best: { i: number; q: XY; d: number } | null = null;
    for (const i of segsNear(p)) {
      if (i >= roadSegs.length) continue;
      const t = segs[i];
      const q = closestOn(p, t.a, t.b);
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d <= JOIN && (!best || d < best.d)) best = { i, q, d };
    }
    return best;
  };
  const sideJoined = new Set<string>();
  for (let i = roadSegs.length; i < segs.length; i++)
    for (const p of [segs[i].a, segs[i].b]) {
      const k = key(p);
      if (!onSide.has(k) || sideJoined.has(k)) continue;
      sideJoined.add(k);
      const best = nearestRoad(p);
      if (best && best.d > 0.3) link(p, best, segs[i].way);
    }
  const loose = new Set<string>();
  for (const sg of segs)
    for (const p of [sg.a, sg.b]) {
      const k = key(p);
      if (degree.get(k) !== 1 || loose.has(k) || sideJoined.has(k)) continue;
      loose.add(k);
      const best = nearest(p, true) ?? nearest(p, false);
      if (best) link(p, best, sg.way);
    }
  // (Networks still apart: each joined once where it's nearest another, biggest network first.)
  for (let pass = 0; pass < 30; pass++) {
    const size = new Map<string, number>();
    for (const sg of segs) size.set(root(key(sg.a)), (size.get(root(key(sg.a))) ?? 0) + 1);
    if (size.size <= 1) break;
    const biggest = [...size.entries()].sort((x, y) => y[1] - x[1])[0][0];
    const best = new Map<string, { p: XY; i: number; q: XY; d: number; way: string }>();
    for (const sg of segs)
      for (const p of [sg.a, sg.b]) {
        const r = root(key(p));
        if (r === biggest) continue;
        const n = nearest(p, true);
        if (n && (!best.has(r) || n.d < best.get(r)!.d)) best.set(r, { p, ...n, way: sg.way });
      }
    if (!best.size) break;
    for (const [r, b] of best) if (root(key(b.p)) === r) link(b.p, b, b.way);
  }
  const all: Seg[] = [];
  segs.forEach((s, i) => {
    const cut = splits.get(i);
    if (!cut) return all.push(s);
    const along = (q: XY) => (q.x - s.a.x) * (s.b.x - s.a.x) + (q.y - s.a.y) * (s.b.y - s.a.y);
    const chain = [s.a, ...cut.sort((p, q) => along(p) - along(q)), s.b];
    for (let k = 1; k < chain.length; k++) all.push({ a: chain[k - 1], b: chain[k], way: s.way });
  });
  all.push(...extra);

  // The graph.
  const id = new Map<string, number>();
  const pts: XY[] = [];
  const adj: { to: number; len: number; way: string }[][] = [];
  const node = (p: XY) => {
    const k = key(p);
    let i = id.get(k);
    if (i === undefined) {
      i = pts.length;
      id.set(k, i);
      pts.push(p);
      adj.push([]);
    }
    return i;
  };
  const edges: Graph["edges"] = [];
  const grid = new Map<string, number[]>();
  for (const s of all) {
    const u = node(s.a), v = node(s.b);
    if (u === v) continue;
    const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
    adj[u].push({ to: v, len, way: s.way });
    adj[v].push({ to: u, len, way: s.way });
    const e = edges.length;
    edges.push({ u, v, len, way: s.way });
    for (const c of cellsOf(s.a, s.b)) (grid.get(c) ?? grid.set(c, []).get(c)!).push(e);
  }
  return { g: { pts, adj, edges, grid, back, xy }, unknown };
}

// The 40 m cells a segment passes through.
function cellsOf(a: XY, b: XY): string[] {
  const out = new Set<string>();
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (CELL / 2)));
  for (let k = 0; k <= n; k++) out.add(cellOf({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n }));
  return [...out];
}
// Where two segments cross, away from their ends (null: they don't).
function crossing(a: XY, b: XY, c: XY, d: XY): XY | null {
  const r = { x: b.x - a.x, y: b.y - a.y }, q = { x: d.x - c.x, y: d.y - c.y };
  const den = r.x * q.y - r.y * q.x;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c.x - a.x) * q.y - (c.y - a.y) * q.x) / den;
  const u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den;
  const lr = Math.hypot(r.x, r.y), lq = Math.hypot(q.x, q.y);
  // (Not within half a metre of either's end: those meet already, or are a loose end's to join.)
  if (t * lr < 0.5 || (1 - t) * lr < 0.5 || u * lq < 0.5 || (1 - u) * lq < 0.5) return null;
  return { x: a.x + t * r.x, y: a.y + t * r.y };
}
function segDist(p: XY, a: XY, b: XY): number {
  const q = closestOn(p, a, b);
  return Math.hypot(q.x - p.x, q.y - p.y);
}
function closestOn(p: XY, a: XY, b: XY): XY {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
  const u = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return { x: a.x + u * dx, y: a.y + u * dy };
}

// A spot on an edge: which edge, how far along it (metres from u), and where.
type Cand = { e: number; f: number; q: XY; d: number };

function candidates(g: Graph, p: XY, r: number): Cand[] {
  const ids = new Set<number>();
  const span = Math.ceil(r / CELL);
  const cx = Math.floor(p.x / CELL), cy = Math.floor(p.y / CELL);
  for (let dy = -span; dy <= span; dy++) for (let dx = -span; dx <= span; dx++) for (const i of g.grid.get(`${cx + dx},${cy + dy}`) ?? []) ids.add(i);
  const out: Cand[] = [];
  for (const e of ids) {
    const { u, v } = g.edges[e];
    const q = closestOn(p, g.pts[u], g.pts[v]);
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d <= r) out.push({ e, f: Math.hypot(q.x - g.pts[u].x, q.y - g.pts[u].y), q, d });
  }
  // (The nearest few, one per way through here: a corner's two streets both count.)
  out.sort((a, b) => a.d - b.d);
  return out.slice(0, 8);
}

// Distances along the map from a candidate to every node within `limit` metres (and how).
function reach(g: Graph, c: Cand, limit: number): { dist: Map<number, number>; prev: Map<number, number> } {
  const { u, v, len } = g.edges[c.e];
  const dist = new Map<number, number>([[u, c.f]]);
  const prev = new Map<number, number>([[u, -1]]);
  if ((dist.get(v) ?? Infinity) > len - c.f) {
    dist.set(v, len - c.f);
    prev.set(v, -1);
  }
  // (A small heap.)
  const heap: [number, number][] = [];
  const push = (n: number, d: number) => {
    heap.push([d, n]);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  push(u, dist.get(u)!);
  push(v, dist.get(v)!);
  const done = new Set<number>();
  while (heap.length) {
    const [d, n] = pop();
    if (done.has(n) || d > limit) continue;
    done.add(n);
    for (const { to, len: l } of g.adj[n]) {
      const nd = d + l;
      if (nd < (dist.get(to) ?? Infinity) && nd <= limit) {
        dist.set(to, nd);
        prev.set(to, n);
        push(to, nd);
      }
    }
  }
  return { dist, prev };
}

// Along the map from candidate a to candidate b: the length, and the way (nodes between).
function between(g: Graph, a: Cand, b: Cand, r: ReturnType<typeof reach>): { len: number; nodes: number[] } | null {
  if (a.e === b.e) return { len: Math.abs(a.f - b.f), nodes: [] };
  const { u, v, len } = g.edges[b.e];
  const viaU = (r.dist.get(u) ?? Infinity) + b.f;
  const viaV = (r.dist.get(v) ?? Infinity) + (len - b.f);
  const best = Math.min(viaU, viaV);
  if (best === Infinity) return null;
  const nodes: number[] = [];
  for (let n = viaU <= viaV ? u : v; n >= 0; n = r.prev.get(n) ?? -1) nodes.unshift(n);
  return { len: best, nodes };
}

// The walk, along the map. Null when the map isn't known here (or has nothing near).
// The spot on a street (or named walk like East Campus Mall; not a footpath or driveway) nearest a
// stop's pin, within 80 m: where routes to and from the stop end. Null: none that near, or the map
// isn't known there.
export async function streetSpotNear(pin: Spot): Promise<Spot | null> {
  const { g } = await graphAround([pin], false, true);
  if (!g) return null;
  const c = candidates(g, g.xy(pin), 80)[0];
  return c ? g.back(c.q) : null;
}

export async function alongTheMap(seen: Seen[], opts: { roadsOnly?: boolean; noPaths?: boolean } = {}): Promise<{ path: Spot[]; unknown: boolean } | null> {
  if (seen.length < 2) return null;
  const { g, unknown } = await graphAround(seen.map((s) => s.p), !!opts.roadsOnly, !!opts.noPaths);
  if (!g) return null;
  const P = seen.map((s) => g.xy(s.p));
  const C = seen.map((s, i) => candidates(g, P[i], s.r));
  const steps = seen.map((_, i) => i).filter((i) => C[i].length);
  if (steps.length < 2) return null;

  // The likeliest chain (Viterbi), started again where nothing connects (the map has a gap).
  type Cell = { lp: number; from: number };
  const runs: { at: number; pick: number }[][] = [];
  let prevStep = steps[0];
  let row: Cell[] = C[prevStep].map((c) => ({ lp: emit(c.d, seen[prevStep].sd), from: -1 }));
  const rows = new Map<number, Cell[]>([[prevStep, row]]);
  let runStart = prevStep;
  const close = (endStep: number) => {
    // Back from the best at endStep to runStart.
    const chain: { at: number; pick: number }[] = [];
    const idx = steps.filter((s) => s >= runStart && s <= endStep);
    let r = rows.get(endStep)!;
    let pick = r.reduce((b, c, k) => (c.lp > r[b].lp ? k : b), 0);
    for (let k = idx.length - 1; k >= 0; k--) {
      chain.unshift({ at: idx[k], pick });
      r = rows.get(idx[k])!;
      pick = r[pick].from;
      if (pick < 0) break;
    }
    runs.push(chain);
  };
  for (const s of steps.slice(1)) {
    const straight = Math.hypot(P[s].x - P[prevStep].x, P[s].y - P[prevStep].y);
    const limit = straight * 3 + 150;
    const next: Cell[] = C[s].map(() => ({ lp: -Infinity, from: -1 }));
    C[prevStep].forEach((a, i) => {
      if (row[i].lp === -Infinity) return;
      const r = reach(g, a, limit);
      C[s].forEach((b, j) => {
        const w = between(g, a, b, r);
        if (!w) return;
        const lp = row[i].lp - Math.abs(w.len - straight) / BETA - (g.edges[a.e].way === g.edges[b.e].way ? 0 : SWITCH) + emit(b.d, seen[s].sd);
        if (lp > next[j].lp) next[j] = { lp, from: i };
      });
    });
    if (next.every((c) => c.lp === -Infinity)) {
      close(prevStep);
      runStart = s;
      row = C[s].map((c) => ({ lp: emit(c.d, seen[s].sd), from: -1 }));
    } else row = next;
    rows.set(s, row);
    prevStep = s;
  }
  close(prevStep);

  // The line: the map's way between each pick and the next (and between runs, the shortest way
  // there is, or straight when there's none).
  const out: At[] = [];
  const put = (p: XY, n = -1) => {
    const l = out[out.length - 1];
    if (!l || Math.hypot(l.p.x - p.x, l.p.y - p.y) > 0.3) out.push({ p, n });
    else if (n >= 0) l.n = n;
  };
  let last: Cand | null = null;
  for (const run of runs)
    for (const { at, pick } of run) {
      const c = C[at][pick];
      if (last) {
        const gap = Math.hypot(c.q.x - last.q.x, c.q.y - last.q.y);
        // (Not connected by any way that isn't far round: straight across the gap in the map.)
        const w = between(g, last, c, reach(g, last, gap * 3 + 150));
        if (w && w.len <= gap * 3 + 150) for (const n of w.nodes) put(g.pts[n], n);
      }
      put(c.q);
      last = c;
    }
  const path = noRetrace(keepToWays(g, out).map((a) => a.p)).map(g.back);
  return path.length >= 2 ? { path, unknown } : null;
}

const emit = (d: number, sd: number) => -0.5 * (d / sd) ** 2;

// A point of the line, and the map's node it's at (-1: partway along a way).
type At = { p: XY; n: number };

// Off a way and straight back onto it, never more than 15 m from it (closer than the GPS can tell
// apart): you kept to the way. Up onto a path beside a street for a few steps and back down, a
// box (Dec 6, Nov 20 past the Kohl Center): along the street instead.
function keepToWays(g: Graph, pts: At[]): At[] {
  const out = [...pts];
  const waysAt = (n: number) => new Set(g.adj[n].map((e) => e.way));
  for (let i = 0; i < out.length; i++) {
    if (out[i].n < 0) continue;
    const wi = waysAt(out[i].n);
    let run = 0;
    for (let j = i + 1; j < out.length; j++) {
      run += Math.hypot(out[j].p.x - out[j - 1].p.x, out[j].p.y - out[j - 1].p.y);
      if (run > 80) break;
      if (out[j].n < 0 || j === i + 1) continue;
      let done = false;
      for (const w of waysAt(out[j].n)) {
        if (!wi.has(w)) continue;
        const along = onWay(g, out[i].n, out[j].n, w, run);
        if (!along || along.len >= run - 1) continue;
        const line = along.nodes.map((n) => g.pts[n]);
        const far = Math.max(...out.slice(i + 1, j).map((a) => Math.min(...line.slice(1).map((q, k) => segDist(a.p, line[k], q)))));
        if (far > 15) continue;
        out.splice(i + 1, j - i - 1, ...along.nodes.slice(1, -1).map((n) => ({ p: g.pts[n], n })));
        done = true;
        break;
      }
      if (done) break;
    }
  }
  return out;
}

// The shortest way from node a to node b along one way only (null: none within limit metres).
function onWay(g: Graph, a: number, b: number, way: string, limit: number): { len: number; nodes: number[] } | null {
  const dist = new Map<number, number>([[a, 0]]);
  const prev = new Map<number, number>([[a, -1]]);
  const todo = [a];
  while (todo.length) {
    todo.sort((x, y) => dist.get(y)! - dist.get(x)!);
    const n = todo.pop()!;
    if (n === b) break;
    for (const e of g.adj[n]) {
      if (e.way !== way) continue;
      const d = dist.get(n)! + e.len;
      if (d <= limit && d < (dist.get(e.to) ?? Infinity)) {
        if (!dist.has(e.to)) todo.push(e.to);
        dist.set(e.to, d);
        prev.set(e.to, n);
      }
    }
  }
  if (!dist.has(b)) return null;
  const nodes: number[] = [];
  for (let n = b; n >= 0; n = prev.get(n)!) nodes.unshift(n);
  return { len: dist.get(b)!, nodes };
}

// Straight back over the way it just came, a short way (under 40 m out): a pick that stepped off
// onto a side path and back, not a walk. (Also small loops; see below.)
function noRetrace(p: XY[]): XY[] {
  const out = [...p];
  for (let i = 1; i < out.length - 1; i++) {
    let run = 0;
    for (let k = i + 1; k < out.length && run < 80; k++) {
      run += Math.hypot(out[k].x - out[k - 1].x, out[k].y - out[k - 1].y);
      const back = Math.hypot(out[k].x - out[i - 1].x, out[k].y - out[i - 1].y);
      if (back < 0.5) {
        out.splice(i, k - i + 1);
        i = Math.max(0, i - 2);
        break;
      }
      // (Or round a little loop back to within a few metres of where it left: a box at a corner,
      // Nov 20 by Theory. Not a loop you walked: those are longer.)
      if (back < 6 && run < 40 && run > 3 * back + 5) {
        out.splice(i, k - i);
        i = Math.max(0, i - 2);
        break;
      }
    }
  }
  // (And a line that turns straight back at a spot, the same way out and back: cut at the turn.)
  for (let i = 1; i < out.length - 1; i++) {
    const a = out[i - 1], b = out[i], c = out[i + 1];
    const v1 = { x: b.x - a.x, y: b.y - a.y }, v2 = { x: c.x - b.x, y: c.y - b.y };
    const l1 = Math.hypot(v1.x, v1.y), l2 = Math.hypot(v2.x, v2.y);
    if (l1 < 0.3 || l2 < 0.3) continue;
    const cos = (v1.x * v2.x + v1.y * v2.y) / (l1 * l2);
    if (cos < -0.98 && Math.min(l1, l2) < 40) {
      out.splice(i, 1);
      i = Math.max(0, i - 2);
    }
  }
  return out;
}

// The same for a whole line put together from pieces (a walk and the way from its stop to where
// your dots started meet with a hook where they join: Nov 20 by Theory).
export function noRetraceSpots(path: Spot[]): Spot[] {
  if (path.length < 3) return path;
  const lat0 = path[0].lat, lng0 = path[0].lng, kx = kLng(lat0);
  const P = path.map((s) => ({ x: (s.lng - lng0) * kx, y: (s.lat - lat0) * K_LAT }));
  return noRetrace(P).map((p) => ({ lat: lat0 + p.y / K_LAT, lng: lng0 + p.x / kx }));
}

// What a walk's dots say, every 10 m or so (the phone's own sureness as how far each could be off).
export function seenFrom(dots: { lat: number; lng: number; acc?: number | null }[]): Seen[] {
  const out: Seen[] = [];
  for (let i = 0; i < dots.length; i++) {
    const d = dots[i];
    const acc = Math.min(60, Math.max(5, d.acc ?? 20));
    if (acc >= 60 && i && i < dots.length - 1) continue;
    const l = out[out.length - 1];
    if (l && metres(l.p, d) < 10 && i < dots.length - 1) continue;
    out.push({ p: { lat: d.lat, lng: d.lng }, sd: Math.max(8, acc * 0.8), r: Math.min(70, Math.max(30, acc * 2.5)) });
  }
  return out;
}
