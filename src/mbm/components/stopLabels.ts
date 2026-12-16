// Where each stop's name goes on the map, so names don't sit on top of each other (on a phone they
// piled up). Each name tries its usual place first: right under its dot, the dot over its top edge
// a little (over: px; Dec 16, with the bigger dots). If that hits a name already placed (or another
// stop's dot), it tries over the dot, to either side, then further down or up, and a name moved
// away from its dot gets a string back to it. The same name twice close together (Home, then Home
// again) is shown once.
//
// Worked in the map's own pixels at this zoom (Web Mercator: the world is 256 × 2^zoom px across),
// so panning doesn't change anything; only zooming does.

export type LabelIn = { id: string; lat: number; lng: number; name: string; width: number; first: boolean };
// x: the name's middle, y: its top, both from the dot's middle (px). string: drawn to the dot.
export type LabelOut = { x: number; y: number; string: boolean; hidden: boolean };

type Box = { l: number; t: number; r: number; b: number };
const hits = (a: Box, b: Box) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;

export function worldPx(lat: number, lng: number, zoom: number) {
  const size = 256 * 2 ** zoom;
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return { x: ((lng + 180) / 360) * size, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size };
}

// dot: the stop dot's size; h: a name's height; gap: between a name and its dot; keep: boxes
// already taken (your picture over where you are, say), in world px.
export function placeLabels(stops: LabelIn[], zoom: number, { dot, h, gap, over = 0, keep = [] }: { dot: number; h: number; gap: number; over?: number; keep?: Box[] }) {
  const out = new Map<string, LabelOut>();
  const at = new Map(stops.map((s) => [s.id, worldPx(s.lat, s.lng, zoom)]));
  // Every dot is in the way of every other stop's name (a name over someone else's dot hides it).
  // (Its own dot, it's meant to be tucked under.)
  const taken: Box[] = [...keep];
  const dots = new Map<string, Box>();
  for (const s of stops) {
    const p = at.get(s.id)!;
    dots.set(s.id, { l: p.x - dot / 2, t: p.y - dot / 2, r: p.x + dot / 2, b: p.y + dot / 2 });
  }
  const shown: { name: string; x: number; y: number }[] = [];
  // Named places first (they matter most), then in the order given.
  const order = [...stops].sort((a, b) => Number(b.first) - Number(a.first));
  for (const s of order) {
    const p = at.get(s.id)!;
    // (The same name, its dot within 40 px of one already named: once is enough.)
    if (shown.some((o) => o.name === s.name && Math.hypot(o.x - p.x, o.y - p.y) < 40)) {
      out.set(s.id, { x: 0, y: 0, string: false, hidden: true });
      continue;
    }
    const w = s.width;
    const r = dot / 2;
    const step = h + 6;
    // Places to try, nearest first: [middle x, top y] from the dot's middle, and whether it's far
    // enough from its dot to need a string.
    const tries: [number, number, boolean][] = [
      [0, r - over, false], // under the dot, tucked under its edge (as always)
      [0, -r - gap - h, false], // over it
      [r + gap + w / 2, -h / 2, false], // to its right
      [-(r + gap + w / 2), -h / 2, false], // to its left
    ];
    for (let k = 1; k <= 4; k++) {
      tries.push([0, r - over + k * step, true]); // further down, on a string
      tries.push([0, -r - gap - h - k * step, true]); // higher up
      tries.push([w / 2 + 10, -r - gap - h - k * step + step / 2, true]); // up and right
      tries.push([-(w / 2 + 10), -r - gap - h - k * step + step / 2, true]); // up and left
    }
    const boxOf = ([x, y]: [number, number, boolean]): Box => ({ l: p.x + x - w / 2, t: p.y + y, r: p.x + x + w / 2, b: p.y + y + h });
    // (Not the dots on this same spot: another visit to the same place (Home!, again), drawn there.)
    const others = [...dots].filter(([id, b]) => id !== s.id && Math.hypot((b.l + b.r) / 2 - p.x, (b.t + b.b) / 2 - p.y) > dot / 2).map(([, b]) => b);
    const ok = tries.find((t) => !taken.some((b) => hits(boxOf(t), b)) && !others.some((b) => hits(boxOf(t), b))) ?? tries[0];
    taken.push(boxOf(ok));
    shown.push({ name: s.name, x: p.x, y: p.y });
    out.set(s.id, { x: ok[0], y: ok[1], string: ok[2], hidden: false });
  }
  return out;
}
