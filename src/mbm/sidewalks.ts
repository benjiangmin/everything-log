// Walking along a street: on its sidewalk, not down the middle of the road. The route server
// matches a walk to the streets themselves (their middle line: most of Madison's sidewalks are
// a note on the street, not a path of their own), so each bit of street you walked is moved over
// to the side your dots were on, by about half the street's width (from its lanes). Your side:
// where most of your dots on that bit were, each by its own accuracy. Not clear (a few dots, or
// the middle): the side of where you're headed next (the next bit whose side is clear, else
// where the walk ends), so the line crosses as little as it can. Sides change only where one bit
// of street meets the next, at a corner: the crossing is at the crosswalk, as people mostly do.
// Paths of their own (a footway, a crossing, a sidewalk mapped as its own line) stay as they are.

import type { Dot } from "./legs";
import type { Spot } from "./trips";

export type Edge = {
  use?: string;
  road_class?: string;
  lane_count?: number;
  begin_shape_index?: number;
  end_shape_index?: number;
};

const LANES: Record<string, number> = { motorway: 4, trunk: 4, primary: 4, secondary: 3, tertiary: 2, unclassified: 2, residential: 2, service_other: 1 };

const K_LAT = 110540;
const kLng = (lat: number) => 111320 * Math.cos((lat * Math.PI) / 180);

export function sidewalks(shape: Spot[], edges: Edge[], dots: Dot[]): Spot[] {
  if (shape.length < 2 || !edges.length) return shape;
  const lat0 = shape[0].lat;
  const kx = kLng(lat0);
  const P = shape.map((s) => ({ x: (s.lng - shape[0].lng) * kx, y: (s.lat - lat0) * K_LAT }));
  const D = dots.map((d) => ({ x: (d.lng - shape[0].lng) * kx, y: (d.lat - lat0) * K_LAT, acc: Math.min(50, Math.max(5, d.acc ?? 15)) }));
  const back = (p: { x: number; y: number }): Spot => ({ lat: lat0 + p.y / K_LAT, lng: shape[0].lng + p.x / kx });

  type Bit = { a: number; b: number; road: boolean; half: number; side: number };
  const bits: Bit[] = edges
    .filter((e) => typeof e.begin_shape_index === "number" && typeof e.end_shape_index === "number" && e.end_shape_index! > e.begin_shape_index!)
    .map((e) => {
      const lanes = e.lane_count && e.lane_count > 0 ? e.lane_count : (LANES[e.road_class ?? ""] ?? 2);
      const half = Math.min(12, Math.max(4, (lanes * 3.3) / 2 + 2.5));
      return { a: e.begin_shape_index!, b: Math.min(e.end_shape_index!, P.length - 1), road: e.use === "road", half, side: 0 };
    });
  if (!bits.some((b) => b.road)) return shape;

  // Each bit of street: which side your dots were on (left of the way you walked: +).
  for (const bit of bits) {
    if (!bit.road) continue;
    let w = 0;
    let sum = 0;
    let n = 0;
    for (const d of D) {
      let best: { dist: number; signed: number; inner: boolean } | null = null;
      for (let i = bit.a; i < bit.b; i++) {
        const a = P[i];
        const b = P[i + 1];
        const vx = b.x - a.x;
        const vy = b.y - a.y;
        const len2 = vx * vx + vy * vy;
        if (len2 < 0.01) continue;
        const u = ((d.x - a.x) * vx + (d.y - a.y) * vy) / len2;
        const cu = Math.max(0, Math.min(1, u));
        const px = a.x + cu * vx;
        const py = a.y + cu * vy;
        const dist = Math.hypot(d.x - px, d.y - py);
        const signed = (vx * (d.y - a.y) - vy * (d.x - a.x)) / Math.sqrt(len2);
        // (Only dots alongside this bit, not past its ends: those belong to the next.)
        const inner = (i > bit.a || u > 0) && (i < bit.b - 1 || u < 1);
        if (!best || dist < best.dist) best = { dist, signed, inner };
      }
      if (!best || !best.inner || best.dist > bit.half + 30) continue;
      const k = 1 / (d.acc * d.acc);
      w += k;
      sum += k * best.signed;
      n++;
    }
    const avg = w ? sum / w : 0;
    if (n >= 2 && Math.abs(avg) >= 0.3 * bit.half) bit.side = Math.sign(avg);
  }

  // Not clear: the side of where you're headed.
  const roads = bits.filter((b) => b.road);
  const end = P[P.length - 1];
  for (let i = 0; i < roads.length; i++) {
    const bit = roads[i];
    if (bit.side) continue;
    const ahead = roads.slice(i + 1).find((r) => r.side);
    if (ahead) {
      bit.side = ahead.side;
      continue;
    }
    const a = P[bit.a];
    const b = P[bit.b];
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const len = Math.hypot(vx, vy) || 1;
    const s = (vx * (end.y - a.y) - vy * (end.x - a.x)) / len;
    const behind = [...roads.slice(0, i)].reverse().find((r) => r.side);
    bit.side = Math.abs(s) > bit.half ? Math.sign(s) : (behind?.side ?? -1);
  }

  // Each street bit moved over to its side.
  const out: Spot[] = [];
  const push = (p: Spot) => {
    const l = out[out.length - 1];
    if (!l || Math.abs(l.lat - p.lat) > 1e-9 || Math.abs(l.lng - p.lng) > 1e-9) out.push(p);
  };
  let covered = 0;
  for (const bit of bits) {
    for (let i = covered; i < bit.a; i++) push(shape[i]);
    if (!bit.road) {
      for (let i = bit.a; i <= bit.b; i++) push(shape[i]);
    } else {
      for (let i = bit.a; i <= bit.b; i++) {
        // (The normal at a point: of the segments either side of it, within this bit.)
        const prev = P[Math.max(bit.a, i - 1)];
        const next = P[Math.min(bit.b, i + 1)];
        let vx = next.x - prev.x;
        let vy = next.y - prev.y;
        const len = Math.hypot(vx, vy);
        if (len < 0.01) {
          push(shape[i]);
          continue;
        }
        vx /= len;
        vy /= len;
        // Left normal is (-vy, vx).
        push(back({ x: P[i].x - vy * bit.half * bit.side, y: P[i].y + vx * bit.half * bit.side }));
      }
    }
    covered = bit.b + 1;
  }
  for (let i = covered; i < shape.length; i++) push(shape[i]);
  return out.length >= 2 ? out : shape;
}
