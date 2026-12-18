// Where each stop's name goes on the map: always right under its dot, the dot over its top edge
// a little (over: px). Names may overlap; one mostly covered by another (more than half of it) is
// left off until you zoom in closer. Where they crowd, the stop you spent the most time at today
// wins (weight). The same name twice close together (Home, then Home again) is shown once.
// (Dec 17: no more moving names round the dot on strings.)
//
// Worked in the map's own pixels at this zoom (Web Mercator: the world is 256 × 2^zoom px across),
// so panning doesn't change anything; only zooming does.

export type LabelIn = { id: string; lat: number; lng: number; name: string; width: number; first: boolean; weight: number }; // (weight: time spent there today, ms)
// x: the name's middle, y: its top, both from the dot's middle (px). string: always false now (kept for callers).
export type LabelOut = { x: number; y: number; string: boolean; hidden: boolean };

type Box = { l: number; t: number; r: number; b: number };

export function worldPx(lat: number, lng: number, zoom: number) {
  const size = 256 * 2 ** zoom;
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return { x: ((lng + 180) / 360) * size, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size };
}

const COVERED = 0.5; // (of a name's own area, under names already up: left off)
const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));

// dot: the stop dot's size; h: a name's height; gap: unused (kept for callers); keep: boxes
// already taken (your picture over where you are, say), in world px.
export function placeLabels(stops: LabelIn[], zoom: number, { dot, h, over = 0, keep = [] }: { dot: number; h: number; gap?: number; over?: number; keep?: Box[] }) {
  const out = new Map<string, LabelOut>();
  const taken: Box[] = [...keep];
  const shown: { name: string; x: number; y: number }[] = [];
  // The most time there first (then named places), so it's the one that shows where they crowd.
  const order = [...stops].sort((a, b) => b.weight - a.weight || Number(b.first) - Number(a.first));
  for (const s of order) {
    const p = worldPx(s.lat, s.lng, zoom);
    // (The same name, its dot within 40 px of one already named: once is enough.)
    if (shown.some((o) => o.name === s.name && Math.hypot(o.x - p.x, o.y - p.y) < 40)) {
      out.set(s.id, { x: 0, y: 0, string: false, hidden: true });
      continue;
    }
    const y = dot / 2 - over;
    const box: Box = { l: p.x - s.width / 2, t: p.y + y, r: p.x + s.width / 2, b: p.y + y + h };
    const area = s.width * h;
    const covered = taken.reduce((sum, b) => sum + overlap(box, b), 0);
    if (covered > COVERED * area) {
      out.set(s.id, { x: 0, y: 0, string: false, hidden: true });
      continue;
    }
    taken.push(box);
    shown.push({ name: s.name, x: p.x, y: p.y });
    out.set(s.id, { x: 0, y, string: false, hidden: false });
  }
  return out;
}
