// The route tests: every saved day (a fixture) drawn from scratch, the way the website draws a day
// it hasn't drawn before, all offline: the route server's, Google's and the map's answers come
// from the fixture's own saved copies (net). Then compared with the last accepted drawing (the
// baseline: how far each trip's line moved, in metres) and checked against what you said really
// happened (checks.json: "went past here", "never here").
//
//   npx tsx tests/routes/run.mts             run them all, show what changed and any failed checks
//   npx tsx tests/routes/run.mts --accept    take this run as the new baseline
//   npx tsx tests/routes/run.mts 2026-12-03  just that day
//
// The fixtures are your own days (where you went), so they're never in this repository: they're
// in a folder of their own (MBM_FIXTURES, default ../mbm-fixtures/routes). A fixture missing some
// answers lists them in _wanted.json there (fetched once from a real browser: capture.js).
import fs from "fs";
import path from "path";
import crypto from "crypto";

const DIR = process.env.MBM_FIXTURES ? path.join(process.env.MBM_FIXTURES, "routes") : path.resolve("../mbm-fixtures/routes");
const args = process.argv.slice(2);
const accept = args.includes("--accept");
const only = args.filter((a) => !a.startsWith("--"));

type Net = Record<string, { status: number; body: unknown }>;
let net: Net = {};
const extraNet: Net = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(process.env.MBM_FIXTURES ?? "", "routes", "_extra.json"), "utf8"));
  } catch {
    return {};
  }
})();
const wanted: Record<string, { url: string; method: string; body?: string }> = {};

// Asking the network: the saved answer, or (none saved) a 503, noted as wanted. The website treats
// a 503 as "the server's busy", so a missing answer shows up as a wanted one, not a wrong line.
export const netKey = (url: string, body?: string) => crypto.createHash("sha1").update(`${url}\n${body ?? ""}`).digest("hex");
(globalThis as { fetch: unknown }).fetch = async (input: string | URL, init?: { method?: string; body?: string }) => {
  const url = String(input);
  const body = typeof init?.body === "string" ? init.body : undefined;
  const k = netKey(url, body);
  const a = net[k];
  // (Not the Overpass mirrors: what they said is kept as answers (between), and a question they
  // didn't answer then wasn't answered on the day either: the same "don't know" now.)
  // (The map's own data for an area, not saved: made up from every bit of the map the saved days
  // hold, as the map server would answer it: osm below.)
  if (!a && /api\/0\.6\/map\.json/.test(url)) {
    const made = osmIn(url);
    if (made) return { ok: true, status: 200, json: async () => made, text: async () => JSON.stringify(made) };
  }
  if (!a && !/overpass|interpreter/.test(url)) wanted[k] = { url, method: init?.method ?? "GET", ...(body ? { body } : {}) };
  const status = a?.status ?? 503;
  return { ok: status >= 200 && status < 300, status, json: async () => a?.body ?? {}, text: async () => JSON.stringify(a?.body ?? {}) };
};
// Every street and building the saved days know (from all their saved map answers), for answering
// an area's map that wasn't asked on the day (a newer way of drawing asks for different areas).
type OsmEl = { type: string; id: number; lat?: number; lon?: number; nodes?: number[]; tags?: Record<string, string>; geometry?: { lat: number; lon: number }[] };
const osmNodes = new Map<number, [number, number]>();
const osmDoors = new Map<number, { lat: number; lon: number; tags: Record<string, string> }>();
const osmWays = new Map<number, { nodes: number[]; tags: Record<string, string> }>();
{
  let fake = -1;
  for (const file of fs.readdirSync(DIR).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))) {
    const f = JSON.parse(fs.readFileSync(path.join(DIR, file), "utf8")) as { net?: Record<string, { body?: { elements?: OsmEl[] } }> };
    for (const v of Object.values(f.net ?? {})) {
      for (const e of v?.body?.elements ?? []) {
        if (e.type === "node" && e.lat != null && e.lon != null) {
          osmNodes.set(e.id, [e.lat, e.lon]);
          if (e.tags?.entrance) osmDoors.set(e.id, { lat: e.lat, lon: e.lon, tags: e.tags });
        }
        else if (e.type === "way" && e.tags && (e.tags.highway || e.tags.building)) {
          if (e.nodes?.length) osmWays.set(e.id, { nodes: e.nodes, tags: e.tags });
          else if (e.geometry?.length && !osmWays.has(e.id)) {
            const ids = e.geometry.map((g) => {
              const id = fake--;
              osmNodes.set(id, [g.lat, g.lon]);
              return id;
            });
            osmWays.set(e.id, { nodes: ids, tags: e.tags });
          }
        }
      }
    }
  }
}
function osmIn(url: string): { elements: OsmEl[] } | null {
  const m = /bbox=([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)/.exec(url);
  if (!m || !osmWays.size) return null;
  const [w, so, e, n] = m.slice(1).map(Number);
  const els: OsmEl[] = [];
  const used = new Set<number>();
  for (const [id, way] of osmWays) {
    if (!way.nodes.some((nid) => { const p = osmNodes.get(nid); return p && p[0] >= so && p[0] <= n && p[1] >= w && p[1] <= e; })) continue;
    els.push({ type: "way", id, nodes: way.nodes, tags: way.tags });
    for (const nid of way.nodes) used.add(nid);
  }
  for (const nid of used) {
    const p = osmNodes.get(nid);
    if (p) els.push({ type: "node", id: nid, lat: p[0], lon: p[1], ...(osmDoors.has(nid) ? { tags: osmDoors.get(nid)!.tags } : {}) });
  }
  for (const [id, d] of osmDoors) if (!used.has(id) && d.lat >= so && d.lat <= n && d.lon >= w && d.lon <= e) els.push({ type: "node", id, lat: d.lat, lon: d.lon, tags: d.tags });
  return { elements: els };
}

// (Each fixture starts with an empty browser: nothing kept from before.)
let store: Record<string, string> = {};
(globalThis as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => (k in store ? store[k] : null),
  setItem: (k: string, v: string) => void (store[k] = String(v)),
  removeItem: (k: string) => void delete store[k],
  key: (i: number) => Object.keys(store)[i] ?? null,
  get length() {
    return Object.keys(store).length;
  },
};
// (No waiting between asks: the website spaces them out for the route server's sake.)
const realTimeout = globalThis.setTimeout;
(globalThis as { setTimeout: unknown }).setTimeout = (f: () => void) => realTimeout(f, 0);

const { drawDayFresh } = await import("@/mbm/draw");
const { PATH_ENGINE: ENGINE } = await import("@/mbm/engine");
const { forgetBetween, seedBetween } = await import("@/mbm/buildings");

type Check = { day: string; at: string; kind: "passes" | "avoids"; spot: [number, number]; within: number; note: string };
type Fixture = {
  day: string;
  tz: string;
  capturedAt: number;
  visits: import("@/mbm/data").Visit[];
  points: import("@/mbm/data").RoutePoint[];
  blocks: { started_at: string; ended_at: string | null; source: string }[];
  cells: import("@/mbm/draw").DayInput["cells"];
  net: Net;
  between?: [string, boolean][];
  drawn?: Record<string, [number, number][][]>; // (what the browser drew when it was saved)
  engine?: string;
};
type Drawn = Record<string, { start: string; end: string; pieces: { missing: boolean; path: [number, number][] }[] }>;

async function drawDay(f: Fixture): Promise<Drawn> {
  // (Plus answers fetched afterwards for what a change asked that the day never did: _extra.json.)
  net = { ...extraNet, ...(f.net ?? {}) };
  store = {};
  forgetBetween();
  seedBetween(f.between ?? []);
  const out: Drawn = {};
  const withDoors = (f.visits as (Fixture["visits"][number] & { placeId?: string })[]).map((v) => (v.placeId && doorsOf.get(v.placeId)?.length ? { ...v, doors: doorsOf.get(v.placeId) } : v));
  for (const t of await drawDayFresh({ visits: withDoors, points: f.points, blocks: f.blocks, cells: f.cells, now: f.capturedAt }))
    out[t.key] = {
      start: new Date(t.start).toISOString(),
      end: new Date(t.end).toISOString(),
      pieces: t.pieces.map((p) => ({ missing: !!p.missing, guessed: (p.guessed ?? []).length, path: p.path.map((s) => [+s.lat.toFixed(6), +s.lng.toFixed(6)] as [number, number]) })),
    };
  return out;
}

// Metres, and how far a spot is from a line.
const m = (a: [number, number], b: [number, number]) => Math.hypot((a[0] - b[0]) * 110540, (a[1] - b[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180));
function fromLine(p: [number, number], line: [number, number][]): number {
  if (line.length === 1) return m(p, line[0]);
  let best = Infinity;
  const k = Math.cos((p[0] * Math.PI) / 180);
  for (let i = 1; i < line.length; i++) {
    const [ay, ax] = [(line[i - 1][0] - p[0]) * 110540, (line[i - 1][1] - p[1]) * 111320 * k];
    const [by, bx] = [(line[i][0] - p[0]) * 110540, (line[i][1] - p[1]) * 111320 * k];
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    const u = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0;
    best = Math.min(best, Math.hypot(ax + u * dx, ay + u * dy));
  }
  return best;
}
// How far apart two drawings of a trip are: the furthest any point of one is from the other.
const whole = (t: Drawn[string]) => t.pieces.flatMap((p) => p.path);
function apart(a: Drawn[string], b: Drawn[string]): number {
  const A = whole(a), B = whole(b);
  if (!A.length || !B.length) return A.length || B.length ? Infinity : 0;
  return Math.max(...A.map((p) => fromLine(p, B)), ...B.map((p) => fromLine(p, A)));
}
const clockOf = (iso: string, tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(iso));

const files = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((x) => /^\d{4}-\d\d-\d\d\.json$/.test(x)) : [];
if (!files.length) {
  console.log(`No fixtures in ${DIR}.`);
  process.exit(0);
}
// What you said of each route when you looked at them all (Dec 6, judged.json): good ones must
// stay as they were (within 15 m); "good" with a note of something off may change; wrong ones
// should.
type Judged = { day: string; key: string; v: "good" | "bad"; note: string; path: [number, number][] };
const judged: Record<string, Judged> = fs.existsSync(path.join(DIR, "judged.json")) ? JSON.parse(fs.readFileSync(path.join(DIR, "judged.json"), "utf8")) : {};
const judgedTotals = { kept: 0, moved: 0, wrongChanged: 0, wrongSame: 0 };
const checks: Check[] = fs.existsSync(path.join(DIR, "checks.json")) ? JSON.parse(fs.readFileSync(path.join(DIR, "checks.json"), "utf8")) : [];
fs.mkdirSync(path.join(DIR, "_baseline"), { recursive: true });
let changed = 0, failed = 0, trips = 0; // prettier-ignore
const qualityTotals: Record<string, number> = {};
// The doors you use (141): learned from every saved day's dots round your comings and goings,
// as the website does from all of yours (door_dots, doors.ts).
const { learnDoors } = await import("@/mbm/doors");
const doorsOf = (() => {
  type P = { at: string; lat: number; lng: number; acc: number | null; t: number };
  const pts: P[] = [];
  const vs = new Map<string, { placeId: string; outline: [number, number][]; arrived_at: string; departed_at: string | null }>();
  for (const file of files) {
    const j = JSON.parse(fs.readFileSync(path.join(DIR, file), "utf8")) as Fixture;
    for (const p of j.points) pts.push({ at: p.at, lat: p.lat, lng: p.lng, acc: p.accuracy_m ?? null, t: +new Date(p.at) });
    for (const v of j.visits as (Fixture["visits"][number] & { placeId?: string })[]) if (v.placeId && v.outline) vs.set(v.id, { placeId: v.placeId, outline: v.outline as [number, number][], arrived_at: v.arrived_at, departed_at: v.departed_at });
  }
  pts.sort((a, b) => a.t - b.t);
  const out = new Map<string, { lat: number; lng: number; n: number }[]>();
  const by = new Map<string, { outline: [number, number][]; ps: { kind: "in" | "out"; dots: P[] }[] }>();
  for (const v of vs.values()) {
    const e = by.get(v.placeId) ?? { outline: v.outline, ps: [] };
    const a = +new Date(v.arrived_at);
    e.ps.push({ kind: "in", dots: pts.filter((p) => p.t >= a - 6 * 60e3 && p.t <= a + 4 * 60e3 && (p.acc == null || p.acc <= 30)) });
    if (v.departed_at) {
      const d = +new Date(v.departed_at);
      e.ps.push({ kind: "out", dots: pts.filter((p) => p.t >= d - 4 * 60e3 && p.t <= d + 6 * 60e3 && (p.acc == null || p.acc <= 30)) });
    }
    by.set(v.placeId, e);
  }
  for (const [id, e] of by) out.set(id, learnDoors(e.outline, e.ps));
  return out;
})();

for (const file of files.sort()) {
  const day = file.slice(0, 10);
  if (only.length && !only.includes(day)) continue;
  const f = JSON.parse(fs.readFileSync(path.join(DIR, file), "utf8")) as Fixture;
  const wantedBefore = Object.keys(wanted).length;
  const drawn = await drawDay(f);
  // (MBM_DUMP=<dir>: each day's drawn trips written there, for looking at.)
  if (process.env.MBM_DUMP) fs.writeFileSync(path.join(process.env.MBM_DUMP, file), JSON.stringify(drawn));
  const basePath = path.join(DIR, "_baseline", file);
  const base: Drawn | null = fs.existsSync(basePath) ? JSON.parse(fs.readFileSync(basePath, "utf8")) : null;
  const lines: string[] = [];
  for (const [k, t] of Object.entries(drawn)) {
    trips++;
    const when = `${clockOf(t.start, f.tz)}–${clockOf(t.end, f.tz)}`;
    const b = base?.[k];
    if (base && !b) lines.push(`  new trip ${when}`);
    else if (b) {
      const d = apart(t, b);
      if (d > 3) {
        changed++;
        lines.push(`  ${when}: moved up to ${Number.isFinite(d) ? Math.round(d) + " m" : "all of it"}`);
      }
    }
  }
  // The same as the browser drew it, when saved with this engine (otherwise the drawing's changed since).
  if (f.drawn && f.engine === ENGINE)
    for (const [k, t] of Object.entries(drawn)) {
      const there = f.drawn[k];
      const d = there ? apart(t, { start: t.start, end: t.end, pieces: there.map((path) => ({ missing: false, path })) }) : Infinity;
      if (d > 1) lines.push(`  NOT THE SAME as the browser drew it (${clockOf(t.start, f.tz)}: ${Number.isFinite(d) ? Math.round(d) + " m" : "missing"})`);
    }
  if (base) for (const k of Object.keys(base)) if (!drawn[k]) lines.push(`  trip gone: ${clockOf(base[k].start, f.tz)}–${clockOf(base[k].end, f.tz)}`);
  // Through a building: a line shouldn't go 12 m or more through one that isn't where the trip
  // started or ended (from the map's own building outlines in the saved answers). Shown, not
  // failed: some are real (a walk through the Union), but each is worth a look.
  const blds = buildingsOf(f.net);
  if (blds.length)
    for (const [k, t] of Object.entries(drawn)) {
      const ends = f.visits.filter((v) => k.startsWith(v.id) || k.endsWith(v.id)).map((v) => v.outline).filter((o): o is [number, number][] => !!o && o.length >= 3);
      const line = whole(t);
      if (line.length < 2) continue;
      const a = line[0], z = line[line.length - 1];
      // (And whatever building the trip's own ends are in, whatever the stop's outline says.)
      for (const bl of blds) if (inPoly(bl.o, a) || inPoly(bl.o, z)) ends.push(bl.o);
      const through = new Map<string, number>();
      for (let i = 1; i < line.length; i++) {
        const p = line[i - 1], q = line[i];
        const len = metresAB(p, q);
        const n = Math.max(1, Math.round(len / 2));
        for (let j = 0; j < n; j++) {
          const x: [number, number] = [p[0] + ((q[0] - p[0]) * (j + 0.5)) / n, p[1] + ((q[1] - p[1]) * (j + 0.5)) / n];
          if (metresAB(x, a) < 20 || metresAB(x, z) < 20 || ends.some((o) => inPoly(o, x))) continue;
          // (Only well inside, 4 m+ from its walls: a sidewalk drawn hard against a wall isn't a cut through.)
          for (const b of blds) if (inPoly(b.o, x) && wallDist(b.o, x) >= 4) through.set(b.name, (through.get(b.name) ?? 0) + len / n);
        }
      }
      const bad = [...through].filter(([, m]) => m >= 12);
      if (bad.length) lines.push(`  through a building (${clockOf(t.start, f.tz)}): ${bad.map(([n, m]) => `${n} ${Math.round(m)} m`).join(", ")}`);
    }
  // How good each line looks, without anyone saying (quality below): out-and-back jogs, ends that
  // don't come in where your dots did, stretches nowhere near your dots.
  for (const [k, t] of Object.entries(drawn)) {
    const q = quality(t, f.points, f.visits.filter((v) => k.startsWith(v.id) || k.endsWith(v.id)));
    for (const [kind, n] of Object.entries(q.counts)) qualityTotals[kind] = (qualityTotals[kind] ?? 0) + n;
    if (q.notes.length) lines.push(`  look (${clockOf(t.start, f.tz)}): ${q.notes.join("; ")}`);
  }
  // What you said when you looked at them.
  for (const j of Object.values(judged)) {
    if (j.day !== day) continue;
    const t = drawn[j.key];
    if (!t) continue;
    const now = whole(t);
    const apart = Math.max(...now.map((p) => fromLine(p, j.path)), ...j.path.map((p) => fromLine(p, now)));
    const strict = j.v === "good" && !/but|not |cut|wrong|isn|missing|divot|doesn/i.test(j.note);
    if (j.v === "good") {
      if (apart <= 15) judgedTotals.kept++;
      else {
        judgedTotals.moved++;
        lines.push(`  ${strict ? "MOVED (you said good)" : "changed (you said good, with a note)"} (${clockOf(t.start, f.tz)}): ${Math.round(apart)} m from how it was${j.note ? ` — "${j.note.slice(0, 90)}"` : ""}`);
        if (strict) failed++;
      }
    } else {
      if (apart > 15) judgedTotals.wrongChanged++;
      else judgedTotals.wrongSame++;
      lines.push(`  you said wrong (${clockOf(t.start, f.tz)}): ${apart > 15 ? `changed, ${Math.round(apart)} m` : "still the same"} — "${j.note.slice(0, 90)}"`);
    }
  }
  // What you said really happened.
  for (const c of checks.filter((x) => x.day === day)) {
    const t = Object.values(drawn).find((x) => +new Date(x.start) <= +new Date(c.at) && +new Date(x.end) >= +new Date(c.at));
    const d = t ? fromLine(c.spot, whole(t)) : Infinity;
    const ok = c.kind === "passes" ? d <= c.within : d > c.within;
    if (!ok) {
      failed++;
      lines.push(`  FAILED (${clockOf(c.at, f.tz)}): ${c.note} (${c.kind === "passes" ? `${Math.round(d)} m away, wants ${c.within}` : `comes within ${Math.round(d)} m`})`);
    }
  }
  const want = Object.keys(wanted).length - wantedBefore;
  console.log(`${day}: ${Object.keys(drawn).length} trips${want ? `, ${want} answers missing` : ""}${lines.length ? "\n" + lines.join("\n") : ""}`);
  if (accept) fs.writeFileSync(basePath, JSON.stringify(drawn));
}
fs.writeFileSync(path.join(DIR, "_wanted.json"), JSON.stringify(wanted));
console.log(`\nYour look (Dec 6): ${judgedTotals.kept} good ones kept, ${judgedTotals.moved} good ones moved; of the wrong ones ${judgedTotals.wrongChanged} changed, ${judgedTotals.wrongSame} still the same`);
console.log(`To look at: ${Object.entries(qualityTotals).map(([k, n]) => `${n} ${k}`).join(", ") || "nothing"}`);
console.log(`${trips} trips: ${changed} moved, ${failed} checks failed${Object.keys(wanted).length ? `, ${Object.keys(wanted).length} answers missing (see _wanted.json)` : ""}${accept ? " (accepted as the baseline)" : ""}`);
process.exit(failed ? 1 : 0);

// (The buildings in a day's saved map answers: OpenStreetMap's own, as the website asked for them.)
function buildingsOf(net: Net): { name: string; o: [number, number][] }[] {
  const out = new Map<number, { name: string; o: [number, number][] }>();
  for (const a of Object.values(net)) {
    const body = a.body as { version?: string; elements?: { type: string; id: number; lat?: number; lon?: number; nodes?: number[]; tags?: Record<string, string> }[] };
    if (!body?.version || !Array.isArray(body.elements)) continue;
    const nodes = new Map<number, [number, number]>();
    for (const e of body.elements) if (e.type === "node" && e.lat != null && e.lon != null) nodes.set(e.id, [e.lat, e.lon]);
    for (const e of body.elements) {
      if (e.type !== "way" || !e.tags?.building || !e.nodes || ["roof", "carport", "parking"].includes(e.tags.building)) continue;
      const o = e.nodes.map((n) => nodes.get(n)).filter((x): x is [number, number] => !!x);
      if (o.length >= 3) out.set(e.id, { name: e.tags.name ?? `a building on ${e.tags["addr:street"] ?? "the map"}`, o });
    }
  }
  return [...out.values()];
}
function inPoly(o: [number, number][], p: [number, number]) {
  let c = false;
  for (let i = 0, j = o.length - 1; i < o.length; j = i++) {
    const [ya, xa] = o[i];
    const [yb, xb] = o[j];
    if (xa > p[1] !== xb > p[1] && p[0] < ((yb - ya) * (p[1] - xa)) / (xb - xa) + ya) c = !c;
  }
  return c;
}
function metresAB(a: [number, number], b: [number, number]) {
  const k = Math.cos((a[0] * Math.PI) / 180);
  return Math.hypot((a[0] - b[0]) * 110540, (a[1] - b[1]) * k * 111320);
}
function wallDist(o: [number, number][], p: [number, number]) {
  const k = Math.cos((p[0] * Math.PI) / 180);
  let best = Infinity;
  for (let i = 1; i < o.length; i++) {
    const ax = (o[i - 1][1] - p[1]) * k * 111320, ay = (o[i - 1][0] - p[0]) * 110540;
    const bx = (o[i][1] - p[1]) * k * 111320, by = (o[i][0] - p[0]) * 110540;
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    const u = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0;
    best = Math.min(best, Math.hypot(ax + u * dx, ay + u * dy));
  }
  return best;
}

// ---------- How good a line looks ----------
// Without anyone having said: the things you kept finding by eye (Dec 6).
//   jog: the line turns straight back on itself (a V into a stop, a spike past a corner) where one
//     side of the turn is short (under 40 m): a long out-and-back can be real, a short one isn't.
//   off: a stretch of your dots (3 or more in a row, each sure of itself) far from the line, further
//     than twice their own accuracy and 25 m.
//   entry: the line leaves the street for the stop somewhere none of your dots were (further than
//     their accuracy and 20 m from any of them): it should come in where you did.
function quality(t: Drawn[string], points: { at: string; lat: number; lng: number; accuracy_m?: number | null }[], stops: { lat: number; lng: number }[]) {
  const notes: string[] = [];
  const counts: Record<string, number> = {};
  const add = (k: string, note: string) => {
    counts[k] = (counts[k] ?? 0) + 1;
    notes.push(note);
  };
  const line = whole(t).filter((p, i, a) => i === 0 || metresAB(p, a[i - 1]) > 0.3);
  if (line.length < 2) return { notes, counts };
  const t0 = +new Date(t.start), t1 = +new Date(t.end);
  const dots = points.filter((d) => +new Date(d.at) >= t0 && +new Date(d.at) <= t1);
  // jog
  for (let i = 1; i + 1 < line.length; i++) {
    const a = line[i - 1], b = line[i], c = line[i + 1];
    const k = Math.cos((b[0] * Math.PI) / 180);
    const ux = (a[1] - b[1]) * k, uy = a[0] - b[0], vx = (c[1] - b[1]) * k, vy = c[0] - b[0];
    const cos = (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1);
    if (cos < Math.cos((30 * Math.PI) / 180)) continue; // (not a turn back: the two sides within 30° of each other)
    const short = Math.min(metresAB(a, b), metresAB(b, c));
    if (short >= 2 && short < 40) add("jogs", `jog ${Math.round(short)} m at ${b[0].toFixed(5)},${b[1].toFixed(5)}`);
  }
  // off
  const sure = dots.filter((d) => (d.accuracy_m ?? 99) <= 25);
  let run: typeof sure = [];
  const flush = () => {
    if (run.length >= 3) {
      const far = Math.max(...run.map((d) => fromLine([d.lat, d.lng], line)));
      add("off their dots", `${run.length} dots up to ${Math.round(far)} m off near ${run[0].lat.toFixed(5)},${run[0].lng.toFixed(5)}`);
    }
    run = [];
  };
  for (const d of sure) {
    if (fromLine([d.lat, d.lng], line) > Math.max(25, 2 * (d.accuracy_m ?? 25))) run.push(d);
    else flush();
  }
  flush();
  // entry (both ends: the point before the stop's own end of the line)
  const near = (p: [number, number]) => Math.min(Infinity, ...dots.map((d) => metresAB(p, [d.lat, d.lng]) - Math.min(30, d.accuracy_m ?? 30)));
  for (const [end, before] of [[line[0], line[1]], [line[line.length - 1], line[line.length - 2]]] as const) {
    if (!stops.some((s) => metresAB(end, [s.lat, s.lng]) < 1)) continue; // (ends at a pin: entered from before)
    if (!dots.length || metresAB(end, before) < 8) continue;
    const d = near(before);
    if (d > 20) add("entries away from the dots", `${end === line[0] ? "leaves" : "comes in"} ${Math.round(d)} m from your dots at ${before[0].toFixed(5)},${before[1].toFixed(5)}`);
  }
  return { notes, counts };
}
