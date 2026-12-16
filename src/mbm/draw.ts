// How a trip's line is drawn, step by step, away from the map itself (DayMapInner.tsx draws it):
// so the same steps can run outside a browser, on saved route reports (lab/routes: the route
// tests). Nothing here touches the page. The network (the route server, Google's directions, the
// map's streets) goes through fetch, so a test can answer from saved copies.
import { dotWorth, worthOf } from "@/mbm/dotworth";
import { closestOnOutline, contains, entrancesOf, mapIn, nothingBetween, streetsAround, type Streets } from "@/mbm/buildings";
import { driftOn, driftRuns, indoorRuns } from "@/mbm/drift";
import { offStreetEnds, ontoStreets, ontoStreetsMarked, roadsOn } from "@/mbm/roads";
import { alongTheMap, noRetraceSpots, seenFrom, type Seen } from "@/mbm/match";
import { googleOn, legRoute, newOn, piecesNew, piecesRoutes, routesBetween, type Place } from "@/mbm/groutes";
import { alongside } from "@/mbm/alongside";
import { fitsTrusted } from "@/mbm/routefit";
import { buildTrips, decodePolyline, fitToEntries, metres, type Piece, type Spot, type Trip, yourDoor } from "@/mbm/trips";
import { matchOnMap, matchPlain, snapLeg, walkAlternates } from "@/mbm/snap";
import { splitLegs, waitSpot, type Dot } from "@/mbm/legs";
import { despike, makeTrails, smooth } from "@/mbm/trails";
import type { RoutePoint, Visit } from "@/mbm/data";

const KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_KEY;
type Trails = ReturnType<typeof makeTrails>;

// A piece, by what it covers (so a changed trip asks again only for pieces that changed).
// A route that goes into a building ends at its wall, the way you went in (trips.ts); from there
// it's carried straight on to the stop's dot inside, so the line meets the stop. (Only drawn
// here: what's saved and matched is the way to the building.)
// Right by a stop, no wandering: within 30 m of either end, a line that goes a fifth further
// than straight there (out to a corner of a path and back, a door and back to the pin) is
// drawn straight instead. Leaving Yume on Nov 30, a little stub stuck out by the door.
// (And a line that reaches the stop's pin and then wanders off and back, ends the first time it
// gets there: walking home to Wisconsin Lutheran on Nov 30, the way round the building to its
// door went on past the pin and back, a stub sticking out of the stop. Same at the start.)
export function arriveOnce(path: Spot[]): Spot[] {
  const cut = (p: Spot[]) => {
    const end = p[p.length - 1];
    const k = p.findIndex((s, i) => i > 0 && i < p.length - 1 && metres(s, end) <= 3);
    return k >= 0 ? [...p.slice(0, k), end] : p;
  };
  if (path.length < 3) return path;
  return cut(cut(path).reverse()).reverse();
}

// Into a building the way your dots went in, not round it: the matched sidewalk sometimes runs on
// past where you turned in (Dec 1: you went in on the right side, but the line carried on down
// the sidewalk, round the bottom of the building, and back up inside it to the stop, a zigzag).
// When the line passes within 20 m of your last dot and then goes a long way round to the
// building, it turns in there instead, straight to the wall. Same at the start, with your first
// dot. (Shown this way for lines already saved too: it only cuts, never adds a way.)
export function noOvershoot(path: Spot[], p: Piece): Spot[] {
  if (roadsOn()) return path; // (simpler routes: always on the map's ways, match.ts)
  const d = p.dots;
  if (!d?.length || path.length < 4) return path;
  const cut = (line: Spot[], dot: Spot) => {
    const end = line[line.length - 1];
    const k = Math.cos((dot.lat * Math.PI) / 180);
    let best: { j: number; q: Spot; m: number } | null = null;
    for (let j = 0; j + 2 < line.length; j++) {
      const a = line[j], b = line[j + 1];
      const ax = (a.lng - dot.lng) * k, ay = a.lat - dot.lat, bx = (b.lng - dot.lng) * k, by = b.lat - dot.lat;
      const len = (bx - ax) ** 2 + (by - ay) ** 2;
      const u = len ? Math.max(0, Math.min(1, -(ax * (bx - ax) + ay * (by - ay)) / len)) : 0;
      const q = { lat: a.lat + u * (b.lat - a.lat), lng: a.lng + u * (b.lng - a.lng) };
      const m = metres(q, dot);
      if (!best || m < best.m) best = { j, q, m };
    }
    if (!best || best.m > 20) return line;
    // (Unless your dots went that way too: up State St a bit from Target and back, Dec 2, was cut
    // out and drawn as a triangle. Two dots or more on the bit it would cut, 25 m+ from where it
    // turns in, and it was really walked.)
    const cutOff = line.slice(best.j + 1);
    const q0 = best.q;
    const walked = d.filter((x) => metres(x, q0) > 25 && cutOff.some((s, i) => i > 0 && toSegment(x, cutOff[i - 1], s) <= 15)).length >= 2;
    if (walked) return line;
    let rest = metres(best.q, line[best.j + 1]);
    for (let i = best.j + 1; i + 1 < line.length; i++) rest += metres(line[i], line[i + 1]);
    return rest > metres(best.q, end) * 1.5 + 15 ? [...line.slice(0, best.j + 1), best.q, end] : line;
  };
  let out = path;
  if (p.ends?.to) out = cut(out, d[d.length - 1]);
  if (p.ends?.from) out = cut([...out].reverse(), d[0]).reverse();
  return out;
}

export function tidyEnds(path: Spot[], keep?: (s: Spot) => boolean): Spot[] {
  const fix = (p: Spot[]) => {
    // (Up to the last point still within 30 m: straightening further could cut across a block.)
    let k = 0;
    while (k + 1 < p.length && metres(p[k + 1], p[0]) <= 30) k++;
    if (k < 2) return p;
    // (Not a little loop your own dots made: see despike.)
    if (keep && p.slice(1, k).some(keep)) return p;
    let along = 0;
    for (let i = 1; i <= k; i++) along += metres(p[i - 1], p[i]);
    return along > metres(p[0], p[k]) * 1.2 + 4 ? [p[0], ...p.slice(k)] : p;
  };
  if (path.length < 3) return path;
  return fix(fix(path).reverse()).reverse();
}

export type Doors = Record<string, [number, number, boolean][]>;

export const doorKey = (o: [number, number][]) => `${o.length}:${o[0][0].toFixed(6)},${o[0][1].toFixed(6)}`;

export function toStops(trips: Trip[], visits: Visit[], doors: Doors = {}, streets: Record<string, Streets> = {}): Trip[] {
  const byId = new globalThis.Map(visits.map((v) => [v.id, v]));
  return trips.map((t) => {
    const from = t.fromId ? byId.get(t.fromId) : undefined;
    const to = t.toId ? byId.get(t.toId) : undefined;
    if (!t.pieces.length || (!from && !to)) return t;
    const pieces = t.pieces.map((p) => ({ ...p, path: [...p.path] }));
    const doorsOf = (v: Visit) => (v.outline && v.outline.length >= 3 ? doors[doorKey(v.outline)] : undefined);
    const streetsOf = (v: Visit) => (v.outline && v.outline.length >= 3 ? streets[doorKey(v.outline)] : undefined);
    // A quick hop next door the phone didn't see (no dots at all) across a street: by the nearest
    // crosswalk, wall to wall. (Walgreens to the Book Store, Dec 2, 18 seconds: the guess cut
    // diagonally through the middle of Lake and State.)
    if (from && to && pieces.length === 1 && pieces[0].missing && metres(from, to) <= 150) {
      const st = streetsOf(to) ?? streetsOf(from);
      const wallOf = (v: Visit, near: Spot): Spot => {
        if (!v.outline || v.outline.length < 3) return { lat: v.lat, lng: v.lng };
        const [la, ln] = closestOnOutline(v.outline, near.lat, near.lng);
        return { lat: la, lng: ln };
      };
      if (st?.roads.length && acrossRoad(wallOf(from, to), wallOf(to, from), st.roads)) {
        let pick: { c: Spot; cost: number } | null = null;
        for (const [la, ln] of st.crossings) {
          const c = { lat: la, lng: ln };
          const a = wallOf(from, c), b = wallOf(to, c);
          if (acrossRoad(a, c, st.roads, 4) || acrossRoad(c, b, st.roads, 4)) continue;
          const cost = metres(a, c) + metres(c, b);
          if (!pick || cost < pick.cost) pick = { c, cost };
        }
        if (pick && pick.cost <= metres(from, to) * 3 + 60) {
          pieces[0].path = [{ lat: from.lat, lng: from.lng }, wallOf(from, pick.c), ...overCrosswalk(pick.c, st.roads, wallOf(from, pick.c)), wallOf(to, pick.c), { lat: to.lat, lng: to.lng }];
          return { ...t, pieces };
        }
        // (Kitty-corner, across two streets: by two crosswalks, one over each.)
        let two: { c1: Spot; c2: Spot; cost: number } | null = null;
        const xs = st.crossings.map(([la, ln]) => ({ lat: la, lng: ln })).filter((c) => metres(c, from) <= 120 || metres(c, to) <= 120);
        for (const c1 of xs) {
          const a = wallOf(from, c1);
          if (acrossRoad(a, c1, st.roads, 4)) continue;
          for (const c2 of xs) {
            if (c2 === c1 || metres(c1, c2) < 5) continue;
            const b = wallOf(to, c2);
            if (acrossRoad(c1, c2, st.roads, 4) || acrossRoad(c2, b, st.roads, 4)) continue;
            const cost = metres(a, c1) + metres(c1, c2) + metres(c2, b);
            if (!two || cost < two.cost) two = { c1, c2, cost };
          }
        }
        if (two && two.cost <= metres(from, to) * 3 + 60) {
          pieces[0].path = [{ lat: from.lat, lng: from.lng }, wallOf(from, two.c1), ...overCrosswalk(two.c1, st.roads, wallOf(from, two.c1)), ...overCrosswalk(two.c2, st.roads, two.c1), wallOf(to, two.c2), { lat: to.lat, lng: to.lng }];
          return { ...t, pieces };
        }
      }
    }
    if (to) {
      const last = pieces[pieces.length - 1];
      const st = streetsOf(to);
      if (st?.roads.length && last.dots?.length) last.path = toGoalSide(last.path, last.dots, to, st.roads);
      last.path = byTheFront(last.path, to, last.dots, doorsOf(to), st);
    }
    if (from) pieces[0].path = byTheFront([...pieces[0].path].reverse(), from, pieces[0].dots && [...pieces[0].dots].reverse(), doorsOf(from), streetsOf(from)).reverse();
    const first = pieces[0].path;
    const last = pieces[pieces.length - 1].path;
    if (from && first.length && metres(first[0], from) > 2) first.unshift({ lat: from.lat, lng: from.lng });
    if (to && last.length && metres(last[last.length - 1], to) > 2) last.push({ lat: to.lat, lng: to.lng });
    // Over a street and straight back (see noBackAndForth), by the stops, where the GPS is still
    // settling: across the whole trip, joins between pieces too.
    const roads = [...(from ? (streetsOf(from)?.roads ?? []) : []), ...(to ? (streetsOf(to)?.roads ?? []) : [])];
    if (roads.length) {
      const flat = pieces.flatMap((p) => p.path);
      const fixed = noBackAndForth(flat, roads);
      if (fixed !== flat) {
        let at = 0;
        for (const p of pieces) {
          p.path = fixed.slice(at, at + p.path.length);
          at += p.path.length;
        }
      }
    }
    return { ...t, pieces };
  });
}

// Over a street and straight back, a few steps along the far side (under 45 m): GPS, not you.
// Coming out of Hamel (Dec 3) the dots dipped 20 m into University Ave for six seconds and came
// back: the line went down into the street, along it and back up, then crossed for real at the
// corner. (And up N Lake St at Fitch Ct, a little divot over and back.) Nobody crosses a street
// to walk 30 m and cross back. So that bit is put back on the near side, mirrored over the street
// (the same shape, just this side). Points stay as many as they were (pieces are cut back by count).
export function noBackAndForth(path: Spot[], roads: [number, number][][]): Spot[] {
  if (path.length < 4) return path;
  const k = Math.cos((path[0].lat * Math.PI) / 180);
  const X = (s: Spot) => [s.lng * k * 111320, s.lat * 110540] as const;
  // Which roads each step of the line crosses.
  const crossed = (a: Spot, b: Spot) => roads.map((rd, ri) => (acrossRoad(a, b, [rd]) ? ri : -1)).filter((ri) => ri >= 0);
  const steps = path.map((p, i) => (i ? crossed(path[i - 1], p) : []));
  const along = path.map(() => 0);
  for (let i = 1; i < path.length; i++) along[i] = along[i - 1] + metres(path[i - 1], path[i]);
  const out = [...path];
  let changed = false;
  for (let i = 1; i < path.length; i++) {
    for (const ri of steps[i]) {
      // The next step that crosses the same road again.
      let j = i + 1;
      while (j < path.length && !steps[j].includes(ri)) j++;
      if (j >= path.length || along[j - 1] - along[i] > 45) continue;
      // Crossing anything else in between: a real way somewhere (over and on), not back and forth.
      if (steps.slice(i + 1, j).some((x) => x.length)) continue;
      // The far side bit: points i..j-1. Mirror each over the road's nearest stretch.
      const rd = roads[ri];
      for (let m = i; m < j; m++) {
        const [px, py] = X(out[m]);
        let best: { qx: number; qy: number; d: number } | null = null;
        for (let n = 1; n < rd.length; n++) {
          const [ax, ay] = X({ lat: rd[n - 1][0], lng: rd[n - 1][1] });
          const [bx, by] = X({ lat: rd[n][0], lng: rd[n][1] });
          const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
          const u = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
          const qx = ax + u * dx, qy = ay + u * dy;
          const d = Math.hypot(px - qx, py - qy);
          if (!best || d < best.d) best = { qx, qy, d };
        }
        if (!best || best.d > 25) continue;
        const mx = 2 * best.qx - px, my = 2 * best.qy - py;
        out[m] = { lat: my / 110540, lng: mx / (k * 111320) };
        changed = true;
      }
      i = j; // (past it)
      break;
    }
  }
  return changed ? out : path;
}

// The last stretch up to a stop, along the street across from it: put on the stop's side when
// your dots there don't really say otherwise. Next to tall buildings the GPS drifts across the
// street the closer you get (Dec 3: up N Lake St to Theory, the dots slid 2, 9, 16, 23 m west),
// and the match followed them up the far sidewalk, then crossed to Theory at the end. You'd crossed
// at the corner and walked up Theory's side. So: the stretch (30 m or more, alongside one street,
// the stop on the other side of it) is mirrored over to the stop's side, crossing where it began.
// Kept as it is when your dots were steadily on the far side (most of them, well over), not drifting.
export function toGoalSide(path: Spot[], dots: Dot[], stop: Visit, roads: [number, number][][]): Spot[] {
  if (path.length < 3) return path;
  const k = Math.cos((stop.lat * Math.PI) / 180) * 111320;
  const X = (s: { lat: number; lng: number }) => ({ x: (s.lng - stop.lng) * k, y: (s.lat - stop.lat) * 110540 });
  const back = (p: { x: number; y: number }): Spot => ({ lat: stop.lat + p.y / 110540, lng: stop.lng + p.x / k });
  // The street segment nearest the end of the line.
  const end = X(path[path.length - 1]);
  let road: { a: { x: number; y: number }; b: { x: number; y: number }; d: number } | null = null;
  for (const r of roads) {
    for (let i = 1; i < r.length; i++) {
      const a = X({ lat: r[i - 1][0], lng: r[i - 1][1] }), b = X({ lat: r[i][0], lng: r[i][1] });
      const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
      if (l2 < 1) continue;
      const u = Math.max(0, Math.min(1, ((end.x - a.x) * dx + (end.y - a.y) * dy) / l2));
      const d = Math.hypot(end.x - (a.x + u * dx), end.y - (a.y + u * dy));
      if (!road || d < road.d) road = { a, b, d };
    }
  }
  if (!road || road.d > 25) return path;
  const R = road;
  const dx = R.b.x - R.a.x, dy = R.b.y - R.a.y, l = Math.hypot(dx, dy);
  const side = (p: { x: number; y: number }) => (dx * (p.y - R.a.y) - dy * (p.x - R.a.x)) / l; // (signed: left of the street +)
  const goal = side({ x: 0, y: 0 });
  if (Math.abs(goal) < 3) return path;
  // Back from the end while the line runs along this street on the far side (2-25 m over, and
  // heading along it, not across). (From its last point across the street: the line's own last
  // bit, over to the stop's wall, is already on the stop's side.)
  let e = path.length - 1;
  while (e > 0 && Math.sign(side(X(path[e]))) === Math.sign(goal)) e--;
  if (e === 0) return path;
  let j = e;
  while (j > 0) {
    const p = X(path[j]), q = X(path[j - 1]);
    const off = side(q);
    const ux = q.x - p.x, uy = q.y - p.y, ul = Math.hypot(ux, uy) || 1;
    const along = Math.abs((ux * dx + uy * dy) / (ul * l));
    if (Math.sign(off) === Math.sign(goal) || Math.abs(off) < 2 || Math.abs(off) > 25 || (ul > 3 && along < 0.8)) break;
    j--;
  }
  let len = 0;
  for (let i = j + 1; i <= e; i++) len += metres(path[i - 1], path[i]);
  if (len < 30) return path;
  // Your dots alongside that stretch: steadily on the far side (two thirds of them 8 m+ over, and
  // not growing as you went: that's the drift)? Then they're right.
  const seg = path.slice(j, e + 1);
  const lo = Math.min(...seg.map((p) => p.lat)) - 0.0002, hi = Math.max(...seg.map((p) => p.lat)) + 0.0002;
  const lo2 = Math.min(...seg.map((p) => p.lng)) - 0.0002, hi2 = Math.max(...seg.map((p) => p.lng)) + 0.0002;
  const W = dotWorth(dots);
  const inBox = dots.map((d) => d.lat >= lo && d.lat <= hi && d.lng >= lo2 && d.lng <= hi2);
  const near = dots.filter((_, i) => inBox[i]).map((d) => side(X(d)) * -Math.sign(goal));
  if (worthOf(W.filter((_, i) => inBox[i])) >= 2.75) {
    const far = near.filter((o) => o >= 8).length;
    const third = Math.max(1, Math.floor(near.length / 3));
    const first = near.slice(0, third).reduce((t, x) => t + x, 0) / third;
    const lastT = near.slice(-third).reduce((t, x) => t + x, 0) / third;
    const drifting = lastT > first + 6;
    if (far >= (near.length * 2) / 3 && !drifting) return path;
  }
  const mirror = (p: Spot) => {
    const P = X(p);
    const o = side(P);
    return back({ x: P.x + (dy / l) * 2 * o, y: P.y - (dx / l) * 2 * o });
  };
  return [...path.slice(0, j + 1), ...seg.map(mirror), ...path.slice(e + 1)];
}

// Into a building by its front: the side facing the way you came, from the point on your way
// that's closest to it, not a straight line from wherever the street bit ended (that went
// through the building next door into Target, Dec 2). Unless your dots say clearly you went in
// another side: the last one sure enough of itself (within its own accuracy of the wall), and
// that door well apart from the front one. (path ends at the stop; reversed for leaving.)
export function byTheFront(path: Spot[], stop: Visit, dots?: { lat: number; lng: number; acc?: number | null }[], doors?: [number, number, boolean][], streets?: Streets): Spot[] {
  const o = stop.outline;
  if (!o || o.length < 3 || path.length < 2) return path;
  const onWall = (p: Spot) => {
    const [la, ln] = closestOnOutline(o, p.lat, p.lng);
    return metres(p, { lat: la, lng: ln }) < 1 || contains(o, p.lat, p.lng);
  };
  // (The way itself: not the bit already at or in the building.)
  let k = path.length;
  while (k > 1 && onWall(path[k - 1])) k--;
  const way = path.slice(0, k);
  if (way.length < 1) return path;
  // Spots along the way's last stretch, every few metres, from the end back: (segment, spot).
  // (Not only its corners: a long straight bit of State St had none in front of Target, so the
  // line went in from 50 m down the street, a long diagonal; Dec 2.)
  const along: { i: number; at: Spot }[] = [];
  // (Including the stretch from the way's end to where it met the wall: leaving Target, the walk
  // up State St and back started right at its door, and with that stretch left out the pass back
  // by the door was nearer, and the walk up and back was cut off; Dec 2.)
  for (let i = way.length - 1; i >= Math.max(0, way.length - 12); i--) {
    const nxt = way[i + 1] ?? path[k];
    if (nxt) {
      const n = Math.min(40, Math.floor(metres(way[i], nxt) / 3));
      for (let j = n; j >= 1; j--) along.push({ i, at: { lat: way[i].lat + ((nxt.lat - way[i].lat) * j) / (n + 1), lng: way[i].lng + ((nxt.lng - way[i].lng) * j) / (n + 1) } });
    }
    along.push({ i, at: way[i] });
  }
  // The point on the way closest to the building, and the wall facing it. (From the end back: a
  // point further back only wins if it's much closer, a quarter. Going up State St and back past
  // Target, the pass back in front of it was as close as the first, and won: the walk up and
  // back was cut off.)
  let best: { i: number; at: Spot; door: Spot; m: number } | null = null;
  for (const c of along) {
    const [la, ln] = closestOnOutline(o, c.at.lat, c.at.lng);
    const door = { lat: la, lng: ln };
    const m = metres(c.at, door);
    if (!best || m < best.m * 0.75) best = { i: c.i, at: c.at, door, m };
  }
  if (!best) return path;
  // In from the way: straight to the wall, unless that's across a street (the way stayed on the
  // far side). Then by the nearest crosswalk, the way you'd cross: along to it, over, and to the
  // wall from there. (Lake St to the Book Store, Dec 2: straight over mid-block.)
  const goIn = (i: number, at: Spot, door: Spot): Spot[] => {
    const head = [...way.slice(0, i + 1), ...(metres(way[i], at) > 0.5 ? [at] : [])];
    if (!streets?.roads.length || !acrossRoad(at, door, streets.roads)) return [...head, door];
    let pick: { i: number; q: Spot; c: Spot; wall: Spot; cost: number } | null = null;
    for (const [la, ln] of streets.crossings) {
      const c = { lat: la, lng: ln };
      if (metres(c, door) > 90) continue;
      const [wa, wn] = closestOnOutline(o, la, ln);
      const wall = { lat: wa, lng: wn };
      if (acrossRoad(c, wall, streets.roads, 4)) continue; // (the crosswalk's on another street)
      let q: { i: number; at: Spot; m: number } | null = null;
      for (const x of along) {
        const m = metres(x.at, c);
        if (!q || m < q.m) q = { i: x.i, at: x.at, m };
      }
      if (!q || q.m > 30) continue;
      const cost = q.m + metres(c, wall);
      if (!pick || cost < pick.cost) pick = { i: q.i, q: q.at, c, wall, cost };
    }
    if (!pick || pick.cost > metres(at, door) * 3 + 60) return [...head, door];
    return [...way.slice(0, pick.i + 1), ...(metres(way[pick.i], pick.q) > 0.5 ? [pick.q] : []), ...overCrosswalk(pick.c, streets.roads, pick.q), pick.wall];
  };
  // The door you use here (134): in by it, from the point on your way nearest it. Unless your
  // last dot, sure of itself (±20 m), is right at another wall well away from it: in that way.
  const last = dots?.[dots.length - 1];
  const yours = last ? yourDoor(stop, last) : stop.placeDoor;
  if (yours) {
    let pick: { i: number; at: Spot; m: number } | null = null;
    for (const c of along) {
      const m = metres(c.at, yours);
      if (!pick || m < pick.m * 0.75) pick = { i: c.i, at: c.at, m };
    }
    if (pick) return goIn(pick.i, pick.at, { lat: yours.lat, lng: yours.lng });
  }
  // Its doors, where OpenStreetMap has them: the one closest to your way (the main door if it's
  // about as close), else the one your last dot is clearly at.
  if (doors?.length) {
    const d0 = dots?.[dots.length - 1];
    const sure = d0 && doors.find((d) => metres({ lat: d[0], lng: d[1] }, d0) <= (d0.acc ?? 30));
    let pick: { i: number; at: Spot; door: Spot; m: number } | null = null;
    for (const d of sure ? [sure] : doors) {
      const door = { lat: d[0], lng: d[1] };
      for (const c of along) {
        const m = metres(c.at, door) * (d[2] ? 0.8 : 1);
        if (!pick || m < pick.m * 0.75) pick = { i: c.i, at: c.at, door, m };
      }
    }
    // (Only a door about as near as the nearest wall: Morgridge Hall's one mapped door is round
    // the back, 60 m from where you went in on University Ave, and the line cut across the lawn
    // to it. A door more than 25 m further than the wall is some other door.)
    if (pick && pick.m <= best.m + 25) return goIn(pick.i, pick.at, pick.door);
  }
  // Your dots say another side?
  const d = dots?.[dots.length - 1];
  if (d && !contains(o, d.lat, d.lng)) {
    const [la, ln] = closestOnOutline(o, d.lat, d.lng);
    const theirs = { lat: la, lng: ln };
    const acc = d.acc ?? 30;
    if (metres(d, theirs) <= acc && metres(theirs, best.door) > 2 * acc) return path;
  }
  return goIn(best.i, best.at, best.door);
}

// A crosswalk's two ends (6 m either side of the road, square across it), nearer one first: from
// the side `from` is on. So the line walks up to the crosswalk on its own side and goes straight
// over, not diagonally through the corner. (Just the crosswalk if its road isn't known.)
export function overCrosswalk(c: Spot, roads: [number, number][][], from: Spot): Spot[] {
  const k = Math.cos((c.lat * Math.PI) / 180) * 111320;
  const X = (s: { lat: number; lng: number }) => ({ x: (s.lng - c.lng) * k, y: (s.lat - c.lat) * 110540 });
  let best: { d: number; dx: number; dy: number } | null = null;
  for (const r of roads) {
    for (let i = 1; i < r.length; i++) {
      const a = X({ lat: r[i - 1][0], lng: r[i - 1][1] }), b = X({ lat: r[i][0], lng: r[i][1] });
      const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
      if (l2 < 0.01) continue;
      const u = Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / l2));
      const d = Math.hypot(a.x + u * dx, a.y + u * dy);
      if (!best || d < best.d) best = { d, dx: dx / Math.sqrt(l2), dy: dy / Math.sqrt(l2) };
    }
  }
  if (!best || best.d > 4) return [c];
  const f = X(from);
  const side = Math.sign(-best.dy * f.x + best.dx * f.y) || 1; // (which side of the road `from` is)
  const end = (sgn: number) => ({ lat: c.lat + (best!.dx * 6 * sgn) / 110540, lng: c.lng + (-best!.dy * 6 * sgn) / k });
  return [end(side), c, end(-side)];
}

// Does the straight line from a to b cross one of these roads? (Ends trimmed by `trim` metres:
// a crosswalk sits on the road it crosses.)
export function acrossRoad(a: Spot, b: Spot, roads: [number, number][][], trim = 0): boolean {
  const len = metres(a, b);
  if (len <= 2 * trim + 1) return false;
  const f = trim / len;
  const p = { lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f };
  const q = { lat: b.lat + (a.lat - b.lat) * f, lng: b.lng + (a.lng - b.lng) * f };
  const k = Math.cos((a.lat * Math.PI) / 180);
  const X = (s: { lat: number; lng: number }) => [s.lng * k, s.lat] as const;
  const [px, py] = X(p), [qx, qy] = X(q);
  const side = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  for (const r of roads) {
    for (let i = 1; i < r.length; i++) {
      const [ux, uy] = X({ lat: r[i - 1][0], lng: r[i - 1][1] });
      const [vx, vy] = X({ lat: r[i][0], lng: r[i][1] });
      const d1 = side(px, py, qx, qy, ux, uy), d2 = side(px, py, qx, qy, vx, vy);
      const d3 = side(ux, uy, vx, vy, px, py), d4 = side(ux, uy, vx, vy, qx, qy);
      // (Touching counts: a line through the very corner, where two streets' lines meet at a
      // node, crosses both. Walgreens to the Book Store went diagonally over Lake and State.)
      if (d1 * d2 <= 0 && d3 * d4 <= 0 && !(d1 === 0 && d2 === 0)) return true;
    }
  }
  return false;
}

// Google's walking route between two spots (Routes API; it has to be allowed on the key).
// (mode DRIVE for a trip you made by car or bus: walking directions take crosswalks and paths a
// car never would.)
// heading: the way you were going at each end (degrees), so a car route starts off that way (from
// a point on a divided road, Google otherwise may start down the other side and turn round).
export async function walkingRoute(a: Spot, b: Spot, mode: "WALK" | "DRIVE" = "WALK", heading: { from?: number | null; to?: number | null } = {}): Promise<Spot[] | null> {
  const hv = (h?: number | null) => (mode === "DRIVE" && h != null ? Math.round(((h % 360) + 360) % 360) : null);
  const h0 = hv(heading.from);
  const h1 = hv(heading.to);
  const id = `mbm-${mode === "WALK" ? "walk" : "drive"}:${a.lat.toFixed(4)},${a.lng.toFixed(4)}>${b.lat.toFixed(4)},${b.lng.toFixed(4)}${h0 != null || h1 != null ? `@${h0 ?? ""},${h1 ?? ""}` : ""}`;
  try {
    const kept = localStorage.getItem(id);
    if (kept) return JSON.parse(kept) as Spot[];
  } catch {}
  try {
    const at = (s: Spot, h: number | null) => ({ location: { latLng: { latitude: s.lat, longitude: s.lng }, ...(h != null ? { heading: h } : {}) } });
    const res = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": KEY!, "X-Goog-FieldMask": "routes.polyline.encodedPolyline" },
      body: JSON.stringify({ origin: at(a, h0), destination: at(b, h1), travelMode: mode }),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { routes?: { polyline?: { encodedPolyline?: string } }[] };
    const line = body.routes?.[0]?.polyline?.encodedPolyline;
    if (!line) return null;
    const path = [a, ...decodePolyline(line), b];
    try {
      localStorage.setItem(id, JSON.stringify(path));
    } catch {}
    return path;
  } catch {
    return null;
  }
}

// A bit the phone missed, filled in along the streets (driving directions for a car trip), heading
// off the way you were going and arriving the way you went on. If the directions still go out of
// their way and come back past where they started (a U-turn down the road), that loop is cut off:
// from the last time they pass by the start (within its dot's accuracy), to the first time they
// reach the end.
export async function gapRoute(t: Trip, i: number, a: Spot, b: Spot): Promise<Spot[] | null> {
  const before = t.pieces[i - 1]?.dots ?? [];
  const after = t.pieces[i + 1]?.dots ?? [];
  const bearing = (p: Spot, q: Spot) => (Math.atan2((q.lng - p.lng) * Math.cos((p.lat * Math.PI) / 180), q.lat - p.lat) * 180) / Math.PI;
  // (The way you were going: from a dot a little way back, so GPS wobble doesn't decide it.)
  const way = (dots: Dot[], atEnd: boolean) => {
    if (dots.length < 2) return null;
    const ref = atEnd ? dots[dots.length - 1] : dots[0];
    const list = atEnd ? [...dots].reverse() : dots;
    const other = list.find((d) => metres(d, ref) >= 2 * (ref.acc ?? 10));
    if (!other) return null;
    return atEnd ? bearing(other, ref) : bearing(ref, other);
  };
  const car = byCar(t);
  // By car: start from where the drive before it is drawn to end (its dots matched to the road),
  // not the last raw dot. The phone's stand-in dots drift off the road (on Nov 22, 70 m up a side
  // street off University Ave), and directions from there went round the block to get back.
  // (The same match as drawing it: kept in this browser, so asking again is instant.)
  let from = a;
  if (car && before.length >= 3) {
    const legs = splitLegs(before);
    const last = legs[legs.length - 1];
    if (last?.mode === "ride") {
      const matched = await snapLeg(last.dots, "ride").catch(() => null);
      const end = matched?.[matched.length - 1];
      if (end && metres(end, a) <= Math.max(50, 2 * (before[before.length - 1].acc ?? 25))) from = end;
    }
  }
  const path = await walkingRoute(from, b, car ? "DRIVE" : "WALK", car ? { from: way(before, true), to: way(after, false) } : {});
  if (!path) return null;
  if (path.length < 3) return from === a ? path : [from, ...path];
  const tolA = Math.max(25, before[before.length - 1]?.acc ?? 25);
  const tolB = Math.max(25, after[0]?.acc ?? 25);
  let j = 0;
  for (let k = 1; k < path.length; k++) if (metres(path[k], from) <= tolA) j = k;
  let e = path.length - 1;
  for (let k = j + 1; k < path.length; k++)
    if (metres(path[k], b) <= tolB) {
      e = k;
      break;
    }
  const kept = unloop(path.slice(j, e + 1), Math.max(tolA, tolB));
  return from === a ? kept : [from, ...kept];
}

// Directions that go round a block and come back to nearly where they were (a car turning round
// because the start was put on the wrong side of a divided road, Nov 22 at Farley Ave): the loop
// is cut out. A loop: two points of the route close together (within twice the dots' accuracy,
// 80 to 100 m: about a block's width) with at least four times that much route between them.
// A path that goes somewhere and comes straight back the same way (out and back, ending within a
// quarter of the way out from where it turned): the out-and-back left out.
export function noReversals(path: Spot[]): Spot[] {
  const out: Spot[] = [];
  for (const p of path) {
    out.push(p);
    while (out.length >= 3) {
      const [a, b, c] = out.slice(-3);
      const ab = metres(a, b);
      const bc = metres(b, c);
      if (ab > 3 && bc > 3 && metres(a, c) < 0.25 * Math.min(ab, bc)) out.splice(out.length - 2, 1);
      else break;
    }
  }
  return out;
}

export function unloop(path: Spot[], tol: number): Spot[] {
  const near = Math.min(100, Math.max(80, 2 * tol));
  const along = [0];
  for (let k = 1; k < path.length; k++) along.push(along[k - 1] + metres(path[k - 1], path[k]));
  const out: Spot[] = [];
  for (let i = 0; i < path.length; i++) {
    out.push(path[i]);
    // The furthest point further on that comes back close to this one, after a long way round.
    let skip = -1;
    for (let k = path.length - 1; k > i + 1; k--) {
      const chord = metres(path[i], path[k]);
      if (chord <= near && along[k] - along[i] >= 4 * Math.max(chord, near / 2)) {
        skip = k;
        break;
      }
    }
    if (skip > 0) i = skip - 1;
  }
  return out;
}

// Made by car or bus: its dots went faster than anyone walks or runs (legs.ts calls it a ride),
// or overall it went at more than a run.
export function byCar(t: Trip) {
  if (t.pieces.some((p) => p.dots && splitLegs(p.dots).some((l) => l.mode === "ride"))) return true;
  return (t.pace ?? 0) > 4;
}

export function toSegment(p: Spot, a: Spot, b: Spot): number {
  const k = Math.cos((p.lat * Math.PI) / 180);
  const ax = (a.lng - p.lng) * k, ay = a.lat - p.lat, bx = (b.lng - p.lng) * k, by = b.lat - p.lat;
  const len = (bx - ax) ** 2 + (by - ay) ** 2;
  const u = len ? Math.max(0, Math.min(1, -(ax * (bx - ax) + ay * (by - ay)) / len)) : 0;
  return metres(p, { lat: p.lat + ay + u * (by - ay), lng: p.lng + (ax + u * (bx - ax)) / k });
}

// Dots good enough to be the route as they are: close together in time (a dot every 12 s or
// so) and sure of where they were (±15 m or better), for most of the walk.
export function trustworthy(dots: Dot[]): boolean {
  if (worthOf(dotWorth(dots)) < 7.5) return false; // (8 dots' worth: dotworth.ts)
  const gaps = dots.slice(1).map((d, i) => d.t - dots[i].t).sort((a, b) => a - b);
  const accs = dots.map((d) => d.acc ?? 30).sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)] <= 12_000 && accs[Math.floor(accs.length * 0.7)] <= 15;
}

// A line through dots the map couldn't match to real paths, drawn as a smooth curve: a dot that
// juts out and comes back by no more than its own accuracy is GPS noise, not you, so it's left
// out; then the corners are rounded off (Chaikin: each corner cut at a quarter of the way along
// both sides, twice). good: dots you can trust (smoothed a little first, as before).
export function curve(dots: Dot[], good = false): Spot[] {
  let pts = dots;
  for (let pass = 0; pass < 3; pass++) {
    const next: Dot[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = next[next.length - 1];
      const b = pts[i];
      const c = pts[i + 1];
      if (a && c && offLine(b, a, c) <= (b.acc ?? 10) && turn(a, b, c) > 80) continue;
      next.push(b);
    }
    if (next.length === pts.length) break;
    pts = next;
  }
  let path: Spot[] = pts.map((d) => ({ lat: d.lat, lng: d.lng }));
  if (good) path = smooth(path);
  for (let n = 0; n < 2 && path.length >= 3; n++) {
    const out: Spot[] = [path[0]];
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1];
      const b = path[i];
      if (i > 1) out.push({ lat: a.lat * 0.75 + b.lat * 0.25, lng: a.lng * 0.75 + b.lng * 0.25 });
      if (i < path.length - 1) out.push({ lat: a.lat * 0.25 + b.lat * 0.75, lng: a.lng * 0.25 + b.lng * 0.75 });
    }
    out.push(path[path.length - 1]);
    path = out;
  }
  return path;
}

// How far p is from the line a-b (metres), and how sharply a path turns at b (degrees: 0 straight on, 180 straight back).
export function offLine(p: Spot, a: Spot, b: Spot) {
  const k = Math.cos((p.lat * Math.PI) / 180) * 111_320;
  const ax = (a.lng - p.lng) * k, ay = (a.lat - p.lat) * 110_540; // prettier-ignore
  const bx = (b.lng - p.lng) * k, by = (b.lat - p.lat) * 110_540; // prettier-ignore
  const dx = bx - ax, dy = by - ay; // prettier-ignore
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

export function turn(a: Spot, b: Spot, c: Spot) {
  const k = Math.cos((b.lat * Math.PI) / 180);
  const h1 = Math.atan2(b.lat - a.lat, (b.lng - a.lng) * k);
  const h2 = Math.atan2(c.lat - b.lat, (c.lng - b.lng) * k);
  return Math.abs((((h2 - h1) * 180) / Math.PI + 540) % 360 - 180);
}

// One piece of a trip, worked out: matched to the paths you walked or the roads you drove, joined
// to its stops, or (a stretch the phone missed) filled in along the streets. later: the route
// server couldn't be asked just now (ask again in a bit; don't keep this). guess: filled in, not
// from your dots. What it needs from your account comes in deps (the map's own answers come
// through fetch).
// A walk's dots in pieces around any stretch that went over a street and back (drift.ts), each
// such stretch the walking route between the dots either side (or the stop's wall, at an end).
// Null: none (or it couldn't be worked out just now), so the dots as they are.
async function driftChunks(p: Piece, a: Spot, b: Spot): Promise<({ dots: Dot[] } | { fill: Spot[] })[] | null> {
  const dots = p.dots;
  if (!driftOn() || !dots || dots.length < 3 || p.missing) return null;
  if (splitLegs(dots).some((l) => l.mode === "ride" || l.mode === "bike")) return null; // (walks only)
  const head = p.ends?.from ? 1 : 0;
  const seq = [...(head ? [{ ...a, t: undefined }] : []), ...dots, ...(p.ends?.to ? [{ ...b, t: undefined }] : [])];
  const lats = seq.map((d) => d.lat), lngs = seq.map((d) => d.lng);
  if (Math.max(...lats) - Math.min(...lats) > 0.008 || Math.max(...lngs) - Math.min(...lngs) > 0.011) return null; // (a short walk: ~900 m across at most)
  const map = await mapIn(Math.min(...lats), Math.min(...lngs), Math.max(...lats), Math.max(...lngs)).catch(() => null);
  if (!map?.known) return null;
  // (Through a building's corner: only a short cut, 45 m or less between the dots either side.
  // Walking right through one, a long way, may well be you.)
  const runs = [...driftRuns(seq, map.roads, map.roadNames), ...indoorRuns(seq, map.buildings).filter(([i, j]) => metres(seq[i - 1], seq[j + 1]) <= 45)];
  if (!runs.length) return null;
  // Those dots are left out, and the rest drawn as one walk: the route matching joins the dots
  // either side along the paths and sidewalks you'd really have taken (not round the building's
  // walls, or Google's idea of a route), and the ends join to the stops as always.
  const drop = new Set<number>();
  for (const [i, j] of runs) for (let k = i; k <= j; k++) drop.add(k - head);
  const kept = dots.filter((_, k) => !drop.has(k));
  // (Enough left to match as a walk: else, with only a couple of dots, it'd be drawn as a smooth
  // guess between them, worse than the dots as they were. Dec 2, a short walk from Theory.)
  return kept.length >= 4 ? [{ dots: kept }] : null;
}

export type TrustedRoute = { line: Spot[]; spread: number | null; reversed?: boolean };
export type PieceDeps = {
  center: Trails | null; // your trails around the day (trails.ts), or none yet
  trusted: () => Promise<TrustedRoute[]>; // routes you rated well, then earlier drawings, between this trip's places
  remembered: () => Promise<Spot[] | null>; // the line you last saw between them (a guess for a gap)
};
export async function drawPiece(t: Trip, i: number, deps: PieceDeps): Promise<{ path: Spot[] | null; guess: boolean; later: boolean; guessed?: Spot[][]; skip?: boolean }> {
  if (roadsOn()) return drawPieceSimply(t, i);
  const p = t.pieces[i];
  const center = deps.center;
  const a = p.path[0];
  const b = p.path[p.path.length - 1];
  let path: Spot[] | null = null;
  let guessedNow = false;
  let later = false; // (the matching server couldn't be asked just now: see below)
  let streeted = false; // (simpler routes: already put on the streets' middles)
  // A whole trip between two stops: routes you gave 4-5 stars between their places (055).
  const whole = t.pieces.length === 1 && t.fromId && t.toId;
  // Then earlier trips' saved lines between the same places (061): a trip you make often
  // is drawn the same way each time, when your dots fit it.
  // (Simpler routes, roads.ts: not the saved lines, which were drawn on the sidewalks. Your dots,
  // matched again down the streets' middles.)
  const roads = roadsOn();
  const trusted = whole && !roads ? (await deps.trusted()).map((r) => ({ ...r, line: r.reversed ? [...r.line].reverse() : r.line })) : [];
  // Your dots fit one (by their own accuracy, both ways round: routefit.ts): drawn that way.
  const fit = !p.missing && p.dots ? trusted.find((r) => fitsTrusted(p.dots!, r.line, r.spread)) : undefined;
  // (Either way, on the side of the street your dots were on: alongside.ts.)
  // A short hop between two buildings close together (40-150 m apart) where your dots wandered well
  // off to one side and back (35 m+ from the way between them, and twice as far as it): GPS
  // between buildings, not you. Russell Labs to Steenbock (Dec 4): you walked straight up Babcock
  // Dr; the dots went 60 m east, across the street and through Microbial Sciences. Then the
  // walking route between their doors, when it's about as short as the hop.
  const hop = whole && !fit && !p.missing && p.dots && p.ends?.from && p.ends?.to ? metres(a, b) : Infinity;
  // (Not a walk out and back to the same building, or next door: under 40 m apart.)
  if (hop >= 40 && hop <= 150 && p.dots) {
    let dotLen = 0;
    const line = [a, ...p.dots, b];
    for (let k = 1; k < line.length; k++) dotLen += metres(line[k - 1], line[k]);
    const off = Math.max(...p.dots.map((d) => toSegment(d, a, b)));
    // (Unless it took you far longer than walking straight there would have: then that was you,
    // going the long way round. Hamel to Theory, Dec 3: 16 minutes round campus, drawn as the
    // 100 m between them. Wandering GPS takes no extra time.)
    const took = (p.dots[p.dots.length - 1].t - p.dots[0].t) / 1000;
    if (off >= 35 && dotLen >= hop * 2 && took <= (3 * hop) / 1.4) {
      const way = await walkingRoute(a, b).catch(() => null);
      let wayLen = 0;
      if (way) for (let k = 1; k < way.length; k++) wayLen += metres(way[k - 1], way[k]);
      if (way && way.length >= 2 && wayLen <= hop * 1.6 + 40) path = [a, ...noReversals(way), b];
    }
  }
  if (path) {
    // (the short hop, above)
  } else if (fit) path = [a, ...alongside(fit.line.slice(1, -1), splitLegs(p.dots!).flatMap((l) => (l.mode === "walk" ? l.dots : []))), b];
  else if (!p.missing) {
    // Only the dots you recorded are snapped, not the stops at either end: snapping to a stop's
    // pin would route you to whatever door the map knows (the library's west entrance) instead
    // of the way you actually went in. The ends join straight from your first / last dot.
    // Leg by leg (walk, bike, ride, waiting at a stop: legs.ts), each matched its own way; a
    // wait is just where you stood, so a bus stop never turns into a detour.
    // (The path is [the stop, the door you left by] + your dots + [the next stop].)
    const head = p.path.slice(0, Math.max(0, p.path.length - (p.dots?.length ?? 0) - (p.ends?.to ? 1 : 0)));
    // Walks are first pulled onto your usual line (your trails), then matched to real paths
    // and sidewalks (snap.ts): GPS beside buildings drifts 15-30 m into them, and a route
    // never goes through a building. Your dots still win where they're far from any path
    // (a real shortcut the map doesn't know). Unmatched (the server can't say): your dots,
    // smoothed when they're good ones.
    // (Dots over a street and back that were the GPS, not you, dropped: that bit along the
    // streets between the dots either side. drift.ts.)
    const chunks: ({ dots: Dot[] } | { fill: Spot[] })[] = (await driftChunks(p, a, b)) ?? [{ dots: p.dots ?? [] }];
    const drawn: Spot[][] = [];
    // (The dots you walked, for "which side of the street" below: not a bus's or a car's. Those
    // are on the road, and moving a ride over to the side its dots were on drew a divot off
    // Linden Dr along a lane beside it; Dec 4, the bus home from Steenbock.)
    const walked: Dot[] = [];
    for (let ci = 0; ci < chunks.length; ci++) {
      const c = chunks[ci];
      if ("fill" in c) {
        drawn.push(c.fill);
        continue;
      }
      const split = splitLegs(c.dots);
      for (const l of split) if (l.mode === "walk") walked.push(...l.dots);
      const legs = split.map((l) =>
        center && l.mode === "walk" ? { ...l, dots: center.center(l.dots), known: center.known(l.dots) } : { ...l, known: 0 },
      );
      const lines = await Promise.all(
        legs.map(async (l, li) => {
          if (l.mode === "wait") return [waitSpot(l)];
          // (The first leg walked out of a stop, the last into one: their sides of the street count.)
          const ends = {
            from: ci === 0 && li === 0 && p.ends?.from ? a : undefined,
            to: ci === chunks.length - 1 && li === legs.length - 1 && p.ends?.to ? b : undefined,
          };
          const matched = await snapLeg(l.dots, l.mode, () => (later = true), ends);
          if (matched) return matched;
          // Not on any path the map knows: your dots, their GPS zigzags evened out, as a curve.
          return l.mode === "walk" && (l.known >= 0.6 || trustworthy(l.dots)) ? curve(l.dots, true) : curve(l.dots);
        }),
      );
      drawn.push(...lines);
    }
    const sure = (s: Spot) => !!p.dots?.some((d) => (d.acc ?? 99) <= 20 && (d.speed ?? 0) >= 1 && metres(d, s) < 4);
    const body = despike(drawn.flat(), sure);
    // Hardly any dots for a real distance (one or two: the phone barely saw the trip): that's
    // a gap, not a straight line through whatever's between. Filled in like one, below.
    const thin = (p.dots?.length ?? 0) < 3 && metres(a, b) >= 120;
    if (!thin && drawn.length && body.length >= 2) {
      // Joined back to where it really starts and ends. A long way from the last dot to the
      // stop (the phone said you'd arrived while you were still walking up): along the
      // paths, not a straight line through whatever's between.
      // (Not when the paths go far round: then the short straight bit is the better guess.)
      // (Turning straight back on itself is never the way you walked: Google ends a route on
      // the nearest path, sometimes a few steps past the spot and back, which drew a stub
      // sticking out of Steenbock on Nov 23. And a way round that's much longer than the gap
      // isn't how you got there either: a box around the lawn for a 40 m walk up. Then
      // straight across.)
      // Never straight through a building, though (a gap the phone left: leaving Yume on Nov 30
      // it was drawn diagonally through the block). When a building's in the way, the way
      // round is taken even when it's longer (up to 3x and a bit); your own dots still go
      // wherever you really went.
      const joinTo = async (from: Spot, to: Spot) => {
        const straight = metres(from, to);
        if (straight <= 15) return [];
        const blocked = async () => (await nothingBetween([from.lat, from.lng], [to.lat, to.lng])) === false;
        if (straight <= 40 && !(await blocked())) return [];
        const found = await walkingRoute(from, to).catch(() => null);
        const way = found ? noReversals(found) : null;
        const long = way ? way.slice(1).reduce((t, s, i) => t + metres(way[i], s), 0) : Infinity;
        if (way && long <= straight * 1.6 + 20) return way;
        if (way && long <= straight * 3 + 150 && (await blocked())) return way;
        return [];
      };
      const first = head.length ? head[head.length - 1] : null;
      const lead = first && metres(first, body[0]) > 15 ? await joinTo(first, body[0]) : [];
      const tail = p.ends?.to ? await joinTo(body[body.length - 1], b) : [];
      // (Simpler routes, roads.ts: not into the stops themselves. The line is joined to each stop's
      // building afterwards, at the same place for every trip along the same street: toOutlines.)
      if (roads) {
        // (On the streets' middles, roads.ts; a few steps off the street right at a stop left off.)
        // (Not joined to the stops' doors by a walking route either: Google ends those wherever its
        // map says the door is (QQ's, Dec 4: down Lorch St to Campus Dr and back up). The line ends
        // where your dots do, and toOutlines takes it in to the stop from there.)
        const line = despike([...(p.ends?.from ? [] : [...head, ...lead]), ...body, ...(p.ends?.to ? [] : [...tail, b])], sure);
        // (Footpaths as the route server matched them: not smoothed, which straightened the quad's
        // diagonal path into a blocky shortcut, Dec 6.)
        const marked = await ontoStreetsMarked(line);
        if (marked.unknown) later = true; // (drawn for now; not kept: the map's asked again next time)
        path = offStreetEnds(marked.path, marked.street, i === 0 && !!t.fromId, i === t.pieces.length - 1 && !!t.toId);
        streeted = true;
      } else
      path = tidyEnds(arriveOnce(despike([...head, ...lead, ...alongside(body, walked), ...tail, ...(p.ends?.to ? [b] : [])], sure)), sure);
    }
    if (thin) {
      // (Too few dots to check a trusted route against: still the best guess, dashed.)
      const remembered = trusted[0]?.line.slice(1, -1) ?? (whole && !roads ? await deps.remembered() : null);
      const found = remembered ?? (await gapRoute(t, i, a, b));
      if (found) {
        guessedNow = true;
        path = [a, ...found, b];
      }
    }
  } else if (p.missing && roads && metres(a, b) >= 20 && metres(a, b) < 120 && !(i === 0 && t.fromId) && !(i === t.pieces.length - 1 && t.toId)) {
    // (Not at a stop's end: from the stop to where your dots start is the stop's join, toOutlines,
    // not a walk round the block. Nov 25: home from McDonald's hooked round Theory's corner.)
    // (Simpler routes: a quick hop the phone didn't see, next door or across the street, goes out
    // to the street and along it, not straight through whatever's between: the walking route,
    // then the streets' middles and the buildings' sides like any other line.)
    const way = await walkingRoute(a, b).catch(() => null);
    // (Not when the walk it finds goes far round: two spots close together, one by a building's
    // door, can be a walk round the whole building (Morgridge, Nov 10). Then straight across.)
    const long = way ? way.reduce((t, q, k) => t + (k ? metres(way[k - 1], q) : 0), 0) : Infinity;
    path = way && way.length >= 2 && long <= 2 * metres(a, b) + 40 ? [a, ...noReversals(way), b] : null;
  } else if (p.missing && metres(a, b) >= 120) {
    const remembered = trusted[0]?.line.slice(1, -1) ?? (whole && !roads ? await deps.remembered() : null);
    // (Joined to both ends: the route found starts and ends on the nearest street, which left
    // a little gap to where your dots stop and start again.)
    const found = remembered ?? (await gapRoute(t, i, a, b));
    path = found ? [a, ...found, b] : null;
  }
  // (Simpler routes: a route found between stops (the short hop, a gap) doesn't run to their pins
  // either: toOutlines joins it to their buildings.)
  if (roads && path && path.length > 2) {
    const lastPiece = i === t.pieces.length - 1;
    if (i === 0 && t.fromId && path[0] === a) path = path.slice(1);
    if (lastPiece && t.toId && path.length > 2 && path[path.length - 1] === b) path = path.slice(0, -1);
  }
  // (A route found rather than walked (the short hop, a gap): on the streets' middles too.)
  if (roads && path && path.length >= 2 && !streeted) {
    const marked = await ontoStreetsMarked(path);
    if (marked.unknown) later = true;
    path = offStreetEnds(marked.path, marked.street, i === 0 && !!t.fromId, i === t.pieces.length - 1 && !!t.toId);
  }
  return { path, guess: guessedNow, later };
}

// Simpler routes (Dec 6), like a map app's directions: one piece of a trip drawn only along the
// map's streets and paths, down their middles (match.ts). Your dots pick the way; they don't
// shape the line. Each end stops on the way where your first / last dot was (the stop's pin as a
// sighting pulled lines onto paths round the far side of its building: Ag Hall, Dec 4); toPins
// joins it to the pin with a dotted line. A bit the phone missed: the shortest way along the map between.
async function drawPieceSimply(t: Trip, i: number): Promise<{ path: Spot[] | null; guess: boolean; later: boolean; guessed?: Spot[][]; skip?: boolean }> {
  const p = t.pieces[i];
  const a = p.path[0];
  const b = p.path[p.path.length - 1];
  let later = false;
  const pin = (s: Spot): Seen => ({ p: s, sd: 30, r: 80 });
  const fromStop = i === 0 && !!t.fromId;
  const toStop = i === t.pieces.length - 1 && !!t.toId;
  if (googleOn()) return drawWithRoutes(t, i);
  if (!p.missing && p.dots?.length) {
    // (On foot, standing still between (waiting to cross) included, as one walk: matched leg by leg,
    // each leg's ends hooked round the corner they met at, a clump; Nov 20 by Theory.)
    const legs: { ride: boolean; dots: Dot[] }[] = [];
    for (const l of splitLegs(p.dots)) {
      const ride = l.mode === "ride";
      const last = legs[legs.length - 1];
      if (last && last.ride === ride && !ride) last.dots.push(...l.dots);
      else legs.push({ ride, dots: [...l.dots] });
    }
    const parts: Spot[][] = [];
    for (const l of legs) {
      // (A bus or a car: the route server's match, which is down the roads already.)
      if (l.ride) {
        const m = await snapLeg(l.dots, "ride", () => (later = true));
        parts.push(m ?? curve(l.dots));
        continue;
      }
      const m = await alongTheMap(seenFrom(l.dots)).catch(() => null);
      if (!m || m.unknown) later = true;
      parts.push(m?.path ?? curve(l.dots));
    }
    let path = parts.flat();
    // (Hardly any dots for a real distance: a gap, filled in below like one.)
    if (path.length >= 2 && !((p.dots.length ?? 0) < 3 && metres(a, b) >= 120)) {
      // The phone started late or stopped early (your first dot 40 m+ from the stop): along the map
      // from the stop to there too, so the dotted line to the pin is only the last few steps, not a
      // line through the buildings between (Humes, Nov 23).
      const lead = async (stop: Spot, end: Spot) => {
        if (metres(stop, end) < 40) return null;
        const m = await alongTheMap([pin(stop), { p: end, sd: 4, r: 10 }]).catch(() => null);
        if (!m || m.unknown) later = true;
        // (Not a way far round the block: then the dotted line straight to the pin says it better.)
        if (!m || m.path.reduce((t, q, k) => t + (k ? metres(m.path[k - 1], q) : 0), 0) > metres(stop, end) * 2 + 40) return null;
        return m.path;
      };
      if (p.ends?.from && fromStop) {
        const m = await lead(t.pins?.from ?? a, path[0]);
        if (m) path = [...m.slice(0, -1), ...path];
      }
      if (p.ends?.to && toStop) {
        const m = await lead(t.pins?.to ?? b, path[path.length - 1]);
        if (m) path = [...path, ...[...m].reverse().slice(1)];
      }
      return { path: noRetraceSpots(path), guess: false, later };
    }
  }
  const straight = metres(a, b);
  if (straight < 5) return { path: null, guess: false, later };
  // A walk the phone missed (or a short hop): the shortest way along the map. A long way (a drive):
  // the route server's.
  if (straight <= 1500 && !byCar(t)) {
    const m = await alongTheMap([fromStop ? pin(t.pins?.from ?? a) : { p: a, sd: 10, r: 40 }, toStop ? pin(t.pins?.to ?? b) : { p: b, sd: 10, r: 40 }]).catch(() => null);
    if (!m || m.unknown) later = true;
    if (m) return { path: m.path, guess: straight >= 120, later };
  }
  const found = straight >= 120 ? await gapRoute(t, i, a, b) : null;
  return { path: found ? [a, ...found, b] : null, guess: !!found, later };
}

// The new way (Dec 6, being tried on ?routes=google): every leg a real route (groutes.ts). Your
// dots in legs (on foot, waits included; rides) drawn leg by leg as Google's route your clear dots
// fit best; a bit the phone missed entirely: Google's route across it, a guess.
async function drawWithRoutes(t: Trip, i: number): Promise<{ path: Spot[] | null; guess: boolean; later: boolean; guessed?: Spot[][]; skip?: boolean }> {
  const p = t.pieces[i];
  const a = p.path[0];
  const b = p.path[p.path.length - 1];
  // A trip that starts or ends with a short bit the phone missed, from your first / last dot to the
  // stop (under 150 m): that bit isn't drawn; the walk next to it is the one that starts or ends at
  // the stop. (It drew the walk on south past University Theatre to your last dot and the missed
  // bit back up, Dec 5.)
  const n = t.pieces.length;
  const edge = (q: Piece | undefined) => !!q && q.missing && q.path.length >= 2 && metres(q.path[0], q.path[q.path.length - 1]) < 150;
  const edgeFrom = n > 1 && !!t.fromId && edge(t.pieces[0]);
  const edgeTo = n > 1 && !!t.toId && edge(t.pieces[n - 1]);
  if ((edgeFrom && i === 0) || (edgeTo && i === n - 1)) return { path: [], guess: false, later: false, skip: true };
  const first = edgeFrom ? 1 : 0;
  const last = edgeTo ? n - 2 : n - 1;
  // The stops as places (their Google place, or address, when they're linked to one): every route
  // to a place ends at the same entrance, like a map app's (Dec 6).
  const pinFrom = t.pins?.from ?? t.pieces[0].path[0];
  const pinTo = t.pins?.to ?? t.pieces[n - 1].path[t.pieces[n - 1].path.length - 1];
  const fromStop: Place | null = i === first && t.fromId ? { ...pinFrom, ...(t.places?.from ?? {}) } : null;
  const toStop: Place | null = i === last && t.toId ? { ...pinTo, ...(t.places?.to ?? {}) } : null;
  // (Your dots walking out of / into the stops: they help pick the way.)
  const asDots = (s: Spot[] | undefined, at: number): Dot[] => (s ?? []).map((q) => ({ lat: q.lat, lng: q.lng, t: at, speed: null, acc: 15 }));
  const extra = {
    from: fromStop ? asDots(t.pieces[0].by?.from ?? p.by?.from, t.start - 1) : [],
    to: toStop ? asDots(t.pieces[n - 1].by?.to ?? p.by?.to, t.end + 1) : [],
  };
  // (Google's line as it is: nothing trimmed or added at the ends, the pins joined on dotted.)
  const later = false;
  // (Google's lines exactly as Google gives them: no clean-up of steps, jogs or doubling back. Taking
  // out a "crosswalk step" moved Fitch Ct 18 m into the Extension Building, PH to Home, Nov 30.)
  const ends = async (path: Spot[]) => path.filter((q, k) => k === 0 || q.lat !== path[k - 1].lat || q.lng !== path[k - 1].lng);
  if (!p.missing && (p.dots?.length ?? 0) >= 3) {
    const legs: { ride: boolean; dots: Dot[] }[] = [];
    for (const l of splitLegs(p.dots!)) {
      const ride = l.mode === "ride";
      const last = legs[legs.length - 1];
      if (last && !ride && !last.ride) last.dots.push(...l.dots);
      else legs.push({ ride, dots: [...l.dots] });
    }
    const r = newOn()
      ? await piecesNew(legs, { from: fromStop, to: toStop }, matchPlain, byCar(t), ontoStreets, walkAlternates)
      : await piecesRoutes(legs, { from: fromStop, to: toStop }, (d) => curve(d), extra, (d, ride) => (ride ? snapLeg(d, "ride") : matchOnMap(d, "walk")));
    if (r.later) return { path: null, guess: false, later: true };
    return { path: r.path.length >= 2 ? await ends(r.path) : null, guess: false, later, guessed: r.guessed };
  }
  const s = fromStop ?? a;
  const e = toStop ?? b;
  if (metres(s, e) < 5) return { path: null, guess: false, later: false };
  // (Missed by the phone: Google's way, picked by your dots walking out of and into the stops when
  // there are some, Mochi Mochi to Home, Dec 5.)
  if (!newOn() && extra.from.length + extra.to.length >= 3) {
    const r = await legRoute([...extra.from, ...extra.to], s, e, byCar(t) ? "DRIVE" : "WALK", (d) => curve(d));
    if (r.later) return { path: null, guess: false, later: true };
    if (r.path.length >= 2) return { path: await ends(r.path), guess: true, later };
  }
  const routes = await routesBetween(s, e, [], byCar(t) ? "DRIVE" : "WALK");
  if (!routes) return { path: null, guess: false, later: true };
  return { path: routes[0] ? await ends(routes[0]) : [a, b], guess: true, later };
}

// Simpler routes: each trip joined to its stops' pins with a short dotted line (joins), from where
// its line starts and ends on the map's ways.
export function toPins<T extends { pieces: { path: Spot[] }[]; fromId?: string | null; toId?: string | null; joins?: Spot[][] }>(trips: T[], visits: { id: string; lat: number; lng: number }[]): T[] {
  const byId = new Map(visits.map((v) => [v.id, v]));
  return trips.map((t) => {
    const joins: Spot[][] = [];
    const first = t.pieces.find((p) => p.path.length)?.path;
    const last = [...t.pieces].reverse().find((p) => p.path.length)?.path;
    const from = t.fromId ? byId.get(t.fromId) : undefined;
    const to = t.toId ? byId.get(t.toId) : undefined;
    if (from && first && metres(from, first[0]) > 3) joins.push([{ lat: from.lat, lng: from.lng }, first[0]]);
    if (to && last && metres(to, last[last.length - 1]) > 3) joins.push([last[last.length - 1], { lat: to.lat, lng: to.lng }]);
    return { ...t, joins };
  });
}

// A filled-in way's end joined to the spot the next piece starts at (e): within SNAP of its end,
// the end moved there; else the way cut at its point nearest e (not running on past where you were)
// and a short line on to e.
const SNAP = 8; // m
function joinTo(path: Spot[], e: Spot): Spot[] {
  if (!path.length) return [e];
  if (metres(e, path[path.length - 1]) <= SNAP) return [...path.slice(0, -1), e];
  let best = { j: path.length - 1, q: path[path.length - 1], d: metres(e, path[path.length - 1]) };
  const k = Math.cos((e.lat * Math.PI) / 180);
  for (let j = 0; j + 1 < path.length; j++) {
    const a = path[j], b = path[j + 1];
    const ax = (a.lng - e.lng) * k, ay = a.lat - e.lat, bx = (b.lng - e.lng) * k, by = b.lat - e.lat;
    const len = (bx - ax) ** 2 + (by - ay) ** 2;
    const u = len ? Math.max(0, Math.min(1, -(ax * (bx - ax) + ay * (by - ay)) / len)) : 0;
    const q = { lat: a.lat + u * (b.lat - a.lat), lng: a.lng + u * (b.lng - a.lng) };
    const d = metres(q, e);
    if (d < best.d - 0.5) best = { j, q, d };
  }
  const head = path.slice(0, best.j + 1);
  if (metres(head[head.length - 1], best.q) > 0.5) head.push(best.q);
  if (best.d <= SNAP) return [...head.slice(0, -1), e];
  return [...head, e];
}

// A day's trips with each piece's line put in: drawn (its worked-out line, and whether that's a
// guess), or as it came (a recorded bit with hardly any dots over a real distance is a gap, so
// it's shown as one). A missed bit then runs from where the piece before it is drawn to end, to
// where the next one is drawn to start (those were snapped or pulled onto your path, so they're
// not quite at the raw dots any more): no little gaps where they meet.
export function assemble(trips: Trip[], drawn: (t: Trip, i: number) => { path: Spot[]; guess: boolean; guessed?: Spot[][] } | undefined): Trip[] {
  return trips.map((t) => {
    const pieces = t.pieces.map((p, i) => {
      const d = drawn(t, i);
      // (Not drawn: a bit the walk beside it covers. Empty, and not a guess.)
      if (d && !d.path.length) return { ...p, path: [], missing: false };
      if (d) return { ...p, path: d.path, ...(d.guess ? { missing: true } : {}), ...(d.guessed?.length ? { guessed: d.guessed } : {}) };
      return (p.dots?.length ?? 0) < 3 && !p.missing && p.path.length >= 2 && metres(p.path[0], p.path[p.path.length - 1]) >= 120 ? { ...p, missing: true } : p;
    });
    return {
      ...t,
      pieces: pieces.map((p, i) => {
        if (!p.missing || p.path.length < 2) return p;
        const before = pieces[i - 1]?.path;
        const after = pieces[i + 1]?.path;
        // (A little gap: the end moved onto the next piece's start. More than that: the filled-in way
        // cut where it comes nearest to it, and a short line on from there. Moving the end itself
        // swung the whole last stretch: Google's way along University Ave ended at the Lake St
        // corner, and moved 25 m up Lake St to the first dot, its 250 m from Park St cut diagonally
        // through the block, Dec 15. And a line on from the very end, past where you were, can cross
        // a building: Morgridge, Nov 10.)
        // (A plain gap, just a line between its two raw ends: those ends moved onto the pieces either
        // side, as always: raw dots drift (31 m into Morgridge, Nov 10), the pieces' ends don't.)
        let path = [...p.path];
        if (path.length <= 2) {
          if (before?.length) path[0] = before[before.length - 1];
          if (after?.length) path[path.length - 1] = after[0];
          return { ...p, path };
        }
        if (after?.length) path = joinTo(path, after[0]);
        if (before?.length) path = joinTo([...path].reverse(), before[before.length - 1]).reverse();        return { ...p, path };
      }),
    };
  });
}

// A whole day drawn from scratch, the way the map draws a day it's never drawn: no routes you
// rated, no earlier drawings, nothing kept in the browser. The route tests run this offline on a
// saved day (tests/routes), and the Day page runs it to save one (capture.ts): the same steps both
// times. (Bus stops aside: those are drawn on top, on the page only.)
export type DayInput = {
  visits: Visit[];
  points: RoutePoint[];
  blocks: { started_at: string; ended_at: string | null; source: string }[];
  cells: Parameters<typeof makeTrails>[0];
  now: number;
};
export async function drawDayFresh(d: DayInput): Promise<Trip[]> {
  const trips = fitToEntries(buildTrips(d.visits, d.points), d.blocks, d.now);
  const center = d.points.length ? makeTrails(d.cells ?? []) : null;
  const got = new Map<string, { path: Spot[]; guess: boolean; guessed?: Spot[][] }>();
  for (const t of trips)
    for (let i = 0; i < t.pieces.length; i++) {
      const r = await drawPiece(t, i, { center, trusted: async () => [], remembered: async () => null });
      if (r.skip) got.set(`${t.key}#${i}`, { path: [], guess: false });
      else if (r.path && r.path.length >= 2) got.set(`${t.key}#${i}`, { path: noOvershoot(r.path, t.pieces[i]), guess: r.guess, guessed: r.guessed });
    }
  const filled = assemble(trips, (t, i) => got.get(`${t.key}#${i}`));
  if (roadsOn()) return toPins(filled, d.visits);
  const doors: Doors = {};
  const streets: Record<string, Streets> = {};
  for (const v of d.visits) {
    if (!v.outline || v.outline.length < 3) continue;
    const k = doorKey(v.outline);
    if (doors[k]) continue;
    const dd = await entrancesOf(v.outline).catch(() => undefined);
    if (dd) doors[k] = dd;
    const st = await streetsAround(v.outline).catch(() => undefined);
    if (st) streets[k] = st;
  }
  return toStops(filled, d.visits, doors, streets);
}
