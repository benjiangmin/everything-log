import type { NamedPlace } from "./arrival";
import "server-only";
import type { Outline } from "./buildings";
import { learnDoors, type Passage } from "./doors";
import { mbm } from "./supabase";
import { DEFAULT_TZ, dayRange } from "./time";

export type Activity = { id: string; name: string; color: string; last_used_at: string };
export type Block = {
  id: string;
  started_at: string;
  ended_at: string | null; // null = now
  activity_id: string | null;
  note: string | null;
  source: "manual" | "calendar" | "location" | "health" | "app";
  confirmed: boolean;
  place_id?: string | null; // where it happened, if you said (009_entry_places.sql)
  by_ai?: boolean; // the AI started it (094): shown with a ✦
};
// Where you went (from the iPhone app; see supabase/minute-by-minute/005_location.sql).
export type Visit = {
  id: string;
  arrived_at: string;
  departed_at: string | null;
  lat: number;
  lng: number;
  place: string | null; // the name you gave it
  auto_name: string | null; // the name your phone found (e.g. "Noland Hall")
  gps?: { lat: number; lng: number }; // where the phone put it, when it's drawn at a place's pin instead
  outline?: Outline | null; // the building it's in (its place's, 032_places_by_building.sql)
  placeId?: string; // the named place it's at
  placeNeedsOutline?: boolean; // that place's building hasn't been looked up yet
  stopNeedsOutline?: boolean; // an unnamed stop whose building hasn't been looked up yet
  arriving?: boolean; // (not saved yet: you're standing still in a named place's building, arrival.ts)
  placeOwn?: string | null; // (047) your name for its place
  placeReal?: { name: string; address: string | null; googleId?: string | null } | null; // (047) the actual place it's linked to
  placeDoor?: { lat: number; lng: number }; // (134) the door you use at its place: routes go in and out by it
  doors?: { lat: number; lng: number; n: number }[]; // (141) the doors you use there, learned from your dots: doors.ts
};
// Using your phone (018_phone_use.sql): unlocked → locked ('phone'), or one app open ('app').
export type PhoneUse = { id: string; kind: "phone" | "app"; app: string | null; started_at: string; ended_at: string | null };
export type RoutePoint = { at: string; lat: number; lng: number; accuracy_m?: number | null; speed_mps?: number | null; motion?: string | null };

export type Day = {
  dayKey: string;
  tz: string;
  start: string;
  end: string;
  blocks: Block[];
  activities: Activity[];
  running: Block[]; // what's going on right now (can be more than one)
  visits: Visit[]; // stops that day
  points: RoutePoint[]; // the route between them
  phone: PhoneUse[]; // when you used your phone, and which app
  loadedAt: number; // when the server read it (the live clock starts from here)
  finished: boolean; // the day's over (a few hours past its midnight): its routes can be saved
  locked: LockedTrip[] | null; // its saved routes (034_locked_days.sql): drawn as they are
  lockedVersion?: string | null; // (the way they were drawn: used only when it's the way the page draws now)
  named?: NamedPlace[]; // (not finished days) your places with a building, for arriving (arrival.ts)
  busStops?: BusStop[]; // (103) spots you said are bus stops: waiting there is part of the trip
  pointsLater?: boolean; // the dots aren't in here: the browser fetches them itself (useDayPoints)
  pointsLoading?: boolean; // …and they're on their way
};

// A spot you marked as a bus stop (103_bus_stops.sql).
export type BusStop = { id: string; lat: number; lng: number; name?: string | null; placed?: boolean; stood_lat?: number | null; stood_lng?: number | null };

// A route saved with a finished day (see Trip in trips.ts, without the dots).
export type LockedTrip = {
  key: string;
  start: number;
  end: number;
  fromId: string | null;
  toId: string | null;
  pace: number | null;
  pieces: { path: { lat: number; lng: number }[]; missing: boolean }[];
  waits: { at: { lat: number; lng: number }; start: number; end: number }[];
};

export const mbmTz = () => process.env.MBM_TIMEZONE || DEFAULT_TZ;

// One day (midnight to midnight): every entry touching it, your activities (most recently used
// first, for the quick picks), and what's running right now.
// (points: false — leave the dots out; the page's browser gets them straight from the database,
// so they don't pass through the website's server. Pages that don't draw dots skip them too.)
export async function getDay(dayKey: string, opts: { points?: boolean } = {}): Promise<Day> {
  const withPoints = opts.points !== false;
  const tz = mbmTz();
  const { start, end } = dayRange(dayKey, tz);
  const client = await mbm();
  // A finished day whose routes are saved stays as it was (034_locked_days.sql).
  const finished = end.getTime() < Date.now() - 3 * 3600_000;
  const lockRow = finished ? await client.from("day_locks").select("trips, version").eq("day", dayKey).maybeSingle() : null;
  const lock = lockRow?.data as { trips?: LockedTrip[]; version?: string } | null;
  // (Its routes, only when they were drawn the way routes are drawn now: else they're drawn again,
  // and saved again. Dec 6: every finished day kept its sidewalk lines after the simpler routes.
  // The day itself (its stops, Commutes) stays as it was either way. Which way that is gets picked
  // in the page (groutes.ts), so the page checks: lockedVersion.)
  const locked = lock?.trips ?? null;
  const lockedVersion = lock?.version ?? null;
  // Otherwise: rebuild the day from the dots first (stops, Commutes: see 014_rebuild_day.sql), so
  // it's right every time you look. Falls back to the older repair if 014 isn't run yet.
  // (Your jobs don't change with it: asked for while it runs, Dec 19.)
  // (Promise.resolve: a query only goes out once something waits on it; this sends it now.)
  const jobs = Promise.resolve(client.from("activities").select("id, name, color, last_used_at").order("last_used_at", { ascending: false }));
  if (!lock?.trips) {
    const rebuilt = await client.rpc("rebuild_day", { p_from: start.toISOString(), p_to: end.toISOString() });
    if (rebuilt.error) await client.rpc("repair_day", { p_from: start.toISOString(), p_to: end.toISOString() });
  }
  const [blocks, activities, running] = await Promise.all([
    client
      .from("blocks")
      .select("*")
      .lt("started_at", end.toISOString())
      .or(`ended_at.is.null,ended_at.gt.${start.toISOString()}`)
      .order("started_at"),
    jobs,
    client.from("blocks").select("*").is("ended_at", null).order("started_at"),
  ]);
  // Location: if 005_location.sql hasn't been run yet, the day just has no map data.
  const visitsOn = (cols: string) =>
    client
      .from("visits")
      .select(cols)
      .lt("arrived_at", end.toISOString())
      .or(`departed_at.is.null,departed_at.gt.${start.toISOString()}`)
      .order("arrived_at");
  // The day's route dots. The database hands out at most 1,000 rows at a time (a bus ride alone
  // can be 600), so they're fetched 1,000 at a time; before, a busy day lost its last dots.
  async function allPoints(): Promise<RoutePoint[]> {
    const out: RoutePoint[] = [];
    for (let from = 0; from < 20000; from += 1000) {
      const { data, error } = await client
        .from("points")
        .select("*")
        .gte("at", start.toISOString())
        .lt("at", end.toISOString())
        .order("at")
        .range(from, from + 999);
      if (error || !data) break;
      out.push(...(data as RoutePoint[]));
      if (data.length < 1000) break;
    }
    return out;
  }
  let realNames = true; // (047 run: places have your name and the actual place)
  const [firstVisits, pointRows, phoneRows, busRows] = await Promise.all([
    visitsOn("id, arrived_at, departed_at, lat, lng, auto_name, outline, outline_checked, places(id, name, lat, lng, outline, outline_checked, own_name, real_name, real_address, google_id)")
      .then((r) => {
        realNames = !r.error;
        return r;
      })
      .then((r) => (r.error ? visitsOn("id, arrived_at, departed_at, lat, lng, auto_name, outline, places(id, name, lat, lng, outline, outline_checked)") : r)) // (047 not run yet)
      .then((r) => (r.error ? visitsOn("id, arrived_at, departed_at, lat, lng, auto_name, places(name, lat, lng)") : r)), // (without outline: 021 not run yet)
    withPoints ? allPoints() : Promise.resolve([] as RoutePoint[]),
    client
      .from("phone_use")
      .select("id, kind, app, started_at, ended_at")
      .lt("started_at", end.toISOString())
      .or(`ended_at.is.null,ended_at.gt.${start.toISOString()}`)
      .order("started_at")
      .limit(3000),
    client
      .from("bus_stops")
      .select("*") // (whichever of its columns are there: 103, 105, 107)
      .limit(500), // (103 not run yet: none; or without its name)
  ]);
  const visitRows = firstVisits.error ? await visitsOn("id, arrived_at, departed_at, lat, lng, places(name)") : firstVisits; // 006 not run yet
  type PlaceRow = { id?: string; name: string; lat?: number; lng?: number; outline?: Outline | null; outline_checked?: boolean; own_name?: string | null; real_name?: string | null; real_address?: string | null; google_id?: string | null };
  type VisitRow = Omit<Visit, "place" | "auto_name"> & { auto_name?: string | null; places: PlaceRow | PlaceRow[] | null };
  const visits: Visit[] = visitRows.error
    ? []
    : (visitRows.data as unknown as VisitRow[]).map(({ places, ...v }) => {
        // A stop at one of your named places is drawn at the place's pin (so home is one node,
        // not a few close together wherever the phone happened to put each stop).
        const place = Array.isArray(places) ? places[0] : places;
        const pin = place && typeof place.lat === "number" && typeof place.lng === "number" ? { lat: place.lat, lng: place.lng } : {};
        const gps = "lat" in pin ? { gps: { lat: v.lat, lng: v.lng } } : {};
        // Its building: the place's (032_places_by_building.sql), or the stop's own.
        const where = place?.id
          ? { placeId: place.id, placeNeedsOutline: place.outline_checked === false }
          : { stopNeedsOutline: (v as { outline_checked?: boolean }).outline_checked === false && !v.outline }; // (an unnamed stop's own building)
        delete (v as { outline_checked?: boolean }).outline_checked;
        // (A stop at none of your places: nothing linked yet, so its box offers your places and a
        // search, not just a name. Before, it only had the name box.)
        const names =
          place && "real_name" in place
            ? { placeOwn: place.own_name ?? null, placeReal: place.real_name ? { name: place.real_name, address: place.real_address ?? null, googleId: place.google_id ?? null } : null }
            : !place && realNames
              ? { placeOwn: null, placeReal: null }
              : {};
        return { ...v, ...pin, ...gps, ...where, ...names, outline: place?.outline ?? v.outline ?? null, auto_name: v.auto_name ?? null, place: place?.name ?? null };
      });
  // (134) The doors you use, for the places here. (Not run yet: none.)
  const placeIds = [...new Set(visits.map((v) => v.placeId).filter((x): x is string => !!x))];
  if (placeIds.length) {
    const doorRows = await client.from("places").select("id, door_lat, door_lng").in("id", placeIds).not("door_lat", "is", null);
    if (!doorRows.error)
      for (const r of (doorRows.data ?? []) as { id: string; door_lat: number; door_lng: number }[])
        for (const v of visits) if (v.placeId === r.id) v.placeDoor = { lat: r.door_lat, lng: r.door_lng };
    // (141) The doors you use, learned from your dots round your past comings and goings there.
    const dd = await client.rpc("door_dots", { p_places: placeIds });
    if (!dd.error) {
      const rows = (dd.data ?? []) as { place_id: string; visit_id: string; kind: "in" | "out"; at: string; lat: number; lng: number; acc: number | null }[];
      const byPlace = new Map<string, Map<string, Passage>>();
      for (const r of rows) {
        const m = byPlace.get(r.place_id) ?? new Map<string, Passage>();
        const k = `${r.visit_id}:${r.kind}`;
        const p = m.get(k) ?? { kind: r.kind, dots: [] };
        p.dots.push({ at: r.at, lat: r.lat, lng: r.lng, acc: r.acc });
        m.set(k, p);
        byPlace.set(r.place_id, m);
      }
      for (const [id, m] of byPlace) {
        const o = visits.find((v) => v.placeId === id)?.outline;
        if (!o) continue;
        const doors = learnDoors(o, [...m.values()].map((p) => ({ ...p, dots: p.dots.sort((a, b) => a.at.localeCompare(b.at)) })));
        if (doors.length) for (const v of visits) if (v.placeId === id) v.doors = doors;
      }
    }
  }
  const points: RoutePoint[] = pointRows;
  const phone: PhoneUse[] = phoneRows.error ? [] : (phoneRows.data as PhoneUse[]); // (018 not run yet: none)
  // (Today: your places with a building, so getting to one shows at once: arrival.ts.)
  const namedRows = finished ? null : await client.from("places").select("id, name, lat, lng, outline").not("outline", "is", null).limit(500);
  const named = ((namedRows?.data ?? []) as NamedPlace[]).filter((p) => p.name && p.outline);

  const error = blocks.error ?? activities.error ?? running.error;
  if (error) {
    throw new Error(
      /relation .* does not exist|schema cache/i.test(error.message)
        ? "Minute by Minute's tables aren't set up yet: run supabase/minute-by-minute/001_core.sql in the minute-by-minute project."
        : `Couldn't load the day: ${error.message}`,
    );
  }
  return {
    dayKey,
    tz,
    start: start.toISOString(),
    end: end.toISOString(),
    blocks: blocks.data as Block[],
    activities: activities.data as Activity[],
    running: running.data as Block[],
    visits,
    points,
    pointsLater: !withPoints,
    phone,
    loadedAt: Date.now(),
    finished,
    locked,
    lockedVersion,
    named,
    busStops: busRows.error
      ? []
      : (busRows.data as BusStop[]).map((b) => ({ id: b.id, lat: b.lat, lng: b.lng, name: b.name ?? null, placed: b.placed, stood_lat: b.stood_lat ?? null, stood_lng: b.stood_lng ?? null })),
  };
}

// For the "What are you doing?" panel: your activities, what's running, and when your last
// finished entry ended ("since last entry").
export type NowInfo = { tz: string; activities: Activity[]; running: Block[]; lastEnd: string | null; loadedAt: number };

export async function getNowInfo(): Promise<NowInfo> {
  const client = await mbm();
  const [activities, running, last] = await Promise.all([
    client.from("activities").select("id, name, color, last_used_at").order("last_used_at", { ascending: false }),
    client.from("blocks").select("*").is("ended_at", null).order("started_at"),
    client.from("blocks").select("ended_at").not("ended_at", "is", null).order("ended_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const error = activities.error ?? running.error ?? last.error;
  if (error) throw new Error(error.message);
  return {
    tz: mbmTz(),
    activities: activities.data as Activity[],
    running: running.data as Block[],
    lastEnd: (last.data as { ended_at: string } | null)?.ended_at ?? null,
    loadedAt: Date.now(),
  };
}

