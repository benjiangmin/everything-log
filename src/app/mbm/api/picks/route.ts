import { phoneClient } from "@/mbm/phoneAuth";
import { aiAtStop, LIST_AT, neverSuggest, smartGuesses, type Guess } from "@/mbm/smart";

// For the phone's Day tab: what you were most likely doing at a moment (adding a missed entry in
// untracked time). The same engine as Home's picks, asked about then instead of now: where you
// were then (your stop at that moment), the time of day, your calendar; the AI's pick when it's on.
//   POST /mbm/api/picks  Authorization: Bearer <access token>
//   { "at": "2026-11-29T15:20:00Z", "tz": "America/Chicago" }
// → { picks: [{ activity_id, name, color }], ideas?: [{ name, color }] } (up to 4 in all; ideas: new jobs)
export async function POST(req: Request) {
  const auth = await phoneClient(req);
  if (auth.error) return auth.error;
  const { client } = auth;
  const body = auth.body as { at?: string; tz?: string };
  const at = new Date(typeof body.at === "string" ? body.at : Date.now());
  if (Number.isNaN(at.getTime())) return Response.json({ error: "Bad time." }, { status: 400 });
  const tz = typeof body.tz === "string" && /^[A-Za-z_]+(\/[A-Za-z_+-]+)*$/.test(body.tz) ? body.tz : "America/Chicago";
  // With AI on and a stop then (094): what it thinks you were doing there (and maybe a new job).
  const here = await aiAtStop(client, { at, tz }).catch(() => null);
  const listed = (here?.picks ?? []).filter((p) => p.likelihood >= LIST_AT).slice(0, 4);
  if (listed.length) {
    return Response.json({
      picks: listed.filter((p) => p.activity_id).map((p) => ({ activity_id: p.activity_id, name: p.name, color: p.color })),
      ideas: listed.filter((p) => p.new).map((p) => ({ name: p.name, color: p.color })),
    });
  }
  // (Where you were then: the stop you were at.)
  const { data: stop } = await client
    .from("visits")
    .select("lat, lng")
    .lte("arrived_at", at.toISOString())
    .or(`departed_at.is.null,departed_at.gt.${at.toISOString()}`)
    .order("arrived_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const { lat = null, lng = null } = (stop as { lat: number; lng: number } | null) ?? {};
  const { data, error } = await client.rpc("suggest", { p_at: at.toISOString(), p_lat: lat, p_lng: lng, p_tz: tz, p_limit: 8 });
  if (error) return Response.json({ error: error.message }, { status: 500 });
  const never = new Set(await neverSuggest(client));
  const raw = ((data ?? []) as Guess[]).filter((g) => !never.has(g.activity_id));
  const picks = await smartGuesses(client, raw, { at, tz, lat, lng, limit: 4 }).catch(() => raw.slice(0, 4));
  return Response.json({ picks: picks.map(({ activity_id, name, color }) => ({ activity_id, name, color })) });
}
