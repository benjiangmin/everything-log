"use client";

import DayMapInner, { type Focus } from "./DayMapInner";
import { KEY } from "./mapBits";
import type { Activity, Block, LockedTrip, RoutePoint, Visit } from "@/mbm/data";
import type { Profile } from "@/app/mbm/social/actions";

// Someone's day on the map: the same map as their own Day page (each stop with its building, every
// route dot, a finished day's saved routes), in your own map style. Just to look at: nothing to
// click and change, no popups, nothing of yours used. Pointing at the bar lights up the map
// (focus), and pointing at the map outlines the bar (onPointer).
export default function FriendMap({
  profile: p,
  tz,
  blocks,
  activities,
  focus = null,
  onPointer,
  className = "h-[28rem]",
}: {
  profile: Pick<Profile, "stops" | "route" | "locked" | "day" | "today">;
  tz: string;
  blocks: Block[];
  activities: Activity[];
  focus?: Focus | null;
  onPointer?: (spans: { start: number; end: number }[] | null) => void;
  className?: string;
}) {
  const stops = p.stops ?? [];
  const route = p.route ?? [];
  if (!KEY) return <p className="rounded-card bg-surface px-5 py-4 text-sm text-muted">The map needs NEXT_PUBLIC_GOOGLE_MAPS_KEY.</p>;
  if (!stops.length && !route.length) return <p className="rounded-card bg-surface px-5 py-4 text-sm text-muted">No places yet.</p>;
  const visits: Visit[] = stops.map((s, i) => ({
    id: s.id ?? `stop-${i}`,
    arrived_at: s.arrived,
    departed_at: s.departed,
    lat: s.lat,
    lng: s.lng,
    place: s.name,
    auto_name: null,
    outline: s.outline && s.outline.length >= 3 ? s.outline : null,
  }));
  const points: RoutePoint[] = route.map(([lat, lng, at, accuracy_m, speed_mps, motion]) => ({ lat, lng, at, accuracy_m: accuracy_m ?? null, speed_mps: speed_mps ?? null, motion: motion ?? null }));
  const locked = Array.isArray(p.locked) && p.locked.length ? (p.locked as LockedTrip[]) : null;
  return (
    // (isolate: the map's own layers stay under the page's popups.)
    <div className={`relative isolate overflow-hidden rounded-card ring-1 ring-line ${className}`}>
      <div className="absolute inset-0">
        <DayMapInner
          visits={visits}
          points={points}
          tz={tz}
          focus={focus}
          onPointer={onPointer}
          blocks={blocks}
          activities={activities}
          dayKey={p.day}
          locked={locked}
          gestures="greedy"
          viewOnly
        />
      </div>
    </div>
  );
}
