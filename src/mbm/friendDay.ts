import type { Visit } from "@/mbm/data";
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
