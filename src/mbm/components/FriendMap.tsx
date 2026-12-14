"use client";

import DayMapInner, { type Focus } from "./DayMapInner";
import { KEY } from "./mapBits";
import type { Activity, Block, LockedTrip, RoutePoint, Visit } from "@/mbm/data";
import type { Profile } from "@/app/mbm/social/actions";
import { friendDrawn, friendVisits } from "@/mbm/friendDay";
import type { How } from "./HowIcon";
import { isRouteColor } from "@/mbm/mapLooks";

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
  onHows,
  className = "h-[28rem]",
  frameless = false,
  topCover = 0,
}: {
  profile: Pick<Profile, "stops" | "route" | "locked" | "drawn" | "day" | "today" | "avatar" | "name" | "now" | "routeColor">;
  tz: string;
  blocks: Block[];
  activities: Activity[];
  focus?: Focus | null;
  onPointer?: (spans: { start: number; end: number }[] | null) => void;
  onHows?: (hows: { start: number; end: number; how: How }[]) => void; // (how each trip went: for their bar)
  className?: string;
  frameless?: boolean; // (inside a frame of its own: no ring, no rounding)
  topCover?: number; // (how much of its top something sits over: it fits the day below that)
}) {
  const stops = p.stops ?? [];
  const route = p.route ?? [];
  if (!KEY) return <p className="rounded-card bg-surface px-5 py-4 text-sm text-muted">The map needs NEXT_PUBLIC_GOOGLE_MAPS_KEY.</p>;
  if (!stops.length && !route.length) return <p className="rounded-card bg-surface px-5 py-4 text-sm text-muted">No places yet.</p>;
  const visits: Visit[] = friendVisits(stops);
  const points: RoutePoint[] = route.map(([lat, lng, at, accuracy_m, speed_mps, motion]) => ({ lat, lng, at, accuracy_m: accuracy_m ?? null, speed_mps: speed_mps ?? null, motion: motion ?? null }));
  const locked = Array.isArray(p.locked) && p.locked.length ? (p.locked as LockedTrip[]) : null;
  return (
    // (isolate: the map's own layers stay under the page's popups.)
    <div className={`relative isolate overflow-hidden ${frameless ? "" : "rounded-card ring-1 ring-line"} ${className}`}>
      <div className="absolute inset-0">
        <DayMapInner
          visits={visits}
          points={points}
          tz={tz}
          focus={focus}
          onPointer={onPointer}
          onHows={onHows}
          blocks={blocks}
          activities={activities}
          dayKey={p.day}
          locked={locked}
          drawn={friendDrawn(p)}
          gestures="greedy"
          viewOnly
          // (Their routes in their own colour, 145; without it, yours.)
          route={isRouteColor(p.routeColor) ? p.routeColor : null}
          topCover={topCover}
          // Today: where they are now, their picture on it (in the colour of what they're doing).
          liveColor={p.today ? (p.now?.color ?? "#7f5539") : null}
          me={{ avatar: p.avatar, name: p.name }}
        />
      </div>
    </div>
  );
}
