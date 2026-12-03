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
  names?: string[];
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

  type Bit = { a: number; b: number; road: boolean; half: number; side: number; street: string; ev: number };
  const bits: Bit[] = edges
    .filter((e) => typeof e.begin_shape_index === "number" && typeof e.end_shape_index === "number" && e.end_shape_index! > e.begin_shape_index!)
    .map((e) => {
      const lanes = e.lane_count && e.lane_count > 0 ? e.lane_count : (LANES[e.road_class ?? ""] ?? 2);
      const half = Math.min(12, Math.max(4, (lanes * 3.3) / 2 + 2.5));
      return { a: e.begin_shape_index!, b: Math.min(e.end_shape_index!, P.length - 1), road: e.use === "road", half, side: 0, ev: 0, street: e.names?.[0] ?? `${e.road_class}/${lanes}` };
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
    bit.ev = n ? avg * Math.min(n, 5) : 0; // (how much this bit says, and which way: for the street, below)
    // (Any clear lean will do, 1.5 m or more: the phone puts you a few metres off, but mostly on
    // the right side. University Ave's north side, Dec 2, leaned 2.5 m of its 9: that was left
    // undecided, and the line went down the far side.)
    if (n >= 2 && Math.abs(avg) >= Math.max(1.5, 0.15 * bit.half)) bit.side = Math.sign(avg);
  }

  // One side for a whole street, block after block, or at most one change of side along it, where
  // your dots crossed: Valhalla splits a street at every little node, and deciding each bit on its
  // own (a dot or two each) flipped the line from side to side up W Gilman St, a zigzag (Dec 2). All
  // the street's bits weigh in (each by how far its dots leaned, and how many); one crossing only
  // when it clearly fits better (up Gilman on the west side, then over to Haven's side, up ahead).
  for (let i = 0; i < bits.length; ) {
    if (!bits[i].road) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < bits.length && bits[j + 1].road && bits[j + 1].street === bits[i].street) j++;
    const ev = bits.slice(i, j + 1).map((x) => x.ev);
    const total = ev.reduce((t, x) => t + x, 0);
    let best = { score: Math.abs(total), at: -1 };
    let before = 0;
    for (let t = 1; t < ev.length; t++) {
      before += ev[t - 1];
      const after = total - before;
      if (Math.sign(before) !== -Math.sign(after) || !before || !after) continue;
      const score = Math.abs(before) + Math.abs(after);
      if (score > best.score + 12) best = { score, at: t };
    }
    if (best.at < 0) {
      const side = Math.sign(total);
      if (side) for (let k = i; k <= j; k++) bits[k].side = side;
    } else {
      const first = Math.sign(ev.slice(0, best.at).reduce((t, x) => t + x, 0));
      for (let k = i; k <= j; k++) bits[k].side = k - i < best.at ? first : -first;
    }
    i = j + 1;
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

  // Each street bit moved over to its side, as one line: each stretch moved over by its own amount
  // (none for paths of their own), and where two stretches meet, the corner where their moved-over
  // lines cross (a clean turn, no jog). Only where they don't meet near the corner (crossing to the
  // other side, or onto a path) does the line step straight across, at the corner.
  const offAt: number[] = [];
  for (let j = 0; j + 1 < P.length; j++) {
    const bit = bits.find((x) => x.a <= j && j < x.b);
    offAt.push(bit && bit.road ? bit.half * bit.side : 0);
  }
  type Seg = { a: { x: number; y: number }; b: { x: number; y: number }; off: number; corner: { x: number; y: number } };
  const segs: Seg[] = [];
  for (let j = 0; j + 1 < P.length; j++) {
    const vx = P[j + 1].x - P[j].x;
    const vy = P[j + 1].y - P[j].y;
    const len = Math.hypot(vx, vy);
    if (len < 0.5) continue; // (too short to have a direction: the next one carries on)
    const nx = -vy / len;
    const ny = vx / len;
    const o = offAt[j];
    segs.push({ a: { x: P[j].x + nx * o, y: P[j].y + ny * o }, b: { x: P[j + 1].x + nx * o, y: P[j + 1].y + ny * o }, off: o, corner: P[j + 1] });
  }
  if (!segs.length) return shape;
  const pts: { x: number; y: number }[] = [segs[0].a];
  const startAt: number[] = [0]; // (where in pts each stretch starts)
  type XY = { x: number; y: number };
  // Where the line through p (direction d) meets segment s, if within reach along the line (t, in
  // metres: from lo to hi) and on the segment.
  const meet = (p: XY, d: XY, s: Seg, lo: number, hi: number): XY | null => {
    const ex = s.b.x - s.a.x, ey = s.b.y - s.a.y;
    const cr = d.x * ey - d.y * ex;
    if (Math.abs(cr) < 1e-6) return null;
    const t = ((s.a.x - p.x) * ey - (s.a.y - p.y) * ex) / cr;
    const u = ((s.a.x - p.x) * d.y - (s.a.y - p.y) * d.x) / cr;
    // (A metre and a half of slack at each end: the moved-over stretches don't quite touch at the
    // bends, and a line can slip through the gap.)
    const slack = 1.5 / Math.max(0.5, Math.hypot(ex, ey));
    if (t < lo || t > hi || u < -slack || u > 1 + slack) return null;
    return { x: p.x + t * d.x, y: p.y + t * d.y };
  };
  for (let j = 1; j < segs.length; j++) {
    const s1 = segs[j - 1];
    const s2 = segs[j];
    const d1x = s1.b.x - s1.a.x, d1y = s1.b.y - s1.a.y;
    const d2x = s2.b.x - s2.a.x, d2y = s2.b.y - s2.a.y;
    const cross = d1x * d2y - d1y * d2x;
    const l1 = Math.hypot(d1x, d1y), l2 = Math.hypot(d2x, d2y);
    const sin = Math.abs(cross) / (l1 * l2);
    if (Math.abs(s1.off - s2.off) < 0.01 && sin < 0.02) {
      pts.push(s1.b); // (straight on, same side)
      startAt[j] = pts.length - 1;
      continue;
    }
    if (sin >= 0.05) {
      const t = ((s2.a.x - s1.a.x) * d2y - (s2.a.y - s1.a.y) * d2x) / cross;
      const X = { x: s1.a.x + t * d1x, y: s1.a.y + t * d1y };
      const reach = 2 * Math.max(Math.abs(s1.off), Math.abs(s2.off)) + 3;
      if (Math.hypot(X.x - s1.corner.x, X.y - s1.corner.y) <= reach) {
        pts.push(X);
        startAt[j] = pts.length - 1;
        continue;
      }
    }
    // Turning onto a street at a shallow angle, on its far side: the two sidewalks meet a little
    // way along, not at the corner. Carry on along this side until the new street's moved-over
    // line is met (up to 45 m), instead of stepping across into the road and back (University
    // Ave onto W Gilman St, Dec 2: a dip into the street at the corner).
    if (Math.abs(s1.off) > 0 && Math.abs(s2.off) > 0) {
      const d1 = { x: d1x / l1, y: d1y / l1 };
      let run = 0;
      let found = false;
      for (let k = j; k < segs.length && run <= 45 && Math.sign(segs[k].off) === Math.sign(s2.off); k++) {
        const X = meet(s1.b, d1, segs[k], 0, 45);
        if (X) {
          pts.push(X);
          segs[k] = { ...segs[k], a: X };
          for (let q = j; q <= k; q++) startAt[q] = pts.length - 1;
          j = k;
          found = true;
          break;
        }
        run += Math.hypot(segs[k].b.x - segs[k].a.x, segs[k].b.y - segs[k].a.y);
      }
      if (found) continue;
      // …and coming off a street onto another the same way round: back along where you were,
      // to where the new street's moved-over line meets it.
      const d2 = { x: d2x / l2, y: d2y / l2 };
      run = 0;
      for (let k = j - 1; k >= 0 && run <= 45 && Math.sign(segs[k].off) === Math.sign(s1.off); k--) {
        const X = meet(s2.a, d2, segs[k], -45, 0);
        if (X) {
          pts.length = startAt[k] + 1;
          pts.push(X);
          startAt[j] = pts.length - 1;
          found = true;
          break;
        }
        run += Math.hypot(segs[k].b.x - segs[k].a.x, segs[k].b.y - segs[k].a.y);
      }
      if (found) continue;
    }
    pts.push(s1.b, s2.a); // (across, at the corner)
    startAt[j] = pts.length - 1;
  }
  pts.push(segs[segs.length - 1].b);
  const out: Spot[] = [];
  for (const p of pts) {
    const q = back(p);
    const l = out[out.length - 1];
    if (!l || Math.abs(l.lat - q.lat) > 1e-9 || Math.abs(l.lng - q.lng) > 1e-9) out.push(q);
  }
  return out.length >= 2 ? out : shape;
}
