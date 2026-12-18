"use server";

import { revalidatePath } from "next/cache";
import { mbm } from "@/mbm/supabase";
import { mbmTz } from "@/mbm/data";
import { dayKeyOf } from "@/mbm/time";
import type { ExceptionPart } from "@/mbm/exceptions";

// Social (070_social.sql). Every call goes through the database's own functions, which check
// following, blocks and what each person shares before anything comes back.

export type Now = { name: string; color: string; since: string };
// Someone, from your side: following = you follow them; follows_me; requested = you asked to
// follow them; requested_me; close = they're on your close friends. followers / following_count:
// their counts.
export type Person = {
  id: string;
  username: string | null;
  name: string | null;
  avatar: string | null;
  relation?: "self" | "blocked" | "none";
  following?: boolean;
  follows_me?: boolean;
  requested?: boolean;
  requested_me?: boolean;
  close?: boolean;
  followers?: number;
  following_count?: number;
  at?: string;
  now?: Now | null;
};
export type Share = { now: string; bar: string; stats: string; days: string; pins?: string; map: string; map_names?: "on" | "off"; map_routes?: "on" | "off" };
export type Social = {
  me: { id?: string; username: string | null; name: string | null; avatar: string | null; share: Partial<Share>; now?: Now | null } | null;
  following: Person[];
  followers: Person[];
  incoming: Person[];
  outgoing: Person[];
  blocked: Person[];
  pinned: string[];
};
export type Slice = { start: string; end: string; name: string; color: string };
// A stat pinned to a profile (100): time on a job or category, or visits to / time at a place,
// for today, this week, month or year, or all time. value: seconds, or a number of visits.
// buckets: the same, hour by hour / day by day / month by month, for a little chart.
export type StatKind = "job" | "category" | "place_visits" | "place_time" | "screen" | "app_time"; // (screen, app_time: 101)
export type StatSpan = "day" | "week" | "month" | "year" | "all";
export type PinnedStat = { id: string; kind: StatKind; ref: string | null; app?: string | null; span: StatSpan; on?: string | null; name: string; color: string | null; outline: [number, number][] | null; value: number; buckets: number[] };

export type Profile = Person & {
  banner?: string | null; // (098) the background behind their picture and name
  routeColor?: string | null; // (145) their routes' colour, for their map as you see it (null: yours)
  pinnedStats?: PinnedStat[] | null; // (100) null: none they let you see
  day: string;
  today: boolean;
  pinned: string[];
  sees: { now: boolean; bar: boolean; stats: boolean; map: boolean; names?: boolean; routes?: boolean };
  now?: { name: string; color: string; since: string } | null;
  idle_since?: string | null; // (nothing running: since their last entry ended, 082)
  bar?: Slice[];
  stats?: { name: string; color: string; seconds: number }[];
  // (097: each stop's id and building, every route dot with its accuracy and speed, and a
  // finished day's saved routes. Before it: fewer dots, no buildings.)
  stops?: { id?: string; arrived: string; departed: string | null; lat: number; lng: number; name: string | null; outline?: [number, number][] | null; google_id?: string | null; address?: string | null; door?: [number, number] | null }[];
  route?: [number, number, string, (number | null)?, (number | null)?, (string | null)?][];
  locked?: unknown[] | null;
  drawn?: { trips: unknown[]; version: string | null; at: string } | null; // (143) the routes as their Day page last drew them
};

type Done = { ok: true } | { ok: false; message: string };
const NEEDS = "Run supabase/minute-by-minute/072_follows.sql in Supabase first.";
const isId = (s: string) => /^[0-9a-f-]{36}$/i.test(s);
const failed = (m: string): Done => ({ ok: false, message: /function .* does not exist|schema cache|column .* does not exist/i.test(m) ? NEEDS : m });

async function call(fn: string, args: Record<string, unknown> = {}): Promise<Done> {
  const { error } = await (await mbm()).rpc(fn, args);
  if (error) return failed(error.message);
  revalidatePath("/mbm/social", "layout");
  return { ok: true };
}

export async function loadSocial(): Promise<{ ok: true; social: Social } | { ok: false; message: string }> {
  const { data, error } = await (await mbm()).rpc("my_social");
  if (error) return failed(error.message) as { ok: false; message: string };
  return { ok: true, social: data as Social };
}

export async function searchPeople(q: string): Promise<Person[]> {
  if (typeof q !== "string" || q.trim().length < 2) return [];
  const { data } = await (await mbm()).rpc("search_users", { p_q: q.slice(0, 40) });
  return (data as Person[] | null) ?? [];
}

export async function loadProfile(username: string, day?: string): Promise<Profile | null> {
  const client = await mbm();
  const { data: who } = await client.rpc("search_users", { p_q: username.slice(0, 40) });
  const person = ((who as Person[] | null) ?? []).find((p) => p.username?.toLowerCase() === username.toLowerCase());
  const mine = person ? null : ((await client.rpc("my_social")).data as Social | null);
  const same = (p: { username: string | null }) => p.username?.toLowerCase() === username.toLowerCase();
  const id = person?.id ?? [...(mine?.following ?? []), ...(mine?.followers ?? [])].find(same)?.id ?? (mine?.me && same(mine.me) ? mine.me.id : undefined);
  if (!id) return null;
  const pDay = day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
  const [{ data }, banner, stats, route] = await Promise.all([
    client.rpc("social_profile", { p_user: id, p_day: pDay, p_tz: mbmTz() }),
    client.rpc("social_banner", { p_user: id }), // (098; before it: none)
    pinnedStatsFor(client, id, pDay && pDay !== dayKeyOf(new Date(), mbmTz()) ? pDay : null), // (100; before it: none)
    client.rpc("social_route_color", { p_user: id }), // (145; before it: none, so yours)
  ]);
  return data
    ? { ...(data as Profile), banner: (banner.data as string | null) ?? null, pinnedStats: (stats.data as PinnedStat[] | null) ?? null, routeColor: (route.data as string | null) ?? null }
    : null;
}

// Their pinned stats; on a day of theirs, counted for just that day (146). (Before 146: as for
// today, rather than none.)
async function pinnedStatsFor(client: Awaited<ReturnType<typeof mbm>>, id: string, day: string | null) {
  if (day) {
    const r = await client.rpc("social_pinned_stats", { p_user: id, p_tz: mbmTz(), p_day: day });
    if (!r.error) return r;
  }
  return client.rpc("social_pinned_stats", { p_user: id, p_tz: mbmTz() });
}

// Your own profile, everything on it (for What others see's preview, which takes away what each
// kind of viewer wouldn't see).
export async function myProfile(): Promise<Profile | null> {
  const client = await mbm();
  const { data: u } = await client.auth.getUser();
  if (!u.user) return null;
  const [{ data }, banner, stats] = await Promise.all([
    client.rpc("social_profile", { p_user: u.user.id, p_day: null, p_tz: mbmTz() }),
    client.rpc("social_banner", { p_user: u.user.id }),
    client.rpc("social_pinned_stats", { p_user: u.user.id, p_tz: mbmTz() }),
  ]);
  return data ? { ...(data as Profile), banner: (banner.data as string | null) ?? null, pinnedStats: (stats.data as PinnedStat[] | null) ?? null } : null;
}

export async function setUsername(username: string): Promise<Done> {
  const { data, error } = await (await mbm()).rpc("set_username", { p_username: String(username ?? "").slice(0, 40) });
  if (error) return failed(error.message);
  if (data) return { ok: false, message: data as string };
  revalidatePath("/mbm", "layout");
  return { ok: true };
}

export async function setShare(share: Share): Promise<Done> {
  return call("set_share", { p_share: share });
}

export async function follow(id: string): Promise<Done> {
  if (!isId(id)) return { ok: false, message: "Not found." };
  const { data, error } = await (await mbm()).rpc("follow", { p_to: id });
  if (error) return failed(error.message);
  if (data === "not found") return { ok: false, message: "Not found." };
  revalidatePath("/mbm/social", "layout");
  return { ok: true };
}

export async function answerRequest(id: string, accept: boolean): Promise<Done> {
  return isId(id) ? call("answer_request", { p_from: id, p_accept: !!accept }) : { ok: false, message: "Not found." };
}
export async function cancelRequest(id: string): Promise<Done> {
  return isId(id) ? call("cancel_request", { p_to: id }) : { ok: false, message: "Not found." };
}
export async function unfollow(id: string): Promise<Done> {
  return isId(id) ? call("unfollow", { p_them: id }) : { ok: false, message: "Not found." };
}
export async function removeFollower(id: string): Promise<Done> {
  return isId(id) ? call("remove_follower", { p_them: id }) : { ok: false, message: "Not found." };
}
export async function setClose(id: string, close: boolean): Promise<Done> {
  return isId(id) ? call("set_close", { p_them: id, p_close: !!close }) : { ok: false, message: "Not found." };
}
// ---------- Exceptions (149): one person, shown or hidden each part whatever your setting ----------
export type Exception = Person & { exceptions: Partial<Record<ExceptionPart, "show" | "hide">> };

// null: 149 isn't run yet.
export async function loadExceptions(): Promise<Exception[] | null> {
  const { data, error } = await (await mbm()).rpc("my_share_exceptions");
  return error ? null : ((data as Exception[] | null) ?? []);
}
export async function setException(id: string, share: Exception["exceptions"] | null): Promise<Done> {
  if (!isId(id)) return { ok: false, message: "Not found." };
  const { error } = await (await mbm()).rpc("set_share_exception", { p_viewer: id, p_share: share });
  if (error) return { ok: false, message: /function .* does not exist|schema cache/i.test(error.message) ? "Run supabase/minute-by-minute/149_share_exceptions.sql in Supabase first." : error.message };
  revalidatePath("/mbm/account/sharing", "layout");
  revalidatePath("/mbm/social", "layout");
  return { ok: true };
}

export async function blockUser(id: string): Promise<Done> {
  return isId(id) ? call("block_user", { p_them: id }) : { ok: false, message: "Not found." };
}
export async function unblockUser(id: string): Promise<Done> {
  return isId(id) ? call("unblock_user", { p_them: id }) : { ok: false, message: "Not found." };
}

// A day you share (or stop sharing) with whoever the "days" setting allows.
export async function pinDay(day: string, on: boolean): Promise<Done> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { ok: false, message: "Pick a day." };
  const client = await mbm();
  const { error } = on ? await client.from("shared_days").upsert({ day }) : await client.from("shared_days").delete().eq("day", day);
  if (error) return failed(error.message);
  revalidatePath("/mbm/social", "layout");
  return { ok: true };
}

// A job or category others see as "Busy".
export async function setPrivate(kind: "job" | "category", id: string, on: boolean): Promise<Done> {
  if (!isId(id)) return { ok: false, message: "Not found." };
  const { error } = await (await mbm()).from(kind === "job" ? "activities" : "categories").update({ private: !!on }).eq("id", id);
  if (error) return failed(error.message);
  revalidatePath("/mbm/account/jobs");
  return { ok: true };
}

// What's new on Social, for the blue dots (useSocialNews): the newest follower, follow request
// and accepted request, by when. Nulls when there's nothing (or 072 isn't run yet).
export type News = { followers: string | null; requests: string | null; following: string | null };
export async function socialNews(): Promise<News> {
  const client = await mbm();
  const [recent, incoming] = await Promise.all([client.rpc("recent_follows"), client.rpc("incoming_requests")]);
  const newest = (xs: { at?: string }[] | null | undefined) => (xs ?? []).map((x) => x.at ?? "").filter(Boolean).sort().at(-1) ?? null;
  const r = recent.data as { accepted?: { at?: string }[]; followers?: { at?: string }[] } | null;
  return { followers: newest(r?.followers), requests: newest(incoming.data as { at?: string }[] | null), following: newest(r?.accepted) };
}

// ---------- Pinned stats (100) ----------
// What you can pin: your jobs and categories (not private ones: they'd say Busy), and your places.
export async function pinOptions(): Promise<{ jobs: { id: string; name: string; color: string }[]; categories: { id: string; name: string; color: string }[]; places: { id: string; name: string }[]; apps: string[] }> {
  const client = await mbm();
  const [j, c, p, a] = await Promise.all([
    client.from("activities").select("id, name, color").eq("private", false).order("name"),
    client.from("categories").select("id, name, color").eq("private", false).order("name"),
    client.from("places").select("id, name").order("name"),
    client.rpc("my_screen_apps"), // (101; before it: none)
  ]);
  return {
    apps: Array.isArray(a.data) ? (a.data as string[]) : [],
    jobs: (j.data ?? []) as { id: string; name: string; color: string }[],
    categories: (c.data ?? []) as { id: string; name: string; color: string }[],
    places: (p.data ?? []) as { id: string; name: string }[],
  };
}

const KINDS = ["job", "category", "place_visits", "place_time", "screen", "app_time"];
// (What each kind needs: a job / category / place id, an app's name, or nothing.)
const what = (kind: StatKind, ref: string, app?: string) =>
  kind === "screen" ? { ref: null, app: null } : kind === "app_time" ? (app?.trim() ? { ref: null, app: app.trim().slice(0, 80) } : null) : isId(ref) ? { ref, app: null } : null;
const SPANS = ["day", "week", "month", "year", "all"];
const PIN_NEEDS = "Run supabase/minute-by-minute/100_pinned_stats.sql in Supabase first.";

export async function addPinnedStat(kind: StatKind, ref: string, span: StatSpan, app?: string): Promise<Done> {
  const w = what(kind, ref, app);
  if (!KINDS.includes(kind) || !SPANS.includes(span) || !w) return { ok: false, message: "Pick what to show." };
  const { error } = await (await mbm()).from("profile_stats").insert({ kind, span, ...w });
  if (error && /profile_stats_kind_check|app/.test(error.message) && (kind === "screen" || kind === "app_time")) return { ok: false, message: "Run supabase/minute-by-minute/101_pinned_screen_time.sql in Supabase first." };
  if (error) return { ok: false, message: /profile_stats/.test(error.message) && /exist/.test(error.message) ? PIN_NEEDS : /up to 6/.test(error.message) ? "You can pin up to 6 stats." : error.message };
  revalidatePath("/mbm/social", "layout");
  return { ok: true };
}

// A pinned stat changed: what it counts, which one, or over what time (it keeps its place).
export async function updatePinnedStat(id: string, kind: StatKind, ref: string, span: StatSpan, app?: string): Promise<Done> {
  const w = what(kind, ref, app);
  if (!isId(id) || !KINDS.includes(kind) || !SPANS.includes(span) || !w) return { ok: false, message: "Pick what to show." };
  const { error } = await (await mbm()).from("profile_stats").update({ kind, span, ...w }).eq("id", id);
  if (error) return { ok: false, message: error.message };
  revalidatePath("/mbm/social", "layout");
  return { ok: true };
}

export async function removePinnedStat(id: string): Promise<Done> {
  if (!isId(id)) return { ok: false, message: "Not found." };
  const { error } = await (await mbm()).from("profile_stats").delete().eq("id", id);
  if (error) return { ok: false, message: error.message };
  revalidatePath("/mbm/social", "layout");
  return { ok: true };
}
