import "server-only";
import { mbm } from "./supabase";
import { dayKeyOf, shiftDay, zonedTime } from "./time";
import { DAY_DUE_HOUR, unmetGoals, WEEK_DUE_DAY } from "./goals";
import { AVERAGE_MIN, AVERAGE_OVER } from "./jobAverage";

// Every row a query matches, up to max: the database hands out at most 1,000 at a time, so they
// come in pages of 1,000 (four pages at once). A .limit(40000) alone got just the first 1,000: a
// year's jobs, or 12 weeks of them for the averages, could come back without the newest (Dec 19).
type Page = { data: unknown[] | null; error: { message: string } | null };
async function everyRow<T>(page: (from: number, to: number) => PromiseLike<Page>, max: number): Promise<{ data: T[]; error: { message: string } | null }> {
  const out: T[] = [];
  const SIZE = 1000;
  const AT_ONCE = 4;
  for (let from = 0; from < max; from += SIZE * AT_ONCE) {
    const got = await Promise.all(
      Array.from({ length: AT_ONCE }, (_, i) => from + i * SIZE)
        .filter((a) => a < max)
        .map((a) => page(a, Math.min(a + SIZE, max) - 1)),
    );
    for (const r of got) {
      if (r.error) return { data: out, error: r.error };
      out.push(...((r.data ?? []) as T[]));
    }
    if (got.some((r) => (r.data?.length ?? 0) < SIZE)) break;
  }
  return { data: out, error: null };
}

// The Stats pages: a day, a week (Sunday to Saturday), a month or a year, and what happened in it
// (supabase/minute-by-minute/020_stats.sql does the adding up).

export type Range = "day" | "week" | "month" | "year";
export const RANGES: Range[] = ["day", "week", "month", "year"];
export const isRange = (s: unknown): s is Range => RANGES.includes(s as Range);

export type Stats = {
  from: string; // when it starts
  to: string; // up to when it counts (now, if it's still going)
  activities: { name: string; color: string; seconds: number }[];
  tracked_seconds: number;
  gaps: { start: string; end: string }[];
  apps: { app: string; seconds: number }[];
  distance_m: number;
};

export type Period = {
  range: Range;
  first: string; // first day, "YYYY-MM-DD"
  next: string; // first day after it
  title: string;
  prev: string; // a day in the period before
  after: string | null; // a day in the period after (null: that's the future)
};

const utc = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const fmt = (key: string, opts: Intl.DateTimeFormatOptions) => utc(key).toLocaleDateString("en-US", { timeZone: "UTC", ...opts });

export function periodOf(range: Range, dayKey: string, today: string): Period {
  let first: string;
  let next: string;
  let title: string;
  const [y, m] = dayKey.split("-").map(Number);
  if (range === "day") {
    first = dayKey;
    next = shiftDay(dayKey, 1);
    title = fmt(first, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  } else if (range === "week") {
    first = shiftDay(dayKey, -utc(dayKey).getUTCDay()); // back to Sunday
    next = shiftDay(first, 7);
    const last = shiftDay(first, 6);
    const sameMonth = first.slice(0, 7) === last.slice(0, 7);
    title = `${fmt(first, { month: "short", day: "numeric" })} – ${fmt(last, sameMonth ? { day: "numeric" } : { month: "short", day: "numeric" })}, ${last.slice(0, 4)}`;
  } else if (range === "month") {
    first = `${dayKey.slice(0, 7)}-01`;
    next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
    title = fmt(first, { month: "long", year: "numeric" });
  } else {
    first = `${y}-01-01`;
    next = `${y + 1}-01-01`;
    title = String(y);
  }
  const prev = range === "day" ? shiftDay(first, -1) : range === "week" ? shiftDay(first, -7) : range === "month" ? shiftDay(first, -1) : `${y - 1}-01-01`;
  return { range, first, next, title, prev, after: next <= today ? next : null };
}

export async function getStats(period: Period, tz: string): Promise<Stats> {
  const client = await mbm();
  const { data, error } = await client.rpc("period_stats", {
    p_from: zonedTime(period.first, 0, tz).toISOString(),
    p_to: zonedTime(period.next, 0, tz).toISOString(),
  });
  if (error) {
    throw new Error(/period_stats/.test(error.message) ? "Run supabase/minute-by-minute/020_stats.sql in the minute-by-minute project." : error.message);
  }
  return data as Stats;
}

// Your jobs' categories, goals and hiding (043). Empty before it's run.
export type JobMeta = {
  jobs: Record<string, { name?: string; color?: string; category: string | null; hidden: boolean; goal: number | null; per?: "day" | "week" }>; // by lower-cased name
  categories: Record<string, { name: string; color: string; goal: number | null; per?: "day" | "week" }>; // by id
};
export async function getJobMeta(): Promise<JobMeta> {
  const client = await mbm();
  const [a, c] = await Promise.all([
    client
      .from("activities")
      .select("name, color, category_id, hide_from_stats, weekly_goal_min, goal_per")
      .then((r) => (r.error ? client.from("activities").select("name, color, category_id, hide_from_stats, weekly_goal_min") : r)), // (049 not run yet)
    client
      .from("categories")
      .select("id, name, color, hide_from_stats, weekly_goal_min, goal_per")
      .then((r) => (r.error ? client.from("categories").select("id, name, color, hide_from_stats, weekly_goal_min") : r)),
  ]);
  if (a.error || c.error) return { jobs: {}, categories: {} };
  const cats = (c.data ?? []) as { id: string; name: string; color: string; hide_from_stats: boolean | null; weekly_goal_min: number | null; goal_per?: "day" | "week" }[];
  const byId = new Map(cats.map((x) => [x.id, x]));
  const jobs: JobMeta["jobs"] = {};
  for (const j of (a.data ?? []) as { name: string; color?: string; category_id: string | null; hide_from_stats: boolean | null; weekly_goal_min: number | null; goal_per?: "day" | "week" }[]) {
    const cat = j.category_id ? byId.get(j.category_id) : undefined;
    jobs[j.name.trim().toLowerCase()] = { name: j.name, color: j.color, category: cat?.id ?? null, hidden: j.hide_from_stats ?? cat?.hide_from_stats ?? false, goal: j.weekly_goal_min, per: j.goal_per ?? "week" };
  }
  return { jobs, categories: Object.fromEntries(cats.map((x) => [x.id, { name: x.name, color: x.color, goal: x.weekly_goal_min, per: x.goal_per ?? "week" }])) };
}

export const todayKey = (tz: string) => dayKeyOf(new Date(), tz);

// Your pinned activities on "Time spent", oldest first (023_pins.sql; none if it isn't run yet).
// (Pins belong to the view they were pinned on, 078: before it's run, they're on every view.)
export async function getPins(range: Range): Promise<string[] | null> {
  const client = await mbm();
  // (In the order you arranged them, 096; before it's run, oldest first.)
  let { data, error } = await client.from("stat_pins").select("name").eq("scope", range).order("position", { ascending: true, nullsFirst: false }).order("created_at");
  if (error && /position/.test(error.message)) ({ data, error } = await client.from("stat_pins").select("name").eq("scope", range).order("created_at"));
  if (error && /scope/.test(error.message)) ({ data, error } = await client.from("stat_pins").select("name").order("created_at"));
  if (error) return null; // null: can't pin yet
  return (data as { name: string }[]).map((p) => p.name);
}

// Goals running short right now: today's per-day ones from 5 PM, this week's per-week ones from
// Thursday (goals.ts). For the blue dots on Stats in the top bar and on Day / Week.
export async function goalsDue(tz: string): Promise<{ day: string[]; week: string[] }> {
  const today = todayKey(tz);
  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(now));
  const weekday = utc(today).getUTCDay();
  const dayDue = hour >= DAY_DUE_HOUR;
  const weekDue = weekday >= WEEK_DUE_DAY;
  if (!dayDue && !weekDue) return { day: [], week: [] };
  const meta = await getJobMeta();
  const any = (per: "day" | "week") => Object.values(meta.jobs).some((j) => j.goal && (j.per ?? "week") === per) || Object.values(meta.categories).some((c) => c.goal && (c.per ?? "week") === per);
  const [d, w] = await Promise.all([
    dayDue && any("day") ? getStats(periodOf("day", today, today), tz) : null,
    weekDue && any("week") ? getStats(periodOf("week", today, today), tz) : null,
  ]);
  return { day: d ? unmetGoals(d.activities, meta, "day") : [], week: w ? unmetGoals(w.activities, meta, "week") : [] };
}

// Stats → Places: each of your places you went to in the span, how often, for how long (only the
// part inside the span), and when last. With its spot and building, for the little map. And the
// stops you haven't named (3 minutes or more), put together by your phone's name for them and
// where they are (within 80 m): named false, open: the latest of them, for its ⚙.
export type PlaceStat = { id: string; name: string; named: boolean; open: string; lat: number; lng: number; outline: [number, number][] | null; visits: number; seconds: number; last: string };
export async function getPlaceStats(period: Period, tz: string): Promise<PlaceStat[]> {
  const client = await mbm();
  const from = zonedTime(period.first, 0, tz);
  const to = zonedTime(period.next, 0, tz);
  const now = new Date();
  const { data: vs, error } = await everyRow(
    (a, b) =>
      client
        .from("visits")
        .select("id, place_id, arrived_at, departed_at, lat, lng, auto_name, outline")
        .lt("arrived_at", to.toISOString())
        .or(`departed_at.is.null,departed_at.gt.${from.toISOString()}`)
        .order("arrived_at", { ascending: false })
        .order("id") // (a tie-breaker, so pages never overlap or skip)
          .range(a, b),
    8000,
  );
  if (error) throw new Error(error.message);
  type V = { id: string; place_id: string | null; arrived_at: string; departed_at: string | null; lat: number; lng: number; auto_name: string | null; outline: unknown };
  const by = new Map<string, { visits: number; seconds: number; last: string }>();
  const loose: (PlaceStat & { key: string })[] = [];
  const near = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
    const dy = (a.lat - b.lat) * 111_320;
    const dx = (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
    return Math.hypot(dx, dy) <= 80;
  };
  for (const v of (vs ?? []) as V[]) {
    const a = Math.max(+new Date(v.arrived_at), +from);
    const d = Math.min(v.departed_at ? +new Date(v.departed_at) : +now, +to);
    if (d - a <= 0) continue;
    if (v.place_id) {
      const s = by.get(v.place_id) ?? { visits: 0, seconds: 0, last: v.arrived_at };
      s.visits++;
      s.seconds += (d - a) / 1000;
      if (v.arrived_at > s.last) s.last = v.arrived_at;
      by.set(v.place_id, s);
      continue;
    }
    const whole = (v.departed_at ? +new Date(v.departed_at) : +now) - +new Date(v.arrived_at);
    if (whole < 3 * 60_000) continue;
    const key = (v.auto_name ?? "").trim().toLowerCase();
    let g = loose.find((x) => x.key === key && near(x, v));
    if (!g) {
      // (Newest first: the first one seen is the latest, and gives the group its spot.)
      g = { key, id: `stop:${v.id}`, name: v.auto_name?.trim() || "Unnamed stop", named: false, open: v.id, lat: v.lat, lng: v.lng, outline: Array.isArray(v.outline) && v.outline.length >= 3 ? (v.outline as [number, number][]) : null, visits: 0, seconds: 0, last: v.arrived_at };
      loose.push(g);
    }
    g.visits++;
    g.seconds += (d - a) / 1000;
  }
  const unnamed: PlaceStat[] = loose.map((g) => ({ id: g.id, name: g.name, named: false, open: g.open, lat: g.lat, lng: g.lng, outline: g.outline, visits: g.visits, seconds: g.seconds, last: g.last }));
  if (!by.size) return unnamed;
  const { data: ps } = await client.from("places").select("id, name, lat, lng, outline").in("id", [...by.keys()]);
  const named: PlaceStat[] = ((ps ?? []) as { id: string; name: string; lat: number; lng: number; outline: unknown }[]).map((p) => ({
    id: p.id,
    name: p.name,
    named: true,
    open: p.id,
    lat: p.lat,
    lng: p.lng,
    outline: Array.isArray(p.outline) && p.outline.length >= 3 ? (p.outline as [number, number][]) : null,
    ...by.get(p.id)!,
  }));
  return [...named, ...unnamed];
}

// ---------- Stats → Jobs ----------

// Each job in a day / week / month / year: how much (time, sessions, the usual and the longest
// session), how often (days done, the longest run of days in a row), against your average day /
// week / month / year for it, and where: the places you were at while doing it (from your stops
// during it, or the place you gave the entry), each with the time there. Jobs hidden from stats
// are left out.
//
// The average: see jobAverage.ts.
export type JobPlace = { id: string; name: string; lat: number; lng: number; seconds: number };
export type JobStat = {
  id: string;
  name: string;
  color: string;
  category: string | null; // (its category's id)
  pinned: boolean;
  seconds: number;
  sessions: number;
  longest: number; // seconds
  days: number; // days it was done on
  streak: number; // the most days in a row it was done, in the period
  average: number | null; // seconds in your average day / week / … of it (null: too few to say)
  doneIn: number; // how many days / weeks / … of the stretch before it was done in
  last: string; // when it last started
  places: JobPlace[]; // most time first
};
export type JobStats = { jobs: JobStat[]; daysSoFar: number };

export async function getJobStats(period: Period, tz: string): Promise<JobStats> {
  const client = await mbm();
  const today = dayKeyOf(new Date(), tz);
  const from = zonedTime(period.first, 0, tz);
  const to = zonedTime(period.next, 0, tz);
  // (The stretch the average is over: back from the start of this one.)
  const over = AVERAGE_OVER[period.range];
  let lookKey = period.first;
  if (over.count !== null) for (let i = 0; i < over.count; i++) lookKey = periodOf(period.range, shiftDay(lookKey, -1), today).first;
  const prevFrom = over.count === null ? new Date(0) : zonedTime(lookKey, 0, tz);
  // (Which day / week / month / year a day's in.)
  const unitOf = (dayKey: string) => (period.range === "day" ? dayKey : period.range === "year" ? dayKey.slice(0, 4) : period.range === "month" ? dayKey.slice(0, 7) : periodOf("week", dayKey, today).first);
  const now = Date.now();
  const end = Math.min(+to, now);
  const [b, a, c, p, v] = await Promise.all([
    everyRow(
      (x, y) =>
        client
          .from("blocks")
          .select("id, activity_id, started_at, ended_at, place_id")
          .not("activity_id", "is", null)
          .lt("started_at", to.toISOString())
          .or(`ended_at.is.null,ended_at.gt.${prevFrom.toISOString()}`)
          .order("started_at")
          .order("id") // (a tie-breaker, so pages never overlap or skip)
          .range(x, y),
      40000,
    ),
    client.from("activities").select("id, name, color, category_id, hide_from_stats"),
    client.from("categories").select("id, name, color, hide_from_stats"),
    client.from("profiles").select("pinned_jobs").maybeSingle(),
    everyRow(
      (x, y) =>
        client
          .from("visits")
          .select("id, place_id, arrived_at, departed_at, lat, lng, auto_name")
          .lt("arrived_at", to.toISOString())
          .or(`departed_at.is.null,departed_at.gt.${from.toISOString()}`)
          .order("arrived_at")
          .order("id") // (a tie-breaker, so pages never overlap or skip)
          .range(x, y),
      12000,
    ),
  ]);
  if (b.error) throw new Error(b.error.message);
  if (a.error) throw new Error(a.error.message);
  type B = { id: string; activity_id: string; started_at: string; ended_at: string | null; place_id: string | null };
  type A = { id: string; name: string; color: string; category_id: string | null; hide_from_stats: boolean | null };
  type C = { id: string; name: string; color: string; hide_from_stats: boolean | null };
  type V = { id: string; place_id: string | null; arrived_at: string; departed_at: string | null; lat: number; lng: number; auto_name: string | null };
  const cats = (c.data ?? []) as C[];
  const catHidden = new Map(cats.map((x) => [x.id, !!x.hide_from_stats]));
  const pinned = new Set(((p.data as { pinned_jobs?: string[] } | null)?.pinned_jobs ?? []) as string[]);
  const acts = new Map(((a.data ?? []) as A[]).filter((x) => !(x.hide_from_stats ?? (x.category_id ? catHidden.get(x.category_id) : false))).map((x) => [x.id, x]));
  const visits = ((v.data ?? []) as V[]).map((x) => ({ ...x, a: +new Date(x.arrived_at), d: x.departed_at ? +new Date(x.departed_at) : now }));

  type Acc = JobStat & { dayset: Set<string>; at: Map<string, JobPlace>; units: Map<string, number> };
  const by = new Map<string, Acc>();
  const entryPlaces = new Set<string>();
  for (const x of (b.data ?? []) as B[]) {
    const job = acts.get(x.activity_id);
    if (!job) continue;
    const s = +new Date(x.started_at);
    const e = x.ended_at ? +new Date(x.ended_at) : now;
    const acc =
      by.get(job.id) ??
      ({ id: job.id, name: job.name, color: job.color, category: job.category_id, pinned: pinned.has(job.id), seconds: 0, sessions: 0, longest: 0, days: 0, streak: 0, average: null, doneIn: 0, last: x.started_at, places: [], dayset: new Set(), at: new Map(), units: new Map() } as Acc);
    by.set(job.id, acc);
    // (Before this one, in the stretch: its time in each day, added up by day / week / …)
    const b0 = Math.max(s, +prevFrom);
    const b1 = Math.min(e, +from);
    for (let t = b0; t < b1; ) {
      const k = dayKeyOf(new Date(t), tz);
      const next = Math.min(b1, +zonedTime(shiftDay(k, 1), 0, tz));
      const u = unitOf(k);
      acc.units.set(u, (acc.units.get(u) ?? 0) + (next - t) / 1000);
      t = next;
    }
    const a0 = Math.max(s, +from);
    const a1 = Math.min(e, end);
    if (a1 - a0 <= 0) continue;
    acc.seconds += (a1 - a0) / 1000;
    acc.sessions++;
    acc.longest = Math.max(acc.longest, (a1 - a0) / 1000);
    if (x.started_at > acc.last) acc.last = x.started_at;
    // (Each day it ran into, counted as done that day.)
    for (let t = a0; t < a1; t = +zonedTime(shiftDay(dayKeyOf(new Date(t), tz), 1), 0, tz)) acc.dayset.add(dayKeyOf(new Date(t), tz));
    // Where: the stops it overlapped (each for as long as it overlapped), else the entry's place.
    let found = false;
    for (const st of visits) {
      if (st.a >= a1) break;
      const o = Math.min(a1, st.d) - Math.max(a0, st.a);
      if (o <= 0) continue;
      found = true;
      const key = st.place_id ?? `v:${st.id}`;
      const g = acc.at.get(key) ?? { id: key, name: st.auto_name?.trim() || "A stop", lat: st.lat, lng: st.lng, seconds: 0 };
      g.seconds += o / 1000;
      acc.at.set(key, g);
    }
    if (!found && x.place_id) {
      const g = acc.at.get(x.place_id) ?? { id: x.place_id, name: "", lat: NaN, lng: NaN, seconds: 0 };
      g.seconds += (a1 - a0) / 1000;
      acc.at.set(x.place_id, g);
      entryPlaces.add(x.place_id);
    }
  }
  // Your places' names and spots.
  const placeIds = new Set<string>(entryPlaces);
  for (const acc of by.values()) for (const k of acc.at.keys()) if (!k.startsWith("v:")) placeIds.add(k);
  const named = new Map<string, { name: string; lat: number; lng: number }>();
  if (placeIds.size) {
    const { data } = await client.from("places").select("id, name, lat, lng").in("id", [...placeIds]);
    for (const x of (data ?? []) as { id: string; name: string; lat: number; lng: number }[]) named.set(x.id, x);
  }
  const jobs: JobStat[] = [];
  for (const acc of by.values()) {
    if (acc.seconds <= 0) continue;
    const days = [...acc.dayset].sort();
    let streak = 0;
    let run = 0;
    for (let i = 0; i < days.length; i++) {
      run = i && shiftDay(days[i - 1], 1) === days[i] ? run + 1 : 1;
      streak = Math.max(streak, run);
    }
    // (Unnamed stops close together: one spot. Your places: their own names and spots.)
    const spots: JobPlace[] = [];
    for (const g of acc.at.values()) {
      const n = named.get(g.id);
      const spot = n ? { ...g, name: n.name, lat: n.lat, lng: n.lng } : g;
      if (!Number.isFinite(spot.lat)) continue;
      const near = !n && spots.find((s) => s.id.startsWith("v:") && Math.hypot((s.lat - spot.lat) * 111_320, (s.lng - spot.lng) * 111_320 * Math.cos((s.lat * Math.PI) / 180)) <= 80);
      if (near) near.seconds += spot.seconds;
      else spots.push({ ...spot });
    }
    // (Only the days / weeks / … it was done in, a minute or more.)
    const done = [...acc.units.values()].filter((x) => x >= 60);
    const { dayset: _d, at: _a, units: _u, ...stat } = acc;
    void _d;
    void _a;
    void _u;
    jobs.push({
      ...stat,
      days: days.length,
      streak,
      doneIn: done.length,
      average: done.length >= AVERAGE_MIN ? done.reduce((n, x) => n + x, 0) / done.length : null,
      places: spots.sort((x, y) => y.seconds - x.seconds).slice(0, 12),
    });
  }
  // (Days so far: the whole period, or up to today in the current one.)
  let daysSoFar = 0;
  for (let k = period.first; k < period.next && k <= today; k = shiftDay(k, 1)) daysSoFar++;
  return { jobs, daysSoFar };
}
