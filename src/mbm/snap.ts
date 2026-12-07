import { sidewalks, type Edge } from "./sidewalks";
import { roadsOn } from "./roads";
import type { Dot } from "./legs";
import { decodePolyline, metres, type Spot } from "./trips";
import { buildingsIn, contains } from "./buildings";
import { dotWorth, worthOf } from "./dotworth";

// Snaps a stretch of GPS dots onto real walkways and roads ("map matching"), so it follows the
// paths you actually took instead of cutting straight across fields. Only stretches the phone
// actually recorded are snapped (gaps it missed stay dashed: never a made-up solid line), and a
// trip is snapped leg by leg (walk, bike, ride: see legs.ts), each the way that kind of travel
// goes, and your dots win where they disagree with the map. Uses Valhalla on the
// OpenStreetMap community's public server (free, no account; it knows campus footpaths).
// The server's answers are kept in this browser, so each stretch is only sent once.
const SERVER = "https://valhalla1.openstreetmap.de/trace_route";
// (Walks: the same match, with what each bit of it is (a street, a footway…) and the street's lanes,
// so the line can go on the sidewalk on your side: sidewalks.ts.)
const ATTRS = "https://valhalla1.openstreetmap.de/trace_attributes";
const MAX_POINTS = 300;

// How each kind of leg is matched (legs.ts): walks prefer footpaths and walkways over the
// street, bikes go by bike, rides go by bus (bus lanes allowed: it's also fine for a car).
const COSTING: Record<"walk" | "bike" | "ride", { costing: string; costing_options?: object }> = {
  walk: { costing: "pedestrian", costing_options: { pedestrian: { walkway_factor: 0.6, sidewalk_factor: 0.9, alley_factor: 2, driveway_factor: 5 } } },
  bike: { costing: "bicycle", costing_options: { bicycle: { bicycle_type: "hybrid", use_roads: 0.4 } } },
  ride: { costing: "bus" },
};

// Snaps one leg's dots onto the paths or roads it most likely followed. The map's paths are the
// starting point (GPS dots are never exactly where you were: near buildings they drift 20-50 m);
// your dots only win where they clearly show a shortcut the map doesn't know. null: draw the
// dots (the server couldn't match it, or the match is plainly some other route).
// (unreached: told when the server couldn't be asked just now, busy or offline, so the caller
// can draw the dots for now without keeping them as the answer, and ask again later.)
// (ends: the stops this leg starts at and goes to, if it's the first / last of the trip: the
// sidewalk side weighs them, sidewalks.ts.)
export type Ends = { from?: Spot; to?: Spot };
export async function snapLeg(dots: Dot[], mode: "walk" | "bike" | "ride", unreached?: () => void, ends?: Ends): Promise<Spot[] | null> {
  // (Simpler routes: the whole line is put on the streets' middles afterwards, draw.ts / roads.ts.)
  return snapLegOnce(dots, mode, unreached, ends);
}
// One leg's dots matched onto the map's streets and paths, plainly: the line the route server
// says you most likely took, nothing of your dots blended in (the new routes' fallback when none
// of Google's routes fits, groutes.ts). null: it couldn't be matched, or asked just now.
export async function matchOnMap(dots: Dot[], mode: "walk" | "bike" | "ride"): Promise<Spot[] | null> {
  const raw = stillAsOne(dots.filter((s, i) => i === 0 || s.lat !== dots[i - 1].lat || s.lng !== dots[i - 1].lng));
  if (raw.length < 3) return null;
  const step = Math.ceil(raw.length / MAX_POINTS);
  const shape = raw.filter((_, i) => i % step === 0 || i === raw.length - 1);
  const m = await matchOnce(shape, mode, false, true);
  return m && m !== "later" ? m : null;
}

async function snapLegOnce(dots: Dot[], mode: "walk" | "bike" | "ride", unreached?: () => void, ends?: Ends): Promise<Spot[] | null> {
  const raw = stillAsOne(dots.filter((s, i) => i === 0 || s.lat !== dots[i - 1].lat || s.lng !== dots[i - 1].lng));
  if (raw.length < 3) return null; // (two dots: a straight line is as good as anything)
  let length = 0;
  for (let i = 1; i < raw.length; i++) length += metres(raw[i - 1], raw[i]);
  if (length < 80) return null;
  const step = Math.ceil(raw.length / MAX_POINTS);
  const shape = raw.filter((_, i) => i % step === 0 || i === raw.length - 1);
  const matched = await matchOnce(shape, mode, false, false, ends);
  if (matched === "later") {
    unreached?.();
    return null;
  }
  if (!matched) return null;
  // Your dots went out of the way and back where the match cuts straight through (Dec 1: over to
  // the crosswalk and back, the match crossing 30 m sooner). Asked again, holding the dots
  // closer to where the phone put them; if that one follows them, it's the one. Otherwise the
  // match, with your dots for that bit.
  const first = detours(raw, matched);
  const off = await notIndoors(raw, first);
  // (What was decided, for checking from the browser's console: window.__mbmSnap.)
  const note = (used: string) => {
    try {
      const w = window as unknown as { __mbmSnap?: Record<string, unknown> };
      (w.__mbmSnap ??= {})[new Date(raw[0].t).toISOString()] = { mode, dots: raw.length, detours: first.flatMap((b, i) => (b ? [i] : [])), afterIndoors: off.flatMap((b, i) => (b ? [i] : [])), used, ends: !!ends?.to };
    } catch {}
  };
  if (off.some(Boolean)) {
    const strict = await matchOnce(shape, mode, true, false, ends);
    if (strict && strict !== "later") {
      const fits = judge(raw, strict, length);
      if (fits && !detours(raw, strict).some(Boolean)) {
        note("strict");
        return fits;
      }
    }
    note("match + your dots for the detour");
    return judge(raw, matched, length, off);
  }
  note("match");
  return judge(raw, matched, length);
}

// A stretch of your dots off the match is only your own way if it isn't mostly inside buildings:
// in the middle of a walk, that's the phone's GPS drifting, and the match (on the street) is
// where you were. (Dec 3: three dots 25 m into the block by East Campus Mall, and the line
// followed them through a parking lot.)
async function notIndoors(raw: Dot[], off: boolean[]): Promise<boolean[]> {
  if (!off.some(Boolean)) return off;
  const out = [...off];
  for (let i = 0; i < raw.length; i++) {
    if (!out[i]) continue;
    let j = i;
    while (j + 1 < raw.length && out[j + 1]) j++;
    const run = raw.slice(i, j + 1);
    const lats = run.map((d) => d.lat), lngs = run.map((d) => d.lng);
    const blds = await buildingsIn(Math.min(...lats), Math.min(...lngs), Math.max(...lats), Math.max(...lngs)).catch(() => []);
    const inside = run.filter((d) => blds.some((o) => contains(o, d.lat, d.lng))).length;
    if (inside * 2 >= run.length) for (let k = i; k <= j; k++) out[k] = false;
    i = j;
  }
  return out;
}

// Where the server's match comes in two pieces (it lost the thread for a moment and picked it up
// again), the first piece's last little stub and the second's first are often off to one side, a
// jog in the line (Dec 3, up East Campus Mall). A stub of 8 m or less right at such a seam is taken
// back to the point before it, so the two pieces meet in a straight line.
function seamless(line: Spot[], edges: Edge[]): Spot[] {
  if (line.length < 4 || !edges.length) return line;
  const inEdge = (i: number) => edges.some((e) => (e.begin_shape_index ?? -1) <= i && i < (e.end_shape_index ?? -1));
  const out = [...line];
  for (let g = 1; g + 2 < line.length; g++) {
    if (inEdge(g)) continue; // (segment g → g+1 is part of an edge: no seam)
    if (metres(line[g - 1], line[g]) <= 8) out[g] = out[g - 1];
    if (metres(line[g + 1], line[g + 2]) <= 8) out[g + 1] = out[g + 2];
  }
  return out;
}

// Standing still mid-walk (a door, a light, a chat), the phone's dots drift about, some 30 m+
// off, and the match runs a loop up some path to take them in (Dec 2: a 60 m box up a footway
// by Lake St while you stood two minutes). Dots that aren't moving (speed under 0.3 m/s, or no
// speed) for 45 s or more, all within 50 m of the middle, become one dot, where the surest of them
// put you.
export function stillAsOne(raw: Dot[]): Dot[] {
  const out: Dot[] = [];
  const still = (d: Dot) => d.speed == null || d.speed < 0.3;
  for (let i = 0; i < raw.length; i++) {
    let j = i;
    while (j + 1 < raw.length && still(raw[j + 1]) && still(raw[i])) j++;
    const run = raw.slice(i, j + 1);
    let w = 0, lat = 0, lng = 0;
    for (const d of run) { const k = 1 / Math.max(accOf(d), 5) ** 2; w += k; lat += d.lat * k; lng += d.lng * k; }
    const mid = { ...run[0], lat: lat / w, lng: lng / w, acc: Math.min(...run.map(accOf)) };
    if (run.length >= 3 && raw[j].t - raw[i].t >= 45_000 && run.every((d) => metres(d, mid) < 50)) out.push(mid);
    else {
      out.push(raw[i]);
      j = i;
    }
    i = j;
  }
  return out;
}

// Dots that go their own way where the match doesn't: a few in a row (2+) well off it (20 m+,
// one 25 m+, further than they say they could be off by, one of them sure to 15 m), along a
// smooth way (not GPS jumping about), and no shorter than the match there (going round, not a
// shortcut: blend() has those). On Dec 1 the dots went over to the crosswalk on the far side of
// Park St and crossed there; the match crossed on this side, about as far.
export function detours(raw: Dot[], matched: Spot[]): boolean[] {
  const out = raw.map(() => false);
  const at = raw.map((d) => project(d, matched));
  const W = dotWorth(raw); // (counted by ground covered: dotworth.ts)
  for (let i = 0; i < raw.length; i++) {
    if (at[i].dist < 20) continue;
    let j = i;
    while (j + 1 < raw.length && at[j + 1].dist >= 20) j++;
    const run = raw.slice(i, j + 1);
    const before = i - 1;
    const after = j + 1;
    if (worthOf(W.slice(i, j + 1)) >= 1.75 && before >= 0 && after < raw.length) {
      const far = Math.max(...at.slice(i, j + 1).map((p) => p.dist));
      const acc = [...run.map(accOf)].sort((x, y) => x - y)[Math.floor(run.length / 2)];
      let dotLen = 0;
      for (let k = before + 1; k <= after; k++) dotLen += metres(raw[k - 1], raw[k]);
      const matchLen = Math.abs(at[after].along - at[before].along);
      const fk = i + at.slice(i, j + 1).findIndex((p) => p.dist === far);
      const smooth = dotLen <= (metres(raw[before], raw[fk]) + metres(raw[fk], raw[after])) * 1.3;
      // (Walking alongside the match, the same distance over all the way: the other side of the
      // street. That's the match moved over (alongside.ts), not your wobbly dots.)
      const ds = at.slice(i, j + 1).map((p) => p.dist);
      const mean = ds.reduce((t, x) => t + x, 0) / ds.length;
      const sd = Math.sqrt(ds.reduce((t, x) => t + (x - mean) ** 2, 0) / ds.length);
      const span = Math.abs(at[j].along - at[i].along);
      const steady = worthOf(W.slice(i, j + 1)) >= 4.5 && span >= 60 && mean <= 35 && sd <= Math.max(4, 0.25 * mean);
      if (!steady && far >= 25 && far > acc * 1.2 && acc <= 25 && Math.min(...run.map(accOf)) <= 15 && smooth && dotLen >= matchLen * 0.7) for (let k = i; k <= j; k++) out[k] = true;
    }
    i = j;
  }
  return out;
}

// How far off the phone said a dot could be.
const accOf = (d: Dot) => Math.min(50, Math.max(5, d.acc ?? 15));

// Whether (and where) to use the match. Worked out fresh every time from the server's answer, so
// improving these rules never needs the server asked again.
function judge(raw: Dot[], matchedIn: Spot[], length: number, off?: boolean[]): Spot[] | null {
  const matched = squareEnds(foldBoxes(noSpurs(matchedIn, raw), raw), raw);
  let len = 0;
  for (let i = 1; i < matched.length; i++) len += metres(matched[i - 1], matched[i]);
  if (len > length * 1.6 + 150) return null; // a long detour: not your route
  // (Past either end of the match: your dots carry on where it stopped, so they're your way there,
  // not GPS beside it. Dec 4, up to Steenbock: the match turned off 25 m short and the last dots
  // north were pulled back onto its end.)
  let total = 0;
  for (let i = 1; i < matched.length; i++) total += metres(matched[i - 1], matched[i]);
  const at = raw.map((d) => project(d, matched));
  const near = raw.map((d, i) => at[i].dist <= Math.max(25, accOf(d) * 2.5));
  // (Only a real way on: the last dots past its end, going 15 m+ further than it, sure of
  // themselves.)
  let k = raw.length;
  while (k > 0 && at[k - 1].along >= total - 0.5 && at[k - 1].dist > 6) k--;
  if (k > 0 && k < raw.length) {
    const run = raw.slice(k - 1);
    const far = Math.max(...run.map((d) => metres(d, matched[matched.length - 1])));
    // (Sure of themselves: most of them within 20 m, one or two a little less sure don't undo it.
    // Dec 3, down N Mills St into the parking lot: one dot at ±25 m, and the walk there was cut.)
    const accs = run.map(accOf).sort((x, y) => x - y);
    if (far >= 15 && accs[Math.floor(accs.length / 2)] <= 20 && accs[accs.length - 1] <= 40) for (let i = k; i < raw.length; i++) near[i] = false;
  }
  if (near.filter(Boolean).length < raw.length * 0.4) return null; // mostly somewhere else
  return blend(raw, matched, near, off);
}

// The match's first (or last) bit going off from where your first (last) dot was and coming back:
// it snapped that dot to the sidewalk up the side street (Nov 25: 20 m up N Park St and back
// down to University Ave, a sharp spike at the crossing). Within its first / last 40 m, it
// starts (ends) at its point nearest that dot, when that's clearly nearer (5 m+).
export function squareEnds(path: Spot[], raw: Dot[]): Spot[] {
  if (path.length < 3 || !raw.length) return path;
  const cut = (p: Spot[], d: Spot) => {
    let best = 0, run = 0;
    for (let i = 1; i < p.length && run <= 40; i++) {
      run += metres(p[i - 1], p[i]);
      if (metres(p[i], d) < metres(p[best], d)) best = i;
    }
    if (best === 0 || metres(p[0], d) - metres(p[best], d) < 5) return p;
    // (Not when your dots are on that bit: then you went that way. Biking past Morgridge Hall's
    // door on University Ave and looping back to it, Dec 2: the little loop was cut off.)
    const cutOff = p.slice(0, best + 1);
    const walked = cutOff.length >= 2 && raw.some((x) => metres(x, p[best]) > 8 && project(x, cutOff).dist <= Math.min(12, accOf(x)));
    return walked ? p : p.slice(best);
  };
  const head = cut(path, raw[0]);
  const tail = cut([...head].reverse(), raw[raw.length - 1]).reverse();
  return tail.length >= 2 ? tail : path;
}

// Up the street and back, drawn as a box: the match can't turn round partway along a street, so
// it carries on to a corner, crosses, and comes back down the other side (Dec 2: from Target up
// State St towards Frances, then back, drawn as a rectangle). You went up and back the same way:
// one line there and back, along whichever side your dots were nearer.
export function foldBoxes(path: Spot[], raw: Dot[]): Spot[] {
  let out = path;
  for (let i = 0; i < out.length; i++) {
    for (let j = Math.min(out.length - 1, i + 400); j >= i + 3; j--) {
      if (metres(out[i], out[j]) > 15) continue;
      let m = i;
      for (let k = i; k <= j; k++) if (metres(out[i], out[k]) > metres(out[i], out[m])) m = k;
      if (metres(out[i], out[m]) < 25 || m === i || m === j) continue;
      const go = out.slice(i, m + 1);
      const back = out.slice(m, j + 1);
      if (go.length < 2 || back.length < 2) continue;
      const wide = Math.max(...back.map((q) => project(q, go).dist), ...go.map((q) => project(q, back).dist));
      if (wide > 20 || wide < 3) continue; // (not side by side; or already one line)
      const near = raw.filter((d) => project(d, out.slice(i, j + 1)).dist <= 25);
      const fit = (line: Spot[]) => (near.length ? near.reduce((t, d) => t + project(d, line).dist, 0) / near.length : 0);
      const leg = fit(back) < fit(go) ? [...back].reverse() : go;
      out = [...out.slice(0, i + 1), ...leg, ...[...leg].reverse().slice(1), ...out.slice(j)];
      i += leg.length * 2 - 1;
      break;
    }
  }
  return out;
}

// Out and back where you never went. The match can't turn round partway along a street, so where
// you did (Dec 2: west along Lake St's corner, then back), it runs on to the next corner and
// back: a 60-80 m spur up the road with none of your dots near its end. Cut back to the last
// spot your dots reach (within 20 m), and on from where the line comes back past it.
export function noSpurs(path: Spot[], raw: Dot[]): Spot[] {
  const near = (p: Spot) => raw.some((d) => metres(d, p) <= 20);
  let out = path;
  for (let i = 0; i < out.length; i++) {
    let found = false;
    for (let k = Math.min(out.length - 1, i + 400); k > i + 1 && !found; k--) {
      if (metres(out[i], out[k]) > 12) continue;
      let m = i;
      for (let j = i; j <= k; j++) if (metres(out[i], out[j]) > metres(out[i], out[m])) m = j;
      if (metres(out[i], out[m]) < 25 || near(out[m])) continue;
      let p = i;
      for (let j = i; j <= m; j++) if (near(out[j])) p = j;
      if (metres(out[p], out[m]) < 20) continue;
      let q = m;
      for (let j = m; j <= k; j++) if (metres(out[j], out[p]) < metres(out[q], out[p])) q = j;
      out = [...out.slice(0, p + 1), ...out.slice(q)];
      found = true;
    }
  }
  return out;
}

// The server's match for a shape, kept in this browser (only its raw answer: the rules above are
// applied each time). Requests go one at a time, a little apart, and are retried when the
// server is busy: the public server turns away bursts, and a turned-away request used to mean
// a day of wobbly lines.
async function matchOnce(shape: Dot[], mode: "walk" | "bike" | "ride", strict = false, plain = false, ends?: Ends): Promise<Spot[] | null | "later"> {
  tidyOldAnswers();
  const walk = mode === "walk" && !plain; // (plain: the server wouldn't do a walk's details; the plain match)
  const id = `mbm-match:${walk ? "v3" : "v1"}:${mode}${strict ? ":strict" : ""}:${hash(shape.map((s) => `${s.lat.toFixed(5)},${s.lng.toFixed(5)}`).join(";"))}`;
  try {
    const kept = localStorage.getItem(id);
    if (kept) {
      if (kept === "none") return null;
      if (kept.startsWith("{")) {
        const k = JSON.parse(kept) as { s: string; e: Edge[] };
        return roadsOn() ? seamless(decodePolyline(k.s, 6), k.e) : sidewalks(seamless(decodePolyline(k.s, 6), k.e), k.e, shape, ends);
      }
      return decodePolyline(kept, 6);
    }
  } catch {}
  const typical = [...shape.map(accOf)].sort((a, b) => a - b)[Math.floor(shape.length / 2)];
  const body = JSON.stringify({
    shape: shape.map((s) => ({ lat: s.lat, lon: s.lng, time: Math.round(s.t / 1000), radius: Math.round(accOf(s) * (strict ? 1 : 2)) })),
    ...COSTING[mode],
    shape_match: "map_snap",
    use_timestamps: true,
    ...(walk
      ? { filters: { attributes: ["edge.use", "edge.road_class", "edge.lane_count", "edge.names", "edge.begin_shape_index", "edge.end_shape_index", "shape"], action: "include" } }
      : { directions_type: "none" }),
    trace_options: { search_radius: Math.round(Math.min(60, typical * (strict ? 1.2 : 2.5))), gps_accuracy: Math.round(typical), breakage_distance: 400, turn_penalty_factor: 300 },
  });
  for (let attempt = 0; attempt < 4; attempt++) {
    let res: Response;
    try {
      res = await queued(() => fetch(walk ? ATTRS : SERVER, { method: "POST", headers: { "Content-Type": "application/json" }, body }));
    } catch {
      return "later"; // offline: next time
    }
    if (res.ok && walk) {
      const answer = (await res.json().catch(() => ({}))) as { shape?: string; edges?: Edge[] };
      const line = answer.shape ? decodePolyline(answer.shape, 6) : [];
      if (line.length < 2) return keep(id, null);
      const edges = (answer.edges ?? []).map((e) => ({ use: e.use, road_class: e.road_class, lane_count: e.lane_count, names: e.names?.slice(0, 1), begin_shape_index: e.begin_shape_index, end_shape_index: e.end_shape_index }));
      try {
        localStorage.setItem(id, JSON.stringify({ s: answer.shape, e: edges }));
      } catch {}
      return roadsOn() ? seamless(line, edges) : sidewalks(seamless(line, edges), edges, shape, ends);
    }
    if (res.ok) {
      const answer = (await res.json().catch(() => ({}))) as { trip?: { legs?: { shape?: string }[] } };
      const shapes = (answer.trip?.legs ?? []).map((l) => l.shape).filter((x): x is string => !!x);
      const matched = shapes.flatMap((x) => decodePolyline(x, 6));
      if (matched.length < 2) return keep(id, null);
      return keep(id, matched);
    }
    if (res.status === 400 && walk) return matchOnce(shape, mode, strict, true, ends); // (no details for this one: the plain match)
    if (res.status === 400) return keep(id, null); // it can't match this one: don't ask again
    if (![429, 502, 503, 504].includes(res.status)) return "later";
    await sleep(2000 * 2 ** attempt); // busy: wait and try again
  }
  return "later";
}

// Older versions kept their (already judged) answers under "mbm-snap:": cleared out once.
let tidied = false;
function tidyOldAnswers() {
  if (tidied) return;
  tidied = true;
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith("mbm-snap:") || k?.startsWith("mbm-match:v2:")) localStorage.removeItem(k);
    }
  } catch {}
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// One request at a time, at least 1.1 s apart.
let chain: Promise<unknown> = Promise.resolve();
let lastAsk = 0;
function queued<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(async () => {
    const wait = lastAsk + 1100 - Date.now();
    if (wait > 0) await sleep(wait);
    lastAsk = Date.now();
    return fn();
  });
  chain = run.catch(() => undefined);
  return run;
}

function keep(id: string, path: Spot[] | null) {
  try {
    localStorage.setItem(id, path ? encodePolyline(path, 6) : "none");
  } catch {}
  return path;
}

function hash(s: string) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36) + s.length.toString(36);
}

// Google-style polyline, to keep matches small in this browser's storage.
export function encodePolyline(path: Spot[], precision: number) {
  const f = 10 ** precision;
  let out = "";
  let plat = 0;
  let plng = 0;
  const put = (v: number) => {
    let n = v < 0 ? ~(v << 1) : v << 1;
    while (n >= 0x20) {
      out += String.fromCharCode((0x20 | (n & 0x1f)) + 63);
      n >>= 5;
    }
    out += String.fromCharCode(n + 63);
  };
  for (const p of path) {
    const lat = Math.round(p.lat * f);
    const lng = Math.round(p.lng * f);
    put(lat - plat);
    put(lng - plng);
    plat = lat;
    plng = lng;
  }
  return out;
}

// The match, except where your dots clearly show a shortcut it doesn't know (cutting across a
// lawn, where the map goes the long way round). Compared between where the dots leave the match
// and where they rejoin it. Dots drifting off and back (common near buildings) stay on the match.
function blend(raw: Dot[], matched: Spot[], near: boolean[], off?: boolean[]): Spot[] {
  const ok = near.map((n, i) => !off?.[i] && (n || (i > 0 && i < near.length - 1 && near[i - 1] && near[i + 1])));
  // (A lobe: your dots going steadily off the match and steadily back, 4+ dots over 20 s+.
  // GPS wandering zig-zags; a lobe (20 m+ out) is you, even within what the phone said it was sure of.
  // Dec 3: down into the parking lot by Mills and Dayton and back.)
  {
    const d = raw.map((q) => project(q, matched).dist);
    for (let i = 0; i < raw.length; ) {
      if (d[i] < 15) {
        i++;
        continue;
      }
      let j = i;
      while (j + 1 < raw.length && d[j + 1] >= 15) j++;
      const top = d.slice(i, j + 1).reduce((b, v, k) => (v > d[b] ? i + k : b), i);
      let steps = 0;
      for (let k = i + 1; k <= j; k++) steps += metres(raw[k - 1], raw[k]);
      let turns = 0;
      for (let k = i + 1; k <= j; k++) if ((d[k] - d[k - 1]) * (k <= top ? 1 : -1) < -3) turns++;
      if (j - i + 1 >= 4 && raw[j].t - raw[i].t >= 20_000 && d[top] >= 20 && turns <= 1 && steps <= 4 * d[top]) for (let k = i; k <= j; k++) ok[k] = false;
      i = j + 1;
    }
  }
  const W = dotWorth(raw);
  for (let i = 0; i < raw.length; i++) {
    if (ok[i]) continue;
    let j = i;
    while (j + 1 < raw.length && !ok[j + 1]) j++;
    const before = i - 1;
    const after = j + 1;
    if (before >= 0 && after < raw.length) {
      const a = project(raw[before], matched);
      const b = project(raw[after], matched);
      let dotLen = 0;
      for (let k = before + 1; k <= after; k++) dotLen += metres(raw[k - 1], raw[k]);
      const matchLen = b.along - a.along;
      // Your dots only win for a clear shortcut: a few of them (3+ dots' worth, over 25 s+), sure of
      // themselves (±15 m or better), where the map goes well round (30%+ further). Anything
      // less is the GPS wandering, and the map's path is the better guess.
      const run = raw.slice(i, j + 1);
      const sure = [...run.map(accOf)].sort((x, y) => x - y)[Math.floor(run.length / 2)] <= 15;
      const shortcut = worthOf(W.slice(i, j + 1)) >= 2.75 && run[run.length - 1].t - run[0].t >= 25_000 && sure && matchLen > dotLen * 1.3 + 25;
      // (Or a way off it and back you clearly took: several dots, over 20 s+, going off it further
      // than twice how unsure they are. Dec 3: down into the parking lot by Mills and Dayton and
      // back, left out as GPS wandering.)
      const far = Math.max(...run.map((d) => project(d, matched).dist));
      const unsure = [...run.map(accOf)].sort((x, y) => x - y)[Math.floor(run.length / 2)];
      const detour = run.length >= 3 && run[run.length - 1].t - run[0].t >= 20_000 && far >= Math.max(25, 2 * unsure);
      if (!shortcut && !detour && !off?.slice(i, j + 1).some(Boolean)) for (let k = i; k <= j; k++) ok[k] = true;
    }
    i = j;
  }
  const out: Spot[] = [];
  let i = 0;
  // (Each dot placed on the match no further back than the one before (a few metres' slack): a
  // walk out and back along the same street is out, then back, not its two ends next to each
  // other. Nov 20: 25 minutes down Henry Mall and back to Ag Hall, drawn as 10 m.)
  let passed = -Infinity;
  while (i < raw.length) {
    if (!ok[i]) {
      out.push(raw[i]);
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < raw.length && ok[j + 1]) j++;
    // The match between where this run of dots starts and ends on it.
    const a = project(raw[i], matched, passed - 5);
    let b = a;
    for (let k = i + 1; k <= j; k++) b = project(raw[k], matched, b.along - 5);
    passed = b.along;
    if (b.along >= a.along) out.push(...slice(matched, a, b));
    else for (let k = i; k <= j; k++) out.push(raw[k]); // (it runs backwards along the match: your dots)
    i = j + 1;
  }
  return out;
}

// Where a spot lands on a path: how far from it, and how far along the path.
function project(p: Spot, path: Spot[], minAlong = -Infinity) {
  const k = Math.cos((p.lat * Math.PI) / 180);
  const xy = (s: Spot) => ({ x: (s.lng - p.lng) * k * 111320, y: (s.lat - p.lat) * 110540 });
  let best = { dist: Infinity, along: 0, seg: 0, u: 0 };
  let run = 0;
  for (let i = 1; i < path.length; i++) {
    const a = xy(path[i - 1]);
    const b = xy(path[i]);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l = dx * dx + dy * dy;
    const segLen = Math.sqrt(l);
    // (Only from minAlong on: further along the path than a spot already passed.)
    if (run + segLen < minAlong) {
      run += segLen;
      continue;
    }
    const u0 = segLen && run < minAlong ? (minAlong - run) / segLen : 0;
    const u = l ? Math.max(u0, Math.min(1, -(a.x * dx + a.y * dy) / l)) : 0;
    const d = Math.hypot(a.x + u * dx, a.y + u * dy);
    if (d < best.dist) best = { dist: d, along: run + u * segLen, seg: i, u };
    run += segLen;
  }
  return best;
}

// The part of a path between two projected spots.
function slice(path: Spot[], a: ReturnType<typeof project>, b: ReturnType<typeof project>): Spot[] {
  const at = (q: ReturnType<typeof project>): Spot => {
    const p0 = path[q.seg - 1] ?? path[0];
    const p1 = path[q.seg] ?? path[0];
    return { lat: p0.lat + (p1.lat - p0.lat) * q.u, lng: p0.lng + (p1.lng - p0.lng) * q.u };
  };
  return [at(a), ...path.slice(a.seg, b.seg), at(b)];
}

// The plain match (?routes=new, Dec 7): your dots, thinned (a dot every 8 m walking, 60 m riding),
// onto the map's paths or roads, nothing else done to them. The settings tried on nine days of
// trips: no timestamps and a long break distance, so the server doesn't give up partway.
export async function matchPlain(dots: Dot[], ride: boolean): Promise<Spot[] | null | "later"> {
  const gap = ride ? 60 : 8;
  const thin: Dot[] = [];
  for (const d of dots) if (!thin.length || metres(thin[thin.length - 1], d) >= gap) thin.push(d);
  if (dots.length && thin[thin.length - 1] !== dots[dots.length - 1]) thin.push(dots[dots.length - 1]);
  if (thin.length < 2) return null;
  const step = Math.ceil(thin.length / MAX_POINTS);
  const shape = thin.filter((_, i) => i % step === 0 || i === thin.length - 1);
  const id = `mbm-plain:v1:${ride ? "r" : "w"}:${hash(shape.map((s) => `${s.lat.toFixed(5)},${s.lng.toFixed(5)}`).join(";"))}`;
  try {
    const kept = localStorage.getItem(id);
    if (kept === "none") return null;
    if (kept) return JSON.parse(kept) as Spot[];
  } catch {}
  const body = JSON.stringify({
    shape: shape.map((s) => ({ lat: s.lat, lon: s.lng })),
    costing: ride ? "auto" : "pedestrian",
    shape_match: "map_snap",
    directions_type: "none",
    trace_options: { search_radius: ride ? 60 : 40, gps_accuracy: ride ? 20 : 15, breakage_distance: 5000, turn_penalty_factor: 200 },
  });
  let res: Response;
  try {
    res = await queued(() => fetch(SERVER, { method: "POST", headers: { "Content-Type": "application/json" }, body }));
  } catch {
    return "later";
  }
  if (res.status === 429 || res.status >= 500) return "later";
  const answer = (await res.json().catch(() => ({}))) as { trip?: { legs?: { shape?: string }[] } };
  const line = (answer.trip?.legs ?? []).flatMap((l) => (l.shape ? decodePolyline(l.shape, 6) : []));
  try {
    localStorage.setItem(id, line.length >= 2 ? JSON.stringify(line.map((q) => ({ lat: +q.lat.toFixed(6), lng: +q.lng.toFixed(6) }))) : "none");
  } catch {}
  return line.length >= 2 ? line : null;
}

// The map's walking routes between two points: its best and up to three others (?routes=new's shape
// check, groutes.ts). "later": the server couldn't be asked just now.
export async function walkAlternates(a: Spot, b: Spot): Promise<Spot[][] | "later"> {
  const id = `mbm-alts:v1:${hash(`${a.lat.toFixed(5)},${a.lng.toFixed(5)};${b.lat.toFixed(5)},${b.lng.toFixed(5)}`)}`;
  try {
    const kept = localStorage.getItem(id);
    if (kept) return JSON.parse(kept) as Spot[][];
  } catch {}
  const body = JSON.stringify({ locations: [{ lat: a.lat, lon: a.lng }, { lat: b.lat, lon: b.lng }], costing: "pedestrian", alternates: 3, directions_type: "none" });
  let res: Response;
  try {
    res = await queued(() => fetch(SERVER.replace("trace_route", "route"), { method: "POST", headers: { "Content-Type": "application/json" }, body }));
  } catch {
    return "later";
  }
  if (res.status === 429 || res.status >= 500) return "later";
  const answer = (await res.json().catch(() => ({}))) as { trip?: { legs?: { shape?: string }[] }; alternates?: { trip?: { legs?: { shape?: string }[] } }[] };
  const trips = [answer.trip, ...(answer.alternates ?? []).map((x) => x.trip)].filter(Boolean);
  const out = trips.map((t) => (t!.legs ?? []).flatMap((l) => (l.shape ? decodePolyline(l.shape, 6) : []))).filter((l) => l.length >= 2);
  try {
    localStorage.setItem(id, JSON.stringify(out.map((l) => l.map((q) => ({ lat: +q.lat.toFixed(6), lng: +q.lng.toFixed(6) })))));
  } catch {}
  return out;
}
