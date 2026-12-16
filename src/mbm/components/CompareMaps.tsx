"use client";

import { useSyncExternalStore } from "react";
import { APIProvider, Map as GoogleMap } from "@vis.gl/react-google-maps";
import { readDark, readDarkServer, subscribeDark } from "@/components/ui/theme";
import type { Activity, Block, LockedTrip, RoutePoint, Visit } from "@/mbm/data";
import type { Trip } from "@/mbm/trips";
import { useMapLook } from "@/mbm/mapLook";
import { paintOf, type RouteColor } from "@/mbm/mapLooks";
import { groundFor, KEY, stylesFor } from "./mapBits";
import DayMapInner, { Follow, type Focus, type Who } from "./DayMapInner";

// Compare's maps: one map with both of you on it, or (when you're far apart) one map each, side by
// side. Each of you drawn by the Day page's own map (DayMapInner as a layer): the same snapped
// routes, stops and buildings as your Day page and their profile. The camera: the Day page's own
// (Follow), keeping what each of you is doing in view.

export type Layer = {
  visits: Visit[];
  points: RoutePoint[];
  blocks: Block[];
  activities: Activity[];
  dayKey: string;
  finished: boolean;
  locked: LockedTrip[] | null;
  lockedVersion: string | null;
  drawn: Trip[] | null;
  route: RouteColor;
  theirs: boolean; // (someone else's day: drawn from what they share, nothing saved)
};
export type Live = { focus: Focus | null; walk: { start: number; end: number; t: number; color: string } | null; who: Who; spots: { lat: number; lng: number }[]; what: string };

export default function CompareMaps({
  layers,
  live,
  t,
  tz,
  split,
  cover,
}: {
  layers: readonly [Layer, Layer];
  live: readonly [Live, Live];
  t: number;
  tz: string;
  split: boolean;
  cover: { top: number; bottom: number; side: number }; // (what floats over the maps: the top bar, the player, each side's story)
}) {
  const dark = useSyncExternalStore(subscribeDark, readDark, readDarkServer);
  const look = useMapLook();
  if (!KEY) return <p className="m-6 rounded-card bg-surface px-5 py-4 text-sm text-muted">The map needs NEXT_PUBLIC_GOOGLE_MAPS_KEY.</p>;
  const first = live[0].spots[0] ?? live[1].spots[0] ?? layers[0].visits[0] ?? layers[1].visits[0] ?? { lat: 43.0731, lng: -89.4012 };
  const map = (id: string, which: number[], side: { left: number; right: number }) => (
    <GoogleMap
      id={id}
      defaultCenter={first}
      defaultZoom={14}
      styles={stylesFor(15, dark, look, paintOf(layers[0].route).route)}
      backgroundColor={groundFor(look, dark)}
      gestureHandling="none"
      disableDefaultUI
      keyboardShortcuts={false}
      clickableIcons={false}
      className="size-full"
    >
      {which.map((i) => (
        <DayMapInner
          key={i}
          layer
          visits={layers[i].visits}
          points={layers[i].points}
          blocks={layers[i].blocks}
          activities={layers[i].activities}
          tz={tz}
          dayKey={layers[i].dayKey}
          finished={layers[i].finished}
          locked={layers[i].locked}
          lockedVersion={layers[i].lockedVersion}
          drawn={layers[i].drawn}
          route={layers[i].route}
          viewOnly={layers[i].theirs}
          still
          gestures="none"
          focus={live[i].focus}
          walk={live[i].walk}
          until={t}
          who={live[i].who}
        />
      ))}
      <Follow spots={which.flatMap((i) => live[i].spots)} cover={{ top: cover.top, bottom: cover.bottom, ...side }} what={which.map((i) => live[i].what).join("|")} />
    </GoogleMap>
  );
  return (
    <APIProvider apiKey={KEY}>
      {/* Together: one map. (Kept while split, out of sight: it's where you both are found.) */}
      <div className={`absolute inset-0 transition-opacity duration-500 ${split ? "pointer-events-none opacity-0" : "opacity-100"}`}>{map("compare-both", [0, 1], { left: cover.side, right: cover.side })}</div>
      {/* Apart: one each, side by side (made the first time you're apart, then kept). */}
      {split && (
        <div className="absolute inset-0 flex">
          <div className="relative h-full w-1/2 border-r-2 border-paper">{map("compare-you", [0], { left: cover.side, right: 0 })}</div>
          <div className="relative h-full w-1/2">{map("compare-them", [1], { left: 0, right: cover.side })}</div>
        </div>
      )}
    </APIProvider>
  );
}
