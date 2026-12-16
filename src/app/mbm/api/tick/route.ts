import { phoneClient } from "@/mbm/phoneAuth";
import { syncCalendar } from "@/mbm/google";
import { endAiOverruns } from "@/mbm/smart";
import { buildingAt, type Outline } from "@/mbm/buildings";
import { stopName } from "@/mbm/stopNames";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

// For the phone, in the background (after it sends your location, at most every 10 minutes):
// brings Google Calendar up to date (itself at most every 10 minutes), then starts anything due,
// e.g. a job set to "only if it's on my calendar" when you've arrived at its place. Without it,
// plans only reached the server when you opened the website or the app.
//   POST /mbm/api/tick  Authorization: Bearer <the phone's Supabase access token>
// (Room for the building lookups after answering: see stopBuildings.)
export const maxDuration = 60;

export async function POST(req: Request) {
  const auth = await phoneClient(req);
  if (auth.error) return auth.error;
  const { client } = auth;
  const calendar = await syncCalendar(client).catch(() => ({ ok: false }));
  await endAiOverruns(client).catch(() => null); // (an AI-started entry left running far too long)
  const started = await client.rpc("start_for_you");
  // (After answering: the phone waits 20 seconds at most, and a few lookups can take that long.)
  // (Buildings first: one can make a stop one of your places, which then needs no name.)
  after(async () => {
    const t0 = Date.now();
    await stopBuildings(client).catch(() => 0);
    await stopNames(client, t0).catch(() => 0);
    await placeBuildings(client, t0).catch(() => 0);
  });
  return Response.json({ calendar: calendar.ok, started: !started.error });
}

// Unnamed stops' buildings, found here too: before, only your own Day page on the website looked
// them up (usePlaceBuildings), so someone who only uses the phone never had any (Dec 7: a new
// user's stop showed no building on her profile). The same rule as there: stops of 8 minutes or
// more, not at one of your places, not looked up yet, only a building the stop is inside. A few
// each time (the phone comes back every 10 minutes), the newest first. (How many were saved.)
async function stopBuildings(client: SupabaseClient): Promise<number> {
  const since = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const { data } = await client
    .from("visits")
    .select("id, lat, lng, arrived_at, departed_at")
    .is("place_id", null)
    .is("outline", null)
    .eq("outline_checked", false)
    .gt("arrived_at", since)
    .order("arrived_at", { ascending: false })
    .limit(20);
  const long = (data ?? []).filter((v) => (v.departed_at ? +new Date(v.departed_at) : Date.now()) - +new Date(v.arrived_at) >= 8 * 60_000).slice(0, 3);
  let saved = 0;
  for (const [i, v] of long.entries()) {
    if (i) await new Promise((r) => setTimeout(r, 1200)); // (gently: OpenStreetMap's servers are shared)
    // Where you were: the middle of the stop's still dots when there are a few (indoors, the phone's
    // own spot for a stop often lands a few metres outside the building you're in), else the
    // phone's spot.
    const mid = await stillMiddle(client, v.arrived_at, v.departed_at);
    let outline = await buildingAt(mid?.lat ?? v.lat, mid?.lng ?? v.lng, undefined, 25, true).catch(() => undefined);
    if (outline === null && mid) outline = await buildingAt(v.lat, v.lng, undefined, 25, true).catch(() => undefined);
    // Neither inside one, but a stay of 15 minutes or more right by a building (within 12 m):
    // you were in it. (Shorter, by a building, is often waiting outside it: not this.)
    const stay = (v.departed_at ? +new Date(v.departed_at) : Date.now()) - +new Date(v.arrived_at);
    if (outline === null && stay >= 15 * 60_000) outline = await buildingAt(mid?.lat ?? v.lat, mid?.lng ?? v.lng, undefined, 12, false).catch(() => undefined);
    if (outline === undefined) continue; // (couldn't reach it: next time)
    const clean = outline && outline.length >= 3 && outline.length <= 2000 ? outline.map(([a, b]) => [Math.round(a * 1e7) / 1e7, Math.round(b * 1e7) / 1e7]) : null;
    const { error } = await client.rpc("set_stop_outline", { p_visit_id: v.id, p_outline: clean });
    if (!error && clean) saved++;
  }
  return saved;
}

// The middle (median) of a stop's still, decent dots, if there are at least 3.
async function stillMiddle(client: SupabaseClient, from: string, to: string | null): Promise<{ lat: number; lng: number } | null> {
  let q = client.from("points").select("lat, lng, speed_mps, accuracy_m").eq("source", "locokit").gte("at", from).limit(2000);
  if (to) q = q.lte("at", to);
  const { data } = await q;
  const still = ((data ?? []) as { lat: number; lng: number; speed_mps: number | null; accuracy_m: number | null }[]).filter(
    (p) => (p.speed_mps ?? 0) <= 0.8 && (p.accuracy_m ?? 0) <= 65,
  );
  if (still.length < 3) return null;
  const mid = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  return { lat: mid(still.map((p) => p.lat)), lng: mid(still.map((p) => p.lng)) };
}

// Names for stops that have none: not one of your places, and the phone didn't name them (see
// stopName: a place in the building, the building, the address, then the coordinates). A few at a
// time, the newest first, within the time left. (How many were named.)
async function stopNames(client: SupabaseClient, t0: number): Promise<number> {
  const since = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const { data } = await client
    .from("visits")
    .select("id, lat, lng, outline, arrived_at, departed_at")
    .is("place_id", null)
    .is("auto_name", null)
    .gt("arrived_at", since)
    .order("arrived_at", { ascending: false })
    .limit(3);
  let named = 0;
  for (const [i, v] of ((data ?? []) as { id: string; lat: number; lng: number; outline: unknown; arrived_at: string; departed_at: string | null }[]).entries()) {
    if (Date.now() - t0 > 40_000) break; // (the time after answering runs out at 60 s)
    if (i) await new Promise((r) => setTimeout(r, 1200)); // (Nominatim: one a second at most)
    const outline = Array.isArray(v.outline) && v.outline.length >= 3 ? (v.outline as Outline) : null;
    const mid = outline ? null : await stillMiddle(client, v.arrived_at, v.departed_at);
    const name = await stopName(mid?.lat ?? v.lat, mid?.lng ?? v.lng, outline).catch(() => undefined);
    if (!name) continue; // (couldn't reach OpenStreetMap: next time)
    // (Only if it's still unnamed: the phone may have named it meanwhile.)
    const { error } = await client.from("visits").update({ auto_name: name.slice(0, 120) }).eq("id", v.id).is("auto_name", null);
    if (!error) named++;
  }
  return named;
}

// Your places' buildings, looked up again every couple of weeks (147): OpenStreetMap's buildings
// get redrawn (SAC's block was edited six times this year), and an outline was kept as it was the
// day it was first found. A couple each time (the phone comes back every 10 minutes), the oldest
// first. Not one you picked by hand. Found nothing where there was one: the old one's kept (an
// edit that took a building away is rarer than a lookup that missed it). No answer: next time.
const REFRESH = 14 * 86_400_000;
async function placeBuildings(client: SupabaseClient, t0: number): Promise<number> {
  const cutoff = new Date(Date.now() - REFRESH).toISOString();
  const { data, error } = await client
    .from("places")
    .select("id, lat, lng")
    .eq("outline_by_hand", false)
    .or(`outline_at.is.null,outline_at.lt.${cutoff}`)
    .order("outline_at", { ascending: true, nullsFirst: true })
    .limit(2);
  if (error) return 0; // (147 not run yet)
  let done = 0;
  for (const [i, p] of ((data ?? []) as { id: string; lat: number; lng: number }[]).entries()) {
    if (Date.now() - t0 > 45_000) break; // (the time after answering runs out at 60 s)
    if (i) await new Promise((r) => setTimeout(r, 1200)); // (gently: OpenStreetMap's servers are shared)
    // (As when a place's building is first found: inside it first, else the nearest within 45 m.)
    const outline = await buildingAt(p.lat, p.lng, undefined, 45).catch(() => undefined);
    if (outline === undefined) continue;
    const clean = outline && outline.length >= 3 && outline.length <= 2000 ? outline.map(([a, b]) => [Math.round(a * 1e7) / 1e7, Math.round(b * 1e7) / 1e7]) : null;
    const { error: e } = await client.rpc("refresh_place_outline", { p_place: p.id, p_outline: clean });
    if (!e) done++;
  }
  return done;
}
