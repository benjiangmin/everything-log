"use client";

import { dotWorth, worthOf } from "@/mbm/dotworth";
import Link from "next/link";
import { readDark, readDarkServer, subscribeDark } from "@/components/ui/theme";
import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { APIProvider, InfoWindow, Map, useMap, useMapsLibrary } from "@vis.gl/react-google-maps";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { forgetDrawings, forgetDrawingsLike, lockDay, unlockDay, lookupPlaceOutline, moveStop, myPlaces, pastDrawings, rememberedRoute, removeStop, markBusStop, markBusStopAt, unmarkBusStop, nameBusStop, reportRoute, saveDrawing, savedDrawings, trustedRoutes, saveBlock, setPlaceOutline, setStopOutline, setStopPlace, trailCells, type PlaceLite, type PlacePick } from "@/app/mbm/actions";
import { Search as PlaceSearch, type Found } from "./PlaceSearch";

// Which version of the path engine drew a route (saved with "Route looks wrong" reports).
const PATH_ENGINE = "legs+trails+match-v27 (2026-12-04: no over a street and straight back by the stops; 2026-12-03: the last stretch on the stop's side unless your dots steadily weren't; no jog at a seam; 2026-12-03: sidewalk sides weighed along the whole walk, crossing costs, the stops' sides count; 2026-12-03: wobbles inside buildings are just GPS; 2026-12-03: the right side of the street where your dots steadily were; 2026-12-02: sidewalks meet where they really do at shallow corners; one crossing per street where your dots crossed; sidewalk side by any clear lean; hop next door by the crosswalk; up and back is one line; one side per street, clean corners; little loops you made kept; into stops from the spot in front, across by the crosswalk, out-and-backs you walked kept; no spike where a leg starts up a side street; no doors round the back; no out-and-back spurs where you turned round, standing still is one dot; walks on the sidewalk, crossing at corners; 2026-12-01: your dots' own way across, e.g. the far crosswalk; into buildings where you turned in)";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import type { Activity, Block, BusStop, LockedTrip, RoutePoint, Visit } from "@/mbm/data";
import { clock, dayRange, span } from "@/mbm/time";
import { groundFor, HtmlMarker, KEY, stylesFor, type MapLook } from "./mapBits";
import { useMapLook, useRouteColor } from "@/mbm/mapLook";
import { paintOf, type Paint, type RouteColor } from "@/mbm/mapLooks";
import { closestOnOutline, contains, entrancesOf, streetsAround, type Streets } from "@/mbm/buildings";
import { alongside } from "@/mbm/alongside";
import { fitToEntries, buildTrips, decodePolyline, joinSameBuilding, metres, type Piece, type Spot, type Trip } from "@/mbm/trips";
import { encodePolyline, snapLeg } from "@/mbm/snap";
import { splitLegs, waitSpot, type Dot } from "@/mbm/legs";
import { despike, makeTrails, smooth } from "@/mbm/trails";
import { buildingAt, nearOutline, nothingBetween } from "@/mbm/buildings";
import { isMoving } from "@/mbm/moving";
import { fitsTrusted } from "@/mbm/routefit";
import { cantMoveTo, pickIsNear } from "@/mbm/nearcheck";

// The stretch you're hovering on the day bar. moving: light up the route (Commute); still: the
// stop you were at (everything else); any: both (untracked time).
// spans: several stretches at once (arriving from a stats tile: every commute, every unmarked bit).
export type Focus = { start: number; end: number; kind: "moving" | "still" | "any"; spans?: { start: number; end: number }[] };
// A plan you're hovering on the day bar: where it'll be (at: null when it has no place).
type Pin = { title: string; location: string | null; at: { lat: number; lng: number } | null };

// The day on a map: each stop, and the trips between them (from the iPhone's dots). Stops are
// labelled with their name (yours, or the one the phone found, like "Noland Hall"). Click a stop to rename it; later
// visits there get the name by themselves. Hovering the day bar highlights where you were then.
// Someone else's day (a profile on Social): just to look at. Nothing opens to change, and nothing of
// yours is read or saved for it (your remembered routes, trails, saved drawings, buildings).
const ViewOnly = createContext(false);
// still: your own day, drawn exactly as here (your saved drawings, buildings), but only to look
// at: nothing opens, no hover bubbles (the phone app's Map: /embed/map).
const Others = createContext(false);
// (The phone app's map: the look saved to your profile, not this browser's.)
const LookFrom = createContext<MapLook | null>(null);
// Your routes' and buildings' colors (Settings → Display).
const PaintOf = createContext<Paint>(paintOf("mocha"));

export default function DayMapInner(
  props: Parameters<typeof DayMapAll>[0] & { viewOnly?: boolean; still?: boolean; look?: MapLook | null; route?: RouteColor | null },
) {
  const { viewOnly = false, still = false, look = null, route = null, ...rest } = props;
  const mine = useRouteColor();
  return (
    <ViewOnly.Provider value={viewOnly || still}>
      <Others.Provider value={viewOnly}>
        <LookFrom.Provider value={look}>
          <PaintOf.Provider value={paintOf(route ?? mine)}>
            <DayMapAll {...rest} />
          </PaintOf.Provider>
        </LookFrom.Provider>
      </Others.Provider>
    </ViewOnly.Provider>
  );
}

function DayMapAll({
  visits: phoneVisits,
  points,
  tz,
  focus,
  pin = null,
  showDots = false,
  liveColor = null,
  blocks = [],
  activities = [],
  onPointer,
  gestures = "cooperative",
  topCover = 0,
  bottomCover = 0,
  refitFrom,
  onMoving,
  dayKey,
  finished = false,
  locked = null,
  walk = null,
  follow = null,
  beside = null,
  busStops = [],
}: {
  busStops?: BusStop[]; // (103) your bus stops: a wait at one is drawn as a dot on the route
  beside?: React.ReactNode; // (the phone's full-screen map of someone's day: its bar's zoom buttons, next to "Whole day")
  walk?: { start: number; end: number; t: number; color: string } | null; // (Reflect) someone walking the route: where they are at time t
  follow?: { top: number; bottom: number; left?: number } | null; // (Reflect) the camera goes to what's lit up, clear of what covers the map
  dayKey?: string;
  finished?: boolean; // the day's over: once drawn, its routes are saved (034_locked_days.sql)
  locked?: LockedTrip[] | null; // its saved routes: drawn as they are, nothing worked out again
  gestures?: "cooperative" | "greedy" | "none"; // none: just to watch (Reflect): nothing reacts to the pointer
  topCover?: number; // px at the top covered by something floating on the map: fit the day below it
  bottomCover?: number; // px at the bottom covered (the phone app's tab bar): fit above it, buttons above it
  onMoving?: (moving: boolean) => void; // (the phone app's map: true while it pans or zooms, false once it's still)
  refitFrom?: number; // (the phone app's map: its own "whole day" button; bumping this zooms back out, and the map's own button is hidden)
  visits: Visit[];
  points: RoutePoint[];
  blocks?: Block[];
  activities?: Activity[];
  onPointer?: (spans: { start: number; end: number }[] | null) => void; // what you're pointing at, for the day bar
  tz: string;
  focus: Focus | null;
  pin?: Pin | null;
  showDots?: boolean; // every recorded dot, to see what the phone actually got
  liveColor?: string | null; // today: show where you are now, pulsing, in this color
}) {
  const viewOnly = useContext(ViewOnly);
  const [open, setOpen] = useState<Visit | null>(null);
  // (Leaving the page closes it: a page kept for going back starts without it.)
  useEffect(() => () => setOpen(null), []);
  const [refit, setRefit] = useState(0); // (bumped by "Whole day": zoom back out to all of it)
  const [moving, setMoving] = useState<Visit | null>(null); // "click where it really is"
  const [moveNote, setMoveNote] = useState<string | null>(null);
  const [movePending, runMove] = useTransition();
  // A trip you clicked: "Add as Commute" (when nothing's tracked for it), and "Route looks wrong".
  const [adding, setAdding] = useState<{ trip: Trip; x: number; y: number; untracked: boolean; below?: boolean; note?: string; report?: "writing" | "sent" } | null>(null);
  const [reportText, setReportText] = useState("");
  const [stars, setStars] = useState(0); // (rating a route: 1-5, 0 = not picked yet)
  const [addPending, runAdd] = useTransition();
  const [zoom, setZoom] = useState(15);
  const dark = useSyncExternalStore(subscribeDark, readDark, readDarkServer); // (night mode: the map too)
  const mine = useMapLook();
  const look = useContext(LookFrom) ?? mine;
  const ground = groundFor(look, dark);
  const paintHere = useContext(PaintOf); // (The Benjamin Special: streets in close in your route's color)
  // Covered in the map's own color until its pictures have loaded (then the cover fades): a new
  // map (another day) never flashes white, at night especially.
  const [painted, setPainted] = useState(false);
  // What the pointer is on: trips under it (several, where paths overlap) or a stop.
  const [pointed, setPointed] = useState<{ trips: string[]; stops: string[]; guesses?: string[]; waits?: Span[]; busName?: string | null; x: number; y: number; cover?: number; under?: number; gap?: number } | null>(null);
  const [openBus, setOpenBus] = useState<BusWait | null>(null);
  const [openWait, setOpenWait] = useState<RideWait | null>(null);
  // (103) Waiting at one of your bus stops this day: each time your dots stayed by it (35 m) a
  // minute or more. Not a stop: a dot on the route, in your route's color.
  const [busNames, setBusNames] = useState<Record<string, string>>({}); // (found just now: BusNamer)
  const box = useRef<HTMLDivElement>(null);
  // A stop whose building is known but whose spot is out on the street (GPS wanders indoors): it's
  // drawn in the middle of the building, and its routes go there.
  // Back-to-back stops in one building that you never left: one stop (trips.ts).
  const visits = useMemo(
    () => joinSameBuilding(phoneVisits, points).map((v) => (v.outline && !nearOutline(v.outline, v.lat, v.lng, 0) ? { ...v, ...middleOf(v.outline) } : v)),
    [phoneVisits, points],
  );
  const busWaits = useMemo(() => waitsAt(busStops, points, visits), [busStops, points, visits]);
  const day = useMemo(() => {
    if (!dayKey) return null;
    const r = dayRange(dayKey, tz);
    return { start: +r.start, end: +r.end };
  }, [dayKey, tz]);
  // A finished day's saved routes, unless its stops have changed since (a stop that came back,
  // like SAC on Nov 22: the saved trip ran straight through it). Then it's worked out again, and
  // saved again once drawn.
  const stale = useMemo(() => !!locked && !lockFits(locked, visits), [locked, visits]);
  const lockedNow = stale ? null : locked;
  const unlocked = useRef(false);
  useEffect(() => {
    if (!stale || !dayKey || unlocked.current) return;
    unlocked.current = true;
    unlockDay(dayKey).catch(() => undefined);
  }, [stale, dayKey]);
  const built = useMemo(() => (lockedNow ? [] : fitToEntries(buildTrips(visits, points), blocks)), [visits, points, blocks, lockedNow]);
  const filled = useFilledTrips(built, points);
  // (Through your bus stops' dots, the way a line goes into a stop's: shown only, never saved.)
  // Your stops' buildings' doors (OpenStreetMap's, kept in this browser): routes go in and out
  // by them.
  const [doors, setDoors] = useState<Doors>({});
  const [streets, setStreets] = useState<Record<string, Streets>>({});
  useEffect(() => {
    let live = true;
    const want = new globalThis.Map<string, [number, number][]>();
    for (const v of visits) if (v.outline && v.outline.length >= 3) want.set(doorKey(v.outline), v.outline);
    (async () => {
      for (const [k, o] of want) {
        if (!live) return;
        if (doors[k]) continue;
        const d = await entrancesOf(o).catch(() => undefined);
        if (live && d) setDoors((m) => (m[k] ? m : { ...m, [k]: d }));
        const st = await streetsAround(o).catch(() => undefined);
        if (live && st) setStreets((m) => (m[k] ? m : { ...m, [k]: st }));
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- (once per set of stops)
  }, [visits]);
  const trips: Trip[] = useMemo(
    () => throughBus(toStops(lockedNow ? reattach(lockedNow as unknown as Trip[], visits) : filled.trips, visits, doors, streets), busWaits),
    [lockedNow, filled.trips, visits, busWaits, doors, streets],
  );
  // (For checking drawings from the browser's console: the trips as drawn, and before the ends.)
  useEffect(() => {
    (window as unknown as { __mbm?: unknown }).__mbm = { trips, raw: filled.trips, visits, points, engine: PATH_ENGINE };
  }, [trips, filled.trips, visits, points]);
  // Waiting for a ride somewhere that isn't one of your bus stops (yet): a small ring on the route,
  // with "Make this a bus stop" tucked in its •••. (Dec 1: 4½ minutes at the stop by Memorial
  // Union, folded into the Commute, with nothing on the map to say so.)
  const someoneElse = useContext(Others);
  const rideWaits = useMemo<RideWait[]>(
    () =>
      someoneElse
        ? []
        : trips.flatMap((t) =>
            (t.waits ?? [])
              .filter((w) => w.end - w.start >= 60_000 && !busStops.some((b) => fromStop(w.at, b) <= 40))
              .map((w) => ({
                key: `${t.key}:${w.start}`,
                at: w.at,
                start: w.start,
                end: w.end,
                // (Where you went next: which side of the street's stop, for Google's.)
                next: points.find((p) => +new Date(p.at) > w.end && +new Date(p.at) <= w.end + 3 * 60_000 && metres(p, w.at) >= 60) ?? null,
              })),
          ),
    [trips, busStops, someoneElse, points],
  );
  // A finished day, all drawn: save its routes, so it's never redrawn differently later.
  const saved = useRef(false);
  useEffect(() => {
    if (lockedNow || !finished || !dayKey || !filled.settled || saved.current || !filled.trips.length) return;
    const t = setTimeout(() => {
      saved.current = true;
      const strip = (x: Trip): LockedTrip => ({
        key: x.key,
        start: x.start,
        end: x.end,
        fromId: x.fromId ?? null,
        toId: x.toId ?? null,
        pace: x.pace ?? null,
        pieces: x.pieces.map((p) => ({ path: p.path.map((s) => ({ lat: Math.round(s.lat * 1e6) / 1e6, lng: Math.round(s.lng * 1e6) / 1e6 })), missing: p.missing })),
        waits: x.waits ?? [],
      });
      lockDay(dayKey, filled.trips.map(strip)).catch(() => undefined);
    }, 4000);
    return () => clearTimeout(t);
  }, [lockedNow, finished, dayKey, filled.settled, filled.trips]);
  const others = useContext(Others);
  const buildings = usePlaceBuildings(others ? [] : visits);
  // What lights up for the hovered stretch: the trips (moving) or the stops (still) during it.
  const barLit = useMemo(() => {
    if (!focus) return null;
    // (Overlapping by more than a moment: a trip that ends just as an untracked stretch begins
    // isn't part of it.)
    const overlaps = (a: number, b: number) =>
      (focus.spans ?? [focus]).some((f) => Math.min(b, f.end) - Math.max(a, f.start) > Math.min(60_000, (f.end - f.start) / 2));
    let shown = focus.kind === "still" ? [] : trips.filter((t) => overlaps(t.start, t.end));
    // (A stretch on the move within an entry, e.g. Grabbing Chipotle's walk on to the bus stop:
    // the trip it's part of, however little of it, or the one just next to it, within 3 minutes.
    // It said "No route recorded then" with the route right there.)
    if (focus.kind === "moving" && !shown.length) {
      const f = focus;
      shown = trips.filter((t) => Math.min(t.end, f.end) > Math.max(t.start, f.start));
      if (!shown.length) {
        const gap = (t: Trip) => Math.max(0, t.start - f.end, f.start - t.end);
        const near = [...trips].sort((a, b) => gap(a) - gap(b))[0];
        if (near && gap(near) <= 3 * 60_000) shown = [near];
      }
    }
    const trip = new Set(shown.map((t) => t.key));
    const stops = new Set(
      focus.kind === "moving"
        ? []
        : visits.filter((v) => overlaps(+new Date(v.arrived_at), v.departed_at ? +new Date(v.departed_at) : Infinity)).map((v) => v.id),
    );
    return { trip, stops };
  }, [focus, trips, visits]);
  const lit = pointed ? { trip: new Set(pointed.trips), stops: new Set(pointed.stops) } : barLit;

  // Pointing at something on the map: light it up here, and tell the day bar its times.
  const point = (p: { trips: string[]; stops: string[]; guesses?: string[]; waits?: Span[]; busName?: string | null; x: number; y: number; under?: number; gap?: number } | null) => {
    // (Just to look at: no bubbles. Someone's profile still lights up what you point at, and tells
    // their bar: onPointer.)
    if (p && viewOnly && !onPointer) return;
    setPointed(p && { ...p, cover: coveredIn(box.current) });
    if (!onPointer) return;
    if (!p) return onPointer(null);
    const at = p.stops.length ? placeTime(visits.filter((v) => p.stops.includes(v.id)), blocks, activities, day, { visits, points, trips }) : null;
    const spans = [
      ...trips.filter((t) => p.trips.includes(t.key)).map((t) => ({ start: t.start, end: t.end })),
      // A place: each thing you tracked there, and each untracked stretch, outlined on its own.
      ...(at ? [...at.tracked.flatMap((t) => t.spans), ...at.untracked.filter((u) => u.end - u.start >= 60_000)] : []),
      ...(p.waits ?? []), // (a bus stop: how long you waited there)
    ];
    onPointer(spans);
  };
  const where = (e: { clientX: number; clientY: number }) => {
    const r = box.current?.getBoundingClientRect();
    return r ? { x: e.clientX - r.left, y: e.clientY - r.top } : { x: 0, y: 0 };
  };
  // A stop's bubble: always in the same place, centered over its marker (not wherever the
  // pointer came in), with room between them (gap).
  const overStop = (el: HTMLElement) => {
    const r = box.current?.getBoundingClientRect();
    const m = el.getBoundingClientRect();
    return r ? { x: m.left + m.width / 2 - r.left, y: m.top - r.top, under: m.bottom - r.top, gap: 22 } : { x: 0, y: 0 };
  };
  // Where you are now (today only): the stop you haven't left, if it's the latest thing the phone
  // knows (or the last stop, while your newest dot is still in its building); otherwise the last dot.
  const here = useMemo(() => {
    if (!liveColor) return null;
    const last = points.length ? points[points.length - 1] : null;
    const open = [...visits].reverse().find((v) => !v.departed_at);
    // You're where the phone's newest dots say once the last two both put you somewhere else, by
    // more than the phone says they could be off by (twice their accuracy), and outside the
    // stop's building. No set distance: a sharp fix across the street counts (the phone's stop
    // can lag behind it, as at the Book Store), a fuzzy indoor one doesn't.
    // (A dot the phone itself filed under the stop, "still", is you there, however far indoor GPS
    // has wandered: at Theory it drifts a block east, past Hawthorne Ct. Only a moving dot can
    // say you've gone.)
    const away = (p: RoutePoint) =>
      p.motion !== "still" &&
      +new Date(p.at) > +new Date(open!.arrived_at) &&
      p.accuracy_m != null &&
      !nearOutline(open!.outline, p.lat, p.lng, 0) &&
      // (Against where the phone has the stop, not the place's pin it's drawn at: Home!'s pin is
      // on Theory's Lake St side, you're often well inside.)
      metres(open!.gps ?? open!, p) > 2 * p.accuracy_m;
    const left = open && points.length >= 2 && away(points[points.length - 1]) && away(points[points.length - 2]);
    if (open && !left) return { at: { lat: open.lat, lng: open.lng }, when: null };
    // No stop open (the phone hasn't sent the one you're in yet, or closed the last a bit early),
    // but your newest dot is inside the last stop's building: you're there, so it's that stop
    // (Home!), not a loose dot in the middle of it.
    const prev = visits.length ? visits[visits.length - 1] : null;
    if (!open && last && prev?.outline && nearOutline(prev.outline, last.lat, last.lng, 0)) {
      return { at: { lat: prev.lat, lng: prev.lng }, when: null };
    }
    // Or every dot since you "left" it the phone files as standing still, and each is within twice
    // its accuracy of it (or in its building): you never left; it's that stop.
    if (!open && last && prev?.departed_at) {
      const since = points.filter((p) => +new Date(p.at) > +new Date(prev.departed_at!));
      const there = (p: RoutePoint) => nearOutline(prev.outline, p.lat, p.lng, 0) || metres(prev.gps ?? prev, p) <= 2 * (p.accuracy_m ?? 20);
      if (since.length && since.every((p) => p.motion === "still" && there(p))) return { at: { lat: prev.lat, lng: prev.lng }, when: null };
    }
    // Or you've just got back somewhere you were earlier today (Home!), before the phone has sent
    // the stop: your two newest dots both standing still there (in its building, or as close to
    // where the phone had it as they could be off by). No set distance, as above.
    if (!open && points.length >= 2) {
      const two = points.slice(-2);
      const back = [...visits].reverse().find((v) =>
        two.every((p) => p.motion === "still" && (nearOutline(v.outline, p.lat, p.lng, 0) || metres(v.gps ?? v, p) <= 2 * (p.accuracy_m ?? 20))),
      );
      if (back) return { at: { lat: back.lat, lng: back.lng }, when: null };
    }
    return last ? { at: { lat: last.lat, lng: last.lng }, when: last.at } : null;
  }, [liveColor, points, visits]);
  const nothingLit = !pointed && lit !== null && lit.stops.size === 0 && lit.trip.size === 0;
  const dimming = (lit !== null && !nothingLit) || !!pin?.at;
  if (!KEY) {
    return (
      <p className="grid size-full place-items-center px-6 text-center text-sm text-muted">
        Add NEXT_PUBLIC_GOOGLE_MAPS_KEY to show the map.
      </p>
    );
  }

  const all: Spot[] = [...points, ...visits].map((s) => ({ lat: s.lat, lng: s.lng }));
  // (Still being worked out: not drawn yet. A locked day's are all saved lines.)
  const loadingTrip = (t: Trip) => !lockedNow && filled.pending.has(t.key);
  const shownTrips = trips.filter((t) => !loadingTrip(t));
  const routesLoading = trips.length > shownTrips.length;
  // Dots recorded inside a stop's building are you inside it: not shown.
  const outdoorDots = points.filter((p) => !visits.some((v) => nearOutline(v.outline, p.lat, p.lng, 0)));

  return (
    <div ref={box} className="relative size-full" style={{ background: ground }} onMouseLeave={() => pointed && point(null)}>
    {all.length > 0 && !follow && refitFrom === undefined && <WholeDay bottom={bottomCover} onClick={() => setRefit((n) => n + 1)} beside={beside} />}
    <APIProvider apiKey={KEY}>
      <Map
        styles={stylesFor(zoom, dark, look, paintHere.route)}
        backgroundColor={ground}
        onTilesLoaded={() => setPainted(true)}
        onZoomChanged={(e) => setZoom(e.detail.zoom)}
        onCameraChanged={onMoving ? () => onMoving(true) : undefined}
        onIdle={onMoving ? () => onMoving(false) : undefined}
        defaultCenter={all[0] ?? { lat: 43.0731, lng: -89.4012 }}
        defaultZoom={15}
        gestureHandling={gestures}
        disableDefaultUI
        clickableIcons={false}
        draggableCursor={moving ? "crosshair" : undefined}
        onClick={(e) => {
          if (gestures === "none" || viewOnly) return;
          const at = e.detail.latLng;
          if (!moving) {
            setOpen(null); // (a click off the stop closes its popup; a drag doesn't)
            // Clicked a trip: its menu (the untracked one first, where paths overlap).
            const under = pointed ? trips.filter((x) => pointed.trips.includes(x.key)) : [];
            const t = under.find((x) => tripRow(x, blocks, activities, tz).untracked) ?? under[0];
            setReportText("");
            setStars(0);
            // (Not enough room above the click, under the bars over the map: it opens below it.)
            const below = !!pointed && pointed.y - coveredIn(box.current) < 190;
            setAdding(t && pointed ? { trip: t, x: pointed.x, y: pointed.y, below, untracked: tripRow(t, blocks, activities, tz).untracked ?? false } : null);
            return;
          }
          if (!at) return;
          const v = moving;
          setMoving(null);
          runMove(async () => {
            const no = await cantMoveTo(v.id, at.lat, at.lng);
            if (no) return setMoveNote(no);
            const res = await moveStop(v.id, at.lat, at.lng);
            setMoveNote(res.ok ? null : res.message);
            if (res.ok && v.placeId) lookedUp.delete(v.placeId); // (its building is looked up again at the new spot)
          });
        }}
        className="size-full"
      >
        {!follow && <FitTo spots={all} top={topCover} bottom={bottomCover} again={refit + (refitFrom ?? 0)} />}
        {follow && <Follow spots={followSpots(lit, visits, trips, all)} cover={follow} what={lit ? [...lit.trip, ...lit.stops].sort().join("|") : "all"} />}
        {walk && <Walker trips={trips} walk={walk} />}
        {gestures !== "none" && <PointerTrack trips={shownTrips} onHit={(hit, e, guesses) => point(hit.length ? { trips: hit, stops: [], guesses, ...where(e) } : null)} />}
        {showDots && <Dots points={outdoorDots} tz={tz} />}
        {/* The building you were in, lit up while you hover the stop (here or on the day bar). */}
        {visits.map((v) => (v.outline && lit?.stops.has(v.id) ? <Building key={`b-${v.id}`} outline={v.outline} /> : null))}
        {trips.map((t) => {
          const on = lit?.trip.has(t.key) ?? false;
          return (
            <TripLine key={t.key} pieces={t.pieces} lit={on} faded={dimming && !on} hidden={loadingTrip(t) || (!!walk && t.end > walk.start && t.start < walk.end)} />
          );
        })}
        {/* Loose ends: where a trip begins or ends away from any stop (where the phone started or
            stopped recording, or where you are now). Hover for when. */}
        {trips.flatMap((t) => {
          const ends: { at: Spot; label: string }[] = [];
          if (t.looseStart) ends.push({ at: t.looseStart, label: `Recording picks up here · ${clock(new Date(t.start), tz)}` });
          if (t.looseEnd) ends.push({ at: t.looseEnd, label: `Last recorded here · ${clock(new Date(t.end), tz)}` });
          return ends.map(({ at, label }, i) => (
            <HtmlMarker key={`${t.key}-${i}`} position={at} zIndex={0}>
              <span
                title={label}
                aria-label={label}
                className={`block size-2.5 cursor-default rounded-full border-2 border-[#9c8b7b] bg-[#faf6f0] transition-opacity ${
                  dimming && !lit?.trip.has(t.key) ? "opacity-35" : ""
                }`}
              />
            </HtmlMarker>
          ));
        })}
        {pin?.at && (
          <HtmlMarker position={pin.at} zIndex={6} passive>
            <span className="pointer-events-none flex flex-col items-center" style={{ transform: "translateY(-50%)" }}>
              <span className="mb-1 max-w-[14rem] truncate whitespace-nowrap rounded-full bg-[#3e281b] px-2.5 py-1 text-xs font-semibold text-[#faf6f0] shadow-md">
                {pin.title || "Planned"}
              </span>
              <span className="relative grid size-6 place-items-center">
                <span className="absolute inline-flex size-6 animate-ping rounded-full bg-[#d4a373] opacity-40" />
                <span className="relative size-4 rounded-full border-2 border-dashed border-[#3e281b] bg-[#faf6f0] shadow" />
              </span>
            </span>
          </HtmlMarker>
        )}
        {pin?.at && <ShowSpot at={pin.at} />}
        {here && liveColor && (
          <HtmlMarker position={here.at} zIndex={here.when ? 4 : 0} passive>
            <span className="pointer-events-none relative grid size-4 place-items-center">
              <span className="absolute inline-flex size-4 animate-ping rounded-full opacity-50" style={{ background: liveColor }} />
              {here.when && <span className="relative size-3.5 rounded-full border-2 border-[#faf6f0] shadow" style={{ background: liveColor }} />}
            </span>
          </HtmlMarker>
        )}
        {visits.map((v) => {
          const name = v.place ?? v.auto_name;
          const on = lit?.stops.has(v.id) ?? false;
          const dim = dimming && !on;
          const hovered = !viewOnly && (pointed?.stops.includes(v.id) ?? false); // (its name hides under the bubble's "what you were doing")
          return (
            <HtmlMarker key={v.id} position={{ lat: v.lat, lng: v.lng }} zIndex={on ? 3 : 1}>
              <button
                type="button"
                // Clicking it: its box opens, and the hover bubble goes (it was in the way of the box).
                onClick={() => {
                  if (gestures === "none" || viewOnly || v.arriving) return; // (not saved yet: nothing to edit)
                  point(null);
                  setOpen(v);
                }}
                onMouseEnter={(e) => gestures !== "none" && open?.id !== v.id && point({ trips: [], stops: samePlace(visits, v).map((x) => x.id), ...overStop(e.currentTarget) })}
                onMouseLeave={() => point(null)}
                aria-label={name ?? "Unnamed stop"}
                className={`flex cursor-pointer flex-col items-center transition-[opacity,transform] duration-150 ${dim ? "opacity-35" : ""} ${on ? "scale-125" : ""}`}
                style={{ transformOrigin: "bottom center" }}
              >
                {name && (
                  <span
                    className={`mb-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold shadow-sm ${
                      v.place ? "bg-[#3e281b] text-[#faf6f0]" : "bg-[#faf6f0] text-[#3e281b] ring-1 ring-[#3e281b]/30"
                    } ${hovered ? "invisible" : ""}`}
                  >
                    {name}
                  </span>
                )}
                <span
                  className={`block size-4 rounded-full border-2 border-[#3e281b] shadow ${v.place ? "bg-[#faf6f0]" : "bg-[#d4a373]"} ${
                    on ? "ring-4 ring-[#d4a373]/60" : ""
                  }`}
                />
              </button>
            </HtmlMarker>
          );
        })}
        {rideWaits.map((w) => (
          <HtmlMarker key={w.key} position={w.at} zIndex={1}>
            <WaitRing
              dim={dimming && pointed?.waits?.[0] !== w}
              onClick={() => {
                if (gestures === "none" || viewOnly) return;
                point(null);
                setOpenWait(w);
              }}
              onEnter={(el) => gestures !== "none" && openWait?.key !== w.key && point({ trips: [], stops: [], waits: [w], busName: "Wait", ...overStop(el) })}
              onLeave={() => point(null)}
            />
          </HtmlMarker>
        ))}
        {openWait && (
          <InfoWindow position={openWait.at} pixelOffset={[0, -8]} onCloseClick={() => setOpenWait(null)} headerDisabled>
            <KeepInView>
              <WaitBox wait={openWait} tz={tz} onDone={() => setOpenWait(null)} />
            </KeepInView>
          </InfoWindow>
        )}
        <BusNamer waits={busWaits} onName={(id, name) => setBusNames((n) => ({ ...n, [id]: name }))} />
        {busWaits.map((w) => (
          <HtmlMarker key={w.stop.id} position={{ lat: w.stop.lat, lng: w.stop.lng }} zIndex={2}>
            <BusDot
              name={busNames[w.stop.id] ?? w.stop.name ?? null}
              dim={dimming && pointed?.waits !== w.waits}
              on={pointed?.waits === w.waits}
              onClick={() => {
                if (gestures === "none" || viewOnly) return;
                point(null);
                setOpenBus(w);
              }}
              onEnter={(el) => gestures !== "none" && openBus?.stop.id !== w.stop.id && point({ trips: [], stops: [], waits: w.waits, busName: busNames[w.stop.id] ?? w.stop.name ?? null, ...overStop(el) })}
              onLeave={() => point(null)}
            />
          </HtmlMarker>
        ))}
        {openBus && (
          <InfoWindow position={{ lat: openBus.stop.lat, lng: openBus.stop.lng }} pixelOffset={[0, -14]} onCloseClick={() => setOpenBus(null)} headerDisabled>
            <KeepInView>
            <BusStopBox
              wait={openBus}
              name={busNames[openBus.stop.id] ?? openBus.stop.name ?? null}
              tz={tz}
              route={trips
                .filter((t) => openBus.waits.some((w) => t.start <= w.end + 60_000 && t.end >= w.start - 60_000))
                .flatMap((t) => t.pieces.filter((p) => !p.missing).map((p) => p.path))}
              onRename={(name) => setBusNames((n) => ({ ...n, [openBus.stop.id]: name }))}
              onDone={() => setOpenBus(null)}
            />
            </KeepInView>
          </InfoWindow>
        )}
        {open && (
          <InfoWindow position={{ lat: open.lat, lng: open.lng }} pixelOffset={[0, -28]} onCloseClick={() => setOpen(null)} headerDisabled>
            <KeepInView>
              <NameStop
                key={open.id}
                visit={open}
                onDone={() => setOpen(null)}
                onMove={() => {
                  setMoving(open);
                  setOpen(null);
                }}
              />
            </KeepInView>
          </InfoWindow>
        )}
      </Map>
      {/* (Below whatever floats over the top of the map, the day's bar: it used to hide under it.) */}
      {moving && (
        <div
          className="absolute inset-x-3 z-30 flex items-center justify-between gap-3 rounded-control bg-accent px-3 py-2 text-sm text-accent-ink shadow-lg"
          style={{ top: topCover + 12 }}
        >
          <span>Click where {moving.place ?? moving.auto_name ?? "this stop"} really is (in or next to the building your phone had you in)</span>
          <button type="button" onClick={() => setMoving(null)} className="rounded-control px-2 py-0.5 font-semibold hover:bg-accent-ink/10">
            Cancel
          </button>
        </div>
      )}
      {movePending && !moving && (
        <p className="absolute inset-x-3 z-30 flex items-center gap-2 rounded-control bg-paper px-3 py-2 text-sm text-ink shadow" style={{ top: topCover + 12 }}>
          <span aria-hidden="true" className="size-3.5 animate-spin rounded-full border-2 border-line border-t-ink" />
          Checking it&rsquo;s next to where your phone had you, then moving it…
        </p>
      )}
      {routesLoading && (
        <p className="pointer-events-none absolute left-1/2 z-20 -translate-x-1/2 animate-pulse rounded-full bg-paper/95 px-3 py-1 text-xs text-muted shadow ring-1 ring-line" style={{ top: topCover + 12 }}>
          Commutes loading…
        </p>
      )}
      {moveNote && !movePending && (
        <p className="absolute inset-x-3 z-30 flex items-start justify-between gap-3 rounded-control bg-paper px-3 py-2 text-sm text-danger shadow" style={{ top: topCover + 12 }}>
          <span>{moveNote}</span>
          <button type="button" onClick={() => setMoveNote(null)} aria-label="Dismiss" className="shrink-0 text-muted hover:text-ink">
            ✕
          </button>
        </p>
      )}
      {pin && !pin.at && !moving && (
        <p style={topCover ? { top: topCover + 28 } : undefined} className="pointer-events-none absolute left-3 top-3 rounded-full bg-paper/95 px-3 py-1 text-xs text-muted shadow-sm ring-1 ring-line">
          {pin.location ? `Not sure where “${pin.location.split(",")[0]}” is` : "No place set for this plan"}
        </p>
      )}
      {nothingLit && !moving && !pin && (
        // (Below the day bar when it floats over the map: it was hidden behind it.)
        <p style={follow ? { top: follow.top } : topCover ? { top: topCover + 28 } : undefined} className="pointer-events-none absolute left-3 top-3 rounded-full bg-paper/95 px-3 py-1 text-xs text-muted shadow-sm ring-1 ring-line">
          {focus?.kind === "moving" ? "No route recorded then" : "No location recorded then"}
        </p>
      )}
      {!viewOnly && <BuildingNote status={buildings} needsSql={visits.some((v) => v.place && !v.placeId)} />}
    </APIProvider>
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-[5] transition-opacity duration-500 ease-out"
      style={{ background: ground, opacity: painted ? 0 : 1 }}
    />
      {adding && (
        <div
          className={`absolute z-40 w-max -translate-x-1/2 rounded-card bg-paper p-1.5 text-sm shadow-xl shadow-ink/20 ring-1 ring-line ${adding.below ? "" : "-translate-y-full"}`}
          style={{ left: adding.x, top: adding.below ? adding.y + 14 : adding.y - 12 }}
        >
          {adding.report === "sent" ? (
            <p className="px-3 py-1.5 text-ink">
              {stars >= 4 ? "Saved. Trips like this one are drawn this way now, when their dots fit." : "Saved. Thanks: this one\u2019s a test case now."}
            </p>
          ) : adding.report === "writing" ? (
            <form
              className="flex w-[min(22rem,80vw)] flex-col gap-1.5 p-1"
              onSubmit={(e) => {
                e.preventDefault();
                const t = adding.trip;
                runAdd(async () => {
                  const res = await reportRoute({
                    start: t.start,
                    end: t.end,
                    fromId: t.fromId,
                    toId: t.toId,
                    note: reportText,
                    stars,
                    drawn: t.pieces.map((p) => p.path),
                    dots: points
                      .filter((p) => +new Date(p.at) >= t.start - 60_000 && +new Date(p.at) <= t.end + 60_000)
                      .map((p) => [p.at, p.lat, p.lng, p.accuracy_m ?? null, p.speed_mps ?? null] as [string, number, number, number | null, number | null]),
                    legs: t.pieces.flatMap((p) => (p.dots ? splitLegs(p.dots).map((l) => ({ mode: l.mode, start: l.start, end: l.end })) : [{ mode: "missing", start: t.start, end: t.end }])),
                    version: PATH_ENGINE,
                  });
                  if (res.ok) {
                    forgetPieces();
                    // Way off: drawn again with the latest rules (your report keeps the old line).
                    const orig = built.find((b) => b.key === t.key);
                    if (stars <= 2 && orig) void filled.redraw(orig, t.pieces.flatMap((p) => p.path));
                    setAdding((a) => (a ? { ...a, report: "sent", note: undefined } : a));
                    setTimeout(() => setAdding((a) => (a?.report === "sent" ? null : a)), 1600);
                  } else setAdding((a) => (a ? { ...a, note: res.message } : a));
                });
              }}
            >
              <div className="flex items-center gap-0.5 px-0.5" role="radiogroup" aria-label="How right is this route?">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={stars === n}
                    aria-label={`${n} star${n > 1 ? "s" : ""}`}
                    onClick={() => setStars(n)}
                    className={`grid size-8 place-items-center rounded-control text-xl leading-none hover:bg-surface ${n <= stars ? "text-accent" : "text-line"}`}
                  >
                    ★
                  </button>
                ))}
                <span className="ml-2 text-xs text-muted">{["How right is this route?", "Way off", "Mostly wrong", "Close", "Right", "Exactly right"][stars]}</span>
              </div>
              <label className="px-1 text-xs font-semibold text-muted" htmlFor="route-report">
                {stars && stars <= 3 ? "What\u2019s wrong with it? (optional)" : "Anything to add? (optional)"}
              </label>
              <textarea
                id="route-report"
                autoFocus
                rows={3}
                value={reportText}
                onChange={(e) => setReportText(e.target.value)}
                placeholder="I went up Lake St, not through the building…"
                className="w-full resize-none rounded-control border border-line bg-paper px-2.5 py-2 text-sm outline-none focus:border-ink"
              />
              <div className="flex justify-end gap-1">
                <button type="button" onClick={() => setAdding(null)} className="rounded-control px-2 py-1.5 text-muted hover:bg-surface">
                  Cancel
                </button>
                <button type="submit" disabled={addPending || !stars} className="rounded-control bg-accent px-3 py-1.5 font-semibold text-accent-ink disabled:opacity-60">
                  {addPending ? "Saving…" : "Save"}
                </button>
              </div>
            </form>
          ) : (
            <>
              {adding.untracked && (
                <button
                  type="button"
                  disabled={addPending}
                  onClick={() =>
                    runAdd(async () => {
                      const res = await saveBlock({ name: "Commute", start: new Date(adding.trip.start).toISOString(), end: new Date(adding.trip.end).toISOString() });
                      if (res.ok) setAdding(null);
                      else setAdding((a) => (a ? { ...a, note: res.message } : a));
                    })
                  }
                  className="rounded-control px-3 py-1.5 font-semibold text-ink hover:bg-surface"
                >
                  {addPending ? "Adding…" : `Add as Commute · ${clock(new Date(adding.trip.start), tz)} – ${clock(new Date(adding.trip.end), tz)}`}
                </button>
              )}
              <button type="button" onClick={() => setAdding((a) => (a ? { ...a, report: "writing", note: undefined } : a))} className="rounded-control px-3 py-1.5 text-ink hover:bg-surface">
                Rate this route
              </button>
              <button type="button" onClick={() => setAdding(null)} className="rounded-control px-2 py-1.5 text-muted hover:bg-surface">
                Cancel
              </button>
            </>
          )}
          {adding.note && <p className="px-3 pb-1 text-xs text-danger">{adding.note}</p>}
        </div>
      )}
      {pointed && !moving && !adding && !viewOnly && (
        <Tip
          x={pointed.x}
          y={pointed.y}
          under={pointed.under}
          gap={pointed.gap}
          cover={pointed.cover ?? 0}
          heading={!pointed.stops.length && pointed.trips.length > 1 ? `${pointed.trips.length} trips here` : undefined}
          rows={[
            ...(pointed.waits ?? []).map((w) => busRow(w, tz, pointed.busName, blocks, activities)),
            ...trips.filter((t) => pointed.trips.includes(t.key)).map((t) => tripRow(t, blocks, activities, tz, pointed.guesses?.includes(t.key))),
            ...(pointed.stops.length ? stopRows(visits.filter((v) => pointed.stops.includes(v.id)), blocks, activities, day, { visits, points, trips }) : []),
          ]}
        />
      )}
    </div>
  );
}

type Row = { key: string; color: string; title: string; detail: string; untracked?: boolean; hint?: string };

// A trip, named after the moving entry during it (Commute, or later Running…). Never after a
// still one like a class: if no moving entry covers it, it's just a trip nothing was tracked for.
// guess: the pointer's on a bit of it the phone missed (filled in along the streets): "Commute ✦".
function tripRow(t: Trip, blocks: Block[], activities: Activity[], tz: string, guess = false): Row {
  let best: Activity | undefined;
  let most = 0;
  for (const b of blocks) {
    const a = b.activity_id ? activities.find((x) => x.id === b.activity_id) : undefined;
    if (!a || !isMoving(a.name)) continue;
    const o = Math.min(t.end, b.ended_at ? +new Date(b.ended_at) : Date.now()) - Math.max(t.start, +new Date(b.started_at));
    if (o > most) [best, most] = [a, o];
  }
  return {
    key: t.key,
    color: best?.color ?? "#7f5539",
    title: `${best?.name ?? "Commute detected"}${guess ? " ✦" : ""}`,
    hint: best ? undefined : "click to add",
    detail: `${clock(new Date(t.start), tz)} – ${clock(new Date(t.end), tz)} · ${span(t.end - t.start)}`,
    untracked: !best,
  };
}

// Hovering a stop: what you were doing there (its name is already on the map), and when.
type Span = { start: number; end: number };

// Overlapping stretches joined into one (so two entries for the same time don't count twice).
function union(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const sp of [...spans].sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && sp.start <= last.end) last.end = Math.max(last.end, sp.end);
    else out.push({ ...sp });
  }
  return out;
}
const total = (spans: Span[]) => spans.reduce((n, sp) => n + sp.end - sp.start, 0);

// Your time at a place today, split the way the day bar shows it: each thing you tracked there
// (longest first), and "Untracked" for the rest. Only within this day, and never past now.
type Around = { visits: Visit[]; points: RoutePoint[]; trips: Trip[] };

function placeTime(group: Visit[], blocks: Block[], activities: Activity[], day: Span | null, around?: Around) {
  const lo = day?.start ?? -Infinity;
  const hi = Math.min(day?.end ?? Infinity, Date.now());
  const ids = new Set(group.map((v) => v.id));
  const there = union(
    group
      .map((v) => {
        const start = Math.max(lo, +new Date(v.arrived_at));
        let end = Math.min(hi, v.departed_at ? +new Date(v.departed_at) : Date.now());
        // A stop the phone ended because it stopped recording (the app was off, no dots at all
        // after it): you were still there until you're next seen moving or somewhere else.
        if (around && v.departed_at) {
          const next = Math.min(
            hi,
            ...around.visits.filter((o) => !ids.has(o.id) && +new Date(o.arrived_at) >= end).map((o) => +new Date(o.arrived_at)),
            ...around.trips.filter((t) => t.start >= end - 60_000).map((t) => t.start),
          );
          const dotsBetween = around.points.some((pt) => {
            const t = +new Date(pt.at);
            return t > end + 60_000 && t < next && metres(pt, v) > 100;
          });
          if (!dotsBetween && next > end && next - end < 3 * 3600_000) end = next;
        }
        return { start, end };
      })
      .filter((sp) => sp.end > sp.start),
  );
  const byId = new globalThis.Map(activities.map((a) => [a.id, a]));
  const each = new globalThis.Map<string, Span[]>();
  for (const b of blocks) {
    if (b.source === "location" || !b.activity_id) continue;
    const a = byId.get(b.activity_id);
    if (!a || a.name === "Commute") continue;
    const bs = +new Date(b.started_at);
    const be = b.ended_at ? +new Date(b.ended_at) : Date.now();
    for (const sp of there) {
      const start = Math.max(sp.start, bs);
      const end = Math.min(sp.end, be);
      if (end > start) each.set(a.id, [...(each.get(a.id) ?? []), { start, end }]);
    }
  }
  const tracked = [...each.entries()]
    .map(([id, spans]) => ({ activity: byId.get(id)!, spans: union(spans) }))
    .map((t) => ({ ...t, ms: total(t.spans) }))
    .filter((t) => t.ms >= 60_000)
    .sort((a, b) => b.ms - a.ms);
  // Untracked: your time there minus everything tracked.
  const covered = union(tracked.flatMap((t) => t.spans));
  const untracked: Span[] = [];
  for (const sp of there) {
    let at = sp.start;
    for (const c of covered) {
      if (c.end <= at || c.start >= sp.end) continue;
      if (c.start > at) untracked.push({ start: at, end: c.start });
      at = Math.max(at, c.end);
    }
    if (at < sp.end) untracked.push({ start: at, end: sp.end });
  }
  return { tracked, untracked, untrackedMs: total(untracked) };
}

function stopRows(group: Visit[], blocks: Block[], activities: Activity[], day: Span | null, around?: Around): Row[] {
  const { tracked, untrackedMs } = placeTime(group, blocks, activities, day, around);
  const rows: Row[] = tracked.map((t) => ({ key: t.activity.id, color: t.activity.color, title: t.activity.name, detail: span(t.ms) }));
  if (untrackedMs >= 60_000) rows.push({ key: "untracked", color: "#d6cbbd", title: "Untracked", detail: span(untrackedMs) });
  return rows;
}

// Every stop today at the same place as this one, so hovering one shows all your time there:
// the same saved place, or (when one of them isn't matched to a place yet, like the stop you're
// at right now) inside the same building, right next to it, or the same name close by.
function samePlace(visits: Visit[], v: Visit): Visit[] {
  const name = v.place ?? v.auto_name;
  const dist = (a: Visit) => Math.hypot((a.lat - v.lat) * 111_000, (a.lng - v.lng) * 111_000 * Math.cos((v.lat * Math.PI) / 180));
  return visits.filter((a) => {
    if (a.id === v.id) return true;
    if (v.placeId && a.placeId) return a.placeId === v.placeId;
    if (nearOutline(v.outline, a.lat, a.lng) || nearOutline(a.outline, v.lat, v.lng)) return true;
    if (dist(a) < 40) return true;
    return name != null && (a.place ?? a.auto_name) === name && dist(a) < 80;
  });
}

// The little speech bubble by the pointer: everything under it (overlapping paths all listed).
// (under: where the thing pointed at ends, if it's below the pointer spot, like a stop's dot;
// gap: the space between them.)
function Tip({ x, y, rows: all, heading, cover = 0, under, gap = 14 }: { x: number; y: number; rows: Row[]; heading?: string; cover?: number; under?: number; gap?: number }) {
  const viewOnly = useContext(ViewOnly);
  const rows = viewOnly ? all.map((r) => (r.hint ? { ...r, hint: undefined, title: r.title.replace("Commute detected", "On the move") } : r)) : all;
  const ref = useRef<HTMLDivElement>(null);
  // Placed once it's drawn and its size is known: above the pointer; under it when that runs into
  // the top (or what covers the map); beside it when neither fits (the bottom of the map or the
  // window cut it off).
  useLayoutEffect(() => {
    const el = ref.current;
    const box = el?.offsetParent as HTMLElement | null;
    if (!el || !box) return;
    const b = box.getBoundingClientRect();
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const topLimit = Math.max(cover, -b.top) + 8;
    const bottomLimit = Math.min(b.height, window.innerHeight - b.top) - 8;
    const aboveTop = y - gap - h;
    const belowTop = (under ?? y) + gap + 4;
    let left = x - w / 2;
    let top: number;
    if (aboveTop >= topLimit) top = aboveTop;
    else if (belowTop + h <= bottomLimit) top = belowTop;
    else {
      top = Math.max(topLimit, Math.min(y - h / 2, bottomLimit - h));
      left = x + gap + 6 + w <= b.width - 8 ? x + gap + 6 : x - gap - 6 - w;
    }
    left = Math.max(8, Math.min(left, b.width - w - 8));
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.visibility = "visible";
  });
  if (!rows.length) return null;
  return (
    <div
      ref={ref}
      role="tooltip"
      className="pointer-events-none invisible absolute left-0 top-0 z-30 w-max max-w-72 rounded-card bg-ink px-4 py-3 text-paper shadow-lg"
    >
      {heading && <p className="mb-1 text-[11px] text-paper/60">{heading}</p>}
      <ul className="flex flex-col gap-2">
        {rows.map((r) => (
          <li key={r.key} className="leading-tight">
            <p className={`flex items-center gap-1.5 text-sm font-semibold ${r.hint ? "whitespace-nowrap" : ""}`}>
              <span className="size-2 shrink-0 rounded-full ring-1 ring-paper/40" style={{ background: r.color }} />
              {r.title}
              {r.hint && <span className="whitespace-nowrap font-normal text-paper/50">· {r.hint}</span>}
            </p>
            <p className="num text-xs text-paper/70">{r.detail}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Which trips are under the pointer (within ~10 px of their line), as it moves over the map.
// (guesses: the ones where the pointer is on a bit the phone missed, filled in.)
function PointerTrack({ trips, onHit }: { trips: Trip[]; onHit: (keys: string[], e: { clientX: number; clientY: number }, guesses: string[]) => void }) {
  const map = useMap();
  useEffect(() => {
    if (map) (window as unknown as { __mbmMap?: unknown }).__mbmMap = map;
  }, [map]);
  const report = useRef(onHit); // the latest callback, without re-listening every render
  useEffect(() => {
    report.current = onHit;
  }, [onHit]);
  useEffect(() => {
    if (!map) return;
    let frame = 0;
    let last = "";
    const move = map.addListener("mousemove", (e: google.maps.MapMouseEvent) => {
      const dom = e.domEvent as MouseEvent | undefined;
      const at = e.latLng;
      if (!dom || !at) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const proj = map.getProjection();
        const zoom = map.getZoom();
        if (!proj || zoom == null) return;
        const k = 2 ** zoom;
        const px = (s: Spot | google.maps.LatLng) => {
          const p = proj.fromLatLngToPoint(s)!;
          return { x: p.x * k, y: p.y * k };
        };
        const c = px(at);
        const near = (a: { x: number; y: number }, b: { x: number; y: number }) => {
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const len = dx * dx + dy * dy;
          const u = len ? Math.max(0, Math.min(1, ((c.x - a.x) * dx + (c.y - a.y) * dy) / len)) : 0;
          return Math.hypot(a.x + u * dx - c.x, a.y + u * dy - c.y);
        };
        const under = (p: Piece) => {
          let prev = px(p.path[0]);
          for (let i = 1; i < p.path.length; i++) {
            const cur = px(p.path[i]);
            if (near(prev, cur) < 10) return true;
            prev = cur;
          }
          return false;
        };
        const hitTrips = trips.filter((t) => t.pieces.some(under));
        const hit = hitTrips.map((t) => t.key);
        const guesses = hitTrips.filter((t) => t.pieces.some((p) => p.missing && !plainly(p.path) && under(p))).map((t) => t.key);
        const sig = hit.join("|") + "/" + guesses.join("|");
        if (sig === last && !hit.length) return;
        last = sig;
        report.current(hit, dom, guesses);
      });
    });
    const out = map.addListener("mouseout", () => {
      cancelAnimationFrame(frame);
      last = "";
    });
    return () => {
      cancelAnimationFrame(frame);
      move.remove();
      out.remove();
    };
  }, [map, trips]);
  return null;
}

// Trips drawn as realistically as we can, piece by piece. Stretches the phone recorded are
// snapped onto the real paths and roads (solid; see snap.ts). Bits it missed are filled in and
// stay dashed: a whole missed trip uses a walk you recorded before between the same two places,
// otherwise Google's walking route. Answers are kept in this browser.
// (useFilledTrips: what it reads and saves, yours; or nothing, for someone else's day.)
const YOURS = { trailCells, savedDrawings, saveDrawing, trustedRoutes, pastDrawings, rememberedRoute };
const LOOK_ONLY = {
  trailCells: (async () => []) as unknown as typeof trailCells,
  savedDrawings: (async () => ({})) as unknown as typeof savedDrawings,
  saveDrawing: (async () => undefined) as unknown as typeof saveDrawing,
  trustedRoutes: (async () => []) as unknown as typeof trustedRoutes,
  pastDrawings: (async () => []) as unknown as typeof pastDrawings,
  rememberedRoute: (async () => null) as unknown as typeof rememberedRoute,
};

function useFilledTrips(trips: Trip[], points: RoutePoint[]): { trips: Trip[]; settled: boolean; pending: Set<string>; redraw: (t: Trip, rated?: Spot[]) => Promise<void> } {
  // (Someone else's day: drawn from its own dots only, and nothing saved.)
  const others = useContext(Others);
  const io = others ? LOOK_ONLY : YOURS;
  const [again, setAgain] = useState(0); // (bumped by redraw: work out the forgotten pieces)
  const [better, setBetter] = useState<Record<string, Spot[]>>({});
  const [doneKeys, setDoneKeys] = useState<Set<string>>(() => new Set()); // (pieces worked out, drawn better or not)
  const [guessed, setGuessed] = useState<Set<string>>(() => new Set()); // (recorded pieces with too few dots: filled in, so a guess)
  const asked = useRef(new Set<string>());
  const tries = useRef(new globalThis.Map<string, number>()); // (pieces the matching server couldn't be asked about)
  // Trips you rated way off this visit: drawn again from scratch, not from an earlier line between
  // the same places (that's how the rated line came straight back).
  const fromScratch = useRef(new Set<string>());
  // Your trails around the day (trails.ts), learned from your walks before it. Fetched once per
  // day; the pieces wait for them (a few hundred ms) so they're drawn the learned way first time.
  const [trails, setTrails] = useState<{ day: string; center: ReturnType<typeof makeTrails> } | null>(null);
  const dayOf = points.length ? points[0].at.slice(0, 10) : "";
  useEffect(() => {
    if (!points.length || trails?.day === dayOf) return;
    let lat0 = Infinity, lat1 = -Infinity, lng0 = Infinity, lng1 = -Infinity; // prettier-ignore
    for (const p of points) {
      lat0 = Math.min(lat0, p.lat);
      lat1 = Math.max(lat1, p.lat);
      lng0 = Math.min(lng0, p.lng);
      lng1 = Math.max(lng1, p.lng);
    }
    const pad = 0.002;
    io.trailCells({ minLat: lat0 - pad, maxLat: lat1 + pad, minLng: lng0 - pad, maxLng: lng1 + pad }, points[0].at)
      .catch(() => [])
      .then((cells) => setTrails({ day: dayOf, center: makeTrails(cells) }));
  }, [io, points, dayOf, trails?.day]);
  const ready = !points.length || trails?.day === dayOf;
  // (Answers are kept even if the trips change meanwhile: each piece is only asked about once.)
  useEffect(() => {
    if (!ready) return;
    const center = trails?.center ?? null;
    // Lines already saved for these pieces (061): drawn exactly that way, on every reload and
    // device. Asked once for the lot.
    const fresh = trips.flatMap((t) => t.pieces.map((_, i) => ({ t, i }))).filter(({ t, i }) => !asked.current.has(pieceKey(t, i)));
    const savedP = fresh.length ? io.savedDrawings(fresh.map(({ t, i }) => drawKey(t, i))).catch(() => ({}) as Awaited<ReturnType<typeof savedDrawings>>) : null;
    for (const t of trips) {
      t.pieces.forEach(async (p, i) => {
        const key = pieceKey(t, i);
        if (asked.current.has(key)) return;
        asked.current.add(key);
        const dk = drawKey(t, i);
        // Drawn in this browser before the 2026-11-22 change, for a piece whose ends haven't
        // changed: that's the line you saw (the Spring St one with its divot). It wins, and
        // replaces whatever was saved for it since.
        const before = keptPieceBefore(key);
        if (before?.path) {
          setBetter((m) => ({ ...m, [key]: noOvershoot(before.path!, p) }));
          if (before.guess) setGuessed((g) => new Set(g).add(key));
          keepPiece(key, before.path, before.guess);
          void io.saveDrawing({ key: dk, path: before.path, guess: before.guess, fromId: t.fromId, toId: t.toId, dots: p.dots?.length ?? 0, spread: spreadOf(p.dots), replace: true })
            .then(() => forgetBefore(key)) // (once saved for everywhere, its old copy's done)
            .catch(() => {});
          setDoneKeys((d) => new Set(d).add(key));
          return;
        }
        const saved = savedP ? (await savedP)[dk] : undefined;
        if (saved && saved.path.length >= 2) {
          setBetter((m) => ({ ...m, [key]: noOvershoot(saved.path, p) }));
          if (saved.guess) setGuessed((g) => new Set(g).add(key));
          keepPiece(key, saved.path, saved.guess);
          setDoneKeys((d) => new Set(d).add(key));
          return;
        }
        // (Drawn in this browser by the way before, for a piece whose ends haven't changed: kept,
        // rather than worked out again and maybe drawn worse.)
        const local = keptPiece(key);
        if (local) {
          // (Worked out in this browser before 061: saved for everywhere else too.)
          if (local.path) {
            setBetter((m) => ({ ...m, [key]: noOvershoot(local.path!, p) }));
            if (local.guess) setGuessed((g) => new Set(g).add(key));
            keepPiece(key, local.path, local.guess);
          }
          if (local.path) void io.saveDrawing({ key: dk, path: local.path, guess: local.guess, fromId: t.fromId, toId: t.toId, dots: p.dots?.length ?? 0, spread: spreadOf(p.dots) }).catch(() => {});
          setDoneKeys((d) => new Set(d).add(key));
          return;
        }
        let retrying = false;
        try {
        const a = p.path[0];
        const b = p.path[p.path.length - 1];
        let path: Spot[] | null = null;
        let guessedNow = false;
        let later = false; // (the matching server couldn't be asked just now: see below)
        // A whole trip between two stops: routes you gave 4-5 stars between their places (055).
        const whole = t.pieces.length === 1 && t.fromId && t.toId;
        // Then earlier trips' saved lines between the same places (061): a trip you make often
        // is drawn the same way each time, when your dots fit it.
        const trusted = whole
          ? [
              ...(await io.trustedRoutes(t.fromId!, t.toId!).catch(() => [])),
              ...(fromScratch.current.has(t.key) ? [] : await io.pastDrawings(t.fromId!, t.toId!, PATH_ENGINE.slice(0, 24)).catch(() => [])),
            ].map((r) => ({ ...r, line: r.reversed ? [...r.line].reverse() : r.line }))
          : [];
        // Your dots fit one (by their own accuracy, both ways round: routefit.ts): drawn that way.
        const fit = !p.missing && p.dots ? trusted.find((r) => fitsTrusted(p.dots!, r.line, r.spread)) : undefined;
        // (Either way, on the side of the street your dots were on: alongside.ts.)
        if (fit) path = [a, ...alongside(fit.line.slice(1, -1), p.dots!), b];
        else if (!p.missing) {
          // Only the dots you recorded are snapped, not the stops at either end: snapping to a stop's
          // pin would route you to whatever door the map knows (the library's west entrance) instead
          // of the way you actually went in. The ends join straight from your first / last dot.
          // Leg by leg (walk, bike, ride, waiting at a stop: legs.ts), each matched its own way; a
          // wait is just where you stood, so a bus stop never turns into a detour.
          // (The path is [the stop, the door you left by] + your dots + [the next stop].)
          const head = p.path.slice(0, Math.max(0, p.path.length - (p.dots?.length ?? 0) - (p.ends?.to ? 1 : 0)));
          // Walks are first pulled onto your usual line (your trails), then matched to real paths
          // and sidewalks (snap.ts): GPS beside buildings drifts 15-30 m into them, and a route
          // never goes through a building. Your dots still win where they're far from any path
          // (a real shortcut the map doesn't know). Unmatched (the server can't say): your dots,
          // smoothed when they're good ones.
          const legs = (p.dots ? splitLegs(p.dots) : []).map((l) =>
            center && l.mode === "walk" ? { ...l, dots: center.center(l.dots), known: center.known(l.dots) } : { ...l, known: 0 },
          );
          const drawn = await Promise.all(
            legs.map(async (l, li) => {
              if (l.mode === "wait") return [waitSpot(l)];
              // (The first leg walked out of a stop, the last into one: their sides of the street count.)
              const ends = { from: li === 0 && p.ends?.from ? a : undefined, to: li === legs.length - 1 && p.ends?.to ? b : undefined };
              const matched = await snapLeg(l.dots, l.mode, () => (later = true), ends);
              if (matched) return matched;
              // Not on any path the map knows: your dots, their GPS zigzags evened out, as a curve.
              return l.mode === "walk" && (l.known >= 0.6 || trustworthy(l.dots)) ? curve(l.dots, true) : curve(l.dots);
            }),
          );
          const sure = (s: Spot) => !!p.dots?.some((d) => (d.acc ?? 99) <= 20 && (d.speed ?? 0) >= 1 && metres(d, s) < 4);
          const body = despike(drawn.flat(), sure);
          // Hardly any dots for a real distance (one or two: the phone barely saw the trip): that's
          // a gap, not a straight line through whatever's between. Filled in like one, below.
          const thin = (p.dots?.length ?? 0) < 3 && metres(a, b) >= 120;
          if (!thin && legs.length && body.length >= 2) {
            // Joined back to where it really starts and ends. A long way from the last dot to the
            // stop (the phone said you'd arrived while you were still walking up): along the
            // paths, not a straight line through whatever's between.
            // (Not when the paths go far round: then the short straight bit is the better guess.)
            // (Turning straight back on itself is never the way you walked: Google ends a route on
            // the nearest path, sometimes a few steps past the spot and back, which drew a stub
            // sticking out of Steenbock on Nov 23. And a way round that's much longer than the gap
            // isn't how you got there either: a box around the lawn for a 40 m walk up. Then
            // straight across.)
            // Never straight through a building, though (a gap the phone left: leaving Yume on Nov 30
            // it was drawn diagonally through the block). When a building's in the way, the way
            // round is taken even when it's longer (up to 3x and a bit); your own dots still go
            // wherever you really went.
            const joinTo = async (from: Spot, to: Spot) => {
              const straight = metres(from, to);
              if (straight <= 15) return [];
              const blocked = async () => (await nothingBetween([from.lat, from.lng], [to.lat, to.lng])) === false;
              if (straight <= 40 && !(await blocked())) return [];
              const found = await walkingRoute(from, to).catch(() => null);
              const way = found ? noReversals(found) : null;
              const long = way ? way.slice(1).reduce((t, s, i) => t + metres(way[i], s), 0) : Infinity;
              if (way && long <= straight * 1.6 + 20) return way;
              if (way && long <= straight * 3 + 150 && (await blocked())) return way;
              return [];
            };
            const first = head.length ? head[head.length - 1] : null;
            const lead = first && metres(first, body[0]) > 15 ? await joinTo(first, body[0]) : [];
            const tail = p.ends?.to ? await joinTo(body[body.length - 1], b) : [];
            path = tidyEnds(arriveOnce(despike([...head, ...lead, ...alongside(body, p.dots ?? []), ...tail, ...(p.ends?.to ? [b] : [])], sure)), sure);
          }
          if (thin) {
            // (Too few dots to check a trusted route against: still the best guess, dashed.)
            const remembered = trusted[0]?.line.slice(1, -1) ?? (whole ? await io.rememberedRoute(t.fromId!, t.toId!).catch(() => null) : null);
            const found = remembered ?? (await gapRoute(t, i, a, b));
            if (found) {
              setGuessed((g) => new Set(g).add(key));
              guessedNow = true;
              path = [a, ...found, b];
            }
          }
        } else if (p.missing && metres(a, b) >= 120) {
          const remembered = trusted[0]?.line.slice(1, -1) ?? (whole ? await io.rememberedRoute(t.fromId!, t.toId!).catch(() => null) : null);
          // (Joined to both ends: the route found starts and ends on the nearest street, which left
          // a little gap to where your dots stop and start again.)
          const found = remembered ?? (await gapRoute(t, i, a, b));
          path = found ? [a, ...found, b] : null;
        }
        if (path && path.length >= 2) setBetter((m) => ({ ...m, [key]: noOvershoot(path!, p) }));
        // The matching server was busy or unreachable: your raw dots are shown for now, but not
        // kept as this trip's line (on Nov 30 a busy moment saved the wobbly dots for good, right
        // after a redraw). Asked again in a minute.
        // (Not counted as done meanwhile, so the day isn't locked with them either. After a few
        // tries it's left as is for this visit, still unsaved.)
        if (later) {
          const n = (tries.current.get(key) ?? 0) + 1;
          tries.current.set(key, n);
          if (n <= 5) {
            retrying = true;
            setTimeout(() => {
              asked.current.delete(key);
              setAgain((x) => x + 1);
            }, 60_000);
          }
          return;
        }
        keepPiece(key, path && path.length >= 2 ? path : null, guessedNow);
        if (path && path.length >= 2)
          void io.saveDrawing({ key: dk, path, guess: guessedNow, fromId: t.fromId, toId: t.toId, dots: p.dots?.length ?? 0, spread: spreadOf(p.dots) }).catch(() => {});
        } finally {
          if (!retrying) setDoneKeys((d) => new Set(d).add(key));
        }
      });
    }
  }, [io, trips, ready, trails, again]);
  // Rated way off: this trip's lines are forgotten (here, in this browser, and saved) and worked out again.
  // (rated: the line you rated, so earlier saved copies of it go too.)
  const redraw = async (t: Trip, rated: Spot[] = []) => {
    const keys = t.pieces.map((_, i) => pieceKey(t, i));
    fromScratch.current.add(t.key);
    await forgetDrawings(t.pieces.map((_, i) => drawKey(t, i))).catch(() => {});
    await forgetDrawingsLike(t.fromId, t.toId, rated).catch(() => {});
    for (const k of keys) {
      asked.current.delete(k);
      forgetBefore(k);
      try {
        localStorage.removeItem(keptId(k));
      } catch {}
    }
    const drop = <T,>(m: Record<string, T>) => Object.fromEntries(Object.entries(m).filter(([k]) => !keys.includes(k)));
    setBetter((m) => drop(m));
    setGuessed((g) => new Set([...g].filter((k) => !keys.includes(k))));
    setDoneKeys((d) => new Set([...d].filter((k) => !keys.includes(k))));
    setAgain((n) => n + 1);
  };
  const filled = useMemo(
    () =>
      trips.map((t) => {
        const pieces = t.pieces.map((p, i) => {
          const k = pieceKey(t, i);
          const kept = better[k] ? undefined : keptPiece(k);
          if (kept?.path) return { ...p, path: kept.path, ...(kept.guess ? { missing: true } : {}) };
          if (!better[k]) return (p.dots?.length ?? 0) < 3 && !p.missing && p.path.length >= 2 && metres(p.path[0], p.path[p.path.length - 1]) >= 120 ? { ...p, missing: true } : p;
          return { ...p, path: better[k], ...(guessed.has(k) ? { missing: true } : {}) };
        });
        // A missed bit runs from where the piece before it is drawn to end, to where the next one
        // is drawn to start (those were snapped or pulled onto your path, so they're not quite at
        // the raw dots any more): no little gaps where they meet.
        return {
          ...t,
          pieces: pieces.map((p, i) => {
            if (!p.missing || p.path.length < 2) return p;
            const before = pieces[i - 1]?.path;
            const after = pieces[i + 1]?.path;
            const path = [...p.path];
            if (before?.length) path[0] = before[before.length - 1];
            if (after?.length) path[path.length - 1] = after[0];
            return { ...p, path };
          }),
        };
      }),
    [trips, better, guessed],
  );
  // Every piece worked out (for saving a finished day's routes).
  const settled = trips.every((t) => t.pieces.every((_, i) => doneKeys.has(pieceKey(t, i)) || !!keptPiece(pieceKey(t, i)))) && (ready || trips.every((t) => t.pieces.every((_, i) => !!keptPiece(pieceKey(t, i)))));
  // Trips with a piece not worked out yet: not drawn at all meanwhile (their raw dots joined up
  // aren't a route), with "Commutes loading" on the map instead.
  const pending = useMemo(
    () => new Set(trips.filter((t) => t.pieces.some((_, i) => { const k = pieceKey(t, i); return !better[k] && !doneKeys.has(k) && !keptPiece(k); })).map((t) => t.key)),
    [trips, better, doneKeys],
  );
  return { trips: filled, settled, pending, redraw };
}

// A piece's finished drawing, kept in this browser: a reload draws it straight away instead of
// wiggly dots that snap into place a moment later. Keyed by the piece (what it covers) and the
// way routes are drawn (PATH_ENGINE): a changed trip or a new engine works it out again.
// "none": worked out, nothing better than the dots. Rating a route clears them all (a trusted
// route can change how other trips between those places are drawn).
type KeptPiece = { path: Spot[] | null; guess: boolean };
const keptId = (k: string) => `mbm-piece:${PATH_ENGINE}:${k}`;
function keptPiece(k: string): KeptPiece | undefined {
  try {
    const v = localStorage.getItem(keptId(k));
    if (!v) return undefined;
    if (v === "none") return { path: null, guess: false };
    const guess = v.startsWith("g:");
    return { path: decodePolyline(guess ? v.slice(2) : v, 6), guess };
  } catch {
    return undefined;
  }
}
// The way routes were drawn before (only the ends into buildings changed since): its copies
// still count for pieces whose ends are the same.
const ENGINE_BEFORE = "legs+trails+match-v2 (2026-11-18: your dots win on your own paths)";
function keptPieceBefore(k: string): KeptPiece | undefined {
  try {
    const v = localStorage.getItem(`mbm-piece:${ENGINE_BEFORE}:${k}`);
    if (!v || v === "none") return undefined;
    const guess = v.startsWith("g:");
    return { path: decodePolyline(guess ? v.slice(2) : v, 6), guess };
  } catch {
    return undefined;
  }
}

function forgetBefore(k: string) {
  try {
    localStorage.removeItem(`mbm-piece:${ENGINE_BEFORE}:${k}`);
  } catch {}
}

function keepPiece(k: string, path: Spot[] | null, guess: boolean) {
  try {
    // (Finished days are saved with the day itself: these only matter for days still going. A
    // lot of them piled up: start over rather than fill the browser's storage.)
    let n = 0;
    for (let i = 0; i < localStorage.length; i++) if (localStorage.key(i)?.startsWith("mbm-piece:")) n++;
    if (n > 1500) forgetPieces();
    localStorage.setItem(keptId(k), path ? (guess ? "g:" : "") + encodePolyline(path, 6) : "none");
  } catch {}
}
function forgetPieces() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith("mbm-piece:")) localStorage.removeItem(k);
    }
  } catch {}
}

// A piece, by what it covers (so a changed trip asks again only for pieces that changed).
// A route that goes into a building ends at its wall, the way you went in (trips.ts); from there
// it's carried straight on to the stop's dot inside, so the line meets the stop. (Only drawn
// here: what's saved and matched is the way to the building.)
// Right by a stop, no wandering: within 30 m of either end, a line that goes a fifth further
// than straight there (out to a corner of a path and back, a door and back to the pin) is
// drawn straight instead. Leaving Yume on Nov 30, a little stub stuck out by the door.
// (And a line that reaches the stop's pin and then wanders off and back, ends the first time it
// gets there: walking home to Wisconsin Lutheran on Nov 30, the way round the building to its
// door went on past the pin and back, a stub sticking out of the stop. Same at the start.)
function arriveOnce(path: Spot[]): Spot[] {
  const cut = (p: Spot[]) => {
    const end = p[p.length - 1];
    const k = p.findIndex((s, i) => i > 0 && i < p.length - 1 && metres(s, end) <= 3);
    return k >= 0 ? [...p.slice(0, k), end] : p;
  };
  if (path.length < 3) return path;
  return cut(cut(path).reverse()).reverse();
}

// Into a building the way your dots went in, not round it: the matched sidewalk sometimes runs on
// past where you turned in (Dec 1: you went in on the right side, but the line carried on down
// the sidewalk, round the bottom of the building, and back up inside it to the stop, a zigzag).
// When the line passes within 20 m of your last dot and then goes a long way round to the
// building, it turns in there instead, straight to the wall. Same at the start, with your first
// dot. (Shown this way for lines already saved too: it only cuts, never adds a way.)
function noOvershoot(path: Spot[], p: Piece): Spot[] {
  const d = p.dots;
  if (!d?.length || path.length < 4) return path;
  const cut = (line: Spot[], dot: Spot) => {
    const end = line[line.length - 1];
    const k = Math.cos((dot.lat * Math.PI) / 180);
    let best: { j: number; q: Spot; m: number } | null = null;
    for (let j = 0; j + 2 < line.length; j++) {
      const a = line[j], b = line[j + 1];
      const ax = (a.lng - dot.lng) * k, ay = a.lat - dot.lat, bx = (b.lng - dot.lng) * k, by = b.lat - dot.lat;
      const len = (bx - ax) ** 2 + (by - ay) ** 2;
      const u = len ? Math.max(0, Math.min(1, -(ax * (bx - ax) + ay * (by - ay)) / len)) : 0;
      const q = { lat: a.lat + u * (b.lat - a.lat), lng: a.lng + u * (b.lng - a.lng) };
      const m = metres(q, dot);
      if (!best || m < best.m) best = { j, q, m };
    }
    if (!best || best.m > 20) return line;
    // (Unless your dots went that way too: up State St a bit from Target and back, Dec 2, was cut
    // out and drawn as a triangle. Two dots or more on the bit it would cut, 25 m+ from where it
    // turns in, and it was really walked.)
    const cutOff = line.slice(best.j + 1);
    const q0 = best.q;
    const walked = d.filter((x) => metres(x, q0) > 25 && cutOff.some((s, i) => i > 0 && toSegment(x, cutOff[i - 1], s) <= 15)).length >= 2;
    if (walked) return line;
    let rest = metres(best.q, line[best.j + 1]);
    for (let i = best.j + 1; i + 1 < line.length; i++) rest += metres(line[i], line[i + 1]);
    return rest > metres(best.q, end) * 1.5 + 15 ? [...line.slice(0, best.j + 1), best.q, end] : line;
  };
  let out = path;
  if (p.ends?.to) out = cut(out, d[d.length - 1]);
  if (p.ends?.from) out = cut([...out].reverse(), d[0]).reverse();
  return out;
}

function tidyEnds(path: Spot[], keep?: (s: Spot) => boolean): Spot[] {
  const fix = (p: Spot[]) => {
    // (Up to the last point still within 30 m: straightening further could cut across a block.)
    let k = 0;
    while (k + 1 < p.length && metres(p[k + 1], p[0]) <= 30) k++;
    if (k < 2) return p;
    // (Not a little loop your own dots made: see despike.)
    if (keep && p.slice(1, k).some(keep)) return p;
    let along = 0;
    for (let i = 1; i <= k; i++) along += metres(p[i - 1], p[i]);
    return along > metres(p[0], p[k]) * 1.2 + 4 ? [p[0], ...p.slice(k)] : p;
  };
  if (path.length < 3) return path;
  return fix(fix(path).reverse()).reverse();
}

type Doors = Record<string, [number, number, boolean][]>;
const doorKey = (o: [number, number][]) => `${o.length}:${o[0][0].toFixed(6)},${o[0][1].toFixed(6)}`;

function toStops(trips: Trip[], visits: Visit[], doors: Doors = {}, streets: Record<string, Streets> = {}): Trip[] {
  const byId = new globalThis.Map(visits.map((v) => [v.id, v]));
  return trips.map((t) => {
    const from = t.fromId ? byId.get(t.fromId) : undefined;
    const to = t.toId ? byId.get(t.toId) : undefined;
    if (!t.pieces.length || (!from && !to)) return t;
    const pieces = t.pieces.map((p) => ({ ...p, path: [...p.path] }));
    const doorsOf = (v: Visit) => (v.outline && v.outline.length >= 3 ? doors[doorKey(v.outline)] : undefined);
    const streetsOf = (v: Visit) => (v.outline && v.outline.length >= 3 ? streets[doorKey(v.outline)] : undefined);
    // A quick hop next door the phone didn't see (no dots at all) across a street: by the nearest
    // crosswalk, wall to wall. (Walgreens to the Book Store, Dec 2, 18 seconds: the guess cut
    // diagonally through the middle of Lake and State.)
    if (from && to && pieces.length === 1 && pieces[0].missing && metres(from, to) <= 150) {
      const st = streetsOf(to) ?? streetsOf(from);
      const wallOf = (v: Visit, near: Spot): Spot => {
        if (!v.outline || v.outline.length < 3) return { lat: v.lat, lng: v.lng };
        const [la, ln] = closestOnOutline(v.outline, near.lat, near.lng);
        return { lat: la, lng: ln };
      };
      if (st?.roads.length && acrossRoad(wallOf(from, to), wallOf(to, from), st.roads)) {
        let pick: { c: Spot; cost: number } | null = null;
        for (const [la, ln] of st.crossings) {
          const c = { lat: la, lng: ln };
          const a = wallOf(from, c), b = wallOf(to, c);
          if (acrossRoad(a, c, st.roads, 4) || acrossRoad(c, b, st.roads, 4)) continue;
          const cost = metres(a, c) + metres(c, b);
          if (!pick || cost < pick.cost) pick = { c, cost };
        }
        if (pick && pick.cost <= metres(from, to) * 3 + 60) {
          pieces[0].path = [{ lat: from.lat, lng: from.lng }, wallOf(from, pick.c), ...overCrosswalk(pick.c, st.roads, wallOf(from, pick.c)), wallOf(to, pick.c), { lat: to.lat, lng: to.lng }];
          return { ...t, pieces };
        }
        // (Kitty-corner, across two streets: by two crosswalks, one over each.)
        let two: { c1: Spot; c2: Spot; cost: number } | null = null;
        const xs = st.crossings.map(([la, ln]) => ({ lat: la, lng: ln })).filter((c) => metres(c, from) <= 120 || metres(c, to) <= 120);
        for (const c1 of xs) {
          const a = wallOf(from, c1);
          if (acrossRoad(a, c1, st.roads, 4)) continue;
          for (const c2 of xs) {
            if (c2 === c1 || metres(c1, c2) < 5) continue;
            const b = wallOf(to, c2);
            if (acrossRoad(c1, c2, st.roads, 4) || acrossRoad(c2, b, st.roads, 4)) continue;
            const cost = metres(a, c1) + metres(c1, c2) + metres(c2, b);
            if (!two || cost < two.cost) two = { c1, c2, cost };
          }
        }
        if (two && two.cost <= metres(from, to) * 3 + 60) {
          pieces[0].path = [{ lat: from.lat, lng: from.lng }, wallOf(from, two.c1), ...overCrosswalk(two.c1, st.roads, wallOf(from, two.c1)), ...overCrosswalk(two.c2, st.roads, two.c1), wallOf(to, two.c2), { lat: to.lat, lng: to.lng }];
          return { ...t, pieces };
        }
      }
    }
    if (to) {
      const last = pieces[pieces.length - 1];
      const st = streetsOf(to);
      if (st?.roads.length && last.dots?.length) last.path = toGoalSide(last.path, last.dots, to, st.roads);
      last.path = byTheFront(last.path, to, last.dots, doorsOf(to), st);
    }
    if (from) pieces[0].path = byTheFront([...pieces[0].path].reverse(), from, pieces[0].dots && [...pieces[0].dots].reverse(), doorsOf(from), streetsOf(from)).reverse();
    const first = pieces[0].path;
    const last = pieces[pieces.length - 1].path;
    if (from && first.length && metres(first[0], from) > 2) first.unshift({ lat: from.lat, lng: from.lng });
    if (to && last.length && metres(last[last.length - 1], to) > 2) last.push({ lat: to.lat, lng: to.lng });
    // Over a street and straight back (see noBackAndForth), by the stops, where the GPS is still
    // settling: across the whole trip, joins between pieces too.
    const roads = [...(from ? (streetsOf(from)?.roads ?? []) : []), ...(to ? (streetsOf(to)?.roads ?? []) : [])];
    if (roads.length) {
      const flat = pieces.flatMap((p) => p.path);
      const fixed = noBackAndForth(flat, roads);
      if (fixed !== flat) {
        let at = 0;
        for (const p of pieces) {
          p.path = fixed.slice(at, at + p.path.length);
          at += p.path.length;
        }
      }
    }
    return { ...t, pieces };
  });
}

// Over a street and straight back, a few steps along the far side (under 45 m): GPS, not you.
// Coming out of Hamel (Dec 3) the dots dipped 20 m into University Ave for six seconds and came
// back: the line went down into the street, along it and back up, then crossed for real at the
// corner. (And up N Lake St at Fitch Ct, a little divot over and back.) Nobody crosses a street
// to walk 30 m and cross back. So that bit is put back on the near side, mirrored over the street
// (the same shape, just this side). Points stay as many as they were (pieces are cut back by count).
function noBackAndForth(path: Spot[], roads: [number, number][][]): Spot[] {
  if (path.length < 4) return path;
  const k = Math.cos((path[0].lat * Math.PI) / 180);
  const X = (s: Spot) => [s.lng * k * 111320, s.lat * 110540] as const;
  // Which roads each step of the line crosses.
  const crossed = (a: Spot, b: Spot) => roads.map((rd, ri) => (acrossRoad(a, b, [rd]) ? ri : -1)).filter((ri) => ri >= 0);
  const steps = path.map((p, i) => (i ? crossed(path[i - 1], p) : []));
  const along = path.map(() => 0);
  for (let i = 1; i < path.length; i++) along[i] = along[i - 1] + metres(path[i - 1], path[i]);
  const out = [...path];
  let changed = false;
  for (let i = 1; i < path.length; i++) {
    for (const ri of steps[i]) {
      // The next step that crosses the same road again.
      let j = i + 1;
      while (j < path.length && !steps[j].includes(ri)) j++;
      if (j >= path.length || along[j - 1] - along[i] > 45) continue;
      // Crossing anything else in between: a real way somewhere (over and on), not back and forth.
      if (steps.slice(i + 1, j).some((x) => x.length)) continue;
      // The far side bit: points i..j-1. Mirror each over the road's nearest stretch.
      const rd = roads[ri];
      for (let m = i; m < j; m++) {
        const [px, py] = X(out[m]);
        let best: { qx: number; qy: number; d: number } | null = null;
        for (let n = 1; n < rd.length; n++) {
          const [ax, ay] = X({ lat: rd[n - 1][0], lng: rd[n - 1][1] });
          const [bx, by] = X({ lat: rd[n][0], lng: rd[n][1] });
          const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
          const u = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
          const qx = ax + u * dx, qy = ay + u * dy;
          const d = Math.hypot(px - qx, py - qy);
          if (!best || d < best.d) best = { qx, qy, d };
        }
        if (!best || best.d > 25) continue;
        const mx = 2 * best.qx - px, my = 2 * best.qy - py;
        out[m] = { lat: my / 110540, lng: mx / (k * 111320) };
        changed = true;
      }
      i = j; // (past it)
      break;
    }
  }
  return changed ? out : path;
}

// The last stretch up to a stop, along the street across from it: put on the stop's side when
// your dots there don't really say otherwise. Next to tall buildings the GPS drifts across the
// street the closer you get (Dec 3: up N Lake St to Theory, the dots slid 2, 9, 16, 23 m west),
// and the match followed them up the far sidewalk, then crossed to Theory at the end. You'd crossed
// at the corner and walked up Theory's side. So: the stretch (30 m or more, alongside one street,
// the stop on the other side of it) is mirrored over to the stop's side, crossing where it began.
// Kept as it is when your dots were steadily on the far side (most of them, well over), not drifting.
function toGoalSide(path: Spot[], dots: Dot[], stop: Visit, roads: [number, number][][]): Spot[] {
  if (path.length < 3) return path;
  const k = Math.cos((stop.lat * Math.PI) / 180) * 111320;
  const X = (s: { lat: number; lng: number }) => ({ x: (s.lng - stop.lng) * k, y: (s.lat - stop.lat) * 110540 });
  const back = (p: { x: number; y: number }): Spot => ({ lat: stop.lat + p.y / 110540, lng: stop.lng + p.x / k });
  // The street segment nearest the end of the line.
  const end = X(path[path.length - 1]);
  let road: { a: { x: number; y: number }; b: { x: number; y: number }; d: number } | null = null;
  for (const r of roads) {
    for (let i = 1; i < r.length; i++) {
      const a = X({ lat: r[i - 1][0], lng: r[i - 1][1] }), b = X({ lat: r[i][0], lng: r[i][1] });
      const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
      if (l2 < 1) continue;
      const u = Math.max(0, Math.min(1, ((end.x - a.x) * dx + (end.y - a.y) * dy) / l2));
      const d = Math.hypot(end.x - (a.x + u * dx), end.y - (a.y + u * dy));
      if (!road || d < road.d) road = { a, b, d };
    }
  }
  if (!road || road.d > 25) return path;
  const R = road;
  const dx = R.b.x - R.a.x, dy = R.b.y - R.a.y, l = Math.hypot(dx, dy);
  const side = (p: { x: number; y: number }) => (dx * (p.y - R.a.y) - dy * (p.x - R.a.x)) / l; // (signed: left of the street +)
  const goal = side({ x: 0, y: 0 });
  if (Math.abs(goal) < 3) return path;
  // Back from the end while the line runs along this street on the far side (2-25 m over, and
  // heading along it, not across). (From its last point across the street: the line's own last
  // bit, over to the stop's wall, is already on the stop's side.)
  let e = path.length - 1;
  while (e > 0 && Math.sign(side(X(path[e]))) === Math.sign(goal)) e--;
  if (e === 0) return path;
  let j = e;
  while (j > 0) {
    const p = X(path[j]), q = X(path[j - 1]);
    const off = side(q);
    const ux = q.x - p.x, uy = q.y - p.y, ul = Math.hypot(ux, uy) || 1;
    const along = Math.abs((ux * dx + uy * dy) / (ul * l));
    if (Math.sign(off) === Math.sign(goal) || Math.abs(off) < 2 || Math.abs(off) > 25 || (ul > 3 && along < 0.8)) break;
    j--;
  }
  let len = 0;
  for (let i = j + 1; i <= e; i++) len += metres(path[i - 1], path[i]);
  if (len < 30) return path;
  // Your dots alongside that stretch: steadily on the far side (two thirds of them 8 m+ over, and
  // not growing as you went: that's the drift)? Then they're right.
  const seg = path.slice(j, e + 1);
  const lo = Math.min(...seg.map((p) => p.lat)) - 0.0002, hi = Math.max(...seg.map((p) => p.lat)) + 0.0002;
  const lo2 = Math.min(...seg.map((p) => p.lng)) - 0.0002, hi2 = Math.max(...seg.map((p) => p.lng)) + 0.0002;
  const W = dotWorth(dots);
  const inBox = dots.map((d) => d.lat >= lo && d.lat <= hi && d.lng >= lo2 && d.lng <= hi2);
  const near = dots.filter((_, i) => inBox[i]).map((d) => side(X(d)) * -Math.sign(goal));
  if (worthOf(W.filter((_, i) => inBox[i])) >= 2.75) {
    const far = near.filter((o) => o >= 8).length;
    const third = Math.max(1, Math.floor(near.length / 3));
    const first = near.slice(0, third).reduce((t, x) => t + x, 0) / third;
    const lastT = near.slice(-third).reduce((t, x) => t + x, 0) / third;
    const drifting = lastT > first + 6;
    if (far >= (near.length * 2) / 3 && !drifting) return path;
  }
  const mirror = (p: Spot) => {
    const P = X(p);
    const o = side(P);
    return back({ x: P.x + (dy / l) * 2 * o, y: P.y - (dx / l) * 2 * o });
  };
  return [...path.slice(0, j + 1), ...seg.map(mirror), ...path.slice(e + 1)];
}

// Into a building by its front: the side facing the way you came, from the point on your way
// that's closest to it, not a straight line from wherever the street bit ended (that went
// through the building next door into Target, Dec 2). Unless your dots say clearly you went in
// another side: the last one sure enough of itself (within its own accuracy of the wall), and
// that door well apart from the front one. (path ends at the stop; reversed for leaving.)
function byTheFront(path: Spot[], stop: Visit, dots?: { lat: number; lng: number; acc?: number | null }[], doors?: [number, number, boolean][], streets?: Streets): Spot[] {
  const o = stop.outline;
  if (!o || o.length < 3 || path.length < 2) return path;
  const onWall = (p: Spot) => {
    const [la, ln] = closestOnOutline(o, p.lat, p.lng);
    return metres(p, { lat: la, lng: ln }) < 1 || contains(o, p.lat, p.lng);
  };
  // (The way itself: not the bit already at or in the building.)
  let k = path.length;
  while (k > 1 && onWall(path[k - 1])) k--;
  const way = path.slice(0, k);
  if (way.length < 1) return path;
  // Spots along the way's last stretch, every few metres, from the end back: (segment, spot).
  // (Not only its corners: a long straight bit of State St had none in front of Target, so the
  // line went in from 50 m down the street, a long diagonal; Dec 2.)
  const along: { i: number; at: Spot }[] = [];
  // (Including the stretch from the way's end to where it met the wall: leaving Target, the walk
  // up State St and back started right at its door, and with that stretch left out the pass back
  // by the door was nearer, and the walk up and back was cut off; Dec 2.)
  for (let i = way.length - 1; i >= Math.max(0, way.length - 12); i--) {
    const nxt = way[i + 1] ?? path[k];
    if (nxt) {
      const n = Math.min(40, Math.floor(metres(way[i], nxt) / 3));
      for (let j = n; j >= 1; j--) along.push({ i, at: { lat: way[i].lat + ((nxt.lat - way[i].lat) * j) / (n + 1), lng: way[i].lng + ((nxt.lng - way[i].lng) * j) / (n + 1) } });
    }
    along.push({ i, at: way[i] });
  }
  // The point on the way closest to the building, and the wall facing it. (From the end back: a
  // point further back only wins if it's much closer, a quarter. Going up State St and back past
  // Target, the pass back in front of it was as close as the first, and won: the walk up and
  // back was cut off.)
  let best: { i: number; at: Spot; door: Spot; m: number } | null = null;
  for (const c of along) {
    const [la, ln] = closestOnOutline(o, c.at.lat, c.at.lng);
    const door = { lat: la, lng: ln };
    const m = metres(c.at, door);
    if (!best || m < best.m * 0.75) best = { i: c.i, at: c.at, door, m };
  }
  if (!best) return path;
  // In from the way: straight to the wall, unless that's across a street (the way stayed on the
  // far side). Then by the nearest crosswalk, the way you'd cross: along to it, over, and to the
  // wall from there. (Lake St to the Book Store, Dec 2: straight over mid-block.)
  const goIn = (i: number, at: Spot, door: Spot): Spot[] => {
    const head = [...way.slice(0, i + 1), ...(metres(way[i], at) > 0.5 ? [at] : [])];
    if (!streets?.roads.length || !acrossRoad(at, door, streets.roads)) return [...head, door];
    let pick: { i: number; q: Spot; c: Spot; wall: Spot; cost: number } | null = null;
    for (const [la, ln] of streets.crossings) {
      const c = { lat: la, lng: ln };
      if (metres(c, door) > 90) continue;
      const [wa, wn] = closestOnOutline(o, la, ln);
      const wall = { lat: wa, lng: wn };
      if (acrossRoad(c, wall, streets.roads, 4)) continue; // (the crosswalk's on another street)
      let q: { i: number; at: Spot; m: number } | null = null;
      for (const x of along) {
        const m = metres(x.at, c);
        if (!q || m < q.m) q = { i: x.i, at: x.at, m };
      }
      if (!q || q.m > 30) continue;
      const cost = q.m + metres(c, wall);
      if (!pick || cost < pick.cost) pick = { i: q.i, q: q.at, c, wall, cost };
    }
    if (!pick || pick.cost > metres(at, door) * 3 + 60) return [...head, door];
    return [...way.slice(0, pick.i + 1), ...(metres(way[pick.i], pick.q) > 0.5 ? [pick.q] : []), ...overCrosswalk(pick.c, streets.roads, pick.q), pick.wall];
  };
  // Its doors, where OpenStreetMap has them: the one closest to your way (the main door if it's
  // about as close), else the one your last dot is clearly at.
  if (doors?.length) {
    const d0 = dots?.[dots.length - 1];
    const sure = d0 && doors.find((d) => metres({ lat: d[0], lng: d[1] }, d0) <= (d0.acc ?? 30));
    let pick: { i: number; at: Spot; door: Spot; m: number } | null = null;
    for (const d of sure ? [sure] : doors) {
      const door = { lat: d[0], lng: d[1] };
      for (const c of along) {
        const m = metres(c.at, door) * (d[2] ? 0.8 : 1);
        if (!pick || m < pick.m * 0.75) pick = { i: c.i, at: c.at, door, m };
      }
    }
    // (Only a door about as near as the nearest wall: Morgridge Hall's one mapped door is round
    // the back, 60 m from where you went in on University Ave, and the line cut across the lawn
    // to it. A door more than 25 m further than the wall is some other door.)
    if (pick && pick.m <= best.m + 25) return goIn(pick.i, pick.at, pick.door);
  }
  // Your dots say another side?
  const d = dots?.[dots.length - 1];
  if (d && !contains(o, d.lat, d.lng)) {
    const [la, ln] = closestOnOutline(o, d.lat, d.lng);
    const theirs = { lat: la, lng: ln };
    const acc = d.acc ?? 30;
    if (metres(d, theirs) <= acc && metres(theirs, best.door) > 2 * acc) return path;
  }
  return goIn(best.i, best.at, best.door);
}

// A crosswalk's two ends (6 m either side of the road, square across it), nearer one first: from
// the side `from` is on. So the line walks up to the crosswalk on its own side and goes straight
// over, not diagonally through the corner. (Just the crosswalk if its road isn't known.)
function overCrosswalk(c: Spot, roads: [number, number][][], from: Spot): Spot[] {
  const k = Math.cos((c.lat * Math.PI) / 180) * 111320;
  const X = (s: { lat: number; lng: number }) => ({ x: (s.lng - c.lng) * k, y: (s.lat - c.lat) * 110540 });
  let best: { d: number; dx: number; dy: number } | null = null;
  for (const r of roads) {
    for (let i = 1; i < r.length; i++) {
      const a = X({ lat: r[i - 1][0], lng: r[i - 1][1] }), b = X({ lat: r[i][0], lng: r[i][1] });
      const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
      if (l2 < 0.01) continue;
      const u = Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / l2));
      const d = Math.hypot(a.x + u * dx, a.y + u * dy);
      if (!best || d < best.d) best = { d, dx: dx / Math.sqrt(l2), dy: dy / Math.sqrt(l2) };
    }
  }
  if (!best || best.d > 4) return [c];
  const f = X(from);
  const side = Math.sign(-best.dy * f.x + best.dx * f.y) || 1; // (which side of the road `from` is)
  const end = (sgn: number) => ({ lat: c.lat + (best!.dx * 6 * sgn) / 110540, lng: c.lng + (-best!.dy * 6 * sgn) / k });
  return [end(side), c, end(-side)];
}

// Does the straight line from a to b cross one of these roads? (Ends trimmed by `trim` metres:
// a crosswalk sits on the road it crosses.)
function acrossRoad(a: Spot, b: Spot, roads: [number, number][][], trim = 0): boolean {
  const len = metres(a, b);
  if (len <= 2 * trim + 1) return false;
  const f = trim / len;
  const p = { lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f };
  const q = { lat: b.lat + (a.lat - b.lat) * f, lng: b.lng + (a.lng - b.lng) * f };
  const k = Math.cos((a.lat * Math.PI) / 180);
  const X = (s: { lat: number; lng: number }) => [s.lng * k, s.lat] as const;
  const [px, py] = X(p), [qx, qy] = X(q);
  const side = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  for (const r of roads) {
    for (let i = 1; i < r.length; i++) {
      const [ux, uy] = X({ lat: r[i - 1][0], lng: r[i - 1][1] });
      const [vx, vy] = X({ lat: r[i][0], lng: r[i][1] });
      const d1 = side(px, py, qx, qy, ux, uy), d2 = side(px, py, qx, qy, vx, vy);
      const d3 = side(ux, uy, vx, vy, px, py), d4 = side(ux, uy, vx, vy, qx, qy);
      // (Touching counts: a line through the very corner, where two streets' lines meet at a
      // node, crosses both. Walgreens to the Book Store went diagonally over Lake and State.)
      if (d1 * d2 <= 0 && d3 * d4 <= 0 && !(d1 === 0 && d2 === 0)) return true;
    }
  }
  return false;
}

// A piece as saved (061): the way routes are drawn, and its own dots (first, last, how many),
// or for a piece with none, its trip and times; plus its ends to ~10 m. Steady across reloads:
// it only changes when the trip's dots do.
const drawKey = (t: Trip, i: number) => {
  const p = t.pieces[i];
  const f = (s: Spot) => `${s.lat.toFixed(4)},${s.lng.toFixed(4)}`;
  const ends = `${f(p.path[0])}>${f(p.path[p.path.length - 1])}`;
  const d = p.dots;
  const what = d?.length ? `d:${d[0].t}:${d[d.length - 1].t}:${d.length}` : `m:${t.key}:${Math.round(t.start / 60000)}:${Math.round(t.end / 60000)}:${i}`;
  return `${PATH_ENGINE.slice(0, 24)}|${what}|${ends}`;
};

// How sure the phone was for these dots: their median accuracy (metres).
function spreadOf(dots?: { acc?: number | null }[]): number | null {
  const a = (dots ?? []).map((d) => d.acc).filter((v): v is number => typeof v === "number").sort((x, y) => x - y);
  return a.length ? a[Math.floor(a.length / 2)] : null;
}

const pieceKey = (t: Trip, i: number) => {
  const p = t.pieces[i].path;
  const f = (s: Spot) => `${s.lat.toFixed(5)},${s.lng.toFixed(5)}`;
  return `${t.key}:${p.length}:${f(p[0])}:${f(p[p.length - 1])}:${t.pieces[i].missing ? "m" : "r"}`;
};

// Google's walking route between two spots (Routes API; it has to be allowed on the key).
// (mode DRIVE for a trip you made by car or bus: walking directions take crosswalks and paths a
// car never would.)
// heading: the way you were going at each end (degrees), so a car route starts off that way (from
// a point on a divided road, Google otherwise may start down the other side and turn round).
async function walkingRoute(a: Spot, b: Spot, mode: "WALK" | "DRIVE" = "WALK", heading: { from?: number | null; to?: number | null } = {}): Promise<Spot[] | null> {
  const hv = (h?: number | null) => (mode === "DRIVE" && h != null ? Math.round(((h % 360) + 360) % 360) : null);
  const h0 = hv(heading.from);
  const h1 = hv(heading.to);
  const id = `mbm-${mode === "WALK" ? "walk" : "drive"}:${a.lat.toFixed(4)},${a.lng.toFixed(4)}>${b.lat.toFixed(4)},${b.lng.toFixed(4)}${h0 != null || h1 != null ? `@${h0 ?? ""},${h1 ?? ""}` : ""}`;
  try {
    const kept = localStorage.getItem(id);
    if (kept) return JSON.parse(kept) as Spot[];
  } catch {}
  try {
    const at = (s: Spot, h: number | null) => ({ location: { latLng: { latitude: s.lat, longitude: s.lng }, ...(h != null ? { heading: h } : {}) } });
    const res = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": KEY!, "X-Goog-FieldMask": "routes.polyline.encodedPolyline" },
      body: JSON.stringify({ origin: at(a, h0), destination: at(b, h1), travelMode: mode }),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { routes?: { polyline?: { encodedPolyline?: string } }[] };
    const line = body.routes?.[0]?.polyline?.encodedPolyline;
    if (!line) return null;
    const path = [a, ...decodePolyline(line), b];
    try {
      localStorage.setItem(id, JSON.stringify(path));
    } catch {}
    return path;
  } catch {
    return null;
  }
}

// A bit the phone missed, filled in along the streets (driving directions for a car trip), heading
// off the way you were going and arriving the way you went on. If the directions still go out of
// their way and come back past where they started (a U-turn down the road), that loop is cut off:
// from the last time they pass by the start (within its dot's accuracy), to the first time they
// reach the end.
async function gapRoute(t: Trip, i: number, a: Spot, b: Spot): Promise<Spot[] | null> {
  const before = t.pieces[i - 1]?.dots ?? [];
  const after = t.pieces[i + 1]?.dots ?? [];
  const bearing = (p: Spot, q: Spot) => (Math.atan2((q.lng - p.lng) * Math.cos((p.lat * Math.PI) / 180), q.lat - p.lat) * 180) / Math.PI;
  // (The way you were going: from a dot a little way back, so GPS wobble doesn't decide it.)
  const way = (dots: Dot[], atEnd: boolean) => {
    if (dots.length < 2) return null;
    const ref = atEnd ? dots[dots.length - 1] : dots[0];
    const list = atEnd ? [...dots].reverse() : dots;
    const other = list.find((d) => metres(d, ref) >= 2 * (ref.acc ?? 10));
    if (!other) return null;
    return atEnd ? bearing(other, ref) : bearing(ref, other);
  };
  const car = byCar(t);
  // By car: start from where the drive before it is drawn to end (its dots matched to the road),
  // not the last raw dot. The phone's stand-in dots drift off the road (on Nov 22, 70 m up a side
  // street off University Ave), and directions from there went round the block to get back.
  // (The same match as drawing it: kept in this browser, so asking again is instant.)
  let from = a;
  if (car && before.length >= 3) {
    const legs = splitLegs(before);
    const last = legs[legs.length - 1];
    if (last?.mode === "ride") {
      const matched = await snapLeg(last.dots, "ride").catch(() => null);
      const end = matched?.[matched.length - 1];
      if (end && metres(end, a) <= Math.max(50, 2 * (before[before.length - 1].acc ?? 25))) from = end;
    }
  }
  const path = await walkingRoute(from, b, car ? "DRIVE" : "WALK", car ? { from: way(before, true), to: way(after, false) } : {});
  if (!path) return null;
  if (path.length < 3) return from === a ? path : [from, ...path];
  const tolA = Math.max(25, before[before.length - 1]?.acc ?? 25);
  const tolB = Math.max(25, after[0]?.acc ?? 25);
  let j = 0;
  for (let k = 1; k < path.length; k++) if (metres(path[k], from) <= tolA) j = k;
  let e = path.length - 1;
  for (let k = j + 1; k < path.length; k++)
    if (metres(path[k], b) <= tolB) {
      e = k;
      break;
    }
  const kept = unloop(path.slice(j, e + 1), Math.max(tolA, tolB));
  return from === a ? kept : [from, ...kept];
}

// Directions that go round a block and come back to nearly where they were (a car turning round
// because the start was put on the wrong side of a divided road, Nov 22 at Farley Ave): the loop
// is cut out. A loop: two points of the route close together (within twice the dots' accuracy,
// 80 to 100 m: about a block's width) with at least four times that much route between them.
// A path that goes somewhere and comes straight back the same way (out and back, ending within a
// quarter of the way out from where it turned): the out-and-back left out.
function noReversals(path: Spot[]): Spot[] {
  const out: Spot[] = [];
  for (const p of path) {
    out.push(p);
    while (out.length >= 3) {
      const [a, b, c] = out.slice(-3);
      const ab = metres(a, b);
      const bc = metres(b, c);
      if (ab > 3 && bc > 3 && metres(a, c) < 0.25 * Math.min(ab, bc)) out.splice(out.length - 2, 1);
      else break;
    }
  }
  return out;
}

export function unloop(path: Spot[], tol: number): Spot[] {
  const near = Math.min(100, Math.max(80, 2 * tol));
  const along = [0];
  for (let k = 1; k < path.length; k++) along.push(along[k - 1] + metres(path[k - 1], path[k]));
  const out: Spot[] = [];
  for (let i = 0; i < path.length; i++) {
    out.push(path[i]);
    // The furthest point further on that comes back close to this one, after a long way round.
    let skip = -1;
    for (let k = path.length - 1; k > i + 1; k--) {
      const chord = metres(path[i], path[k]);
      if (chord <= near && along[k] - along[i] >= 4 * Math.max(chord, near / 2)) {
        skip = k;
        break;
      }
    }
    if (skip > 0) i = skip - 1;
  }
  return out;
}

// Made by car or bus: its dots went faster than anyone walks or runs (legs.ts calls it a ride),
// or overall it went at more than a run.
function byCar(t: Trip) {
  if (t.pieces.some((p) => p.dots && splitLegs(p.dots).some((l) => l.mode === "ride"))) return true;
  return (t.pace ?? 0) > 4;
}

// A trip: always a solid line. Where the way is really a guess (the phone missed it), hovering
// that bit says so ("Commute ✦"). Lit = the hovered stretch (thicker, caramel); faded = the rest of the day
// while hovering. hidden: being drawn in by Reflect right now (it draws its own).
function TripLine({ pieces, lit, faded, hidden = false }: { pieces: Piece[]; lit: boolean; faded: boolean; hidden?: boolean }) {
  if (hidden) return null;
  return pieces.map((p, i) => (
    <Fragment key={i}>
      <Route path={p.path} dashed={false} lit={lit} faded={faded} />
    </Fragment>
  ));
}


// A bit the phone missed, but where there's no real doubt which way you went (a wait at a bus
// stop, a few blocks along one street): drawn solid like the rest. It counts as plain when it's
// short (150 m or less), or when the way filled in for it is under a kilometre and barely longer
// than a straight line (one obvious route, no turns to guess). Anything longer or twistier stays
// dashed.
function plainly(path: Spot[]): boolean {
  if (path.length < 2) return true;
  const straight = metres(path[0], path[path.length - 1]);
  if (straight <= 150) return true;
  if (path.length === 2) return false; // (a straight line drawn for want of anything better)
  let along = 0;
  for (let i = 1; i < path.length; i++) along += metres(path[i - 1], path[i]);
  return along <= 1000 && along <= straight * 1.3 + 40;
}

function Route({ path, dashed, lit, faded }: { path: Spot[]; dashed: boolean; lit: boolean; faded: boolean }) {
  const map = useMap();
  const maps = useMapsLibrary("maps");
  const paint = useContext(PaintOf);
  useEffect(() => {
    if (!map || !maps) return;
    const color = lit ? paint.lit : paint.route;
    const opacity = lit ? 1 : faded ? 0.3 : 0.85;
    const weight = lit ? 7 : 4;
    const line = new maps.Polyline({
      path,
      map,
      clickable: false,
      strokeColor: color,
      strokeWeight: weight,
      zIndex: lit ? 2 : 1,
      // Dashed: no line, just a repeating dash along it.
      strokeOpacity: dashed ? 0 : opacity,
      icons: dashed
        ? [{ icon: { path: "M 0,-1 0,1", strokeColor: color, strokeOpacity: opacity, strokeWeight: weight - 1, scale: 3 }, offset: "0", repeat: "14px" }]
        : undefined,
    });
    return () => line.setMap(null);
  }, [map, maps, path, dashed, lit, faded, paint]);
  return null;
}

// A building's outline, filled in.
function Building({ outline }: { outline: [number, number][] }) {
  const map = useMap();
  const maps = useMapsLibrary("maps");
  const paint = useContext(PaintOf);
  useEffect(() => {
    if (!map || !maps) return;
    const shape = new maps.Polygon({
      map,
      paths: outline.map(([lat, lng]) => ({ lat, lng })),
      strokeColor: paint.edge,
      strokeOpacity: 0.9,
      strokeWeight: 2,
      fillColor: paint.fill,
      fillOpacity: 0.45,
      clickable: false,
      zIndex: 0,
    });
    return () => shape.setMap(null);
  }, [map, maps, outline, paint]);
  return null;
}

// Every recorded dot, small, with its time on hover (one map layer, so thousands are fine).
function Dots({ points, tz }: { points: RoutePoint[]; tz: string }) {
  const map = useMap();
  const maps = useMapsLibrary("maps");
  useEffect(() => {
    if (!map || !maps) return;
    const layer = new maps.Data({ map });
    for (const p of points) {
      const acc = p.accuracy_m != null ? ` · ±${Math.round(p.accuracy_m)} m` : "";
      layer.add({ geometry: { lat: p.lat, lng: p.lng }, properties: { title: `${clock(p.at, tz)}${acc}` } });
    }
    layer.setStyle((f) => ({
      title: String(f.getProperty("title")),
      icon: { path: google.maps.SymbolPath.CIRCLE, scale: 3, fillColor: "#3e281b", fillOpacity: 0.9, strokeColor: "#faf6f0", strokeWeight: 1 },
      zIndex: 3,
    }));
    return () => layer.setMap(null);
  }, [map, maps, points, tz]);
  return null;
}

// Your places' buildings: looked up (OpenStreetMap) for any place that doesn't have one yet, one
// at a time in the background, and saved: from this browser, or the website's server if the
// browser can't get through. Then a stop is "at" a place when it's in that building, however
// big; the next phone sync redoes the day that way. Each place is looked up once per visit to
// the page (it keeps going even when the page refreshes itself).
const lookedUp = new Set<string>();
// (A place OpenStreetMap didn't answer for: left alone for 6 hours on this browser, so the page
// isn't forever "finding" the same few.)
const RETRY_MS = 6 * 3600_000;
function triedLately(id: string) {
  try {
    return Date.now() - Number(localStorage.getItem(`mbm-building-tried:${id}`) ?? 0) < RETRY_MS;
  } catch {
    return false;
  }
}
function triedNow(id: string) {
  try {
    localStorage.setItem(`mbm-building-tried:${id}`, String(Date.now()));
  } catch {}
}
type BuildingStatus = { looking: number; found: number; none: number; busy: number; problem?: string };

function usePlaceBuildings(visits: Visit[]): BuildingStatus | null {
  const router = useRouter();
  const [status, setStatus] = useState<BuildingStatus | null>(null);
  useEffect(() => {
    const todo = new globalThis.Map<string, { lat: number; lng: number }>(); // (Map here is the map component)
    for (const v of visits) if (v.placeId && v.placeNeedsOutline && !lookedUp.has(v.placeId) && !triedLately(v.placeId)) todo.set(v.placeId, { lat: v.lat, lng: v.lng });
    // Unnamed stops of 8 minutes or more get their building too (once: it's saved), up to 12 a day.
    const stops = new globalThis.Map<string, { lat: number; lng: number }>();
    for (const v of visits) {
      const long = (v.departed_at ? +new Date(v.departed_at) : Date.now()) - +new Date(v.arrived_at) >= 8 * 60_000;
      if (!v.placeId && v.stopNeedsOutline && long && !lookedUp.has(`stop:${v.id}`) && stops.size < 12) stops.set(v.id, { lat: v.lat, lng: v.lng });
    }
    for (const id of stops.keys()) lookedUp.add(`stop:${id}`);
    if (stops.size)
      (async () => {
        let saved = false;
        for (const [id, at] of stops) {
          // (Only a building it's in: a stop outside one, on the sidewalk, is outdoors.)
          const outline = await buildingAt(at.lat, at.lng, undefined, 25, true).catch(() => undefined);
          if (outline === undefined) lookedUp.delete(`stop:${id}`); // (couldn't reach it: next time)
          else if ((await setStopOutline(id, outline).catch(() => ({ ok: false }))).ok && outline) saved = true;
          await new Promise((r) => setTimeout(r, 1200));
        }
        if (saved) router.refresh();
      })();
    if (!todo.size) return;
    for (const id of todo.keys()) lookedUp.add(id);
    (async () => {
      await Promise.resolve();
      setStatus((s) => ({ found: 0, none: 0, busy: 0, ...s, looking: (s?.looking ?? 0) + todo.size }));
      let saved = false;
      for (const [id, at] of todo) {
        let result: string = "busy";
        const outline = await buildingAt(at.lat, at.lng, undefined, 45).catch(() => undefined);
        if (outline !== undefined) {
          const res = await setPlaceOutline(id, outline).catch((e: Error) => ({ ok: false as const, message: e.message }));
          result = res.ok ? (outline ? "found" : "none") : res.message;
        } else {
          result = await lookupPlaceOutline(id, at.lat, at.lng).catch(() => "busy"); // (try from the server)
        }
        if (result === "found") saved = true;
        if (result === "busy") triedNow(id); // (OpenStreetMap didn't answer: again in a few hours, quietly)
        setStatus((s) => {
          const n = { found: 0, none: 0, busy: 0, looking: 1, ...s };
          n.looking = Math.max(0, n.looking - 1);
          if (result === "found") n.found++;
          else if (result === "none") n.none++;
          else if (result === "busy") n.busy++;
          else n.problem = result;
          return n;
        });
        await new Promise((r) => setTimeout(r, 1200));
      }
      if (saved) router.refresh();
    })();
  }, [visits, router]);
  return status;
}

// A small note on the map while buildings are being looked up (and if it couldn't).
function BuildingNote({ status, needsSql }: { status: BuildingStatus | null; needsSql: boolean }) {
  if (needsSql) status = { looking: 0, found: 0, none: 0, busy: 0, problem: "Buildings are off: run 032_places_by_building.sql in Supabase." };
  if (!status) return null;
  // (Looking happens quietly in the background: only say when it found some, or something's wrong.)
  const text = status.problem ? status.problem : !status.looking && status.found ? `Found ${status.found} building${status.found === 1 ? "" : "s"}.` : null;
  if (!text) return null;
  return <div className="pointer-events-none absolute bottom-8 left-1/2 z-10 max-w-[80%] -translate-x-1/2 rounded-control bg-paper/95 px-3 py-1.5 text-xs text-ink shadow ring-1 ring-line">{text}</div>;
}

// Zooms to show the whole day: when the day opens (not every time new dots come in from the
// phone, so the map doesn't jump while you look around).
function FitTo({ spots, top = 0, bottom = 0, again = 0 }: { spots: Spot[]; top?: number; bottom?: number; again?: number }) {
  const map = useMap();
  const core = useMapsLibrary("core");
  const key = spots.length ? `${spots[0].lat},${spots[0].lng}` : "";
  useEffect(() => {
    if (!map || !core || spots.length === 0) return;
    if (spots.length === 1) {
      map.setCenter(spots[0]);
      map.setZoom(17);
      return;
    }
    const bounds = new core.LatLngBounds();
    for (const s of spots) bounds.extend(s);
    map.fitBounds(bounds, top || bottom ? { top: top + 32, right: 48, bottom: bottom + 48, left: 48 } : 48);
    // Stops all in one place (the same building all day): don't zoom in past the building and
    // its neighbours.
    const once = core.event.addListenerOnce(map, "idle", () => {
      if ((map.getZoom() ?? 0) > 17) map.setZoom(17);
    });
    return () => once.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only for a new day (or a new cover)
  }, [map, core, key, top, bottom, again]);
  return null;
}

// A planned spot off the edge of the map: moved into view (only when it's off screen, so the map
// doesn't jump about while you hover along the bar).
function ShowSpot({ at }: { at: Spot }) {
  const map = useMap();
  useEffect(() => {
    if (!map) return;
    const b = map.getBounds();
    if (b && !b.contains(at)) map.panTo(at);
  }, [map, at]);
  return null;
}

// (Reflect) What the camera should show: what's lit up (the stops, the routes), else the whole day.
function followSpots(lit: { trip: Set<string>; stops: Set<string> } | null, visits: Visit[], trips: Trip[], all: Spot[]): Spot[] {
  if (!lit) return all;
  const out: Spot[] = [];
  for (const v of visits) if (lit.stops.has(v.id)) out.push({ lat: v.lat, lng: v.lng });
  for (const t of trips) if (lit.trip.has(t.key)) for (const p of t.pieces) for (const s of p.path) out.push(s);
  return out.length ? out : all;
}

// (Reflect) The camera glides to the spots: one place, close in (a block or so around it); several,
// all of them, clear of the bubbles over the top and bottom of the map.
// (what: which things those are. A route's line can arrive or get better while it plays, its
// spots changing: for the same thing the camera then only ever widens, if part of it is off the
// screen, and never zooms back in. It used to fit again every time, so it zoomed in on a route and
// then back out halfway along it.)
// (cover.left: something down the left side, Reflect's list: what's shown stays clear of it too.)
function Follow({ spots, cover, what }: { spots: Spot[]; cover: { top: number; bottom: number; left?: number }; what: string }) {
  const map = useMap();
  const core = useMapsLibrary("core");
  const key = spots.length ? `${spots.length}:${spots[0].lat.toFixed(5)},${spots[0].lng.toFixed(5)}:${spots.at(-1)!.lat.toFixed(5)}` : "";
  const shown = useRef<string | null>(null);
  useEffect(() => {
    if (!map || !core || !spots.length) return;
    const left = cover.left ?? 0;
    const h = map.getDiv().clientHeight || 600;
    const w = map.getDiv().clientWidth || 800;
    if (shown.current === what) {
      // Still all in the clear part of the map (not under what covers it): left as it is.
      const c = map.getCenter();
      const z = map.getZoom();
      if (!c || z === undefined) return;
      const cos = Math.cos((c.lat() * Math.PI) / 180);
      const perPx = (156543.03 * cos) / 2 ** z;
      const clear = spots.every((s) => {
        const x = ((s.lng - c.lng()) * 111_320 * cos) / perPx + w / 2;
        const y = h / 2 - ((s.lat - c.lat()) * 111_320) / perPx;
        return x >= left + 10 && x <= w - 10 && y >= cover.top + 10 && y <= h - cover.bottom - 10;
      });
      if (clear) return;
    }
    shown.current = what;
    // (Never more padding than the map has room for: Google then zooms out to the whole country.)
    const room = Math.max(0, h - 160);
    const want = cover.top + cover.bottom + 80;
    const k = want > room ? room / want : 1;
    const wideRoom = Math.max(0, w - 200);
    const kw = left + 100 > wideRoom ? wideRoom / (left + 100) : 1;
    const pad = { top: Math.round((cover.top + 40) * k), bottom: Math.round((cover.bottom + 40) * k), left: Math.round((left + 40) * kw) || 60, right: 60 };
    const bounds = new core.LatLngBounds();
    for (const s of spots) bounds.extend(s);
    const ne = bounds.getNorthEast();
    const sw = bounds.getSouthWest();
    const small = metres({ lat: ne.lat(), lng: ne.lng() }, { lat: sw.lat(), lng: sw.lng() }) < 120;
    if (small) {
      // One place: centred in the clear part of the map, at building-and-neighbours zoom.
      const c = bounds.getCenter();
      if (Math.abs((map.getZoom() ?? 17) - 17) > 0.5) map.setZoom(17);
      // (The map's middle sits a little south of it, by half of how much more the bottom is covered.)
      const perPx = (156543.03 * Math.cos((c.lat() * Math.PI) / 180)) / 2 ** 17;
      // (And a little west of it, by half the width covered on the left: it's in the middle of what's clear.)
      map.panTo({
        lat: c.lat() - (((cover.bottom - cover.top) / 2) * perPx) / 111_320,
        lng: c.lng() - ((left / 2) * perPx) / (111_320 * Math.cos((c.lat() * Math.PI) / 180)),
      });
      return;
    }
    map.fitBounds(bounds, pad);
    const once = core.event.addListenerOnce(map, "idle", () => {
      if ((map.getZoom() ?? 0) > 18) map.setZoom(18);
    });
    return () => once.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when what's shown changes
  }, [map, core, key, what, cover.top, cover.bottom, cover.left]);
  return null;
}

// (Reflect) Someone walking a route: the line drawn in behind them as they go (like a pen
// tracing it). Just the line: no dot at its tip.
function Walker({ trips, walk }: { trips: Trip[]; walk: { start: number; end: number; t: number; color: string } }) {
  const on = trips.filter((x) => x.end > walk.start && x.start < walk.end).sort((a, b) => a.start - b.start);
  // Each trip's whole line, and how far along it each point is (metres).
  const lines = on.map((trip) => {
    const path = trip.pieces.flatMap((p) => p.path);
    const at = [0];
    for (let i = 1; i < path.length; i++) at.push(at[i - 1] + metres(path[i - 1], path[i]));
    return { trip, path, at, total: at[at.length - 1] };
  });
  // Where they are at time t: which trip, and the line up to there.
  const upTo = (t: number) => {
    const out: Spot[] = [];
    let here: Spot | null = null;
    for (const l of lines) {
      if (l.path.length === 0) continue;
      const frac = Math.min(1, Math.max(0, (t - l.trip.start) / Math.max(1, l.trip.end - l.trip.start)));
      if (frac <= 0) break;
      const want = frac * l.total;
      let i = 1;
      while (i < l.path.length && l.at[i] < want) {
        out.push(l.path[i - 1]);
        i++;
      }
      out.push(l.path[i - 1]);
      if (i < l.path.length) {
        const k = l.at[i] - l.at[i - 1] ? (want - l.at[i - 1]) / (l.at[i] - l.at[i - 1]) : 0;
        here = { lat: l.path[i - 1].lat + (l.path[i].lat - l.path[i - 1].lat) * k, lng: l.path[i - 1].lng + (l.path[i].lng - l.path[i - 1].lng) * k };
        out.push(here);
      } else here = l.path[l.path.length - 1];
      if (frac < 1) break;
    }
    return { drawn: out, here };
  };
  if (!lines.length) return null;
  return <Ink path={upTo(walk.t).drawn} color={walk.color} />;
}

// (Reflect) The line drawn so far: one polyline, its points updated as it grows (not a new line
// every frame), with a soft wider glow under it.
function Ink({ path, color }: { path: Spot[]; color: string }) {
  const map = useMap();
  const maps = useMapsLibrary("maps");
  const lines = useRef<google.maps.Polyline[]>([]);
  useEffect(() => {
    if (!map || !maps) return;
    const glow = new maps.Polyline({ map, clickable: false, strokeColor: color, strokeOpacity: 0.25, strokeWeight: 16, zIndex: 3 });
    const pen = new maps.Polyline({ map, clickable: false, strokeColor: color, strokeOpacity: 1, strokeWeight: 6, zIndex: 4 });
    lines.current = [glow, pen];
    return () => {
      glow.setMap(null);
      pen.setMap(null);
      lines.current = [];
    };
  }, [map, maps, color]);
  useEffect(() => {
    for (const l of lines.current) l.setPath(path);
  }, [path]);
  return null;
}

// Back to the whole day (in the corner where the zoom buttons were).
function WholeDay({ onClick, bottom = 0, beside = null }: { onClick: () => void; bottom?: number; beside?: React.ReactNode }) {
  return (
    <div style={bottom ? { bottom: bottom + 16 } : undefined} className="absolute bottom-4 right-4 z-10 flex items-center gap-2">
    {beside}
    <button
      type="button"
      onClick={onClick}
      title="Show the whole day"
      className="flex items-center gap-2 rounded-full bg-paper/95 px-3.5 py-2 text-sm font-semibold text-ink shadow-lg shadow-ink/15 ring-1 ring-line backdrop-blur transition-colors hover:bg-surface"
    >
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      Whole day
    </button>
    </div>
  );
}

// (Google's popup pads only its left side; the extra right padding below evens it out.)
function NameStop({ visit, onDone, onMove }: { visit: Visit; onDone: () => void; onMove: () => void }) {
  const placesLib = useMapsLibrary("places");
  // Your name for it (top), and the actual place it's linked to (below). Without your own name,
  // the actual place's name is what shows.
  const legacy = visit.placeReal === undefined; // (047 not run yet: just a name)
  const startOwn = visit.placeOwn ?? (visit.placeReal ? "" : (visit.place ?? (legacy ? (visit.auto_name ?? "") : "")));
  const [own, setOwn] = useState(startOwn);
  const [real, setReal] = useState<Found | null>(null);
  const [searching, setSearching] = useState(!legacy && !visit.placeReal);
  const [places, setPlaces] = useState<PlaceLite[]>([]);
  const confirm = useConfirm();
  const [message, setMessage] = useState<string | null>(null);
  const [pending, run] = useTransition();
  const [more, setMore] = useState(false);
  useEffect(() => {
    if (legacy) return;
    let live = true;
    myPlaces().then((p) => live && setPlaces(p));
    return () => {
      live = false;
    };
  }, [legacy]);
  const linked = real ? { name: real.label, address: real.detail } : (visit.placeReal ?? null);
  const changed = own.trim() !== startOwn.trim() || !!real;
  const save = () => {
    setMessage(null);
    run(async () => {
      const pick: PlacePick | null = real ?? (visit.placeId ? { kind: "mine", id: visit.placeId } : null);
      // (A newly picked place: only one next to where the phone had you.)
      const far = real ? await pickIsNear({ visitId: visit.id }, real) : null;
      if (far) return setMessage(far);
      // (Picking one of your places keeps its name, unless you typed a new one: "Home!" stays.)
      const ownArg = own.trim() !== startOwn.trim() || real?.kind === "real" ? own : null;
      const res = await setStopPlace(visit.id, ownArg, pick);
      if (res.ok) onDone();
      else setMessage(res.message);
    });
  };
  const label = "text-[11px] font-semibold text-[#86705f]";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="flex w-72 flex-col gap-2 p-1 pr-4 font-sans"
    >
      <div className="flex items-center justify-between gap-2">
        <p className={label}>{legacy ? (!visit.place && visit.auto_name ? "Name found by your phone" : "Name") : "Your name for it"}</p>
        <span className="flex items-center">
        {/* (One of your places: all its settings, its building too, on Places.) */}
        {visit.placeId && (
          <Link
            href={`/account/places?open=${visit.placeId}`}
            scroll={false}
            aria-label={`${visit.place ?? "This place"}'s settings`}
            title="Place settings"
            className="-my-1 grid size-7 place-items-center rounded-full text-[#86705f] hover:bg-[#f0e7db] hover:text-[#2b1c14]"
          >
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
            </svg>
          </Link>
        )}
        {/* (Rarely needed, so tucked away: a bus stop isn't a stop, just waiting on your way.) */}
        <MoreMenu open={more} setOpen={setMore}>
          <button
            type="button"
            disabled={pending}
            onClick={async () => {
              setMore(false);
              const ok = await confirm({
                title: "Make this a bus stop?",
                body: "It stops being a stop: the wait becomes part of your trip, and the trips on either side join into one Commute. Waiting here again counts the same way.",
                confirmLabel: "Make bus stop",
              });
              if (!ok) return;
              run(async () => {
                const official = await officialStop(placesLib, { lat: visit.lat, lng: visit.lng }, null);
                const res = await markBusStop(visit.id, official);
                if (res.ok) onDone();
                else setMessage(res.message);
              });
            }}
            className="block w-full whitespace-nowrap rounded-[8px] px-2.5 py-1.5 text-left text-sm text-[#2b1c14] hover:bg-[#f0e7db]"
          >
            Make this a bus stop
          </button>
        </MoreMenu>
        </span>
      </div>
      <input
        value={own}
        onChange={(e) => setOwn(e.target.value)}
        placeholder={linked ? `Optional (else “${linked.name}”)` : "Home, Theory… (optional)"}
        maxLength={80}
        autoFocus={!searching}
        className="rounded-[10px] border border-[#e2d5c4] bg-[#faf6f0] px-2.5 py-2 text-sm text-[#2b1c14] outline-none focus:border-[#2b1c14]"
      />
      {!legacy && (
        <>
          <p className={`${label} mt-1`}>Actual place</p>
          {linked && !searching ? (
            <div className="flex items-start gap-2 rounded-[10px] bg-[#f0e7db] px-2.5 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-[#2b1c14]">{linked.name}</span>
                {linked.address && <span className="block truncate text-xs text-[#86705f]">{linked.address}</span>}
              </span>
              <button type="button" onClick={() => setSearching(true)} className="shrink-0 text-xs font-semibold text-[#3e281b] underline underline-offset-2">
                Change
              </button>
            </div>
          ) : (
            <>
              {!linked && visit.auto_name && <p className="-mt-1 text-xs text-[#86705f]">Your phone guessed this. Not right? Search for where you were.</p>}
              <PlaceSearch
                places={places}
                initial={linked ? "" : (visit.auto_name ?? "")}
                near={{ lat: visit.lat, lng: visit.lng }}
                autoFocus
                quiet
                placeholder="Search: Pres House, Target…"
                inputClassName="w-full rounded-[10px] border border-[#e2d5c4] bg-[#faf6f0] px-2.5 py-2 text-sm text-[#2b1c14] focus:border-[#2b1c14]"
                onPick={(p) => {
                  setReal(p);
                  setSearching(false);
                }}
              />
              {linked && (
                <button type="button" onClick={() => setSearching(false)} className="self-start text-xs text-[#86705f] underline underline-offset-2">
                  Keep {linked.name}
                </button>
              )}
            </>
          )}
        </>
      )}
      {/* Close, Move (wrong spot), Remove (not a real stop), Save: one row of icons. */}
      <div className="mt-1 flex gap-1.5 border-t border-[#e2d5c4] pt-2">
        <IconButton label="Close" onClick={onDone} className="text-[#86705f] hover:bg-[#f0e7db]">
          <path d="M6 6l12 12M18 6L6 18" />
        </IconButton>
        {/* (One of your places: its Google pin and building say where it is. Moving is for a stop
            with no place yet.) */}
        {!visit.placeId && (
          <IconButton label="Move" onClick={onMove} className="text-[#3e281b] hover:bg-[#f0e7db]">
            <path d="M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10z" />
            <circle cx="12" cy="11" r="2.2" />
          </IconButton>
        )}
        <IconButton
          label="Remove"
          disabled={pending}
          onClick={async () => {
            const ok = await confirm({
              title: "Remove this stop?",
              body: "For a stop the phone made up. The trips on either side join up. Your entries stay as they are.",
              confirmLabel: "Remove",
            });
            if (!ok) return;
            run(async () => {
              const res = await removeStop(visit.id);
              if (res.ok) onDone();
              else setMessage(res.message);
            });
          }}
          className="text-[#a3473a] hover:bg-[#f0e7db]"
        >
          <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
        </IconButton>
        <IconButton
          label={pending ? "Saving…" : "Save"}
          submit
          disabled={pending || !changed || (!own.trim() && !linked)}
          className="bg-[#3e281b] text-[#faf6f0] disabled:opacity-50"
        >
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </IconButton>
      </div>
      {message && <p className="text-xs text-[#a3473a]">{message}</p>}
    </form>
  );
}

// ---------- Bus stops (103) ----------
type BusWait = { stop: BusStop; waits: Span[]; next?: Spot | null }; // (next: where you went after its first wait)

// Each time your dots stayed by your bus stops (within 50 m) a minute or more: not while you were
// at a stop (sitting in Memorial Union next to its bus stop isn't waiting for a bus), never over
// 45 minutes, and one wait even if you stepped away for a bit (9:32–9:33 and 9:35–9:38, Dec 1).
// Each wait is at one stop only: the nearest, or, with stops on both sides of the street (one
// each way), the one on the right of where you went next (buses drive on the right).
function waitsAt(stops: BusStop[], points: RoutePoint[], visits: Visit[]): BusWait[] {
  if (!stops.length || !points.length) return [];
  const at = visits.map((v) => [+new Date(v.arrived_at), v.departed_at ? +new Date(v.departed_at) : Infinity] as const);
  const good = points.filter((p) => (p.accuracy_m ?? 0) <= 65).map((p) => ({ t: +new Date(p.at), lat: p.lat, lng: p.lng }));
  const near = (p: Spot) => stops.some((b) => fromStop(p, b) <= 50);
  const runs: { start: number; end: number; dots: Spot[] }[] = [];
  let run: { start: number; end: number; dots: Spot[] } | null = null;
  // (Standing there, not walking by: from the run's first dot to its last, under 0.4 m/s on the
  // whole. Walking past, the 100 m around a stop takes a minute and a bit: Nov 25, walking along
  // University Ave at night, East Campus became a wait and the line bent to its dot.)
  const close = () => {
    if (run && run.end - run.start >= 60_000 && metres(run.dots[0], run.dots[run.dots.length - 1]) / ((run.end - run.start) / 1000) < 0.4) runs.push(run);
    run = null;
  };
  for (const p of good) {
    if (at.some(([a, b]) => p.t >= a && p.t <= b) || !near(p)) {
      close();
      continue;
    }
    if (run && p.t - run.end <= 5 * 60_000) {
      run.end = p.t;
      run.dots.push(p);
    } else {
      close();
      run = { start: p.t, end: p.t, dots: [p] };
    }
  }
  close();
  const by = new globalThis.Map<string, Span[]>();
  const nexts = new globalThis.Map<string, Spot | null>();
  for (const r of runs) {
    const mid = { lat: r.dots.reduce((x, d) => x + d.lat, 0) / r.dots.length, lng: r.dots.reduce((x, d) => x + d.lng, 0) / r.dots.length };
    const next = good.find((p) => p.t > r.end && p.t <= r.end + 3 * 60_000 && metres(p, mid) >= 60);
    const stop = pickStop(stops.filter((b) => fromStop(mid, b) <= 50), mid, next ?? null);
    if (!stop) continue;
    by.set(stop.id, [...(by.get(stop.id) ?? []), { start: r.start, end: r.end }]);
    if (!nexts.has(stop.id)) nexts.set(stop.id, next ?? null);
  }
  const out: BusWait[] = [];
  for (const stop of stops) {
    const waits = by.get(stop.id);
    if (!waits) continue;
    for (let i = waits.length - 1; i > 0; i--) {
      if (waits[i].start - waits[i - 1].end <= 3 * 60_000) {
        waits[i - 1].end = waits[i].end;
        waits.splice(i, 1);
      }
    }
    const fair = waits.filter((w) => w.end - w.start <= 45 * 60_000);
    if (fair.length) out.push({ stop, waits: fair, next: nexts.get(stop.id) ?? null });
  }
  return out;
}

// Where you actually stood at a bus stop (107), when it's kept: the dot sits on Google's stop,
// which can be further off (over 50 m at East Campus), and your waits are still found by where
// you stood.
function stoodOf(b: BusStop): Spot | null {
  return b.stood_lat != null && b.stood_lng != null ? { lat: b.stood_lat, lng: b.stood_lng } : null;
}
function fromStop(p: Spot, b: BusStop): number {
  const s = stoodOf(b);
  return Math.min(metres(p, b), s ? metres(p, s) : Infinity);
}

// Of a few stops close together, the one you were at: with somewhere you went next, the one on
// the right of that way (from the middle of them all); else the nearest.
function pickStop<T extends Spot>(cands: T[], mid: Spot, next: Spot | null): T | null {
  if (!cands.length) return null;
  const nearest = [...cands].sort((a, b) => metres(a, mid) - metres(b, mid))[0];
  if (cands.length === 1 || !next) return nearest;
  const k = Math.cos((mid.lat * Math.PI) / 180);
  const hx = (next.lng - mid.lng) * k, hy = next.lat - mid.lat;
  const cx = cands.reduce((x, c) => x + c.lng, 0) / cands.length, cy = cands.reduce((x, c) => x + c.lat, 0) / cands.length;
  const side = (c: Spot) => hx * (c.lat - cy) - hy * ((c.lng - cx) * k); // (< 0: on the right)
  const right = cands.filter((c) => side(c) < 0);
  // (Only a clear call: the stops really are on different sides, a few metres apart at least.)
  const spread = Math.max(...cands.map((c) => metres(c, { lat: cy, lng: cx })));
  if (!right.length || right.length === cands.length || spread < 5) return nearest;
  return right.sort((a, b) => metres(a, mid) - metres(b, mid))[0];
}

function busRow(w: Span, tz: string, name: string | null | undefined, blocks: Block[], activities: Activity[]): Row {
  let color = "#7f5539";
  let most = 0;
  for (const b of blocks) {
    const a = b.activity_id ? activities.find((x) => x.id === b.activity_id) : undefined;
    if (!a || !isMoving(a.name)) continue;
    const o = Math.min(w.end, b.ended_at ? +new Date(b.ended_at) : Date.now()) - Math.max(w.start, +new Date(b.started_at));
    if (o > most) [color, most] = [a.color, o];
  }
  return { key: `bus${w.start}`, color, title: name || "Bus stop", detail: `${clock(new Date(w.start), tz)} – ${clock(new Date(w.end), tz)} · ${span(w.end - w.start)}` };
}

// Like a stop's marker (same size, the line meets it the same way), in your route's color with
// the stops' dark outline: part of the route, not a stop. Its name above, like an unnamed stop's.
function BusDot({ name, dim, on, onClick, onEnter, onLeave }: { name: string | null; dim: boolean; on: boolean; onClick: () => void; onEnter: (el: HTMLElement) => void; onLeave: () => void }) {
  const paint = useContext(PaintOf);
  return (
    <button
      type="button"
      aria-label={name ? `Bus stop: ${name}` : "Bus stop"}
      onClick={onClick}
      onMouseEnter={(e) => onEnter(e.currentTarget)}
      onMouseLeave={onLeave}
      className={`flex cursor-pointer flex-col items-center transition-[opacity,transform] duration-150 ${dim ? "opacity-35" : ""} ${on ? "scale-125" : ""}`}
      style={{ transformOrigin: "bottom center" }}
    >
      {name && (
        <span className={`mb-1 whitespace-nowrap rounded-full bg-[#faf6f0] px-2 py-0.5 text-[11px] font-semibold text-[#3e281b] shadow-sm ring-1 ring-[#3e281b]/30 ${on ? "invisible" : ""}`}>
          {name}
        </span>
      )}
      <span className="block size-4 rounded-full border-2 border-[#3e281b] shadow" style={{ background: paint.route }} />
    </button>
  );
}

// A trip that waited at a bus stop: its line goes through the stop's dot (the nearest bit of it,
// within 40 m, bends to it), so it meets the dot the way it meets a stop's.
function throughBus(trips: Trip[], waits: BusWait[]): Trip[] {
  if (!waits.length) return trips;
  return trips.map((t) => {
    const here = waits.filter((w) => w.waits.some((x) => x.start < t.end + 60_000 && x.end > t.start - 60_000));
    if (!here.length) return t;
    let pieces = t.pieces;
    for (const w of here) {
      let best: { i: number; j: number; m: number } | null = null;
      pieces.forEach((p, i) => {
        if (p.missing) return;
        for (let j = 0; j + 1 < p.path.length; j++) {
          const m = toSegment(w.stop, p.path[j], p.path[j + 1]);
          if (!best || m < best.m) best = { i, j, m };
        }
      });
      const b = best as { i: number; j: number; m: number } | null;
      if (!b || b.m > 40) continue;
      pieces = pieces.map((p, i) => (i === b.i ? { ...p, path: [...p.path.slice(0, b.j + 1), { lat: w.stop.lat, lng: w.stop.lng }, ...p.path.slice(b.j + 1)] } : p));
    }
    return pieces === t.pieces ? t : { ...t, pieces };
  });
}

function toSegment(p: Spot, a: Spot, b: Spot): number {
  const k = Math.cos((p.lat * Math.PI) / 180);
  const ax = (a.lng - p.lng) * k, ay = a.lat - p.lat, bx = (b.lng - p.lng) * k, by = b.lat - p.lat;
  const len = (bx - ax) ** 2 + (by - ay) ** 2;
  const u = len ? Math.max(0, Math.min(1, -(ax * (bx - ax) + ay * (by - ay)) / len)) : 0;
  return metres(p, { lat: p.lat + ay + u * (by - ay), lng: p.lng + (ax + u * (bx - ax)) / k });
}

type RideWait = Span & { key: string; at: Spot; next?: Spot | null };

// A wait for a ride that isn't one of your bus stops: a small ring in your route's color, centred
// on the route. (Quiet: most aren't worth anything.)
function WaitRing({ dim, onClick, onEnter, onLeave }: { dim: boolean; onClick: () => void; onEnter: (el: HTMLElement) => void; onLeave: () => void }) {
  const paint = useContext(PaintOf);
  return (
    <span className="block translate-y-1/2">
      <button
        type="button"
        aria-label="Wait"
        onClick={onClick}
        onMouseEnter={(e) => onEnter(e.currentTarget)}
        onMouseLeave={onLeave}
        className={`grid cursor-pointer place-items-center p-1 transition-opacity duration-150 ${dim ? "opacity-35" : ""}`}
      >
        <span className="block size-2.5 rounded-full border-2 bg-[#faf6f0]" style={{ borderColor: paint.route }} />
      </button>
    </span>
  );
}

function WaitBox({ wait, tz, onDone }: { wait: RideWait; tz: string; onDone: () => void }) {
  const lib = useMapsLibrary("places");
  const [menu, setMenu] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, run] = useTransition();
  return (
    <div className="flex w-72 flex-col gap-2 p-1 pr-4 font-sans">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-semibold text-[#86705f]">Wait</p>
        <MoreMenu open={menu} setOpen={setMenu}>
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              run(async () => {
                const official = await officialStop(lib, wait.at, wait.next ?? null);
                const res = await markBusStopAt(wait.at.lat, wait.at.lng, new Date(wait.start).toISOString(), new Date(wait.end).toISOString(), official);
                if (res.ok) onDone();
                else setMessage(res.message);
              })
            }
            className="block w-full whitespace-nowrap rounded-[8px] px-2.5 py-1.5 text-left text-sm text-[#2b1c14] hover:bg-[#f0e7db]"
          >
            {pending ? "Saving…" : "Make this a bus stop"}
          </button>
        </MoreMenu>
      </div>
      <p className="text-sm text-[#2b1c14]">
        {clock(new Date(wait.start), tz)} – {clock(new Date(wait.end), tz)} · {span(wait.end - wait.start)}
      </p>
      {message && <p className="text-xs text-[#a3473a]">{message}</p>}
      <div className="mt-1 flex gap-1.5 border-t border-[#e2d5c4] pt-2">
        <IconButton label="Close" onClick={onDone} className="text-[#86705f] hover:bg-[#f0e7db]">
          <path d="M6 6l12 12M18 6L6 18" />
        </IconButton>
      </div>
    </div>
  );
}

function BusStopBox({ wait, name, route, onRename, onDone }: { wait: BusWait; name: string | null; tz?: string; route: Spot[][]; onRename: (name: string) => void; onDone: () => void }) {
  const [menu, setMenu] = useState(false);
  const [text, setText] = useState(name ?? "");
  const [pick, setPick] = useState<Spot | null>(null); // (a stop picked from the search: its spot too)
  const [message, setMessage] = useState<string | null>(null);
  const [pending, run] = useTransition();
  const changed = (text.trim() !== (name ?? "") || !!pick) && !!text.trim();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!changed) return onDone();
        run(async () => {
          const res = await nameBusStop(wait.stop.id, text, false, pick);
          if (!res.ok) return setMessage(res.message);
          onRename(text.trim());
          onDone();
        });
      }}
      className="flex w-72 flex-col gap-2 p-1 pr-4 font-sans"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-semibold text-[#86705f]">Bus stop</p>
        <MoreMenu open={menu} setOpen={setMenu}>
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              run(async () => {
                const res = await unmarkBusStop(wait.stop.id);
                if (res.ok) onDone();
                else setMessage(res.message);
              })
            }
            className="block w-full whitespace-nowrap rounded-[8px] px-2.5 py-1.5 text-left text-sm text-[#2b1c14] hover:bg-[#f0e7db]"
          >
            {pending ? "Forgetting…" : "Not a bus stop"}
          </button>
        </MoreMenu>
      </div>
      <StopMap
        stop={pick ?? wait.stop}
        stood={stoodOf(wait.stop)}
        next={wait.next ?? null}
        route={route}
        onPick={(p) => {
          setText(p.name);
          setPick({ lat: p.lat, lng: p.lng });
        }}
      />
      <StopSearch
        near={wait.stop}
        next={wait.next ?? null}
        text={text}
        onText={(t) => {
          setText(t);
          setPick(null);
        }}
        onPick={(p) => {
          setText(p.name);
          setPick({ lat: p.lat, lng: p.lng });
        }}
      />
      <div className="mt-1 flex gap-1.5 border-t border-[#e2d5c4] pt-2">
        <IconButton label="Close" onClick={onDone} className="text-[#86705f] hover:bg-[#f0e7db]">
          <path d="M6 6l12 12M18 6L6 18" />
        </IconButton>
        <IconButton label={pending ? "Saving…" : "Save"} submit disabled={pending || !changed} className="bg-[#3e281b] text-[#faf6f0] disabled:opacity-50">
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </IconButton>
      </div>
      {message && <p className="text-xs text-[#a3473a]">{message}</p>}
    </form>
  );
}

// A little map of just the bus stops around: Google's stops (named), the one this is (in your
// route's color), where you actually stood (a faint ring) and your route through, faint. Tap a
// stop to make it this one.
const STOP_MAP_STYLE: google.maps.MapTypeStyle[] = [
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "administrative", stylers: [{ visibility: "off" }] },
  { featureType: "landscape", elementType: "labels", stylers: [{ visibility: "off" }] },
  { elementType: "labels.icon", stylers: [{ visibility: "off" }] },
  { featureType: "road", elementType: "labels", stylers: [{ visibility: "simplified" }] },
];
function StopMap({ stop, stood, next, route, onPick }: { stop: Spot; stood: Spot | null; next: Spot | null; route: Spot[][]; onPick: (p: Spot & { name: string }) => void }) {
  const lib = useMapsLibrary("places");
  const paint = useContext(PaintOf);
  const [stops, setStops] = useState<(Spot & { name: string })[] | null>(null);
  const center = stood ?? stop;
  useEffect(() => {
    if (!lib) return;
    let live = true;
    const look = (types: string[]) =>
      lib.Place.searchNearby({
        fields: ["displayName", "location"],
        locationRestriction: { center, radius: 150 },
        includedPrimaryTypes: types,
        maxResultCount: 12,
        rankPreference: lib.SearchNearbyRankPreference.DISTANCE,
      });
    look(["bus_stop", "bus_station", "transit_station"])
      .catch(() => look(["bus_station", "transit_station"]))
      .then(({ places }) => {
        if (live) setStops(places.filter((x) => x.location && x.displayName).map((x) => ({ lat: x.location!.lat(), lng: x.location!.lng(), name: x.displayName!.trim() })));
      })
      .catch(() => live && setStops([]));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per stop
  }, [lib, center.lat, center.lng]);
  void next;
  const here = (s: Spot) => metres(s, stop) < 3;
  return (
    <div className="h-40 overflow-hidden rounded-[10px] ring-1 ring-[#e2d5c4]">
      <Map defaultCenter={center} defaultZoom={18} disableDefaultUI clickableIcons={false} gestureHandling="greedy" styles={STOP_MAP_STYLE} backgroundColor="#f4f1ec">
        {route.map((p, i) => (
          <FaintLine key={i} path={p} color={paint.route} />
        ))}
        <FitStops spots={[center, stop, ...(stops ?? []).filter((s) => metres(s, center) <= 120)]} />
        {stood && (
          <HtmlMarker position={stood} zIndex={1} passive>
            <span className="block size-3 translate-y-1/2 rounded-full border-2 border-[#86705f]/60 bg-transparent" />
          </HtmlMarker>
        )}
        {!(stops ?? []).some(here) && (
          <HtmlMarker position={stop} zIndex={3} passive>
            <span className="block size-3.5 translate-y-1/2 rounded-full border-2 border-[#3e281b]" style={{ background: paint.route }} />
          </HtmlMarker>
        )}
        {(stops ?? []).map((s) => (
          <HtmlMarker key={`${s.name}${s.lat}`} position={s} zIndex={here(s) ? 3 : 2}>
            <button type="button" onClick={() => onPick(s)} title={`Make it ${s.name}`} className="flex translate-y-[calc(50%-0px)] flex-col items-center">
              <span className="mb-0.5 max-w-28 truncate whitespace-nowrap rounded-full bg-[#faf6f0]/95 px-1.5 text-[10px] font-semibold text-[#3e281b] shadow-sm ring-1 ring-[#3e281b]/20">
                {s.name}
              </span>
              <span
                className="block size-3.5 rounded-full border-2 border-[#3e281b]"
                style={{ background: here(s) ? paint.route : "#faf6f0" }}
              />
            </button>
          </HtmlMarker>
        ))}
      </Map>
    </div>
  );
}

function FaintLine({ path, color }: { path: Spot[]; color: string }) {
  const map = useMap();
  const maps = useMapsLibrary("maps");
  useEffect(() => {
    if (!map || !maps) return;
    const line = new maps.Polyline({ path, map, clickable: false, strokeColor: color, strokeOpacity: 0.35, strokeWeight: 4 });
    return () => line.setMap(null);
  }, [map, maps, path, color]);
  return null;
}

function FitStops({ spots }: { spots: Spot[] }) {
  const map = useMap();
  const core = useMapsLibrary("core");
  const key = spots.map((s) => `${s.lat.toFixed(5)},${s.lng.toFixed(5)}`).join("|");
  useEffect(() => {
    if (!map || !core || spots.length < 2) return;
    const b = new core.LatLngBounds();
    for (const s of spots) b.extend(s);
    map.fitBounds(b, 28);
    const once = core.event.addListenerOnce(map, "idle", () => {
      if ((map.getZoom() ?? 18) > 19) map.setZoom(19);
    });
    return () => once.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when the stops found change
  }, [map, core, key]);
  return null;
}

// The name box, with the bus stops around it as you type (Google's, within 300 m, nearest first;
// the one on the right of where you went next, first, when it's one of a pair). Nothing until you
// type: what's there is its name already.
function StopSearch({ near, next, text, onText, onPick }: { near: Spot; next: Spot | null; text: string; onText: (t: string) => void; onPick: (p: Spot & { name: string }) => void }) {
  const lib = useMapsLibrary("places");
  const [typed, setTyped] = useState(false);
  const [all, setAll] = useState<(Spot & { name: string })[] | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!lib || !typed || all) return;
    let live = true;
    const look = (types: string[]) =>
      lib.Place.searchNearby({
        fields: ["displayName", "location"],
        locationRestriction: { center: near, radius: 300 },
        includedPrimaryTypes: types,
        maxResultCount: 20,
        rankPreference: lib.SearchNearbyRankPreference.DISTANCE,
      });
    look(["bus_stop", "bus_station", "transit_station"])
      .catch(() => look(["bus_station", "transit_station"]))
      .then(({ places }) => {
        if (!live) return;
        const found = places
          .filter((x) => x.location && x.displayName)
          .map((x) => ({ lat: x.location!.lat(), lng: x.location!.lng(), name: x.displayName!.trim() }));
        const first = pickStop(found.filter((x) => metres(x, near) <= 50), near, next);
        setAll(first ? [first, ...found.filter((x) => x !== first)] : found);
      })
      .catch(() => live && setAll([]));
    return () => {
      live = false;
    };
  }, [lib, typed, all, near, next]);
  const q = text.trim().toLowerCase();
  const shown = typed && open && all ? all.filter((x) => !q || x.name.toLowerCase().includes(q)).slice(0, 6) : [];
  return (
    <div className="flex flex-col gap-1">
      <input
        value={text}
        onChange={(e) => {
          onText(e.target.value);
          setTyped(true);
          setOpen(true);
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onFocus={() => typed && setOpen(true)}
        placeholder="Search bus stops, or name it"
        maxLength={80}
        className="rounded-[10px] border border-[#e2d5c4] bg-[#faf6f0] px-2.5 py-2 text-sm text-[#2b1c14] outline-none focus:border-[#2b1c14]"
      />
      {typed && open && all === null && <p className="px-1 text-xs text-[#86705f]">Looking for stops nearby…</p>}
      {shown.length > 0 && (
        <ul className="flex flex-col overflow-hidden rounded-[10px] ring-1 ring-[#e2d5c4]">
          {shown.map((x) => (
            <li key={`${x.name}${x.lat}`}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onPick(x);
                  setOpen(false);
                }}
                className="flex w-full items-baseline justify-between gap-2 bg-[#faf6f0] px-2.5 py-2 text-left text-sm text-[#2b1c14] hover:bg-[#f0e7db]"
              >
                <span className="truncate">{x.name}</span>
                <span className="shrink-0 text-xs text-[#86705f]">{Math.round(metres(x, near))} m</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Google's actual bus stop where you waited (within 100 m: the official stop, by the curb, not the
// middle of where you stood); of a pair across a street, the one on the right of where you went
// next. None found (or no Google): null, and it's where you waited.
async function officialStop(lib: google.maps.PlacesLibrary | null, at: Spot, next: Spot | null): Promise<{ lat: number; lng: number; name: string } | null> {
  if (!lib) return null;
  const look = (types: string[]) =>
    lib.Place.searchNearby({
      fields: ["displayName", "location"],
      locationRestriction: { center: at, radius: 100 },
      includedPrimaryTypes: types,
      maxResultCount: 6,
      rankPreference: lib.SearchNearbyRankPreference.DISTANCE,
    });
  try {
    const { places } = await look(["bus_stop", "bus_station", "transit_station"]).catch(() => look(["bus_station", "transit_station"]));
    const cands = places.filter((x) => x.location && x.displayName).map((x) => ({ lat: x.location!.lat(), lng: x.location!.lng(), name: x.displayName!.trim() }));
    // (Close ones first: the pair across the street are both within about 40 m of the nearest.)
    const close = cands.filter((c) => metres(c, at) <= metres(cands[0] ?? c, at) + 40);
    return pickStop(close, at, next);
  } catch {
    return null;
  }
}

// A bus stop with no name yet: Google's nearest bus or transit stop (within 40 m) names it, once,
// and it's saved. (Wrong, or none found: name it yourself in its box.)
function BusNamer({ waits, onName }: { waits: BusWait[]; onName: (id: string, name: string) => void }) {
  const lib = useMapsLibrary("places");
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (!lib) return;
    for (const w of waits) {
      const id = w.stop.id;
      if ((w.stop.name && w.stop.placed !== false) || asked.current.has(id)) continue;
      asked.current.add(id);
      const look = (types: string[]) =>
        lib.Place.searchNearby({
          fields: ["displayName", "location"],
          locationRestriction: { center: { lat: w.stop.lat, lng: w.stop.lng }, radius: 50 },
          includedPrimaryTypes: types,
          maxResultCount: 5,
          rankPreference: lib.SearchNearbyRankPreference.DISTANCE,
        });
      look(["bus_stop", "bus_station", "transit_station"])
        .catch(() => look(["bus_station", "transit_station"]))
        .then(({ places }) => {
          // (Stops each way, across the street from each other: the one on the right of where you
          // went next. Its spot too: the stop itself, by the curb, not the middle of where you stood.)
          const cands = places
            .filter((x) => x.location && x.displayName)
            .map((x) => ({ lat: x.location!.lat(), lng: x.location!.lng(), name: x.displayName!.trim() }));
          const p = pickStop(cands, w.stop, w.next ?? null);
          const name = p?.name;
          const there = p && metres(p, w.stop) <= 50 ? { lat: p.lat, lng: p.lng } : null;
          if (!name && !there) return void nameBusStop(id, "", true, null).catch(() => undefined);
          if (name && !w.stop.name) onName(id, name);
          void nameBusStop(id, name ?? "", true, there).catch(() => undefined);
        })
        .catch(() => undefined);
    }
  }, [lib, waits, onName]);
  return null;
}

// "•••": a few rarely needed things, out of the way. (Its list opens over the page, not inside
// the map's popup: in there it was cut off, cramped under the popup's edge.)
function MoreMenu({ open, setOpen, children }: { open: boolean; setOpen: (o: boolean) => void; children: ReactNode }) {
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    const r = btn.current?.getBoundingClientRect();
    if (r) setAt({ top: r.bottom + 6, right: window.innerWidth - r.right });
    const away = (e: PointerEvent) => {
      if (!btn.current?.contains(e.target as Node) && !list.current?.contains(e.target as Node)) setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener("pointerdown", away, true);
    window.addEventListener("wheel", close, { passive: true });
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      window.removeEventListener("wheel", close);
      window.removeEventListener("resize", close);
    };
  }, [open, setOpen]);
  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-label="More"
        aria-expanded={open}
        title="More"
        onClick={() => setOpen(!open)}
        className="-my-1 grid size-7 place-items-center rounded-full text-[#86705f] hover:bg-[#f0e7db] hover:text-[#2b1c14]"
      >
        <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      {open &&
        at &&
        createPortal(
          <div ref={list} style={{ top: at.top, right: at.right }} className="fixed z-[60] min-w-44 rounded-[12px] bg-[#faf6f0] p-1 font-sans shadow-xl ring-1 ring-[#e2d5c4]">
            {children}
          </div>,
          document.body,
        )}
    </>
  );
}

// A square-ish icon button for the stop popup's bottom row (its name shows on hover).
function IconButton({
  label,
  onClick,
  submit,
  disabled,
  className,
  children,
}: {
  label: string;
  onClick?: () => void;
  submit?: boolean;
  disabled?: boolean;
  className: string;
  children: ReactNode;
}) {
  return (
    <button
      type={submit ? "submit" : "button"}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={`grid h-9 flex-1 place-items-center rounded-[10px] disabled:cursor-default ${className}`}
    >
      <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {children}
      </svg>
    </button>
  );
}

// A saved day's routes, joined to where its stops are now. (A stop's place can be moved after the
// day was saved, e.g. Theory's pin nudged to where you usually are inside. Moving a place moves
// it on every day, so each route's ends follow it rather than stopping at the old spot.)
// Do a day's saved routes still fit its stops? Not when a trip they end at is gone, or a saved
// trip runs right through a stop (one that's there now and wasn't when it was saved).
function lockFits(locked: LockedTrip[], visits: Visit[]): boolean {
  const ids = new Set(visits.map((v) => v.id));
  for (const t of locked) {
    if ((t.fromId && !ids.has(t.fromId)) || (t.toId && !ids.has(t.toId))) return false;
    for (const v of visits) {
      const a = +new Date(v.arrived_at);
      const d = v.departed_at ? +new Date(v.departed_at) : Infinity;
      if (v.id !== t.fromId && v.id !== t.toId && a > t.start + 60_000 && d < t.end - 60_000) return false;
    }
  }
  return true;
}

function reattach(trips: Trip[], visits: Visit[]): Trip[] {
  const at = new globalThis.Map(visits.map((v) => [v.id, { lat: v.lat, lng: v.lng }]));
  const near = (a: Spot, b: Spot) => Math.hypot((a.lat - b.lat) * 111_000, (a.lng - b.lng) * 111_000 * Math.cos((a.lat * Math.PI) / 180));
  // The end was the old stop spot (close by): move it. Otherwise (it ended on a road): add the stop.
  const fix = (path: Spot[], stop: Spot | undefined, end: "start" | "end"): Spot[] => {
    if (!stop || !path.length) return path;
    const i = end === "start" ? 0 : path.length - 1;
    const d = near(path[i], stop);
    if (d < 1) return path;
    if (d <= 150) return path.map((p, j) => (j === i ? stop : p));
    return end === "start" ? [stop, ...path] : [...path, stop];
  };
  return trips.map((t) => {
    const pieces = t.pieces.map((p, i) => {
      let path = p.path;
      if (i === 0 && t.fromId) path = fix(path, at.get(t.fromId), "start");
      if (i === t.pieces.length - 1 && t.toId) path = fix(path, at.get(t.toId), "end");
      return path === p.path ? p : { ...p, path };
    });
    return { ...t, pieces };
  });
}

// Dots good enough to be the route as they are: close together in time (a dot every 12 s or
// so) and sure of where they were (±15 m or better), for most of the walk.
function trustworthy(dots: Dot[]): boolean {
  if (worthOf(dotWorth(dots)) < 7.5) return false; // (8 dots' worth: dotworth.ts)
  const gaps = dots.slice(1).map((d, i) => d.t - dots[i].t).sort((a, b) => a - b);
  const accs = dots.map((d) => d.acc ?? 30).sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)] <= 12_000 && accs[Math.floor(accs.length * 0.7)] <= 15;
}

// A line through dots the map couldn't match to real paths, drawn as a smooth curve: a dot that
// juts out and comes back by no more than its own accuracy is GPS noise, not you, so it's left
// out; then the corners are rounded off (Chaikin: each corner cut at a quarter of the way along
// both sides, twice). good: dots you can trust (smoothed a little first, as before).
function curve(dots: Dot[], good = false): Spot[] {
  let pts = dots;
  for (let pass = 0; pass < 3; pass++) {
    const next: Dot[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = next[next.length - 1];
      const b = pts[i];
      const c = pts[i + 1];
      if (a && c && offLine(b, a, c) <= (b.acc ?? 10) && turn(a, b, c) > 80) continue;
      next.push(b);
    }
    if (next.length === pts.length) break;
    pts = next;
  }
  let path: Spot[] = pts.map((d) => ({ lat: d.lat, lng: d.lng }));
  if (good) path = smooth(path);
  for (let n = 0; n < 2 && path.length >= 3; n++) {
    const out: Spot[] = [path[0]];
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1];
      const b = path[i];
      if (i > 1) out.push({ lat: a.lat * 0.75 + b.lat * 0.25, lng: a.lng * 0.75 + b.lng * 0.25 });
      if (i < path.length - 1) out.push({ lat: a.lat * 0.25 + b.lat * 0.75, lng: a.lng * 0.25 + b.lng * 0.75 });
    }
    out.push(path[path.length - 1]);
    path = out;
  }
  return path;
}
// How far p is from the line a-b (metres), and how sharply a path turns at b (degrees: 0 straight on, 180 straight back).
function offLine(p: Spot, a: Spot, b: Spot) {
  const k = Math.cos((p.lat * Math.PI) / 180) * 111_320;
  const ax = (a.lng - p.lng) * k, ay = (a.lat - p.lat) * 110_540; // prettier-ignore
  const bx = (b.lng - p.lng) * k, by = (b.lat - p.lat) * 110_540; // prettier-ignore
  const dx = bx - ax, dy = by - ay; // prettier-ignore
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}
function turn(a: Spot, b: Spot, c: Spot) {
  const k = Math.cos((b.lat * Math.PI) / 180);
  const h1 = Math.atan2(b.lat - a.lat, (b.lng - a.lng) * k);
  const h2 = Math.atan2(c.lat - b.lat, (c.lng - b.lng) * k);
  return Math.abs((((h2 - h1) * 180) / Math.PI + 540) % 360 - 180);
}

// The middle of a building's outline (the average of its corners: fine for a building).
function middleOf(outline: [number, number][]) {
  const n = outline.length || 1;
  return { lat: outline.reduce((t, [lat]) => t + lat, 0) / n, lng: outline.reduce((t, [, lng]) => t + lng, 0) / n };
}

// ---------- Popups you can always see ----------

// How far down the window the bars over the map reach (the site's top bar, and the day box when
// it floats on the map): marked data-covers-map.
function coveredTop() {
  let bottom = 0;
  document.querySelectorAll<HTMLElement>("[data-covers-map]").forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.height > 0 && r.top < window.innerHeight / 2) bottom = Math.max(bottom, r.bottom);
  });
  return bottom;
}
// …and how much of the top of the map that hides (px, from the map's top).
function coveredIn(box: HTMLElement | null) {
  return box ? Math.max(0, coveredTop() - box.getBoundingClientRect().top) : 0;
}

// A popup on the map: if any of it is under the bars or below the bottom of the window (when it
// opens, or grows, e.g. search results), the map slides so it's all in view.
function KeepInView({ children }: { children: ReactNode }) {
  const map = useMap();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !map) return;
    const fit = () => {
      const r = el.getBoundingClientRect();
      const top = coveredTop() + 12;
      const bottom = window.innerHeight - 12;
      let dy = 0;
      if (r.top < top) dy = r.top - top;
      else if (r.bottom > bottom) dy = Math.min(r.bottom - bottom, r.top - top);
      if (Math.abs(dy) > 2) map.panBy(0, dy);
    };
    const t = setTimeout(fit, 120); // (after Google's own nudge)
    const watch = new ResizeObserver(() => fit());
    watch.observe(el);
    return () => {
      clearTimeout(t);
      watch.disconnect();
    };
  }, [map]);
  return <div ref={ref}>{children}</div>;
}
