import { phoneClient } from "@/mbm/phoneAuth";
import { syncCalendar } from "@/mbm/google";
import { endAiOverruns } from "@/mbm/smart";
import { buildingAt } from "@/mbm/buildings";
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
  after(() => stopBuildings(client).catch(() => 0));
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
    const outline = await buildingAt(v.lat, v.lng, undefined, 25, true).catch(() => undefined);
    if (outline === undefined) continue; // (couldn't reach it: next time)
    const clean = outline && outline.length >= 3 && outline.length <= 2000 ? outline.map(([a, b]) => [Math.round(a * 1e7) / 1e7, Math.round(b * 1e7) / 1e7]) : null;
    const { error } = await client.rpc("set_stop_outline", { p_visit_id: v.id, p_outline: clean });
    if (!error && clean) saved++;
  }
  return saved;
}
