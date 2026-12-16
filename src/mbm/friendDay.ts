import type { Activity, Block, Visit } from "@/mbm/data";
import type { Trip } from "@/mbm/trips";
import type { Profile } from "@/app/mbm/social/actions";

// Someone's stops, from their profile, as their own map has them: each at its place's pin with its
// building, and (143) the place as Google knows it and the door they use, which their routes go by.
export function friendVisits(stops: NonNullable<Profile["stops"]>): Visit[] {
  return stops.map((s, i) => ({
    id: s.id ?? `stop-${i}`,
    arrived_at: s.arrived,
    departed_at: s.departed,
    lat: s.lat,
    lng: s.lng,
    place: s.name,
    auto_name: null,
    outline: s.outline && s.outline.length >= 3 ? s.outline : null,
    ...(s.google_id || s.address ? { placeReal: { name: s.name ?? "", address: s.address ?? null, googleId: s.google_id ?? null } } : {}),
    ...(s.door ? { placeDoor: { lat: s.door[0], lng: s.door[1] } } : {}),
  }));
}

// (143) The routes as their own Day page last drew them, if any.
export function friendDrawn(p: Pick<Profile, "drawn">): Trip[] | null {
  const t = p.drawn?.trips;
  return Array.isArray(t) && t.length ? (t as Trip[]) : null;
}

// Their bar's parts as entries (each name and color a stand-in job), for their map and bars.
export function friendBlocks(slices: NonNullable<Profile["bar"]>): { blocks: Block[]; activities: Activity[] } {
  const activities = new Map<string, Activity>();
  const blocks = slices.map((s, i) => {
    const id = `${s.name}|${s.color}`;
    if (!activities.has(id)) activities.set(id, { id, name: s.name, color: s.color, last_used_at: "" });
    return { id: `slice-${i}`, started_at: s.start, ended_at: s.end, activity_id: id, note: null, source: "manual" as const, confirmed: true };
  });
  return { blocks, activities: [...activities.values()] };
}
