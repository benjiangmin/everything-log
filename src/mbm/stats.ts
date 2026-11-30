import "server-only";
import { mbm } from "./supabase";
import { dayKeyOf, shiftDay, zonedTime } from "./time";
import { DAY_DUE_HOUR, unmetGoals, WEEK_DUE_DAY } from "./goals";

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
  const { data: vs, error } = await client
    .from("visits")
    .select("id, place_id, arrived_at, departed_at, lat, lng, auto_name, outline")
    .lt("arrived_at", to.toISOString())
    .or(`departed_at.is.null,departed_at.gt.${from.toISOString()}`)
    .order("arrived_at", { ascending: false })
    .limit(8000);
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
