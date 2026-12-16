"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { APIProvider, Map as GoogleMap, useMap } from "@vis.gl/react-google-maps";
import { readDark, readDarkServer, subscribeDark } from "@/components/ui/theme";
import type { Activity, Block, LockedTrip, RoutePoint, Visit } from "@/mbm/data";
import type { Trip } from "@/mbm/trips";
import { useMapLook } from "@/mbm/mapLook";
import { paintOf, type RouteColor } from "@/mbm/mapLooks";
import { groundFor, HtmlMarker, KEY, stylesFor } from "./mapBits";
import Avatar from "./Avatar";
import DayMapInner, { type Focus, type Who } from "./DayMapInner";

// Compare's maps: one map with both of you on it, or (when you're far apart) one map each, side by
// side. Each of you drawn by the Day page's own map (DayMapInner as a layer): the same snapped
// routes, stops and buildings as your Day page and their profile. A building you both went to is
// one marker, with each of your names for it. The camera (Camera, below) keeps what you're both
// doing in view, and doesn't change its mind.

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
export type Live = { focus: Focus | null; walk: { start: number; end: number; t: number; color: string } | null; who: Who; spots: { lat: number; lng: number }[] };
// A building you both went to: where its marker goes, and each of your stops there.
export type Shared = { key: string; at: { lat: number; lng: number }; stops: { who: 0 | 1; name: string | null; arrived: number }[] };

export default function CompareMaps({
  layers,
  live,
  people,
  shared,
  hide,
  t,
  tz,
  split,
  cover,
}: {
  layers: readonly [Layer, Layer];
  live: readonly [Live, Live];
  people: readonly { name: string; avatar: string | null; ring: string }[];
  shared: Shared[];
  hide: readonly [Set<string>, Set<string>]; // (each of your stops drawn as a Shared one instead)
  t: number;
  tz: string;
  split: boolean;
  cover: { top: number; bottom: number; left: number }; // (what floats over the maps: the top bar, the player, the two lists down the left)
}) {
  const dark = useSyncExternalStore(subscribeDark, readDark, readDarkServer);
  const look = useMapLook();
  // (Each map's look follows its zoom, as the Day page's and Reflect's do: in close, the buildings
  // and paths your routes go into.)
  const [zooms, setZooms] = useState<Record<string, number>>({});
  if (!KEY) return <p className="m-6 rounded-card bg-surface px-5 py-4 text-sm text-muted">The map needs NEXT_PUBLIC_GOOGLE_MAPS_KEY.</p>;
  const first = live[0].spots[0] ?? live[1].spots[0] ?? layers[0].visits[0] ?? layers[1].visits[0] ?? { lat: 43.0731, lng: -89.4012 };
  const map = (id: string, which: (0 | 1)[], side: { left: number; right: number }) => (
    <GoogleMap
      id={id}
      defaultCenter={first}
      defaultZoom={14}
      styles={stylesFor(zooms[id] ?? 14, dark, look, paintOf(layers[0].route).route)}
      onZoomChanged={(e) => setZooms((z) => (z[id] === e.detail.zoom ? z : { ...z, [id]: e.detail.zoom }))}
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
          hideStops={hide[i]}
        />
      ))}
      {shared.map((s) => {
        const here = s.stops.filter((x) => which.includes(x.who) && x.arrived <= t);
        return here.length ? <SharedStop key={s.key} at={s.at} stops={here} people={people} /> : null;
      })}
      <Camera spots={which.flatMap((i) => live[i].spots)} cover={{ top: cover.top, bottom: cover.bottom, ...side }} />
    </GoogleMap>
  );
  return (
    <APIProvider apiKey={KEY}>
      {/* Together: one map. (Kept while split, out of sight: it's where you both are found.) */}
      <div className={`absolute inset-0 transition-opacity duration-500 ${split ? "pointer-events-none opacity-0" : "opacity-100"}`}>{map("compare-both", [0, 1], { left: cover.left, right: 0 })}</div>
      {/* Apart: one each, side by side, right of the lists (made the first time you're apart, then kept). */}
      {split && (
        <div className="absolute inset-y-0 right-0 flex" style={{ left: cover.left }}>
          <div className="relative h-full w-1/2 border-r-2 border-paper">{map("compare-you", [0], { left: 0, right: 0 })}</div>
          <div className="relative h-full w-1/2">{map("compare-them", [1], { left: 0, right: 0 })}</div>
        </div>
      )}
    </APIProvider>
  );
}

// A building you both went to: one dot, and under it each of your names for it, with your picture
// (one name, both pictures, when you call it the same thing). In the stops' own brown; under the
// dot, as your pictures go over it. Over the routes, like every stop.
function SharedStop({ at, stops, people }: { at: { lat: number; lng: number }; stops: Shared["stops"]; people: readonly { name: string; avatar: string | null; ring: string }[] }) {
  const names = new Map<string, Set<0 | 1>>();
  for (const s of stops) {
    const n = s.name ?? "Unnamed stop";
    const k = [...names.keys()].find((x) => x.toLowerCase() === n.toLowerCase()) ?? n;
    names.set(k, (names.get(k) ?? new Set()).add(s.who));
  }
  return (
    <HtmlMarker position={at} zIndex={2} passive above>
      <span className="relative block">
        <span className="block size-4 rounded-full border-2 border-[#3e281b] bg-[#faf6f0] shadow" />
        <span className="absolute left-1/2 top-full mt-1 flex -translate-x-1/2 flex-col items-center gap-0.5">
          {[...names.entries()].map(([name, who]) => (
            <span key={name} className="flex items-center gap-1 whitespace-nowrap rounded-full bg-[#3e281b] py-0.5 pl-0.5 pr-2 text-[11px] font-semibold text-[#faf6f0] shadow-sm">
              <span className="flex -space-x-1.5">
                {[...who].sort().map((w) => (
                  <span key={w} className="rounded-full p-[1.5px]" style={{ background: people[w].ring }}>
                    <Avatar src={people[w].avatar} name={people[w].name} size={14} />
                  </span>
                ))}
              </span>
              <span className="max-w-[11rem] truncate">{name}</span>
            </span>
          ))}
        </span>
      </span>
    </HtmlMarker>
  );
}

// The camera: everything both of you are doing now kept in the clear part of the map (not under
// the bars and lists over it). It moves straight away when something's out of view, zoomed out
// as far as it takes. It only zooms in when what's there has stayed small for a while (HOLD), so
// a short stop between two trips doesn't zoom in and straight back out again.
const HOLD = 1500; // ms
const CLOSEST = 17;
function Camera({ spots, cover }: { spots: { lat: number; lng: number }[]; cover: { top: number; bottom: number; left: number; right: number } }) {
  const map = useMap();
  const latest = useRef({ spots, cover });
  const closerSince = useRef<number | null>(null);
  const [again, setAgain] = useState(0);
  const key = spots.map((s) => `${s.lat.toFixed(5)},${s.lng.toFixed(5)}`).join(";");
  useEffect(() => {
    latest.current = { spots, cover };
  });
  useEffect(() => {
    const { spots, cover } = latest.current;
    if (!map || !spots.length) return;
    const div = map.getDiv();
    const w = div.clientWidth || 800;
    const h = div.clientHeight || 600;
    // (Room to show things in: the map less what covers it, less a margin. Never less than a bit.)
    const roomW = Math.max(120, w - cover.left - cover.right - 80);
    const roomH = Math.max(120, h - cover.top - cover.bottom - 80);
    // Web Mercator, in world pixels at zoom 0 (256 across).
    const X = (lng: number) => ((lng + 180) / 360) * 256;
    const Y = (lat: number) => {
      const s = Math.sin((lat * Math.PI) / 180);
      return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256;
    };
    const xs = spots.map((s) => X(s.lng));
    const ys = spots.map((s) => Y(s.lat));
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const fit = Math.min(CLOSEST, Math.floor(Math.min(Math.log2(roomW / Math.max(1e-9, x1 - x0)), Math.log2(roomH / Math.max(1e-9, y1 - y0)))));
    const z = map.getZoom() ?? fit;
    const c = map.getCenter();
    // Where each spot is on screen now: all in the clear part?
    const clear =
      !!c &&
      spots.every((s, i) => {
        const k = 2 ** z;
        const sx = (xs[i] - X(c.lng())) * k + w / 2;
        const sy = (ys[i] - Y(c.lat())) * k + h / 2;
        return sx >= cover.left + 20 && sx <= w - cover.right - 20 && sy >= cover.top + 20 && sy <= h - cover.bottom - 20;
      });
    let to: number | null = null;
    if (!clear) to = Math.min(fit, z); // (out of view: go to it now, zoomed out if it takes that, never in)
    else if (fit > z) {
      // (Could be closer: only once it's stayed that way a while.)
      const now = performance.now();
      closerSince.current ??= now;
      if (now - closerSince.current >= HOLD) to = fit;
      else {
        const wait = setTimeout(() => setAgain((n) => n + 1), HOLD - (now - closerSince.current) + 20);
        return () => clearTimeout(wait);
      }
    }
    if (fit <= z) closerSince.current = null;
    if (to === null) return;
    closerSince.current = null;
    // The middle of it, in the middle of the clear part of the map.
    const k = 2 ** to;
    const cx = (x0 + x1) / 2 - ((cover.right - cover.left) / 2) / k;
    const cy = (y0 + y1) / 2 + ((cover.bottom - cover.top) / 2) / k;
    const lng = (cx / 256) * 360 - 180;
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * cy) / 256))) * 180) / Math.PI;
    if (to !== z) map.setZoom(to);
    map.panTo({ lat, lng });
  }, [map, key, again, cover.top, cover.bottom, cover.left, cover.right]);
  return null;
}
