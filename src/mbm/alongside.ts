// The right route, the wrong side of the street. Sometimes the line takes exactly the way you
// went, but along the sidewalk across the street from you: the map has that sidewalk drawn as its
// own path and not yours, or the line came from the last time you walked it. (Dec 3: home from
// the Nick, a perfect route, but along University Ave's south side, when every dot from East Campus
// Mall to Lake St was on the north side, 25 m over.)
//
// That's told apart from the phone's wobble by how steady it is: a stretch of the way (60 m or
// more, 5 dots' worth or more (dotworth.ts), each sure of itself to 20 m) where your dots stay on one side of the line,
// all about the same distance over (15 to 35 m, give or take a quarter). GPS drifting into a
// building wanders out and back; walking the other sidewalk stays put. That stretch of the line is
// moved over to where your dots were, crossing at each end of it, where your dots crossed.

import type { Dot } from "./legs";
import type { Spot } from "./trips";
import { dotWorth, worthOf } from "./dotworth";

const K_LAT = 110540;

export function alongside(path: Spot[], dots: Dot[]): Spot[] {
  if (path.length < 2 || dots.length < 5) return path;
  const lat0 = path[0].lat;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const P = path.map((s) => ({ x: (s.lng - path[0].lng) * kx, y: (s.lat - lat0) * K_LAT }));
  const back = (p: { x: number; y: number }): Spot => ({ lat: lat0 + p.y / K_LAT, lng: path[0].lng + p.x / kx });
  const cum = [0];
  for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i].x - P[i - 1].x, P[i].y - P[i - 1].y));

  // Each dot: how far along the line, and how far off it (left of the way: +).
  const W = dotWorth(dots);
  const at = dots.map((d, di) => {
    const q = { x: (d.lng - path[0].lng) * kx, y: (d.lat - lat0) * K_LAT };
    let best = { dist: Infinity, side: 0, along: 0 };
    for (let i = 0; i + 1 < P.length; i++) {
      const a = P[i], b = P[i + 1];
      const vx = b.x - a.x, vy = b.y - a.y, l2 = vx * vx + vy * vy;
      if (l2 < 0.01) continue;
      const u = Math.max(0, Math.min(1, ((q.x - a.x) * vx + (q.y - a.y) * vy) / l2));
      const px = a.x + u * vx, py = a.y + u * vy;
      const dist = Math.hypot(q.x - px, q.y - py);
      if (dist < best.dist) best = { dist, side: (vx * (q.y - a.y) - vy * (q.x - a.x)) / Math.sqrt(l2), along: cum[i] + u * Math.sqrt(l2) };
    }
    return { ...best, ok: (d.acc ?? 99) <= 20, w: W[di] };
  });

  // Steady stretches over to one side.
  const moves: { a0: number; a1: number; off: number }[] = [];
  for (let i = 0; i < at.length; i++) {
    const s = Math.sign(at[i].side);
    if (!at[i].ok || Math.abs(at[i].side) < 12) continue;
    let j = i;
    while (j + 1 < at.length && Math.abs(at[j + 1].side) >= 12 && Math.sign(at[j + 1].side) === s) j++;
    const run = at.slice(i, j + 1).filter((x) => x.ok);
    const len = Math.max(...run.map((x) => x.along)) - Math.min(...run.map((x) => x.along));
    const offs = run.map((x) => x.side);
    const mean = offs.reduce((t, x) => t + x, 0) / offs.length;
    const sd = Math.sqrt(offs.reduce((t, x) => t + (x - mean) ** 2, 0) / offs.length);
    if (worthOf(run.map((x) => x.w)) >= 4.5 && len >= 60 && Math.abs(mean) >= 15 && Math.abs(mean) <= 35 && sd <= Math.max(4, 0.25 * Math.abs(mean))) {
      // (Only the straight-on part: where the line turns off (onto Lake St), the dots by the corner
      // belong to the turn, not the stretch.)
      let a0 = Math.min(...run.map((x) => x.along));
      let a1 = Math.max(...run.map((x) => x.along));
      const mid = (a0 + a1) / 2;
      const dirAt = (along: number) => {
        let i = 0;
        while (i + 2 < cum.length && cum[i + 1] < along) i++;
        return Math.atan2(P[i + 1].y - P[i].y, P[i + 1].x - P[i].x);
      };
      const main = dirAt(mid);
      const turned = (along: number) => Math.abs(Math.atan2(Math.sin(dirAt(along) - main), Math.cos(dirAt(along) - main))) > (35 * Math.PI) / 180;
      for (let x = mid; x <= a1; x += 2) if (turned(x)) { a1 = x - 2; break; }
      for (let x = mid; x >= a0; x -= 2) if (turned(x)) { a0 = x + 2; break; }
      if (a1 - a0 >= 40) moves.push({ a0, a1, off: mean });
    }
    i = j;
  }
  if (!moves.length) return path;

  // The line, with those stretches moved over (straight across at each end).
  const pointAt = (along: number) => {
    let i = 0;
    while (i + 2 < cum.length && cum[i + 1] < along) i++;
    const l = cum[i + 1] - cum[i] || 1;
    const u = Math.max(0, Math.min(1, (along - cum[i]) / l));
    return { i, p: { x: P[i].x + u * (P[i + 1].x - P[i].x), y: P[i].y + u * (P[i + 1].y - P[i].y) } };
  };
  const normal = (i: number) => {
    const a = P[Math.max(0, i)], b = P[Math.min(P.length - 1, i + 1)];
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: -(b.y - a.y) / l, y: (b.x - a.x) / l };
  };
  const out: { x: number; y: number }[] = [];
  let k = 0; // next path vertex to copy
  for (const m of moves) {
    const s = pointAt(m.a0);
    const e = pointAt(m.a1);
    for (; k <= s.i; k++) out.push(P[k]);
    const n0 = normal(s.i);
    out.push(s.p, { x: s.p.x + n0.x * m.off, y: s.p.y + n0.y * m.off });
    for (k = s.i + 1; k <= e.i; k++) {
      // (At a bend inside the stretch: moved along the bend's average direction.)
      const na = normal(k - 1), nb = normal(k);
      const nx = (na.x + nb.x) / 2, ny = (na.y + nb.y) / 2, nl = Math.hypot(nx, ny) || 1;
      out.push({ x: P[k].x + (nx / nl) * m.off, y: P[k].y + (ny / nl) * m.off });
    }
    const n1 = normal(e.i);
    const end = { x: e.p.x + n1.x * m.off, y: e.p.y + n1.y * m.off };
    out.push(end);
    // Where the line itself comes over to that side soon after (turning the corner and crossing
    // anyway): straight on to there, rather than crossing back and over again.
    let join = -1;
    for (let q = e.i + 1; q < P.length && cum[q] - m.a1 <= 60; q++) {
      if (Math.hypot(P[q].x - end.x, P[q].y - end.y) <= Math.abs(m.off) * 0.6) join = q; // (the last such)
    }
    if (join >= 0) k = join;
    else {
      out.push(e.p);
      k = e.i + 1;
    }
  }
  for (; k < P.length; k++) out.push(P[k]);
  return out.map(back);
}
