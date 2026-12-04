import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { aiReady, ask } from "./ai";
import { dayKeyOf, dayRange } from "./time";
import { isMoving } from "./moving";
import { PALETTE } from "./colors";
import { metres } from "./trips";

export type Pick = { activity_id: string; name: string; color: string; new?: boolean }; // new: the AI's idea, made when used (094)

// AI suggestions (081_ai_suggestions.sql), for people who turned them on (Settings → Notifications).
// The database's suggest() finds likely jobs from history, time of day, where you are and your
// calendar; the AI then looks at the whole situation and keeps only the ones that make sense
// ("Grabbing Naf Naf" when you're nowhere near Naf Naf: out). A job running long (probably_over)
// is only brought up when the AI thinks it's worth saying something, in its words.
// It's asked again only when something changed (where you are, what's running, your calendar, the
// hour); otherwise its last answer is used.

export type Guess = { activity_id: string; name: string; color: string; confidence: number; why: string[] };
export type Over = { block_id: string; activity_id: string; name: string; running_min: number; usual_min: number; next?: Guess[] };
export type Nudge = Over & { message: string | null; action: "stop" | "break" | null };

type Opts = { at: Date; tz: string; lat?: number | null; lng?: number | null };
type Place = { id: string; name: string; lat: number; lng: number };
// (A joined row: Supabase gives one, or a list of one.)
type Rel<T> = T | T[] | null;
const one = <T,>(r: Rel<T>): T | null => (Array.isArray(r) ? (r[0] ?? null) : r);

// Is it on for this person (and is there a key)?
export async function aiOn(client: SupabaseClient): Promise<boolean> {
  if (!aiReady()) return false;
  const { data, error } = await client.from("profiles").select("ai_suggestions").maybeSingle();
  return !error && !!(data as { ai_suggestions?: boolean } | null)?.ai_suggestions;
}

const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const r = Math.PI / 180;
  const x = (b.lng - a.lng) * r * Math.cos(((a.lat + b.lat) / 2) * r);
  const y = (b.lat - a.lat) * r;
  return Math.round(Math.hypot(x, y) * 6371 * 10) / 10;
};
const hm = (d: Date | string, tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(d));
const weekday = (d: Date | string, tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(new Date(d));
const minuteOfDay = (d: Date | string, tz: string) => {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(d)).split(":").map(Number);
  return h * 60 + m;
};
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};
const clockOf = (m: number) => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, "0")} ${m >= 720 ? "PM" : "AM"}`;

// Everything about right now, in plain terms, for the AI.
async function situation(client: SupabaseClient, { at, tz, lat, lng }: Opts) {
  const { start } = dayRange(dayKeyOf(at, tz), tz);
  const [visit, placesRes, running, today, events] = await Promise.all([
    client.from("visits").select("lat, lng, auto_name, place_id, places(name)").is("departed_at", null).order("arrived_at", { ascending: false }).limit(1).maybeSingle(),
    client.from("places").select("id, name, lat, lng").limit(500),
    client.from("blocks").select("id, started_at, activities(name)").is("ended_at", null).lte("started_at", at.toISOString()),
    client.from("blocks").select("started_at, ended_at, activities(name)").gte("started_at", start.toISOString()).lte("started_at", at.toISOString()).order("started_at").limit(30),
    client
      .from("calendar_events")
      .select("id, title, starts_at, ends_at, location")
      .eq("all_day", false)
      .lt("starts_at", new Date(+at + 3 * 3600_000).toISOString())
      .gt("ends_at", new Date(+at - 3600_000).toISOString())
      .order("starts_at")
      .limit(12),
  ]);
  const v = visit.data as unknown as { lat: number; lng: number; auto_name: string | null; place_id: string | null; places: Rel<{ name: string }> } | null;
  const vPlace = v ? one(v.places)?.name : null;
  let spot = lat != null && lng != null ? { lat, lng } : v ? { lat: v.lat, lng: v.lng } : null;
  if (!spot) {
    const { data } = await client.from("points").select("lat, lng").lte("at", at.toISOString()).gt("at", new Date(+at - 20 * 60_000).toISOString()).order("at", { ascending: false }).limit(1).maybeSingle();
    if (data) spot = data as { lat: number; lng: number };
  }
  const places = (placesRes.data ?? []) as Place[];
  const name = (r: { activities: Rel<{ name: string }> }) => one(r.activities)?.name ?? "Something";
  return {
    spot,
    places,
    placeId: v?.place_id ?? null,
    runningIds: ((running.data ?? []) as { id: string }[]).map((r) => r.id),
    eventIds: ((events.data ?? []) as { id: string }[]).map((e) => e.id),
    facts: {
      now: `${weekday(at, tz)} ${new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric" }).format(at)}, ${hm(at, tz)}`,
      where: spot
        ? {
            at_stop: vPlace ?? v?.auto_name ?? null,
            nearest_named_places: places
              .map((p) => ({ name: p.name, km: km(spot!, p) }))
              .sort((a, b) => a.km - b.km)
              .slice(0, 6),
          }
        : "unknown",
      running: ((running.data ?? []) as unknown as { started_at: string; activities: Rel<{ name: string }> }[]).map((r) => ({
        job: name(r),
        minutes: Math.round((+at - +new Date(r.started_at)) / 60_000),
      })),
      today_so_far: ((today.data ?? []) as unknown as { started_at: string; ended_at: string | null; activities: Rel<{ name: string }> }[]).map((b) => ({
        job: name(b),
        from: hm(b.started_at, tz),
        to: b.ended_at ? hm(b.ended_at, tz) : "now",
      })),
      calendar: ((events.data ?? []) as { title: string; starts_at: string; ends_at: string; location: string | null }[]).map((e) => ({
        title: e.title,
        from: hm(e.starts_at, tz),
        to: hm(e.ends_at, tz),
        ...(e.location ? { location: e.location } : {}),
      })),
    },
  };
}

// What a job usually looks like (last 60 days), and where it happens.
async function jobFacts(client: SupabaseClient, ids: string[], places: Place[], spot: { lat: number; lng: number } | null, at: Date, tz: string) {
  if (!ids.length) return new Map<string, object>();
  const [jobs, hist] = await Promise.all([
    client.from("activities").select("id, name, places, categories(places)").in("id", ids),
    client
      .from("blocks")
      .select("activity_id, started_at, ended_at")
      .in("activity_id", ids)
      .gt("started_at", new Date(+at - 60 * 86400_000).toISOString())
      .lt("started_at", at.toISOString())
      .not("ended_at", "is", null)
      .limit(2000),
  ]);
  const byPlace = new Map(places.map((p) => [p.id, p]));
  const out = new Map<string, object>();
  for (const j of (jobs.data ?? []) as unknown as { id: string; name: string; places: string[] | null; categories: Rel<{ places: string[] | null }> }[]) {
    const own = (j.places?.length ? j.places : one(j.categories)?.places) ?? [];
    const rows = ((hist.data ?? []) as { activity_id: string; started_at: string; ended_at: string }[]).filter((b) => b.activity_id === j.id);
    const days = new Map<string, number>();
    for (const b of rows) days.set(weekday(b.started_at, tz), (days.get(weekday(b.started_at, tz)) ?? 0) + 1);
    const startM = median(rows.map((b) => minuteOfDay(b.started_at, tz)));
    const lenM = median(rows.map((b) => (+new Date(b.ended_at) - +new Date(b.started_at)) / 60_000));
    const last = rows.map((b) => b.started_at).sort().at(-1);
    out.set(j.id, {
      name: j.name,
      happens_at: own
        .map((id) => byPlace.get(id))
        .filter((p): p is Place => !!p)
        .map((p) => ({ place: p.name, km_away: spot ? km(spot, p) : null })),
      last_60_days: {
        times: rows.length,
        days: Object.fromEntries(days),
        usual_start: startM == null ? null : clockOf(Math.round(startM)),
        usual_minutes: lenM == null ? null : Math.round(lenM),
        last_done: last ? `${weekday(last, tz)} ${dayKeyOf(new Date(last), tz)}` : null,
      },
    });
  }
  return out;
}

const hash = (x: unknown) => createHash("sha1").update(JSON.stringify(x)).digest("hex").slice(0, 16);

async function readState<T>(client: SupabaseClient, kind: string): Promise<T | null> {
  const { data } = await client.from("ai_state").select("state").eq("kind", kind).maybeSingle();
  return ((data as { state?: T } | null)?.state ?? null) as T | null;
}
const writeState = (client: SupabaseClient, kind: string, state: object) => client.from("ai_state").upsert({ kind, state, at: new Date().toISOString() }).then(() => null, () => null);

const SUGGEST_RULES = `You check suggestions in a personal time tracker before they're shown. The app guessed which of the person's jobs (activities) they might be starting right now, from their history, time of day, location and calendar. Keep only the ones that clearly make sense right now, best first. A wrong suggestion is worse than none: leave out anything doubtful, and it's fine to keep none.
Check each one:
- Its name. If it names a specific place (a restaurant, a store, someone's house), they must be at or right next to that place now: compare with where they are and their named places. If it names specific people or a one-time event, keep it only if something now points to it (like a calendar event). If it's tied to a season or holiday, it has to be that time of year.
- Where they are. Compare with where the job happens (happens_at and km_away). If they're far from all of those, or clearly out of town, leave it out. A calendar event only counts if they could plausibly get there in time.
- When. The day and time should fit when they usually do it.
Answer with the ids to keep, in order.`;

// The best guesses, checked by the AI (when it's on). raw: suggest()'s list; returns at most `limit`.
export async function smartGuesses(client: SupabaseClient, raw: Guess[], opts: Opts & { limit: number }): Promise<Guess[]> {
  if (!raw.length || !(await aiOn(client))) return raw.slice(0, opts.limit);
  const s = await situation(client, opts);
  const ids = raw.map((g) => g.activity_id);
  const key = hash({
    ids: [...ids].sort(),
    here: s.placeId ?? (s.spot ? [s.spot.lat.toFixed(3), s.spot.lng.toFixed(3)] : null),
    running: s.runningIds,
    events: s.eventIds,
    hour: `${dayKeyOf(opts.at, opts.tz)} ${Math.floor(minuteOfDay(opts.at, opts.tz) / 60)}`,
  });
  const was = await readState<{ key: string; keep: string[] }>(client, "suggest");
  let keep = was?.key === key ? was.keep : null;
  if (!keep) {
    const facts = await jobFacts(client, ids, s.places, s.spot, opts.at, opts.tz);
    const out = await ask<{ keep: string[] }>(
      client,
      "suggest",
      SUGGEST_RULES + ` Keep at most ${opts.limit}.`,
      JSON.stringify({ ...s.facts, suggestions: raw.map((g) => ({ id: g.activity_id, ...(facts.get(g.activity_id) ?? { name: g.name }), why_the_app_guessed_it: g.why })) }),
      { type: "object", additionalProperties: false, required: ["keep"], properties: { keep: { type: "array", items: { type: "string" } } } },
    );
    if (!out) return raw.slice(0, opts.limit); // (the AI didn't answer: as before)
    keep = out.keep.filter((id) => ids.includes(id));
    await writeState(client, "suggest", { key, keep });
  }
  const byId = new Map(raw.map((g) => [g.activity_id, g]));
  return keep
    .map((id) => byId.get(id))
    .filter((g): g is Guess => !!g)
    .slice(0, opts.limit);
}

type OverState = { next_check: string; nudge: { message: string; action: "stop" | "break" } | null; kept_going: number };

const OVER_RULES = `A job in a personal time tracker has been running longer than it usually does. Decide whether to say something to the person right now.
Only speak up when it helps: they probably forgot to stop it (for example they've left the place where it happens, another job or calendar event has started, or it's far past anything normal), or a break would do them good after a long stretch of something tiring. Plenty of things are fine to run long: studying, work, a hangout, a movie, sleeping in. Running twice as long as usual isn't a problem by itself.
If they already said "keep going" (kept_going), be slower to speak up again.
If you speak up, write one short, friendly line in plain words (under 70 characters, no emoji), like "You've been at the gym a while. Done?", and pick action "stop" (it's probably over) or "break" (still going, but a break would help).
Either way, say how many minutes from now to look again (15 to 240).`;

// Jobs running long: which ones are worth a word, and what to say (when the AI is on; otherwise
// all of them, as before, with no words of its own).
export async function smartOver(client: SupabaseClient, all: Over[], opts: Opts): Promise<Nudge[]> {
  // (Never about a Commute: being on the way takes as long as it takes.)
  const over = all.filter((o) => !isMoving(o.name));
  if (!over.length || !(await aiOn(client))) return over.map((o) => ({ ...o, message: null, action: null }));
  // (Old ones, for jobs long since stopped.)
  await client.from("ai_state").delete().like("kind", "over:%").lt("at", new Date(Date.now() - 3 * 86400_000).toISOString()).then(() => null, () => null);
  let s: Awaited<ReturnType<typeof situation>> | null = null;
  const out: Nudge[] = [];
  for (const o of over) {
    const kind = `over:${o.block_id}`;
    let st = await readState<OverState>(client, kind);
    if (!st || +new Date(st.next_check) <= +opts.at) {
      s ??= await situation(client, opts);
      const facts = await jobFacts(client, [o.activity_id], s.places, s.spot, opts.at, opts.tz);
      const ans = await ask<{ speak_up: boolean; message: string; action: "stop" | "break"; check_again_min: number }>(
        client,
        "over",
        OVER_RULES,
        JSON.stringify({ ...s.facts, job: { ...(facts.get(o.activity_id) ?? { name: o.name }), running_minutes: o.running_min, kept_going: st?.kept_going ?? 0 } }),
        {
          type: "object",
          additionalProperties: false,
          required: ["speak_up", "message", "action", "check_again_min"],
          properties: { speak_up: { type: "boolean" }, message: { type: "string" }, action: { type: "string", enum: ["stop", "break"] }, check_again_min: { type: "integer" } },
        },
      );
      if (!ans) continue; // (no answer: say nothing this time)
      st = {
        next_check: new Date(+opts.at + Math.min(240, Math.max(15, ans.check_again_min)) * 60_000).toISOString(),
        nudge: ans.speak_up && ans.message.trim() ? { message: ans.message.trim().slice(0, 90), action: ans.action } : null,
        kept_going: st?.kept_going ?? 0,
      };
      await writeState(client, kind, st);
    }
    if (st.nudge) out.push({ ...o, message: st.nudge.message, action: st.nudge.action });
  }
  return out;
}

// "Keep going": quiet about it for a while (the AI may still speak up later, more slowly).
export async function keepGoing(client: SupabaseClient, blockId: string) {
  const kind = `over:${blockId}`;
  const st = await readState<OverState>(client, kind);
  await writeState(client, kind, { next_check: new Date(Date.now() + 90 * 60_000).toISOString(), nudge: null, kept_going: (st?.kept_going ?? 0) + 1 });
}

const USUAL_RULES = `A personal time tracker shows a few jobs (activities) the person might be starting right now, to start with one tap. From the jobs below (the app's guesses first, then their recent ones), pick the ones that could make sense to start right now, best first. Leave out:
- anything they just finished (see today_so_far) or that's running,
- anything whose name ties it to a place they aren't at or near (a restaurant, a store, someone's house),
- anything that doesn't fit the time of day or day of week, judging by its name and when they usually do it (lunch at 2 AM, a class on a weekend).
Fewer is fine. Answer with the ids, in order.`;

// "Your usual" (Home's quick picks), checked by the AI when it's on: only the ones that fit right
// now, best first. null: the AI's off (or didn't answer), so the row stays most recent first.
export async function smartUsual(client: SupabaseClient, jobs: { id: string; name: string }[], opts: Opts & { limit: number }): Promise<string[] | null> {
  if (!jobs.length || !(await aiOn(client))) return null;
  const s = await situation(client, opts);
  const ids = jobs.map((j) => j.id);
  const key = hash({
    ids,
    here: s.placeId ?? (s.spot ? [s.spot.lat.toFixed(3), s.spot.lng.toFixed(3)] : null),
    running: s.runningIds,
    today: s.facts.today_so_far.length,
    hour: `${dayKeyOf(opts.at, opts.tz)} ${Math.floor(minuteOfDay(opts.at, opts.tz) / 60)}`,
  });
  const was = await readState<{ key: string; keep: string[] }>(client, "usual");
  if (was?.key === key) return was.keep;
  const facts = await jobFacts(client, ids, s.places, s.spot, opts.at, opts.tz);
  const out = await ask<{ keep: string[] }>(
    client,
    "usual",
    USUAL_RULES + ` Pick at most ${opts.limit}.`,
    JSON.stringify({ ...s.facts, usual_jobs: jobs.map((j) => ({ id: j.id, ...(facts.get(j.id) ?? { name: j.name }) })) }),
    { type: "object", additionalProperties: false, required: ["keep"], properties: { keep: { type: "array", items: { type: "string" } } } },
  );
  if (!out) return null;
  const keep = out.keep.filter((id) => ids.includes(id)).slice(0, opts.limit);
  await writeState(client, "usual", { key, keep });
  return keep;
}

// Your pinned jobs (084), in order; [] if none (or 084 isn't run yet).
export async function pinnedJobs(client: SupabaseClient): Promise<string[]> {
  const { data, error } = await client.from("profiles").select("pinned_jobs").maybeSingle();
  return error ? [] : ((data as { pinned_jobs?: string[] } | null)?.pinned_jobs ?? []);
}

// Jobs never to suggest (085); [] if none (or 085 isn't run yet).
export async function neverSuggest(client: SupabaseClient): Promise<string[]> {
  const { data, error } = await client.from("profiles").select("never_suggest").maybeSingle();
  return error ? [] : ((data as { never_suggest?: string[] } | null)?.never_suggest ?? []);
}

// Home's "Right now?" (the phone's and the website's, the same 3): the best guesses for right now
// (suggest(): calendar, time of day, where you are), then your most recent jobs, never what's
// pinned or running or a Commute. With AI suggestions on, the AI keeps only the ones that fit right
// now, best first (fewer is fine). guesses: suggest()'s list, if you have it already.
// reuse (the website): the phone's latest answer if it's under 10 minutes old, so both show the
// same ones (the phone knows where you are; the website only knows your last stop).
export async function rightNow(client: SupabaseClient, opts: Opts & { guesses?: Guess[]; limit?: number; reuse?: boolean }): Promise<Pick[]> {
  const limit = opts.limit ?? 3;
  const was = opts.reuse ? await readState<{ at: string; ids: string[] }>(client, "right_now") : null;
  const [g, acts, running, pins, never] = await Promise.all([
    opts.guesses
      ? Promise.resolve({ data: opts.guesses })
      : client.rpc("suggest", { p_at: opts.at.toISOString(), p_lat: opts.lat ?? null, p_lng: opts.lng ?? null, p_tz: opts.tz, p_limit: 6 }),
    client.from("activities").select("id, name, color").order("last_used_at", { ascending: false, nullsFirst: false }).limit(40),
    client.from("blocks").select("activity_id").is("ended_at", null),
    pinnedJobs(client),
    neverSuggest(client),
  ]);
  const all = (acts.data ?? []) as { id: string; name: string; color: string }[];
  const byId = new Map(all.map((a) => [a.id, a]));
  const skip = new Set([...pins, ...never, ...((running.data ?? []) as { activity_id: string | null }[]).map((r) => r.activity_id ?? "")]);
  const ok = (id: string) => !skip.has(id) && byId.has(id) && !isMoving(byId.get(id)!.name);
  const picks = ((Array.isArray(g.data) ? g.data : []) as Guess[]).map((x) => x.activity_id).filter(ok);
  const recent = all.map((a) => a.id).filter(ok).slice(0, 14);
  const candidates = [...new Set([...picks, ...recent])].slice(0, 16);
  const toPick = (id: string) => ({ activity_id: id, name: byId.get(id)!.name, color: byId.get(id)!.color });
  // Somewhere for a few minutes, with AI on (094): what it thinks you're doing here, a job of yours
  // or a new one; only those (even none). (Not at a stop, or no answer: as below.)
  const here = await aiAtStop(client, { at: opts.at, tz: opts.tz }).catch(() => null);
  if (here) {
    const fits = here.picks.filter((p) => p.likelihood >= LIST_AT && (p.new || (p.activity_id && !skip.has(p.activity_id))));
    return fits.slice(0, limit).map((p) => ({ activity_id: p.activity_id ?? `new:${p.name}`, name: p.name, color: p.color, new: p.new }));
  }
  if (was && +opts.at - +new Date(was.at) < 10 * 60_000) return was.ids.filter(ok).slice(0, limit).map(toPick);
  const ai = await smartUsual(
    client,
    candidates.map((id) => ({ id, name: byId.get(id)!.name })),
    { ...opts, limit },
  ).catch(() => null);
  const ids = (ai ?? [...new Set([...picks.slice(0, 2), ...recent])]).filter(ok).slice(0, limit);
  await writeState(client, "right_now", { at: opts.at.toISOString(), ids });
  return ids.map(toPick);
}

// ---------- What you're doing where you are (094) ----------
// The AI's bigger part. Once you've been somewhere a few minutes (or for a moment earlier today:
// the Day tab), it looks at the whole picture: the place (its name says a lot: Chipotle is a
// restaurant, Target a store, St. Mary's a church), the day and time, your calendar, what you've
// done at or near this spot before, what you usually do when, every job you have, and where it
// was wrong before (ai_feedback). It rates each job that could fit (0-100 likely), and, when none
// of yours does and you allow it, comes up with one ("Shopping"). Only the likely ones are shown
// (SUGGEST_AT). In "suggest and start" mode, one it's sure of (START_AT, well ahead of the next)
// starts by itself, marked ✦, unless you've set a job to start at this place yourself (yours
// always wins) or something's already running. Once per stop; asked again only when something
// changes (what's running, the hour).

export type AiMode = "off" | "suggest" | "start";
export type AiPick = { activity_id: string | null; name: string; color: string; likelihood: number; why: string; new: boolean };
export type AiAt = { visit: string; place: string | null; picks: AiPick[]; started: { block_id: string; name: string } | null };

// How likely, out of 100, for each use: asked about in a notification; in a list to pick from
// (Home's Right now?, adding a missed one); started by itself. Below KEEP_AT it's not kept at all.
// Once the AI has answered for a stop, only what it rated shows: nothing else fills the list
// (before, Home topped it up with your recent jobs, and "Shopping" showed up at home).
export const SUGGEST_AT = 60;
export const CAL_WHY = "On your calendar then"; // (a pick from your calendar, not the AI's)
export const LIST_AT = 40;
const START_AT = 85;
const KEEP_AT = 25;

export async function aiSettings(client: SupabaseClient): Promise<{ mode: AiMode; newJobs: boolean }> {
  if (!aiReady()) return { mode: "off", newJobs: false };
  let { data, error } = await client.from("profiles").select("ai_mode, ai_new_jobs, ai_suggestions").maybeSingle();
  if (error) ({ data, error } = await client.from("profiles").select("ai_suggestions").maybeSingle()); // (before 094)
  const p = (data ?? {}) as { ai_mode?: AiMode | null; ai_new_jobs?: boolean; ai_suggestions?: boolean };
  const mode: AiMode = p.ai_mode ?? (p.ai_suggestions ? "suggest" : "off");
  return { mode, newJobs: p.ai_new_jobs ?? true };
}

const AT_STOP_RULES = `You work out what someone is doing, for their personal time tracker, from where they are and what you know about them. Think like a sharp friend who knows their habits, not a rule list.
Rate how likely each fitting job is (0-100) that they're doing it at that place at that moment.
- The place's name tells you what kind of place it is (a restaurant, a store, a church, a gym, a library, a friend's house, their home). Use what you know about it.
- Match by meaning, not words: at a restaurant, a job like "Eating" or "Lunch" fits; at a store, "Shopping"; at a church on a Sunday morning, "Church".
- A job that names a specific place only fits at that place. A job that names people ("Eating with Leo") or a one-off thing is too specific unless their history or calendar points to it here and now; then it can beat the general one.
- What they've done at or near this spot before is the strongest sign, then their usual days and times, then their calendar.
- "where_you_were_wrong" lists times you guessed wrong before: learn from them.
- Jobs for getting around (Commute, Driving) never fit someone who's stopped somewhere.
- How long they stayed says a lot: a few minutes at a gas station is filling up; an hour at a restaurant is a meal.
- When new_jobs_allowed is true, you may add one new job if it fits clearly better than any of theirs (or none of theirs fits): short (1-3 words), general, in the way they name things. Put its name in new_job and leave job_id empty. Rate it like the others. Never a new one that means the same as one they have.
- Leave out anything that doesn't fit. Fewer is fine; none is fine.
Give at most 6, most likely first, each with a short reason.
start_sure: true only when the place itself all but settles what they're doing (a restaurant: eating; a gas station for a few minutes: gas; a gym: working out) and your first pick is that. False at home, at work or school, at someone's house, or anywhere people do many different things, unless done_here_before shows nearly every visit at this time of day was that same job. When unsure, false.`;

const SCHEMA_AT_STOP = {
  type: "object",
  additionalProperties: false,
  required: ["picks", "start_sure"],
  properties: {
    start_sure: { type: "boolean" },
    picks: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["job_id", "new_job", "likelihood", "why"],
        properties: { job_id: { type: "string" }, new_job: { type: "string" }, likelihood: { type: "integer" }, why: { type: "string" } },
      },
    },
  },
};

type VisitRow = {
  id: string;
  arrived_at: string;
  departed_at: string | null;
  lat: number;
  lng: number;
  place_id: string | null;
  auto_name: string | null;
  places: Rel<{ name: string }>;
};

export async function aiAtStop(client: SupabaseClient, opts: { at: Date; tz: string; act?: boolean }): Promise<AiAt | null> {
  const { mode, newJobs } = await aiSettings(client);
  if (mode === "off") return null;
  const { at, tz } = opts;
  const { data: vd } = await client
    .from("visits")
    .select("id, arrived_at, departed_at, lat, lng, place_id, auto_name, places(name)")
    .lte("arrived_at", at.toISOString())
    .or(`departed_at.is.null,departed_at.gt.${at.toISOString()}`)
    .order("arrived_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const v = vd as unknown as VisitRow | null;
  if (!v) return null;
  const now = new Date();
  const stayed = (Math.min(+at, v.departed_at ? +new Date(v.departed_at) : +now) - +new Date(v.arrived_at)) / 60_000;
  // (just pulled up: could be a red light. 2.5, not 3: the phone asks at 3 minutes by its own
  // clock, and a few seconds either way used to mean no answer at all.)
  if (stayed < 2.5 && !v.departed_at) return null;
  const placeName = one(v.places)?.name ?? v.auto_name ?? null;

  const [acts, running, never, prefs, fb, events] = await Promise.all([
    client.from("activities").select("id, name, color, last_used_at").order("last_used_at", { ascending: false, nullsFirst: false }).limit(250),
    client.from("blocks").select("id, activity_id, started_at, source").is("ended_at", null),
    neverSuggest(client),
    client.from("activities").select("id, auto_start, places, categories(auto_start, places)"),
    client.from("ai_feedback").select("started_at, place, ai_job, your_job").order("at", { ascending: false }).limit(25),
    client
      .from("calendar_events")
      .select("title, starts_at, ends_at, location")
      .eq("all_day", false)
      .lt("starts_at", new Date(+at + 2 * 3600_000).toISOString())
      .gt("ends_at", new Date(+at - 3600_000).toISOString())
      .order("starts_at")
      .limit(8),
  ]);
  const all = ((acts.data ?? []) as { id: string; name: string; color: string }[]).filter((a) => !never.includes(a.id) && !isMoving(a.name));
  const byId = new Map(all.map((a) => [a.id, a]));
  const runningRows = (running.data ?? []) as { id: string; activity_id: string | null; started_at: string; source: string }[];

  // Yours wins: a job you've set to start at this place.
  type Pref = { id: string; auto_start: boolean | null; places: string[] | null; categories: Rel<{ auto_start: boolean | null; places: string[] | null }> };
  const manualHere =
    !!v.place_id &&
    ((prefs.data ?? []) as unknown as Pref[]).some((a) => {
      const c = one(a.categories);
      return (a.auto_start ?? c?.auto_start ?? false) && ((a.places?.length ? a.places : c?.places) ?? []).includes(v.place_id!);
    });

  // Asked already for this stop, with nothing changed since: the same answer.
  const key = hash({ ver: 4, v: v.id, run: runningRows.map((r) => r.activity_id).sort(), hour: Math.floor(minuteOfDay(at, tz) / 60), mode, newJobs, n: all.length });
  const cache = (await readState<Record<string, { key: string; picks: AiPick[]; sure?: boolean; share?: number }>>(client, "at_stop")) ?? {};
  let picks = cache[v.id]?.key === key ? cache[v.id].picks : null;
  let sure = cache[v.id]?.key === key ? !!cache[v.id].sure : false;
  let share = cache[v.id]?.key === key ? (cache[v.id].share ?? 1) : 1; // (of your visits here, how many were the top job)

  if (!picks) {
    // What you've done at or near this spot (~200 m) in the last 6 months.
    const box = 0.0018;
    const { data: near } = await client
      .from("visits")
      .select("arrived_at, departed_at, lat, lng, place_id")
      .neq("id", v.id)
      .gt("arrived_at", new Date(+at - 180 * 86400_000).toISOString())
      .gte("lat", v.lat - box)
      .lte("lat", v.lat + box)
      .gte("lng", v.lng - box * 1.4)
      .lte("lng", v.lng + box * 1.4)
      .not("departed_at", "is", null)
      .order("arrived_at", { ascending: false })
      .limit(150);
    const visits = ((near ?? []) as { arrived_at: string; departed_at: string; lat: number; lng: number; place_id: string | null }[]).filter((x) => +new Date(x.departed_at) - +new Date(x.arrived_at) >= 3 * 60_000);
    const here = new Map<string, { times: number; when: string[] }>();
    // (The same place, not just nearby: its own place, or within 40 m when it has none. Around
    // State St, 200 m takes in home, class and five restaurants: on Nov 30 Eating at Yume was
    // held back because most stops "here" weren't meals.)
    const same = (x: (typeof visits)[number]) => (v.place_id ? x.place_id === v.place_id : !x.place_id && metres(x, v) <= 40);
    const atPlace = new Map<string, number>();
    if (visits.length) {
      const from = visits.at(-1)!.arrived_at;
      const { data: bs } = await client
        .from("blocks")
        .select("activity_id, started_at, ended_at")
        .gte("ended_at", from)
        .lte("started_at", visits[0].departed_at)
        .limit(2000);
      for (const x of visits) {
        const a = +new Date(x.arrived_at);
        const d = +new Date(x.departed_at);
        const seen = new Set<string>();
        for (const b of (bs ?? []) as { activity_id: string | null; started_at: string; ended_at: string | null }[]) {
          if (!b.activity_id || seen.has(b.activity_id) || !byId.has(b.activity_id)) continue;
          const o = Math.min(d, b.ended_at ? +new Date(b.ended_at) : d) - Math.max(a, +new Date(b.started_at));
          if (o < Math.min(10 * 60_000, (d - a) / 3)) continue;
          seen.add(b.activity_id);
          if (same(x)) atPlace.set(b.activity_id, (atPlace.get(b.activity_id) ?? 0) + 1);
          const h = here.get(b.activity_id) ?? { times: 0, when: [] };
          h.times++;
          if (h.when.length < 5) h.when.push(`${weekday(x.arrived_at, tz)} ${hm(x.arrived_at, tz)}`);
          here.set(b.activity_id, h);
        }
      }
    }
    // The ones worth a closer look: done here, the database's guesses, the most recent.
    const g = await client.rpc("suggest", { p_at: at.toISOString(), p_lat: v.lat, p_lng: v.lng, p_tz: tz, p_limit: 8 });
    const guessed = ((Array.isArray(g.data) ? g.data : []) as Guess[]).map((x) => x.activity_id).filter((id) => byId.has(id));
    const focus = [...new Set([...here.keys(), ...guessed, ...all.slice(0, 12).map((a) => a.id)])].slice(0, 30);
    const { data: placesData } = await client.from("places").select("id, name, lat, lng").limit(500);
    const facts = await jobFacts(client, focus, (placesData ?? []) as Place[], { lat: v.lat, lng: v.lng }, at, tz);
    const out = await ask<{ start_sure: boolean; picks: { job_id: string; new_job: string; likelihood: number; why: string }[] }>(
      client,
      "at_stop",
      AT_STOP_RULES,
      JSON.stringify({
        when: `${weekday(at, tz)} ${new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric" }).format(at)}, ${hm(at, tz)}`,
        where: {
          place: placeName ?? "unnamed spot",
          one_of_their_named_places: !!v.place_id,
          arrived: hm(v.arrived_at, tz),
          ...(v.departed_at
            ? { left: hm(v.departed_at, tz), minutes_stayed: Math.round((+new Date(v.departed_at) - +new Date(v.arrived_at)) / 60_000) }
            : { minutes_there_so_far: Math.round(stayed) }),
        },
        running_now: runningRows.map((r) => byId.get(r.activity_id ?? "")?.name ?? "something"),
        calendar: ((events.data ?? []) as { title: string; starts_at: string; ends_at: string; location: string | null }[]).map((e) => ({
          title: e.title,
          from: hm(e.starts_at, tz),
          to: hm(e.ends_at, tz),
          ...(e.location ? { location: e.location } : {}),
        })),
        done_here_before: [...here.entries()].map(([id, h]) => ({ job: byId.get(id)!.name, times: h.times, when: h.when })),
        jobs_in_detail: focus.map((id) => ({ job_id: id, ...(facts.get(id) ?? { name: byId.get(id)?.name }) })),
        all_their_jobs: all.slice(0, 200).map((a) => ({ job_id: a.id, name: a.name })),
        where_you_were_wrong: ((fb.data ?? []) as { started_at: string; place: string | null; ai_job: string | null; your_job: string | null }[]).map((f) => ({
          at: f.place ?? "somewhere",
          when: `${weekday(f.started_at, tz)} ${hm(f.started_at, tz)}`,
          you_started: f.ai_job,
          it_was: f.your_job ?? "(they deleted it: nothing)",
        })),
        new_jobs_allowed: newJobs,
      }),
      SCHEMA_AT_STOP,
      { smart: true },
    );
    if (!out) return null;
    const lower = new Map(all.map((a) => [a.name.trim().toLowerCase(), a]));
    let n = 0;
    picks = [];
    for (const p of out.picks) {
      const likelihood = Math.max(0, Math.min(100, Math.round(p.likelihood)));
      if (likelihood < KEEP_AT) continue;
      let a = byId.get(p.job_id);
      const typed = p.new_job.trim().replace(/\s+/g, " ").slice(0, 60);
      if (!a && typed) a = lower.get(typed.toLowerCase()); // (a "new" one you already have)
      if (a) {
        if (!picks.some((x) => x.activity_id === a!.id)) picks.push({ activity_id: a.id, name: a.name, color: a.color, likelihood, why: p.why, new: false });
      } else if (typed && newJobs && !picks.some((x) => x.new)) {
        picks.push({ activity_id: null, name: typed, color: PALETTE[(all.length + n++) % PALETTE.length], likelihood, why: p.why, new: true });
      }
    }
    picks.sort((a, b) => b.likelihood - a.likelihood);
    picks = picks.slice(0, 6);
    sure = !!out.start_sure;
    // Where you've been often (3+ times at this same place): the top pick has to be what you
    // usually did there (half the visits). Somewhere new: the AI's own sureness decides.
    const visitsHere = visits.filter(same).length;
    const topHere = picks[0]?.activity_id ? (atPlace.get(picks[0].activity_id) ?? 0) : 0;
    share = visitsHere >= 3 ? topHere / visitsHere : 1;
    // (Kept for the last 20 stops.)
    const keep = Object.entries({ ...cache, [v.id]: { key, picks, sure, share } }).slice(-20);
    await writeState(client, "at_stop", Object.fromEntries(keep));
  }

  // Starting it, in "suggest and start": only right after arriving (now), sure of it and well ahead
  // of the next, nothing running, nothing of yours set for here, and once per stop.
  let started: AiAt["started"] = null;
  const top = picks[0];
  if (
    opts.act &&
    mode === "start" &&
    top &&
    !v.departed_at &&
    +now - +at < 2 * 60_000 &&
    stayed >= 2.5 &&
    sure &&
    share >= 0.5 &&
    top.likelihood >= START_AT &&
    top.likelihood - (picks[1]?.likelihood ?? 0) >= 15 &&
    !runningRows.some((r) => r.source !== "location") &&
    !manualHere
  ) {
    const mark = `ai:${v.id}`;
    const { error: once } = await client.from("auto_starts").insert({ key: mark });
    if (!once) {
      const { data: id, error } = await client.rpc("start_entry", { p_name: top.name, p_since: v.arrived_at, p_switch: true });
      if (!error && typeof id === "string") {
        await client.from("blocks").update({ by_ai: true }).eq("id", id);
        started = { block_id: id, name: top.name };
      }
    }
  }
  // (Not the AI's) What's on your calendar during this stop, by its own name, after the AI's
  // picks: "Tim's recital", 7:30-8:30, at a stop 7:18-8:39 (the AI's new job has to be general,
  // "Recital or Concert"; this is the one-off). Only an event that covers half the stop or more,
  // or half of itself falls in it. Never started by itself.
  const stopFrom = +new Date(v.arrived_at);
  const stopTo = v.departed_at ? +new Date(v.departed_at) : +now;
  const lower = new Map(all.map((a) => [a.name.trim().toLowerCase(), a]));
  const fromCal: AiPick[] = [];
  for (const e of (events.data ?? []) as { title: string; starts_at: string; ends_at: string }[]) {
    const title = e.title.trim().replace(/\s+/g, " ").slice(0, 60);
    if (!title) continue;
    const es = +new Date(e.starts_at), ee = +new Date(e.ends_at);
    const o = Math.min(stopTo, ee) - Math.max(stopFrom, es);
    if (o <= 0 || (o < (stopTo - stopFrom) / 2 && o < (ee - es) / 2)) continue;
    const mine = lower.get(title.toLowerCase());
    if (picks.some((x) => x.name.trim().toLowerCase() === title.toLowerCase()) || fromCal.some((x) => x.name === (mine?.name ?? title))) continue;
    fromCal.push({ activity_id: mine?.id ?? null, name: mine?.name ?? title, color: mine?.color ?? PALETTE[(all.length + fromCal.length + 3) % PALETTE.length], likelihood: Math.max(LIST_AT, Math.min(80, picks[0]?.likelihood ?? 70)), why: CAL_WHY, new: !mine });
  }
  return { visit: v.id, place: placeName, picks: [...picks, ...fromCal.slice(0, 2)], started };
}

// An entry the AI started, left alone, ends on its own (094): once it's run twice its usual length
// (and at least half an hour past it), it's ended at its usual length. Showering started at home
// one night ran 14 hours. Usual: the middle of its last 15 times (an hour without 3).
export async function endAiOverruns(client: SupabaseClient): Promise<void> {
  const { data, error } = await client.from("blocks").select("id, activity_id, started_at").is("ended_at", null).eq("by_ai", true);
  if (error || !data?.length) return;
  for (const b of data as { id: string; activity_id: string | null; started_at: string }[]) {
    const { data: past } = await client
      .from("blocks")
      .select("started_at, ended_at")
      .eq("activity_id", b.activity_id ?? "")
      .not("ended_at", "is", null)
      .neq("id", b.id)
      .order("started_at", { ascending: false })
      .limit(15);
    const mins = ((past ?? []) as { started_at: string; ended_at: string }[])
      .map((x) => (+new Date(x.ended_at) - +new Date(x.started_at)) / 60_000)
      .filter((m) => m > 0)
      .sort((a, b) => a - b);
    const usual = mins.length >= 3 ? mins[Math.floor(mins.length / 2)] : 60;
    const ran = (Date.now() - +new Date(b.started_at)) / 60_000;
    if (ran > Math.max(2 * usual, usual + 30)) {
      await client.from("blocks").update({ ended_at: new Date(+new Date(b.started_at) + usual * 60_000).toISOString(), updated_at: new Date().toISOString() }).eq("id", b.id);
    }
  }
}
