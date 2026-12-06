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
export function googleOn(): boolean {
  try {
    if (typeof process !== "undefined" && process.env?.MBM_GOOGLE === "1") return true;
  } catch {}
  try {
    return typeof window !== "undefined" && new URLSearchParams(window.location.search).get("routes") === "google";
  } catch {
    return false;
  }
}

type Mode = "WALK" | "DRIVE" | "BICYCLE";

// Google's routes from a to b (through via, in order): its best and, with no stops on the way, its
// other suggestions. Kept in this browser. Null: couldn't ask just now.
export async function routesBetween(a: Spot, b: Spot, via: Spot[], mode: Mode): Promise<Spot[][] | null> {
  const f = (s: Spot) => `${s.lat.toFixed(5)},${s.lng.toFixed(5)}`;
  const id = `mbm-groutes:v1:${mode}:${[a, ...via, b].map(f).join(">")}`;
  try {
    const kept = localStorage.getItem(id);
    if (kept) return JSON.parse(kept) as Spot[][];
  } catch {}
  const at = (s: Spot) => ({ location: { latLng: { latitude: +s.lat.toFixed(6), longitude: +s.lng.toFixed(6) } } });
  try {
    const res = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": KEY ?? "", "X-Goog-FieldMask": "routes.polyline.encodedPolyline" },
      body: JSON.stringify({
        origin: at(a),
        destination: at(b),
        ...(via.length ? { intermediates: via.map(at) } : { computeAlternativeRoutes: true }),
        travelMode: mode,
      }),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { routes?: { polyline?: { encodedPolyline?: string } }[] };
    const out = (body.routes ?? []).map((r) => (r.polyline?.encodedPolyline ? decodePolyline(r.polyline.encodedPolyline) : [])).filter((l) => l.length >= 2);
    try {
      localStorage.setItem(id, JSON.stringify(out));
    } catch {}
    return out;
  } catch {
    return null;
  }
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

// How well a route fits: the share of your clear dots near it, and the stretches that aren't (three
// clear dots or more in a row, well off it: where you went another way).
function fit(route: Spot[], dots: Dot[]): { share: number; off: Dot[][] } {
  const good = clear(dots);
  if (!good.length) return { share: 1, off: [] };
  const near = good.map((d) => fromLine(d, route) <= room(d));
  const off: Dot[][] = [];
  let run: Dot[] = [];
  good.forEach((d, i) => {
    if (!near[i]) run.push(d);
    else {
      if (run.length >= 3) off.push(run);
      run = [];
    }
  });
  if (run.length >= 3) off.push(run);
  return { share: near.filter(Boolean).length / good.length, off };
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

const FITS = 0.85; // (this share of your clear dots near it: it's the way you went)

export async function googleTrip(dots: Dot[], fromStop: Spot, toStop: Spot, mode: Mode): Promise<{ path: Spot[]; later: boolean } | null> {
  const good = clear(dots);
  // From where your dots start to where they end (the stops' pins joined on dotted): Google sends a
  // route to a building's pin to whichever street it calls the front, often not the side you used
  // (Home, Dec 5: round to the street east of it, when you'd come up Lake St).
  // (The first clear dot near the stop it left, the last near the one it got to: within 60 m. None
  // that close (the phone was unsure leaving): the stop itself.)
  const firstNear = good.find((d) => metres(d, fromStop) <= 60);
  const lastNear = [...good].reverse().find((d) => metres(d, toStop) <= 60);
  const from = firstNear && good.indexOf(firstNear) <= good.length / 3 ? { lat: firstNear.lat, lng: firstNear.lng } : fromStop;
  const to = lastNear && good.indexOf(lastNear) >= (2 * good.length) / 3 ? { lat: lastNear.lat, lng: lastNear.lng } : toStop;
  let spread = 0;
  for (const d of good) spread = Math.max(spread, metres(d, fromStop));
  // Out and back to the same place: through points along where you went.
  if (metres(fromStop, toStop) < 120 && spread > 200) {
    const routes = await routesBetween(from, to, along(dots), mode);
    if (!routes) return { path: [], later: true };
    return routes[0] && fit(routes[0], dots).share >= 0.7 ? { path: routes[0], later: false } : null;
  }
  const first = await routesBetween(from, to, [], mode);
  if (!first) return { path: [], later: true };
  if (!first.length) return null;
  // Hardly any clear dots: nothing to choose by. Google's best.
  if (good.length < 5) return { path: first[0], later: false };
  let best = first.map((r) => ({ r, ...fit(r, dots) })).sort((x, y) => y.share - x.share)[0];
  // None fits: a stop where you clearly went off it (the furthest dot of the longest stretch), and
  // ask again; up to three times.
  const via: Dot[] = [];
  for (let k = 0; k < 3 && best.share < FITS && best.off.length; k++) {
    const run = [...best.off].sort((x, y) => y.length - x.length)[0];
    const far = run.reduce((m, d) => (fromLine(d, best.r) > fromLine(m, best.r) ? d : m), run[0]);
    via.push(far);
    via.sort((x, y) => x.t - y.t);
    const again = await routesBetween(from, to, via, mode);
    if (!again) return { path: [], later: true };
    if (!again[0]) break;
    const f = fit(again[0], dots);
    if (f.share > best.share) best = { r: again[0], ...f };
  }
  return best.share >= 0.8 ? { path: best.r, later: false } : null;
}
