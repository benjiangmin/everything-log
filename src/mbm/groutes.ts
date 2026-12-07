// Routes the way Google would give them (Dec 6, being tried on ?routes=google): a trip between two
// stops is drawn as one of Google's own routes between them, the one your dots fit best. Your dots
// only choose; they don't shape the line. When your clear dots went somewhere none of Google's
// routes go (a different way, an errand on the way), a stop is added there and Google asked again,
// so the line still looks like a route. A walk out and back to the same place (no destination) is
// Google's route through points along where you went.
// Null when nothing Google gives fits your dots: then the map matcher draws it (match.ts).

import { metres, decodePolyline, type Spot } from "./trips";
import type { Dot } from "./legs";

const KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_KEY;

// (On with ?routes=google on the day page, or MBM_GOOGLE=1 for the route tests.)
// (In the browser it's decided once, when the page loads, and kept until a reload: moving to
// another day by its arrows drops ?routes=google from the address, and the page drew that day
// the old way but saved the lines under the new way's name, which then came back as the new
// way's (Dec 6).)
let onInPage: boolean | null = null;
export function googleOn(): boolean {
  try {
    if (typeof process !== "undefined" && process.env?.MBM_GOOGLE === "1") return true;
  } catch {}
  if (typeof window === "undefined") return false;
  if (onInPage === null) {
    try {
      // (The Google routes are the default now, Dec 7; ?routes=old shows the old way.)
      onInPage = new URLSearchParams(window.location.search).get("routes") !== "old";
    } catch {
      onInPage = false;
    }
  }
  return onInPage;
}

// (The middle of a trip is your dots matched onto the map; Google only joins it to the stops. The
// default since Dec 7; ?routes=google for Google's routes bent to your dots, ?routes=old for the
// way before. Decided once per page load, like googleOn.)
let newInPage: boolean | null = null;
export function newOn(): boolean {
  try {
    if (typeof process !== "undefined" && process.env?.MBM_NEW === "1") return true;
  } catch {}
  if (typeof window === "undefined") return false;
  if (newInPage === null) {
    try {
      const r = new URLSearchParams(window.location.search).get("routes");
      newInPage = r !== "google" && r !== "old";
    } catch {
      newInPage = false;
    }
  }
  return newInPage;
}

type Mode = "WALK" | "DRIVE" | "BICYCLE";

// Google's routes from a to b (through via, in order): its best and, with no stops on the way, its
// other suggestions. Kept in this browser. Null: couldn't ask just now.
// A stop as Google knows it: its Google place (or its address) when it's linked to one, so every
// route to it ends at the same entrance on the street, the way a map app's do (every trip into
// Theory along the same bit of Lake St, Dec 6); else its spot.
export type Place = Spot & { googleId?: string | null; address?: string | null };

export async function routesBetween(a: Place, b: Place, via: Spot[], mode: Mode): Promise<Spot[][] | null> {
  const f = (s: Place) => s.googleId ?? s.address ?? `${s.lat.toFixed(5)},${s.lng.toFixed(5)}`;
  const id = `mbm-groutes:v2:${mode}:${[a, ...via, b].map(f).join(">")}`;
  try {
    const kept = localStorage.getItem(id);
    if (kept) return JSON.parse(kept) as Spot[][];
  } catch {}
  const at = (s: Place) =>
    s.googleId ? { placeId: s.googleId } : s.address ? { address: s.address } : { location: { latLng: { latitude: +s.lat.toFixed(6), longitude: +s.lng.toFixed(6) } } };
  try {
    const res = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": KEY ?? "", "X-Goog-FieldMask": "routes.polyline.encodedPolyline" },
      body: JSON.stringify({
        origin: at(a),
        destination: at(b),
        // (Stop points only passed by: no stopping there, so no turning round at one, Dec 6.)
        ...(via.length ? { intermediates: via.map((s) => ({ ...at({ lat: s.lat, lng: s.lng }), via: true })) } : { computeAlternativeRoutes: true }),
        travelMode: mode,
      }),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { routes?: { polyline?: { encodedPolyline?: string } }[] };
    const out = (body.routes ?? []).map((r) => (r.polyline?.encodedPolyline ? decodePolyline(r.polyline.encodedPolyline) : [])).filter((l) => l.length >= 2);
    try {
      localStorage.setItem(id, JSON.stringify(out));
    } catch {
      // (This browser's storage full: of old map squares and old engines' lines, which nothing
      // reads any more. Cleared, and kept again; Google was asked on every load, Dec 6.)
      try {
        clearOld();
        localStorage.setItem(id, JSON.stringify(out));
      } catch {}
    }
    return out;
  } catch {
    return null;
  }
}

// Old things kept in this browser that nothing reads now: map squares from before (mbm-map v1-v6)
// and pieces drawn by earlier engines (anything but the current roads-v17 lines).
function clearOld() {
  for (const k of Object.keys(localStorage))
    if ((/^mbm-map:v[1-6]:/.test(k)) || (k.startsWith("mbm-piece:") && !k.startsWith("mbm-piece:roads-v17"))) localStorage.removeItem(k);
}

// How far a spot is from a line, in metres.
function fromLine(p: Spot, line: Spot[]): number {
  const k = Math.cos((p.lat * Math.PI) / 180);
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const ax = (line[i - 1].lng - p.lng) * 111320 * k, ay = (line[i - 1].lat - p.lat) * 110540;
    const bx = (line[i].lng - p.lng) * 111320 * k, by = (line[i].lat - p.lat) * 110540;
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    const u = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0;
    best = Math.min(best, Math.hypot(ax + u * dx, ay + u * dy));
  }
  return best;
}

// The dots worth judging by: the ones the phone was fairly sure of.
const clear = (dots: Dot[]) => dots.filter((d) => (d.acc ?? 99) <= 30);
const room = (d: Dot) => Math.max(25, (d.acc ?? 20) * 1.5);

// How well a route fits: the share of your clear dots near it, how far they are from it on average,
// the stretches that are off it (three clear dots or more in a row, well off: you went another way)
// and the ones that lean off it (four or more in a row, 20 m+ off: the street beside it, the other
// half of a split street like N Park St, Dec 5; not just the other sidewalk of a wide street: 20 m).
// And the other way round: how much of the route stays near the way your dots went (cover). A
// route that loops round a block your dots never went near (a stop point Google could only reach
// by going round: Ag Hall, Hamel, Dec 3) can have most of your dots near it and still not be the
// way you went. (Not the route's first and last 80 m: how it comes up to a stop.)
// score: the lower of the two; it's the way you went when both are high.
function fit(route: Spot[], dots: Dot[]): { share: number; mean: number; off: Dot[][]; lean: Dot[][]; cover: number; score: number } {
  const good = clear(dots);
  if (!good.length) return { share: 1, mean: 0, off: [], lean: [], cover: 1, score: 1 };
  const cover = covered(route, good);
  const d = good.map((p) => fromLine(p, route));
  const runs = (bad: (i: number) => boolean, n: number) => {
    const out: Dot[][] = [];
    let run: Dot[] = [];
    good.forEach((p, i) => {
      if (bad(i)) run.push(p);
      else {
        if (run.length >= n) out.push(run);
        run = [];
      }
    });
    if (run.length >= n) out.push(run);
    return out;
  };
  const near = d.map((x, i) => x <= room(good[i]));
  const share = near.filter(Boolean).length / good.length;
  return {
    share,
    mean: d.reduce((a, b) => a + b, 0) / d.length,
    off: runs((i) => !near[i], 3),
    lean: runs((i) => d[i] > 20, 4),
    cover,
    score: Math.min(share, cover),
  };
}

// The share of a route within reach of the line through your clear dots, every 10 m along it
// between where your first and last clear dots are (not how it comes out of / into the stops,
// where the phone often hadn't started or had stopped). Within reach: 30 m, or half the gap
// between the two dots there when they're far apart (sparse dots cut corners the route goes
// round: a dot each side of a corner, Dec 2).
function covered(route: Spot[], good: Dot[]): number {
  if (route.length < 2 || good.length < 2) return 1;
  const way: Spot[] = good.map((d) => ({ lat: d.lat, lng: d.lng }));
  // (How far along the route a spot is: where it passes closest.)
  const alongOf = (p: Spot) => {
    let best = Infinity, at = 0, run = 0;
    for (let i = 1; i < route.length; i++) {
      const len = metres(route[i - 1], route[i]);
      const d = fromLine(p, [route[i - 1], route[i]]);
      if (d < best) {
        best = d;
        const u = len ? Math.max(0, Math.min(1, (metres(route[i - 1], p) ** 2 - d * d) ** 0.5 / len)) : 0;
        at = run + u * len;
      }
      run += len;
    }
    return at;
  };
  const from = alongOf(way[0]);
  const to = alongOf(way[way.length - 1]);
  const lo = Math.min(from, to), hi = Math.max(from, to);
  const reach = (q: Spot) => {
    for (let i = 1; i < way.length; i++) if (fromLine(q, [way[i - 1], way[i]]) <= Math.max(30, metres(way[i - 1], way[i]) / 2)) return true;
    return false;
  };
  let along = 0, near = 0, all = 0;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1], b = route[i];
    const len = metres(a, b);
    for (let x = 0; x < len; x += 10) {
      const at = along + x;
      if (at < lo || at > hi) continue;
      const u = len ? x / len : 0;
      all++;
      if (reach({ lat: a.lat + (b.lat - a.lat) * u, lng: a.lng + (b.lng - a.lng) * u })) near++;
    }
    along += len;
  }
  return all >= 5 ? near / all : 1;
}

// Points along a walk that goes nowhere in particular (out and back to the same place): one every
// 250 m or so of the way you went, so Google's route goes everywhere you did.
function along(dots: Dot[]): Spot[] {
  const good = clear(dots);
  const out: Spot[] = [];
  let run = 0;
  for (let i = 1; i < good.length; i++) {
    run += metres(good[i - 1], good[i]);
    if (run >= 250) {
      out.push({ lat: good[i].lat, lng: good[i].lng });
      run = 0;
    }
  }
  return out.slice(0, 20);
}

const FITS = 0.8; // (this share of your clear dots near it: it's the way you went)

// One leg (on foot, or a ride) as a real route: Google's routes from where it starts to where it
// ends, the one your clear dots fit best. Where clear dots went somewhere none goes: stop points
// added there and Google asked again (up to three). A walk out and back to the same place: through
// points along it. No clear dots: Google's best. Nothing fits: your dots, smoothed, as a guess.
// later: Google couldn't be asked just now (try again).
export async function legRoute(
  dots: Dot[],
  from: Place,
  to: Place,
  mode: Mode,
  smooth: (d: Dot[]) => Spot[],
  extra: Dot[] = [],
): Promise<{ path: Spot[]; guess: boolean; later: boolean }> {
  // (Judged by your dots on the way and the ones walking out of / into the stops at its ends.)
  const all = [...extra.filter((d) => d.t <= (dots[0]?.t ?? Infinity)), ...dots, ...extra.filter((d) => d.t > (dots[0]?.t ?? Infinity))];
  // (Not the dots by either end: walking into or out of the building there, which no route follows
  // (Home to University Theatre fit nothing for your dots round the theatre, Dec 5). Unless that's
  // most of them.)
  const away = all.filter((d) => metres(d, from) > 80 && metres(d, to) > 80);
  const judge = clear(away).length >= 5 ? away : all;
  const good = clear(judge);
  const dotsLine = () => ({ path: smooth(dots.length >= 2 ? dots : judge), guess: true, later: false });
  let spread = 0;
  for (const d of good) spread = Math.max(spread, metres(d, from));
  if (metres(from, to) < 120 && spread > 200) {
    const routes = await routesBetween(from, to, along(dots), mode);
    if (!routes) return { path: [], guess: false, later: true };
    return routes[0] && fit(routes[0], judge).score >= FITS ? { path: routes[0], guess: false, later: false } : dotsLine();
  }
  const first = await routesBetween(from, to, [], mode);
  if (!first) return { path: [], guess: false, later: true };
  if (!first.length) return dotsLine();
  // (Too few clear dots away from the two stops to judge by (a short walk next door, every dot by
  // one building or the other: Russell Labs to Steenbock, Dec 4): Google's own route.)
  if (good.length < 3 || clear(away).length < 5) return { path: first[0], guess: false, later: false };
  // The best: the most of your dots near it; near enough the same, the one they're closest to.
  const scored = first.map((r) => ({ r, ...fit(r, judge) }));
  const top = Math.max(...scored.map((x) => x.score));
  let best = scored.filter((x) => x.score >= top - 0.05).sort((x, y) => x.mean - y.mean)[0];
  // Off it (or leaning off it, the street beside): a point to pass by, the middle dot of the longest
  // such stretch (mid-block, not where streets cross), and ask again. Up to three.
  const via: Dot[] = [];
  for (let k = 0; k < 3; k++) {
    // (Not by either end: how you came up to a building is the place's entrance's business, and a
    // point past it took the line on past University Theatre and back, Dec 5.)
    const runs = (best.share < FITS ? best.off : best.lean).filter((r) => {
      const mid = r[Math.floor(r.length / 2)];
      return metres(mid, from) > 80 && metres(mid, to) > 80;
    });
    if (!runs.length) break;
    const run = [...runs].sort((x, y) => y.length - x.length)[0];
    via.push(run[Math.floor(run.length / 2)]);
    via.sort((x, y) => x.t - y.t);
    const again = await routesBetween(from, to, via, mode);
    if (!again) return { path: [], guess: false, later: true };
    if (!again[0]) break;
    const f = fit(again[0], judge);
    if (f.score > best.score + 0.02 || (f.score >= best.score - 0.02 && f.mean < best.mean - 3)) best = { r: again[0], ...f };
    else break; // (no better for it: as good as it gets)
  }
  return best.score >= FITS ? { path: best.r, guess: false, later: false } : dotsLine();
}

// A whole stretch of a trip (one piece: dots the phone kept, in legs) as routes, leg by leg, joined
// where one ends and the next begins (where you got on and off). Its first leg starts at your
// first clear dot near the stop it left (60 m), the last ends at the last near the stop it got to;
// the pins are joined on dotted (draw.ts toPins).
// guessed: the bits drawn from your dots (nothing fit), shown as guesses.
export async function piecesRoutes(
  legs: { ride: boolean; dots: Dot[] }[],
  ends: { from: Place | null; to: Place | null },
  smooth: (d: Dot[]) => Spot[],
  extra: { from: Dot[]; to: Dot[] } = { from: [], to: [] },
  onTheMap?: (dots: Dot[], ride: boolean) => Promise<Spot[] | null>,
): Promise<{ path: Spot[]; guessed: Spot[][]; later: boolean }> {
  const out: Spot[] = [];
  const guessed: Spot[][] = [];
  let later = false;
  const firstOf = (d: Dot[]) => clear(d)[0] ?? d[0];
  const lastOf = (d: Dot[]) => clear(d)[clear(d).length - 1] ?? d[d.length - 1];
  const spot = (d: Dot): Spot => ({ lat: d.lat, lng: d.lng });
  for (let k = 0; k < legs.length; k++) {
    const l = legs[k];
    // (Where it starts: where the ride before it ended; else your first clear dot, near the stop if
    // one was near it.)
    let from = spot(firstOf(l.dots));
    let to = spot(lastOf(l.dots));
    if (k > 0 && legs[k - 1].ride) from = spot(legs[k - 1].dots[legs[k - 1].dots.length - 1]);
    if (k < legs.length - 1 && legs[k + 1].ride) to = spot(legs[k + 1].dots[0]);
    // (The first leg from the stop it left, the last to the stop it got to: as places.)
    let fromP: Place = from;
    let toP: Place = to;
    if (k === 0 && ends.from) fromP = ends.from;
    if (k === legs.length - 1 && ends.to) toP = ends.to;
    // (Hardly went anywhere: no route, a point.)
    if (metres(fromP, toP) < 15 && !(l.dots.some((d) => metres(d, fromP) > 60))) {
      out.push({ lat: fromP.lat, lng: fromP.lng });
      continue;
    }
    let r = await legRoute(l.dots, fromP, toP, l.ride ? "DRIVE" : "WALK", smooth, [...(k === 0 ? extra.from : []), ...(k === legs.length - 1 ? extra.to : [])]);
    // (Nothing of Google's fits: your dots matched onto the map's streets and paths by the route
    // server, the way that kind of travel goes, not your dots as they are. A bus on roads no car may
    // use (campus bus 80 on Observatory and Linden Dr, Dec 4); a walk on a path Google wouldn't
    // suggest (the Lakeshore Path, Dec 3); dots drifted off State St onto the buildings (Nov 30).
    // Your dots, as a guess, only when that can't be had either.)
    if (r.guess && onTheMap) {
      const m = await onTheMap(l.dots, l.ride).catch(() => null);
      // (As long as it goes where your dots went, give or take the drift: most of them within 50 m.)
      const good = clear(l.dots);
      const near = good.filter((d) => m && fromLine(d, m) <= 50).length;
      if (m && m.length >= 2 && (!good.length || near / good.length >= 0.7)) r = { path: m, guess: false, later: false };
    }
    if (l.ride && !r.later && r.path.length >= 2) {
      if (k === 0 && ends.from && metres(r.path[0], fromP) > 10) {
        const w = await routesBetween(fromP, r.path[0], [], "WALK");
        if (!w) later = true;
        else if (w[0]) r = { ...r, path: [...w[0], ...r.path] };
      }
      if (k === legs.length - 1 && ends.to && metres(r.path[r.path.length - 1], toP) > 10) {
        const w = await routesBetween(r.path[r.path.length - 1], toP, [], "WALK");
        if (!w) later = true;
        else if (w[0]) r = { ...r, path: [...r.path, ...w[0]] };
      }
    }
    if (r.later) later = true;
    if (r.guess) guessed.push(r.path);
    out.push(...r.path);
  }
  return { path: out, guessed, later };
}

// The route cut where it passes closest to the stop (at its start, or its end): it doesn't run on
// past the stop and back (University Theatre, Dec 5: your last clear dot was south of its door).
export function trimAt(path: Spot[], stop: Spot, atStart: boolean): Spot[] {
  if (path.length < 2) return path;
  const k = Math.cos((stop.lat * Math.PI) / 180);
  const half = Math.ceil(path.length / 2);
  let best = { i: atStart ? 0 : path.length - 2, u: atStart ? 0 : 1, d: Infinity };
  const from = atStart ? 0 : Math.max(0, path.length - 1 - half);
  const to = atStart ? Math.min(path.length - 1, half) : path.length - 1;
  for (let i = from; i < to; i++) {
    const a = path[i], b = path[i + 1];
    const ax = (a.lng - stop.lng) * 111320 * k, ay = (a.lat - stop.lat) * 110540;
    const bx = (b.lng - stop.lng) * 111320 * k, by = (b.lat - stop.lat) * 110540;
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    const u = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0;
    const d = Math.hypot(ax + u * dx, ay + u * dy);
    if (d < best.d) best = { i, u, d };
  }
  const a = path[best.i], b = path[best.i + 1];
  const q = { lat: a.lat + (b.lat - a.lat) * best.u, lng: a.lng + (b.lng - a.lng) * best.u };
  return atStart ? [q, ...path.slice(best.i + 1)] : [...path.slice(0, best.i + 1), q];
}

// Crossing the street: Google's walking line keeps to the sidewalks, so crossing at a crosswalk is
// a short step sideways (under 20 m) with the line carrying on the same way after it. True, but
// noise at this width: the step taken out, so the line runs straight on (Dec 6).
// A real turn changes direction after it, so it stays.
export function noCrossings(path: Spot[]): Spot[] {
  // (Points on top of each other taken out first, where two legs join: a zero-length bit hid the
  // tick where the walk out of Steenbock met the bus, Dec 4.)
  const out = path.filter((q, i) => i === 0 || i === path.length - 1 || metres(q, path[i - 1]) >= 1);
  const vec = (a: Spot, b: Spot) => {
    const k = Math.cos((a.lat * Math.PI) / 180);
    return { x: (b.lng - a.lng) * 111320 * k, y: (b.lat - a.lat) * 110540 };
  };
  const len = (v: { x: number; y: number }) => Math.hypot(v.x, v.y);
  const cos = (u: { x: number; y: number }, v: { x: number; y: number }) => (u.x * v.x + u.y * v.y) / (len(u) * len(v) || 1);
  for (let changed = true, n = 0; changed && n < 50; n++) {
    changed = false;
    // (A stub: out a little way (under 40 m) and back to within 5 m of where it left, where two
    // legs meet, a walk to the bus and the ride, Dec 4.)
    for (let i = 1; i + 1 < out.length; i++) {
      const a = vec(out[i - 1], out[i]);
      const b = vec(out[i], out[i + 1]);
      const out1 = len(a);
      const back = len(vec(out[i - 1], out[i + 1]));
      // (Or a sharp turn straight back with a short arm, under 15 m: a tick where they meet.)
      // (Or straight back the way it came, under 40 m: the walk up Babcock Dr to the bus that then
      // went back down it, Dec 4. On top of itself, so it only shows as a stub.)
      if ((out1 < 40 && out1 > 2 * back && back < 5) || (cos(a, b) < -0.5 && Math.min(out1, len(b)) < 15) || (cos(a, b) < -0.95 && Math.min(out1, len(b)) < 40)) {
        out.splice(i, 1);
        changed = true;
      }
    }
    // (A jog of two or three short bits (under 35 m in all) with the line going on the same way
    // after it as before: the same as a step, Boulders, Dec 4.)
    for (let i = 1; i + 3 < out.length; i++)
      for (let j = i + 2; j <= Math.min(i + 3, out.length - 2); j++) {
        const before = vec(out[i - 1], out[i]);
        const after = vec(out[j], out[j + 1]);
        const jog = vec(out[i], out[j]);
        let run = 0;
        for (let k = i; k < j; k++) run += len(vec(out[k], out[k + 1]));
        if (run > 35 || len(jog) < 0.5 || len(before) < 1 || len(after) < 1) continue;
        if (cos(before, after) < 0.95 || Math.abs(cos(before, jog)) > 0.9) continue;
        const dLat = out[j].lat - out[i].lat, dLng = out[j].lng - out[i].lng;
        // (Never the line's own ends: they're where it meets the stops, Ag Hall, Dec 6.)
        // (A step right by one: left as it is, so the line still meets the stop's door; moving the
        // long side instead shifted a whole street over.)
        const moveBefore = len(before) <= len(after);
        if (moveBefore ? i - 1 === 0 : j + 1 === out.length - 1) continue;
        if (moveBefore) {
          out[i - 1] = { lat: out[i - 1].lat + dLat, lng: out[i - 1].lng + dLng };
          out.splice(i, j - i);
        } else {
          out[j + 1] = { lat: out[j + 1].lat - dLat, lng: out[j + 1].lng - dLng };
          out.splice(i + 1, j - i);
        }
        changed = true;
        break;
      }
    for (let i = 1; i + 2 < out.length; i++) {
      const before = vec(out[i - 1], out[i]);
      const step = vec(out[i], out[i + 1]);
      const after = vec(out[i + 1], out[i + 2]);
      if (len(step) > 20 || len(step) < 0.5 || len(before) < 1 || len(after) < 1) continue;
      // (On the same way before and after, and the step across it.)
      // (Any step across, square or slanting where streets meet at an angle (W Johnson and Gorham,
      // Dec 4); not one along the way.)
      if (cos(before, after) < 0.95 || Math.abs(cos(before, step)) > 0.9) continue;
      // (The shorter side moved across onto the longer one's line, so a corner next to it stays
      // square: the street before it just runs a few metres further, not on a slant.)
      const dLat = out[i + 1].lat - out[i].lat, dLng = out[i + 1].lng - out[i].lng;
      const moveBefore = len(before) <= len(after);
      if (moveBefore ? i - 1 === 0 : i + 2 === out.length - 1) continue;
      if (moveBefore) {
        out[i - 1] = { lat: out[i - 1].lat + dLat, lng: out[i - 1].lng + dLng };
        out.splice(i, 1);
      } else {
        out[i + 2] = { lat: out[i + 2].lat - dLat, lng: out[i + 2].lng - dLng };
        out.splice(i + 1, 1);
      }
      changed = true;
    }
  }
  return out;
}

// ---- ?routes=new (Dec 7) ----
// The middle: your dots matched onto the map's paths (or roads, riding), leg by leg. The ends:
// Google's walking route from the stop to where that line starts, and from where it ends to the
// next stop, joined where the two come closest (so neither runs on past the other and back). No
// dots to match: Google's route stop to stop. No points forced onto Google's routes.

// Dots drifting at a stop before you really left (or after you got there): the trip starts at the
// last dot, before the farthest you got from the stop, that's no farther out than every dot after
// it (give or take its own accuracy). Only cut when the cut part wanders: it covers far more ground
// than it gets anywhere, more than twice as much as the rest of the trip does (7 minutes going
// nowhere by Home, Dec 6).
function leadIn(dots: Dot[], stop: Spot): number {
  const d = dots.map((q) => metres(q, stop));
  let far = 0;
  for (let i = 1; i < d.length; i++) if (d[i] > d[far]) far = i;
  let s = far;
  let lo = d[far];
  while (s > 0 && d[s - 1] <= lo + (dots[s - 1].acc ?? 30)) {
    s--;
    lo = Math.min(lo, d[s]);
  }
  return s;
}
function wander(q: Dot[]): number {
  if (q.length < 3) return 1;
  let len = 0;
  for (let i = 1; i < q.length; i++) len += metres(q[i - 1], q[i]);
  let span = 1;
  for (let i = 0; i < q.length; i += 3) for (let j = i; j < q.length; j += 3) span = Math.max(span, metres(q[i], q[j]));
  return len / span;
}
export function dropDrift(dots: Dot[], from: Spot | null, to: Spot | null): Dot[] {
  if (dots.length < 4) return dots;
  let s = from ? leadIn(dots, from) : 0;
  let e = to ? dots.length - 1 - leadIn([...dots].reverse(), to) : dots.length - 1;
  if (e <= s) return dots;
  const w = wander(dots.slice(s, e + 1));
  if (s > 0 && wander(dots.slice(0, s + 1)) < 2 * w) s = 0;
  if (e < dots.length - 1 && wander(dots.slice(e)) < 2 * w) e = dots.length - 1;
  return dots.slice(s, e + 1);
}

// Join Google's route from a stop onto the start of a line: walking along the route from the stop,
// at the first place it reaches the line (within reach: your dots' typical accuracy there), and
// everything of the line before that place dropped. So the line neither runs on past where the
// route comes in (past the corner by Humes and back, Dec 7) nor keeps dots that drifted past the
// stop (down to Fitch Ct by Home, Dec 7). Never reaches it: where the two come closest.
function dense(line: Spot[], step = 3): Spot[] {
  const out: Spot[] = line.length ? [line[0]] : [];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i];
    const n = Math.max(1, Math.floor(metres(a, b) / step));
    for (let k = 1; k <= n; k++) out.push({ lat: a.lat + ((b.lat - a.lat) * k) / n, lng: a.lng + ((b.lng - a.lng) * k) / n });
  }
  return out;
}
function joinStart(route: Spot[], line: Spot[], reach: number): Spot[] {
  const R = dense(route);
  const L = dense(line);
  const half = L.slice(0, Math.max(2, Math.ceil(L.length / 2)));
  const nearest = (p: Spot) => {
    let j = 0;
    for (let k = 1; k < half.length; k++) if (metres(p, half[k]) < metres(p, half[j])) j = k;
    return j;
  };
  let i = R.findIndex((p) => metres(p, half[nearest(p)]) <= reach);
  if (i < 0) {
    i = 0;
    for (let k = 1; k < R.length; k++) if (metres(R[k], half[nearest(R[k])]) < metres(R[i], half[nearest(R[i])])) i = k;
  }
  return [...R.slice(0, i + 1), ...L.slice(nearest(R[i]))];
}
function joinEnd(line: Spot[], route: Spot[], reach: number): Spot[] {
  return joinStart([...route].reverse(), [...line].reverse(), reach).reverse();
}
// (Your dots' typical accuracy, the few at one end of the trip.)
function reachOf(dots: Dot[]): number {
  const a = dots.map((d) => d.acc ?? 15).sort((x, y) => x - y);
  return a.length ? a[Math.floor(a.length / 2)] : 15;
}

// The shape check (Dec 7, tried on five days: one switch in ten chances, the shortcut by SAC on
// Dec 6, and none wrong). Where several trustworthy dots in a row (moving, the phone sure to 30 m)
// sit off the matched line by more than their own accuracy, the map is asked for the other walking
// routes through that stretch (widened each way by twice its biggest gap, so they start before any
// fork), and one is taken instead only when it follows the dots in order clearly better: by more
// than their typical accuracy there (the Fréchet distance, so one stray dot can't pull it).
function frechet(P: Spot[], Q: Spot[]): number {
  let prev = new Array(Q.length).fill(Infinity);
  for (let i = 0; i < P.length; i++) {
    const cur = new Array(Q.length).fill(Infinity);
    for (let j = 0; j < Q.length; j++) {
      const d = metres(P[i], Q[j]);
      const best = i === 0 && j === 0 ? 0 : Math.min(prev[j], j ? cur[j - 1] : Infinity, j ? prev[j - 1] : Infinity);
      cur[j] = Math.max(best, d);
    }
    prev = cur;
  }
  return prev[Q.length - 1];
}
async function shapeCheck(dots: Dot[], line: Spot[], alts: (a: Spot, b: Spot) => Promise<Spot[][] | "later">): Promise<Spot[]> {
  const P: Dot[] = [];
  for (const d of dots) if (!P.length || metres(P[P.length - 1], d) >= 8) P.push(d);
  const acc = (d: Dot) => d.acc ?? 30;
  const trusted = (d: Dot) => d.speed != null && d.speed >= 0.6 && acc(d) <= 30;
  const gap = P.map((d) => fromLine(d, line));
  const off = P.map((d, i) => gap[i] > acc(d));
  let out = line;
  for (let i = 1; i < P.length - 1; ) {
    if (!off[i]) { i++; continue; }
    let j = i;
    while (j + 1 < P.length - 1 && off[j + 1]) j++;
    const run = P.slice(i, j + 1);
    if (run.filter(trusted).length >= 2 && off[j + 1] === false) {
      const reach = 2 * Math.max(...gap.slice(i, j + 1));
      let a = i - 1, b = j + 1, run2 = 0;
      while (a > 0 && run2 < reach) { run2 += metres(P[a - 1], P[a]); a--; }
      run2 = 0;
      while (b < P.length - 1 && run2 < reach) { run2 += metres(P[b], P[b + 1]); b++; }
      const L = dense(out, 2);
      const near = (p: Spot, from = 0) => { let k = from; for (let q = from; q < L.length; q++) if (metres(p, L[q]) < metres(p, L[k])) k = q; return k; };
      const ia = near(P[a]);
      const ib = near(P[b], ia);
      const stretch = P.slice(a, b + 1);
      const base = frechet(stretch, L.slice(ia, ib + 1));
      const others = await alts(L[ia], L[ib]);
      if (others !== "later") {
        const margin = [...stretch.map(acc)].sort((x, y) => x - y)[Math.floor(stretch.length / 2)];
        let best: Spot[] | null = null, score = base - margin;
        for (const r of others) {
          const f = frechet(stretch, dense(r, 4));
          if (f < score) [best, score] = [r, f];
        }
        if (best) out = [...L.slice(0, ia), ...best, ...L.slice(ib + 1)];
      }
    }
    i = j + 1;
  }
  return out;
}

export async function piecesNew(
  legs: { ride: boolean; dots: Dot[] }[],
  ends: { from: Place | null; to: Place | null },
  match: (dots: Dot[], ride: boolean) => Promise<Spot[] | null | "later">,
  car: boolean,
  onto: (line: Spot[]) => Promise<Spot[]> = async (l) => l,
  alts?: (a: Spot, b: Spot) => Promise<Spot[][] | "later">,
): Promise<{ path: Spot[]; guessed: Spot[][]; later: boolean }> {
  let later = false;
  const L = legs.map((l, k) => ({
    ride: l.ride,
    dots: dropDrift(l.dots, k === 0 ? ends.from : null, k === legs.length - 1 ? ends.to : null),
  }));
  let mid: Spot[] = [];
  for (const l of L) {
    const m = await match(l.dots, l.ride);
    if (m === "later") later = true;
    else if (m && m.length >= 2) mid = [...mid, ...(alts && !l.ride ? await shapeCheck(l.dots, m, alts) : m)];
  }
  if (mid.length < 2) {
    if (!ends.from || !ends.to) return { path: [], guessed: [], later };
    const r = await routesBetween(ends.from, ends.to, [], car ? "DRIVE" : "WALK");
    if (!r) return { path: [], guessed: [], later: true };
    return { path: r[0] ?? [], guessed: r[0] ? [r[0]] : [], later };
  }
  // (Walks down the middle of the street, the way Google draws them, not on the sidewalk the map
  // has as its own line: one line per street, not two side by side on N Lake St, Dec 7.)
  mid = await onto(mid);
  const all = L.flatMap((l) => l.dots);
  if (ends.from && metres(ends.from, mid[0]) > 10) {
    const r = await routesBetween(ends.from, mid[0], [], "WALK");
    if (!r) later = true;
    else if (r[0]) mid = joinStart(r[0], mid, reachOf(all.slice(0, 8)));
  }
  if (ends.to && metres(mid[mid.length - 1], ends.to) > 10) {
    const r = await routesBetween(mid[mid.length - 1], ends.to, [], "WALK");
    if (!r) later = true;
    else if (r[0]) mid = joinEnd(mid, r[0], reachOf(all.slice(-8)));
  }
  return { path: mid, guessed: [], later };
}
