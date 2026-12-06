// The doors you use at a place, learned from your own comings and goings (not set by hand, not
// OpenStreetMap's, which had doors on every side of SAC and the Nick's main door on the wrong side).
//
// For each time you arrived at the place: your last dot outside its building just before the first
// one inside is where you went in; where the line between them crosses the wall is the door (the
// wall point nearest that last dot, if they don't cross it). Leaving, the same the other way: the
// last dot inside, then the first outside. Only dots sure of themselves (±30 m) count, and only an
// outside dot near the wall (within twice how unsure it is, and 40 m).
//
// The crossings are then gathered: ones within 15 m of each other along the wall are one door, at
// their middle. A door needs two crossings or more, and a share of them (one in eight): a single
// time through a side door, or a GPS jump through a wall, isn't a door you use.
import { closestOnOutline, contains } from "./buildings";
import { metres, type Spot } from "./trips";

export type DoorDot = { at: string; lat: number; lng: number; acc: number | null };
// (kind: in = the dots round when you arrived; out = round when you left. In time order.)
export type Passage = { kind: "in" | "out"; dots: DoorDot[] };
export type Door = { lat: number; lng: number; n: number };

const DOOR_M = 15;

export function learnDoors(outline: [number, number][], passages: Passage[]): Door[] {
  if (!outline || outline.length < 3) return [];
  const hits: Spot[] = [];
  for (const p of passages) {
    const dots = p.dots.filter((d) => d.acc == null || d.acc <= 30);
    const inside = dots.map((d) => contains(outline, d.lat, d.lng));
    // (In: the first inside dot after an outside one. Out: the last inside dot before an outside one.)
    const pairs: [DoorDot, DoorDot][] = [];
    for (let i = 1; i < dots.length; i++) {
      if (p.kind === "in" && !inside[i - 1] && inside[i]) {
        pairs.push([dots[i - 1], dots[i]]);
        break;
      }
    }
    if (p.kind === "out")
      for (let i = dots.length - 1; i >= 1; i--)
        if (inside[i - 1] && !inside[i]) {
          pairs.push([dots[i], dots[i - 1]]);
          break;
        }
    for (const [outside, within] of pairs) {
      const [la, ln] = closestOnOutline(outline, outside.lat, outside.lng);
      const wall = { lat: la, lng: ln };
      if (metres(outside, wall) > Math.min(40, 2 * (outside.acc ?? 20))) continue;
      hits.push(crossing(outline, outside, within) ?? wall);
    }
  }
  if (hits.length < 2) return [];
  // Gathered: each crossing joins the first door within 15 m of it (its middle moving as they join).
  const doors: { lat: number; lng: number; n: number }[] = [];
  for (const h of hits) {
    const d = doors.find((x) => metres(x, h) <= DOOR_M);
    if (d) {
      d.lat = (d.lat * d.n + h.lat) / (d.n + 1);
      d.lng = (d.lng * d.n + h.lng) / (d.n + 1);
      d.n++;
    } else doors.push({ ...h, n: 1 });
  }
  return doors
    .filter((d) => d.n >= 2 && d.n * 8 >= hits.length)
    .map((d) => {
      const [la, ln] = closestOnOutline(outline, d.lat, d.lng);
      return { lat: la, lng: ln, n: d.n };
    })
    .sort((a, b) => b.n - a.n);
}

// Where the straight line from a (outside) to b (inside) first crosses the wall.
function crossing(o: [number, number][], a: Spot, b: Spot): Spot | null {
  let best: { t: number; p: Spot } | null = null;
  for (let i = 1; i < o.length; i++) {
    const c = { lat: o[i - 1][0], lng: o[i - 1][1] }, d = { lat: o[i][0], lng: o[i][1] };
    const r = { x: b.lng - a.lng, y: b.lat - a.lat }, s = { x: d.lng - c.lng, y: d.lat - c.lat };
    const den = r.x * s.y - r.y * s.x;
    if (Math.abs(den) < 1e-15) continue;
    const t = ((c.lng - a.lng) * s.y - (c.lat - a.lat) * s.x) / den;
    const u = ((c.lng - a.lng) * r.y - (c.lat - a.lat) * r.x) / den;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1 && (!best || t < best.t)) best = { t, p: { lat: a.lat + t * r.y, lng: a.lng + t * r.x } };
  }
  return best?.p ?? null;
}
