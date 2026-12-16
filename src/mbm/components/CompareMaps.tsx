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
import { namesAt, SHARED_GAP, SHARED_ROW, STOP_DOT, type Shared } from "./compareBits";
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
export type Live = {
  focus: Focus | null;
  walk: { start: number; end: number; t: number; color: string } | null;
  who: Who | null;
  spots: { lat: number; lng: number }[];
  dimAll?: boolean; // (once it's played: the other person's being pointed at)
  onPointer?: (spans: { start: number; end: number }[] | null) => void; // (once it's played: what's pointed at on the map)
};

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
  explore = false,
  onShared,
}: {
  onShared?: (s: Shared | null) => void; // (once it's played: pointing at a building you both went to)
  explore?: boolean; // (once it's played: the map's yours to move, point at things on; the camera stays put)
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
      // (Only when it crosses a whole zoom, where the look can change: not every frame of a glide.)
      onZoomChanged={(e) => setZooms((z) => (z[id] === Math.floor(e.detail.zoom) ? z : { ...z, [id]: Math.floor(e.detail.zoom) }))}
      isFractionalZoomEnabled
      backgroundColor={groundFor(look, dark)}
      gestureHandling={explore ? "greedy" : "none"}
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
          gestures={explore ? "greedy" : "none"}
          lighting={explore}
          dimAll={live[i].dimAll}
          onPointer={live[i].onPointer}
          focus={live[i].focus}
          walk={live[i].walk}
          until={t}
          who={live[i].who}
          hideStops={hide[i]}
        />
      ))}
      {shared.map((s) => {
        const here = s.stops.filter((x) => which.includes(x.who) && x.arrived <= t);
        return here.length ? <SharedStop key={s.key} at={s.at} stops={here} people={people} onHover={explore && onShared ? (on) => onShared(on ? s : null) : undefined} /> : null;
      })}
      <Camera spots={which.flatMap((i) => live[i].spots)} cover={{ top: cover.top, bottom: cover.bottom, ...side }} free={explore} />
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
// (one name, both pictures, when you call it the same thing). Drawn just as every other stop and
// its name are (the same size, the same brown, the dot over the names' top a little), over the
// routes.
// (onHover: once it's played, pointing at it lights up both of your times there.)
function SharedStop({
  at,
  stops,
  people,
  onHover,
}: {
  at: { lat: number; lng: number };
  stops: Shared["stops"];
  people: readonly { name: string; avatar: string | null; ring: string }[];
  onHover?: (on: boolean) => void;
}) {
  return (
    <HtmlMarker position={at} zIndex={1} passive={!onHover} above>
      <span className="relative block" onMouseEnter={() => onHover?.(true)} onMouseLeave={() => onHover?.(false)}>
        <span className="absolute left-1/2 top-full -mt-[3px] flex -translate-x-1/2 flex-col items-center" style={{ gap: SHARED_GAP }}>
          {namesAt(stops).map(([name, who]) => (
            <span key={name} className="flex items-center gap-1 whitespace-nowrap rounded-full bg-[#3e281b] pl-[2px] pr-2 text-[11px] font-semibold leading-none text-[#faf6f0] shadow-sm" style={{ height: SHARED_ROW }}>
              <span className="flex -space-x-1.5">
                {[...who].sort().map((w) => (
                  <span key={w} className="rounded-full p-px" style={{ background: people[w].ring }}>
                    <Avatar src={people[w].avatar} name={people[w].name} size={14} />
                  </span>
                ))}
              </span>
              <span className="max-w-[11rem] truncate">{name}</span>
            </span>
          ))}
        </span>
        <span className="relative z-[1] block rounded-full border-2 border-[#3e281b] bg-[#faf6f0] shadow" style={{ width: STOP_DOT, height: STOP_DOT }} />
      </span>
    </HtmlMarker>
  );
}
// The camera: everything both of you are doing now kept in the clear part of the map (not under
// the lists, the player or the top bar). When something's out of view it glides there straight
// away, zooming out as far as it takes (never in). It only zooms in once what's there has stayed
// small for a while (HOLD), so a short stop between two trips doesn't zoom in and straight back
// out. Each move a glide (GLIDE), eased, zoom and place together.
const HOLD = 1500; // ms
const CLOSEST = 17;
const GLIDE = 900; // ms
const SIDE = 130; // px: kept clear either side of the dots (a stop's name can sit beside it)
const ABOVE = 110; // px: over the top one (a picture resting on a name)
const BELOW = 50; // px: under the bottom one (a name can go under its dot)
// Web Mercator, in world pixels at zoom 0 (256 across).
const X = (lng: number) => ((lng + 180) / 360) * 256;
const Y = (lat: number) => {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256;
};
const LNG = (x: number) => (x / 256) * 360 - 180;
const LAT = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 256))) * 180) / Math.PI;
const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
// (free: the map's yours. The camera shows all of it once, then leaves it alone.)
function Camera({ spots, cover, free = false }: { spots: { lat: number; lng: number }[]; cover: { top: number; bottom: number; left: number; right: number }; free?: boolean }) {
  const map = useMap();
  const latest = useRef({ spots, cover });
  const closerSince = useRef<number | null>(null);
  const glide = useRef<{ raf: number; to: { x: number; y: number; z: number } } | null>(null);
  const [again, setAgain] = useState(0);
  const key = spots.map((s) => `${s.lat.toFixed(5)},${s.lng.toFixed(5)}`).join(";");
  const tick = free ? 0 : again; // (the wait to zoom in: not once the map's yours)
  useEffect(() => {
    latest.current = { spots, cover };
  });
  useEffect(() => () => cancelAnimationFrame(glide.current?.raf ?? 0), []);
  // (You moving the map stops a glide that's under way: it's yours.)
  useEffect(() => {
    if (!map) return;
    const stop = () => {
      cancelAnimationFrame(glide.current?.raf ?? 0);
      glide.current = null;
    };
    const drag = map.addListener("dragstart", stop);
    const div = map.getDiv();
    div.addEventListener("wheel", stop, { passive: true });
    return () => {
      drag.remove();
      div.removeEventListener("wheel", stop);
    };
  }, [map]);
  useEffect(() => {
    const { spots, cover } = latest.current;
    if (!map || !spots.length) return;
    const div = map.getDiv();
    const w = div.clientWidth || 800;
    const h = div.clientHeight || 600;
    // (Room to show things in: the map less what covers it, less room round the dots for what's
    // drawn beside and over them: a name either side (SIDE), a picture and a name above (ABOVE).
    // Never less than a bit.)
    const roomW = Math.max(120, w - cover.left - cover.right - 2 * SIDE);
    const roomH = Math.max(120, h - cover.top - cover.bottom - ABOVE - BELOW);
    const xs = spots.map((s) => X(s.lng));
    const ys = spots.map((s) => Y(s.lat));
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const fit = Math.min(CLOSEST, Math.log2(roomW / Math.max(1e-9, x1 - x0)), Math.log2(roomH / Math.max(1e-9, y1 - y0)));
    // Where the camera is (or is gliding to).
    const c = map.getCenter();
    const now = glide.current?.to ?? (c ? { x: X(c.lng()), y: Y(c.lat()), z: map.getZoom() ?? fit } : null);
    if (!now) return;
    const k0 = 2 ** now.z;
    const clear = xs.every((x, i) => {
      const sx = (x - now.x) * k0 + w / 2;
      const sy = (ys[i] - now.y) * k0 + h / 2;
      return sx >= cover.left + SIDE / 2 && sx <= w - cover.right - SIDE / 2 && sy >= cover.top + ABOVE * 0.75 && sy <= h - cover.bottom - BELOW / 2;
    });
    let to: number | null = null;
    if (free) to = fit;
    else if (!clear) to = Math.min(fit, now.z); // (out of view: there now, zoomed out if it takes that, never in)
    else if (fit > now.z + 0.5) {
      // (Could be a good bit closer: only once it's stayed that way a while.)
      const t = performance.now();
      closerSince.current ??= t;
      if (t - closerSince.current >= HOLD) to = fit;
      else {
        const wait = setTimeout(() => setAgain((n) => n + 1), HOLD - (t - closerSince.current) + 20);
        return () => clearTimeout(wait);
      }
    } else closerSince.current = null;
    if (to === null) return;
    closerSince.current = null;
    // The middle of it, in the middle of the clear part of the map.
    const k = 2 ** to;
    // (A little low, by what's drawn above the dots.)
    const target = { x: (x0 + x1) / 2 - (cover.left - cover.right) / 2 / k, y: (y0 + y1) / 2 - (cover.top + ABOVE - cover.bottom - BELOW) / 2 / k, z: to };
    // Glide there from where the camera is right now.
    cancelAnimationFrame(glide.current?.raf ?? 0);
    const c1 = map.getCenter();
    const from = c1 ? { x: X(c1.lng()), y: Y(c1.lat()), z: map.getZoom() ?? to } : target;
    const start = performance.now();
    const step = (t: number) => {
      const e = ease(Math.min(1, (t - start) / GLIDE));
      const z = from.z + (target.z - from.z) * e;
      map.moveCamera({ center: { lat: LAT(from.y + (target.y - from.y) * e), lng: LNG(from.x + (target.x - from.x) * e) }, zoom: z });
      if (e < 1) glide.current = { raf: requestAnimationFrame(step), to: target };
      else glide.current = null;
    };
    glide.current = { raf: requestAnimationFrame(step), to: target };
    // (free: only when what's to be shown changes, never again by itself.)
  }, [map, key, tick, free, cover.top, cover.bottom, cover.left, cover.right]);
  return null;
}
