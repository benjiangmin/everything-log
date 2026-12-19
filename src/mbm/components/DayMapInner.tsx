"use client";

import Link from "next/link";
import { readDark, readDarkServer, subscribeDark } from "@/components/ui/theme";
import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { APIProvider, InfoWindow, Map, useMap, useMapsLibrary } from "@vis.gl/react-google-maps";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { forgetDrawings, forgetDrawingsLike, lockDay, saveDrawn, unlockDay, lookupPlaceOutline, moveStop, myPlaces, pastDrawings, rememberedRoute, removeStop, editPlace, markBusStop, markBusStopAt, unmarkBusStop, nameBusStop, reportRoute, saveDrawing, savedDrawings, trustedRoutes, saveBlock, setPlaceOutline, setStopOutline, setStopPlace, stopWasReally, trailCells, type PlaceLite, type PlacePick } from "@/app/mbm/actions";
import { Search as PlaceSearch, type Found } from "./PlaceSearch";
import Avatar from "./Avatar";
import TimeSpan from "./TimeSpan";

import { useConfirm } from "@/components/ui/ConfirmDialog";
import { PATH_ENGINE } from "@/mbm/engine";
import { roadsOn } from "@/mbm/roads";
import { googleOn } from "@/mbm/groutes";
import { assemble, doorKey, drawPiece, noOvershoot, toPins, toSegment, toStops, type Doors } from "@/mbm/draw";
import type { Activity, Block, BusStop, LockedTrip, RoutePoint, Visit } from "@/mbm/data";
import { clock, dayRange, span } from "@/mbm/time";
import { groundFor, HtmlMarker, KEY, stylesFor, type MapLook } from "./mapBits";
import { useMapLook, useRouteColor } from "@/mbm/mapLook";
import { paintOf, type Paint, type RouteColor } from "@/mbm/mapLooks";
import { entrancesOf, streetsAround, type Streets } from "@/mbm/buildings";
import { fitToEntries, buildTrips, decodePolyline, joinSameBuilding, metres, type Piece, type Spot, type Trip } from "@/mbm/trips";
import { encodePolyline } from "@/mbm/snap";
import { splitLegs } from "@/mbm/legs";
import { makeTrails } from "@/mbm/trails";
import { buildingAt, nearOutline } from "@/mbm/buildings";
import { isMoving } from "@/mbm/moving";
import { HowIcon, type How } from "./HowIcon";
import { cantMoveTo, pickIsNear } from "@/mbm/nearcheck";
import { placeLabels, worldPx, type LabelOut } from "./stopLabels";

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
  me = null,
  blocks = [],
  activities = [],
  onPointer,
  onHows,
  gestures = "cooperative",
  topCover = 0,
  bottomCover = 0,
  leftCover = 0,
  refitFrom,
  onMoving,
  dayKey,
  finished = false,
  locked = null,
  lockedVersion,
  drawn = null,
  walk = null,
  follow = null,
  beside = null,
  busStops = [],
  peek = null,
  layer = false,
  until = null,
  who = null,
  hideStops = null,
  lighting = false,
  dimAll = false,
}: {
  lighting?: boolean; // (Compare, once it's played) what's pointed at lit up and the rest dimmed, as on the Day page
  dimAll?: boolean; // (Compare) all of this person's day dimmed (the other person's being pointed at)
  hideStops?: Set<string> | null; // (Compare) stops drawn by Compare instead (a building you both went to: one marker for the two of you)
  who?: Who | null; // (Compare) this person at a moment: their picture on their route or at their stop
  layer?: boolean; // (Compare) only the drawing (routes, stops, buildings), onto a map that's already there: no map of its own, no camera, nothing to click
  until?: number | null; // (Compare, Reflect) only the trips begun by this time (each drawn in by walk as it's played), the stops reached by then
  peek?: Peek | null; // (the phone app's map) press and hold to look closer: see PeekHold
  busStops?: BusStop[]; // (103) your bus stops: a wait at one is drawn as a dot on the route
  beside?: React.ReactNode; // (the phone's full-screen map of someone's day: its bar's zoom buttons, next to "Whole day")
  walk?: { start: number; end: number; t: number; color: string } | null; // (Reflect) someone walking the route: where they are at time t
  follow?: { top: number; bottom: number; left?: number } | null; // (Reflect) the camera goes to what's lit up, clear of what covers the map
  dayKey?: string;
  finished?: boolean; // the day's over: once drawn, its routes are saved (034_locked_days.sql)
  locked?: LockedTrip[] | null; // its saved routes: drawn as they are, nothing worked out again
  lockedVersion?: string | null; // (the way they were drawn; given: only used when it's the way drawn now)
  drawn?: Trip[] | null; // (143, someone's profile) their routes as their own Day page last drew them
  gestures?: "cooperative" | "greedy" | "none"; // none: just to watch (Reflect): nothing reacts to the pointer
  topCover?: number; // px at the top covered by something floating on the map: fit the day below it
  bottomCover?: number; // px at the bottom covered (the phone app's tab bar): fit above it, buttons above it
  leftCover?: number; // px at the left covered (the phone app's day bar): fit to the right of it
  onMoving?: (moving: boolean) => void; // (the phone app's map: true while it pans or zooms, false once it's still)
  refitFrom?: number; // (the phone app's map: its own "whole day" button; bumping this zooms back out, and the map's own button is hidden)
  visits: Visit[];
  points: RoutePoint[];
  blocks?: Block[];
  activities?: Activity[];
  onPointer?: (spans: { start: number; end: number }[] | null) => void; // what you're pointing at, for the day bar
  onHows?: (hows: { start: number; end: number; how: How }[]) => void; // how each trip went, for the day bar's names
  tz: string;
  focus: Focus | null;
  pin?: Pin | null;
  showDots?: boolean; // every recorded dot, to see what the phone actually got
  liveColor?: string | null; // today: show where you are now, pulsing, in this color
  me?: { avatar: string | null; name: string | null } | null; // (whose picture marks where they are now)
}) {
  const viewOnly = useContext(ViewOnly);
  const [open, setOpen] = useState<Visit | null>(null);
  // A change to a stop under way (busy): its panel closes at once, its dot pulses, and a note up in
  // the corner says what's happening; what went wrong, if anything, for a few seconds after.
  const [busy, setBusy] = useState<{ id: string; text: string; error?: boolean } | null>(null);
  // (Shown for at least one pulse or so: a quick save came and went before you saw it, Dec 17.)
  const work: Work = (id, text, job) => {
    setBusy({ id, text });
    const shownFrom = Date.now();
    const done = () => window.setTimeout(() => setBusy((b) => (b?.id === id && !b.error ? null : b)), Math.max(0, 1200 - (Date.now() - shownFrom)));
    const failed = (message: string) => {
      setBusy({ id, text: message, error: true });
      window.setTimeout(() => setBusy((b) => (b?.error && b.id === id ? null : b)), 6000);
    };
    job().then(
      (r) => (r.ok ? done() : failed(r.message ?? "That didn't save. Try again.")),
      () => failed("That didn't save. Try again."),
    );
  };
  // (Leaving the page closes it: a page kept for going back starts without it.)
  useEffect(() => () => setOpen(null), []);
  const [refit, setRefit] = useState(0); // (bumped by "Whole day": zoom back out to all of it)
  const [moving, setMoving] = useState<Visit | null>(null); // "click where it really is"
  const [moveNote, setMoveNote] = useState<string | null>(null);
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
  const [pointed, setPointed] = useState<{ trips: string[]; stops: string[]; guesses?: string[]; waits?: Span[]; busName?: string | null; x: number; y: number; cover?: number; under?: number; gap?: number; avoid?: Box } | null>(null);
  // Where the bubble goes, kept up to date as the pointer moves (the bubble moved straight there),
  // and what it's about: the map's only drawn again when what's pointed at changes. (It was drawn
  // again, and the day bar told, on every move of the pointer: the bubble lagged behind.)
  const tipAt = useRef<{ x: number; y: number; under?: number; gap?: number; cover: number; avoid?: Box }>({ x: 0, y: 0, cover: 0 });
  const tipMove = useRef<(() => void) | null>(null);
  const pointedSig = useRef("");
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
  // (Trying Google's routes, ?routes=google: never the saved ones, drawn fresh, and not saved.)
  // (Saved another way than routes are drawn now: drawn again, and saved again.)
  const lockedNow = stale || (lockedVersion !== undefined && lockedVersion !== PATH_ENGINE.slice(0, 24)) ? null : locked;
  const unlocked = useRef(false);
  useEffect(() => {
    if (!stale || !dayKey || unlocked.current) return;
    unlocked.current = true;
    unlockDay(dayKey).catch(() => undefined);
  }, [stale, dayKey]);
  const base = useMemo(() => (lockedNow ? [] : fitToEntries(buildTrips(visits, points), blocks)), [visits, points, blocks, lockedNow]);
  // (143) Someone's profile: each trip as their own Day page drew it, when it's saved there and
  // still the same trip (the same stops, its times within a couple of minutes: the trip they're on
  // grows). Only the others are drawn here, from their dots. (Before, one trip missing meant every
  // trip was drawn again here, a little differently each time.)
  const drawnNow = useMemo(() => {
    if (!drawn?.length || !base.length) return null;
    const same = (b: Trip) => drawn.find((t) => t.key === b.key && Math.abs(t.start - b.start) <= 120_000 && Math.abs(t.end - b.end) <= 120_000);
    const got = base.map(same).filter((t): t is Trip => !!t);
    return got.length ? got : null;
  }, [drawn, base]);
  const built = useMemo(() => (drawnNow ? base.filter((b) => !drawnNow.some((t) => t.key === b.key)) : base), [drawnNow, base]);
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
    () => {
      // (Not moved onto the stops' spots with simpler routes: they end on the street, and toOutlines
      // joins them to the building, as when drawn.)
      const raw = lockedNow ? (roadsOn() ? (lockedNow as unknown as Trip[]) : reattach(lockedNow as unknown as Trip[], visits)) : filled.trips;
      // (Simpler routes: each ends at its stop's building's outline, roads.ts. A finished day's saved
      // routes too: they're only used when drawn this same way (data.ts), saved before their ends.)
      const here = throughBus(roadsOn() ? toPins(raw, visits) : toStops(raw, visits, doors, streets), busWaits);
      // (Someone's saved ones as they were drawn: already joined to their stops.)
      return drawnNow ? [...drawnNow, ...here].sort((a, b) => a.start - b.start) : here;
    },
    [lockedNow, drawnNow, filled.trips, visits, busWaits, doors, streets],
  );
  // (How each trip went, to the day bar: its names for commutes are their way of getting there.)
  const howKey = trips.map((t) => `${t.key}:${t.start}:${t.end}:${t.pieces.reduce((n, p) => n + (p.dots?.length ?? 0), 0)}`).join("|");
  useEffect(() => {
    onHows?.(trips.map((t) => ({ start: t.start, end: t.end, how: howOf(t) })));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- (when the trips change, not each render)
  }, [howKey]);
  // (143) Your own day, all drawn: the routes as drawn here, saved for your profile, so it shows
  // them the same (each time they change, once they've settled).
  const lastDrawn = useRef<string | null>(null);
  const ownDay = !useContext(Others) && gestures !== "none";
  useEffect(() => {
    if (!ownDay || !dayKey || lockedNow || !filled.settled || !trips.length) return;
    const t = setTimeout(() => {
      const r = (s: Spot) => ({ lat: Math.round(s.lat * 1e6) / 1e6, lng: Math.round(s.lng * 1e6) / 1e6 });
      const strip = trips.map((x) => ({
        key: x.key,
        fromId: x.fromId,
        toId: x.toId,
        start: x.start,
        end: x.end,
        pace: x.pace,
        looseStart: x.looseStart,
        looseEnd: x.looseEnd,
        waits: x.waits ?? [],
        ...(x.joins?.length ? { joins: x.joins.map((j) => j.map(r)) } : {}),
        pieces: x.pieces.map((p) => ({ path: p.path.map(r), missing: p.missing, ...(p.guessed?.length ? { guessed: p.guessed.map((g) => g.map(r)) } : {}) })),
      }));
      const sig = JSON.stringify(strip);
      if (sig === lastDrawn.current) return;
      lastDrawn.current = sig;
      saveDrawn(dayKey, strip, PATH_ENGINE.slice(0, 24)).catch(() => undefined);
    }, 4000);
    return () => clearTimeout(t);
  }, [ownDay, dayKey, lockedNow, filled.settled, trips]);
  // (For checking drawings from the browser's console: the trips as drawn, and before the ends.)
  useEffect(() => {
    (window as unknown as { __mbm?: unknown }).__mbm = { trips, raw: filled.trips, visits, points, engine: PATH_ENGINE };
  }, [trips, filled.trips, visits, points]);
  // (Saving this day as a route test: window.__mbmCapture() downloads it. capture.ts.)
  const notMine = useContext(Others);
  useEffect(() => {
    if (notMine || !dayKey) return;
    (window as unknown as { __mbmCapture?: () => Promise<string> }).__mbmCapture = async () => {
      let lat0 = Infinity, lat1 = -Infinity, lng0 = Infinity, lng1 = -Infinity; // prettier-ignore
      for (const p of points) {
        lat0 = Math.min(lat0, p.lat);
        lat1 = Math.max(lat1, p.lat);
        lng0 = Math.min(lng0, p.lng);
        lng1 = Math.max(lng1, p.lng);
      }
      const pad = 0.002;
      const cells = points.length ? await trailCells({ minLat: lat0 - pad, maxLat: lat1 + pad, minLng: lng0 - pad, maxLng: lng1 + pad }, points[0].at).catch(() => []) : [];
      const { captureDay, download } = await import("@/mbm/capture");
      const f = await captureDay({ day: dayKey, tz, engine: PATH_ENGINE, visits, points, blocks: blocks.map((b) => ({ started_at: b.started_at, ended_at: b.ended_at, source: b.source })), cells });
      download(`mbm-fixture-${dayKey}.json`, f);
      return `${dayKey}: ${Object.keys(f.net).length} answers saved`;
    };
  }, [notMine, dayKey, tz, visits, points, blocks]);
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
      lockDay(dayKey, filled.trips.map(strip), PATH_ENGINE.slice(0, 24)).catch(() => undefined);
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
  // Pressing and holding (the phone app's map): what's under your finger, lit up and magnified.
  const [peekAt, setPeekAt] = useState<{ at: Spot; hit: PeekHit | null } | null>(null);
  const [peekUsed, setPeekUsed] = useState(false); // (its close-up map is made the first time, then kept: each new one is a map load)
  const peekLit = peekAt?.hit ? (peekAt.hit.kind === "stop" ? { trip: new Set<string>(), stops: new Set(samePlace(visits, peekAt.hit.v).map((x) => x.id)) } : { trip: new Set([peekAt.hit.t.key]), stops: new Set<string>() }) : null;
  const lit = pointed ? { trip: new Set(pointed.trips), stops: new Set(pointed.stops) } : (peekLit ?? barLit);
  // (What the camera follows: not what a press-and-hold lights up, or the map moved under your finger.)
  const litToFollow = pointed ? lit : barLit;

  // Pointing at something on the map: light it up here, and tell the day bar its times.
  // (Pointing at nothing clears it at once. A moment's wait first, Dec 15, kept the bubble standing
  // still there before it went: it dragged. A route's edge has some give instead: OFF_ROUTE.)
  type Pointing = { trips: string[]; stops: string[]; guesses?: string[]; waits?: Span[]; busName?: string | null; x: number; y: number; under?: number; gap?: number; avoid?: Box };
  const point = (p: Pointing | null) => pointNow(p);
  const pointNow = (p: Pointing | null) => {
    // (Just to look at: no bubbles. Someone's profile still lights up what you point at, and tells
    // their bar: onPointer.)
    if (p && viewOnly && !onPointer) return;
    if (p) {
      tipAt.current = { x: p.x, y: p.y, under: p.under, gap: p.gap, avoid: p.avoid, cover: coveredIn(box.current) };
      const sig = JSON.stringify([p.trips, p.stops, p.guesses ?? [], (p.waits ?? []).map((w) => w.start), p.busName ?? null]);
      if (sig === pointedSig.current) return tipMove.current?.(); // (the same thing: just the bubble moves)
      pointedSig.current = sig;
    } else pointedSig.current = "";
    setPointed(p && { ...p, cover: tipAt.current.cover });
    if (!onPointer) return;
    if (!p) return onPointer(heldSpan.current);
    const at = p.stops.length ? placeTime(visits.filter((v) => p.stops.includes(v.id)), blocks, activities, day, { visits, points, trips }) : null;
    const spans = [
      ...trips.filter((t) => p.trips.includes(t.key)).map((t) => ({ start: t.start, end: t.end })),
      // A place: each thing you tracked there, and each untracked stretch, outlined on its own.
      ...(at ? [...at.tracked.flatMap((t) => t.spans), ...at.untracked.filter((u) => u.end - u.start >= 60_000)] : []),
      ...(p.waits ?? []), // (a bus stop: how long you waited there)
    ];
    onPointer(spans);
  };
  // The stop whose panel is open: its time stays outlined on the day bar (and comes back there
  // when you stop pointing at something else), so you see just which stretch you're changing.
  // (Only while you're changing a stop that's one of several here: the one you're pointing at or
  // picked. Sent only when it changes: each send re-draws the whole day page.)
  const heldSpan = useRef<{ start: number; end: number }[] | null>(null);
  const hold = (v: Visit | null) => {
    const next = v ? [{ start: +new Date(v.arrived_at), end: v.departed_at ? +new Date(v.departed_at) : +new Date(v.arrived_at) + 60_000 }] : null;
    if (JSON.stringify(next) === JSON.stringify(heldSpan.current)) return;
    heldSpan.current = next;
    onPointer?.(next);
  };
  useEffect(() => {
    if (!open) hold(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- (just when the panel closes)
  }, [open?.id]);
  const where = (e: { clientX: number; clientY: number }) => {
    const r = box.current?.getBoundingClientRect();
    return r ? { x: e.clientX - r.left, y: e.clientY - r.top } : { x: 0, y: 0 };
  };
  // A stop's bubble: always in the same place, centered over its marker (not wherever the
  // pointer came in), with room between them (gap).
  // (v: its building kept clear too, by AVOID px: the bubble never over any of it.)
  const overStop = (el: HTMLElement, v?: Visit) => {
    const r = box.current?.getBoundingClientRect();
    const m = el.getBoundingClientRect();
    if (!r) return { x: 0, y: 0 };
    const x = m.left + m.width / 2 - r.left;
    let avoid: Box = { l: m.left - r.left, t: m.top - r.top, r: m.right - r.left, b: m.bottom - r.top };
    const o = v?.outline;
    if (o && o.length >= 3) {
      // (The building, on screen: where its corners are from the stop's spot (the marker's
      // bottom middle), at this zoom.)
      const at = worldPxOf(v, zoom);
      const ax = x;
      const ay = m.bottom - r.top;
      for (const [la, ln] of o) {
        const p = worldPxOf({ lat: la, lng: ln }, zoom);
        const px = ax + (p.x - at.x);
        const py = ay + (p.y - at.y);
        avoid = { l: Math.min(avoid.l, px), t: Math.min(avoid.t, py), r: Math.max(avoid.r, px), b: Math.max(avoid.b, py) };
      }
    }
    return { x, y: m.top - r.top, under: m.bottom - r.top, gap: 22, avoid };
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
    if (open && !left) return { at: { lat: open.lat, lng: open.lng }, when: null, stop: open.id };
    // No stop open (the phone hasn't sent the one you're in yet, or closed the last a bit early),
    // but your newest dot is inside the last stop's building: you're there, so it's that stop
    // (Home!), not a loose dot in the middle of it.
    const prev = visits.length ? visits[visits.length - 1] : null;
    if (!open && last && prev?.outline && nearOutline(prev.outline, last.lat, last.lng, 0)) {
      return { at: { lat: prev.lat, lng: prev.lng }, when: null, stop: prev.id };
    }
    // Or every dot since you "left" it the phone files as standing still, and each is within twice
    // its accuracy of it (or in its building): you never left; it's that stop.
    if (!open && last && prev?.departed_at) {
      const since = points.filter((p) => +new Date(p.at) > +new Date(prev.departed_at!));
      const there = (p: RoutePoint) => nearOutline(prev.outline, p.lat, p.lng, 0) || metres(prev.gps ?? prev, p) <= 2 * (p.accuracy_m ?? 20);
      if (since.length && since.every((p) => p.motion === "still" && there(p))) return { at: { lat: prev.lat, lng: prev.lng }, when: null, stop: prev.id };
    }
    // Or you've just got back somewhere you were earlier today (Home!), before the phone has sent
    // the stop: your two newest dots both standing still there (in its building, or as close to
    // where the phone had it as they could be off by). No set distance, as above.
    if (!open && points.length >= 2) {
      const two = points.slice(-2);
      const back = [...visits].reverse().find((v) =>
        two.every((p) => p.motion === "still" && (nearOutline(v.outline, p.lat, p.lng, 0) || metres(v.gps ?? v, p) <= 2 * (p.accuracy_m ?? 20))),
      );
      if (back) return { at: { lat: back.lat, lng: back.lng }, when: null, stop: back.id };
    }
    return last ? { at: { lat: last.lat, lng: last.lng }, when: last.at, stop: null as string | null } : null;
  }, [liveColor, points, visits]);
  const hereSpot = useMemo(() => {
    const cur = here?.stop ? visits.find((v) => v.id === here.stop) : null;
    return new Set(cur ? samePlace(visits, cur).map((v) => v.id) : []);
  }, [here, visits]);
  // Where each stop's name goes: spread out so they don't pile up (see stopLabels.ts), redone as
  // you zoom. (Your stop's name goes under it, under your picture: that and the picture are kept
  // clear.)
  // (Compare: only the stops reached so far, and not the ones Compare draws itself.)
  // (Keyed on how many are reached, not the time itself: that changes every frame.)
  const reached = until === null ? visits.length : visits.filter((v) => +new Date(v.arrived_at) <= until).length;
  const shownStops = useMemo(
    () => (until === null && !hideStops ? visits : visits.filter((v) => (until === null || +new Date(v.arrived_at) <= until) && !hideStops?.has(v.id))),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- (until: only through reached)
    [visits, reached, hideStops],
  );
  // (Compare: the stop this person's at now, if any; their picture sits on its name.)
  const whoStop = who ? (visits.find((x) => +new Date(x.arrived_at) <= who.t && who.t < (x.departed_at ? +new Date(x.departed_at) : Infinity)) ?? null) : null;
  const small = useSmall();
  const TUCK = 3; // px: a stop's dot over the top edge of its name, under it
  const DOT = small ? 24 : 32; // (doubled, Dec 15: to see how it looks)
  const LABEL_H = small ? 17 : 20;
  const labels = useMemo(() => {
    const keep = [];
    if (here && liveColor) {
      const { x, y } = worldPxOf(here.at, zoom);
      keep.push({ l: x - 24, t: y - DOT / 2 - 64, r: x + 24, b: y - DOT / 2 + 2 }); // (your picture)
    }
    // (Time there today, all its visits together: where names crowd, the most time wins.)
    const timeAt = new globalThis.Map<string, number>();
    const keyOf = (v: Visit) => v.placeId ?? `n:${v.place ?? v.auto_name}`;
    for (const v of shownStops) {
      const ms = (v.departed_at ? +new Date(v.departed_at) : +new Date(v.arrived_at) + 60_000) - +new Date(v.arrived_at);
      timeAt.set(keyOf(v), (timeAt.get(keyOf(v)) ?? 0) + Math.max(0, ms));
    }
    const stops = shownStops
      .filter((v) => (v.place ?? v.auto_name) && !(here && liveColor && (here.stop === v.id || hereSpot.has(v.id))))
      .map((v) => {
        const name = (v.place ?? v.auto_name)!;
        return { id: v.id, lat: v.lat, lng: v.lng, name, width: textWidth(name, small) + (small ? 12 : 16), first: !!v.place, weight: timeAt.get(keyOf(v)) ?? 0 };
      });
    return placeLabels(stops, zoom, { dot: DOT, h: LABEL_H, gap: 3, over: TUCK, keep });
  }, [shownStops, zoom, here, liveColor, hereSpot, small, DOT, LABEL_H]);
  // (Compare) Where someone's picture rests at the stop they're at: on its dot, coming down over
  // the dot's top a little (its name's under the dot). When its name had to go over the dot (no
  // room under), on the name instead, covering a little of it. A stop Compare draws itself (hidden
  // here): Compare says (who.perch).
  const perchOf = (v: Visit | null): { up: number; x: number } | null => {
    if (!v || hideStops?.has(v.id)) return null;
    // (Its name not shown because another stop at the same place shows it (Home!, again): that one.)
    const shownAt = (x: Visit) => {
      const l = labels.get(x.id);
      return l && !l.hidden && (x.place ?? x.auto_name) ? l : null;
    };
    const l = shownAt(v) ?? samePlace(shownStops, v).map(shownAt).find((x) => !!x);
    if (l && l.y < 0) return { up: DOT / 2 - l.y - PERCH_OVER, x: l.x };
    return { up: DOT - PERCH_OVER, x: 0 };
  };
  const PERCH_OVER = 3; // px: how far the picture comes down over what it rests on
  const nothingLit = !pointed && lit !== null && lit.stops.size === 0 && lit.trip.size === 0;
  // (Compare while it plays, and Reflect (follow): nothing dimmed or recolored, routes always in
  // their own color; with until, only what's been reached drawn at all.)
  const replay = (layer && !lighting) || !!follow;
  const dimming = !replay && ((lit !== null && !nothingLit) || !!pin?.at || dimAll);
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

  // (until: the routes begun but not finished by then, not being walked: drawn in part way.)
  const underway = until === null ? [] : trips.filter((t) => !loadingTrip(t) && t.start <= until && t.end > until && !(walk && t.end > walk.start && t.start < walk.end));
  const inner = (
    <>
        {!layer && !follow && <FitTo spots={all} top={topCover} bottom={bottomCover} left={leftCover} again={refit + (refitFrom ?? 0)} />}
        {!layer && follow && <Follow spots={followSpots(litToFollow, visits, trips, all)} cover={follow} what={litToFollow ? [...litToFollow.trip, ...litToFollow.stops].sort().join("|") : "all"} />}
        {walk && <Walker trips={trips} walk={walk} />}
        {/* (until: a route that's begun but not finished by then, and isn't the one being walked: drawn
            in up to then too, so it only ever grows. Shown whole as soon as it had begun, it flashed
            whole before its turn, when it began a little before the moving entry it's drawn in with.) */}
        {until !== null && underway.length > 0 && (
          <Walker trips={underway} walk={{ start: Math.min(...underway.map((t) => t.start)), end: Math.max(...underway.map((t) => t.end)), t: until, color: paintHere.route }} />
        )}
        {who && <WhoMarker who={who} trips={trips} visits={visits} perch={perchOf(whoStop)} />}
        {!layer && peek && (
          <PeekHold
            box={box}
            visits={visits}
            trips={shownTrips}
            onStart={() => {
              setPeekUsed(true);
              peek.onStart?.();
            }}
            onMove={(p) => {
              setPeekAt(p);
              if (!p) peek.onStop?.(); // (the hold's over, however it ended)
              const h = p?.hit ?? null;
              peek.onHover?.(
                h ? (h.kind === "stop" ? samePlace(visits, h.v).map((x) => ({ start: +new Date(x.arrived_at), end: x.departed_at ? +new Date(x.departed_at) : Date.now() })) : [{ start: h.t.start, end: h.t.end }]) : null,
              );
            }}
            onEnd={(hit) => {
              setPeekAt(null);
              peek.onPick?.(hit ? (hit.kind === "stop" ? { start: +new Date(hit.v.arrived_at), end: hit.v.departed_at ? +new Date(hit.v.departed_at) : Date.now(), kind: "still" } : { start: hit.t.start, end: hit.t.end, kind: "moving" }) : null);
            }}
            onTap={() => peek.onTap?.()}
          />
        )}
        {gestures !== "none" && <PointerTrack trips={shownTrips} onHit={(hit, e, guesses) => point(hit.length ? { trips: hit, stops: [], guesses, ...where(e) } : null)} />}
        {showDots && <Dots points={outdoorDots} tz={tz} />}
        {/* The building you were in, lit up while you hover the stop (here or on the day bar). */}
        {visits.map((v) => (v.outline && lit?.stops.has(v.id) ? <Building key={`b-${v.id}`} outline={v.outline} /> : null))}
        {/* Each stop's building, outlined (the routes end at it). */}
        {trips.map((t) => {
          const on = lit?.trip.has(t.key) ?? false;
          return (
            <TripLine key={t.key} pieces={t.pieces} joins={t.joins} lit={on && !replay} faded={dimming && !on} hidden={loadingTrip(t) || (!!walk && t.end > walk.start && t.start < walk.end) || (until !== null && t.end > until)} />
          );
        })}
        {/* (No rings where a trip begins or ends away from a stop, where the phone picked up or
            stopped recording: they read as stray stops, Dec 18.) */}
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
        {here && liveColor && <MeHere at={here.at} color={liveColor} me={me} onStop={!!here.stop} dot={DOT} />}
        {shownStops.map((v) => {
          const name = v.place ?? v.auto_name;
          const on = lit?.stops.has(v.id) ?? false;
          const dim = dimming && !on;
          const hovered = !viewOnly && (pointed?.stops.includes(v.id) ?? false); // (its name hides under the bubble's "what you were doing")
          // Where you are now: your picture's on it, so its name goes under the dot, once (other
          // visits there today are drawn on the same spot, and their names would show above it).
          const mine = !!(here && liveColor && here.stop === v.id);
          const atMine = mine || hereSpot.has(v.id);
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
                onMouseEnter={(e) => gestures !== "none" && open?.id !== v.id && point({ trips: [], stops: samePlace(visits, v).map((x) => x.id), ...overStop(e.currentTarget, v) })}
                onMouseLeave={() => point(null)}
                aria-label={name ?? "Unnamed stop"}
                className={`relative flex cursor-pointer flex-col items-center transition-[opacity,transform] duration-150 ${dim ? "opacity-35" : ""} ${on && !replay ? "scale-125" : ""}`}
                style={{ transformOrigin: "bottom center" }}
              >
                {name && !atMine && labels.get(v.id) && !labels.get(v.id)!.hidden && (
                  <StopLabel name={name} named={!!v.place} hidden={hovered} spot={labels.get(v.id)!} dot={DOT} small={small} />
                )}
                <span
                  className={`relative z-[1] block rounded-full border-2 border-[#3e281b] shadow bg-[#faf6f0] ${
                    busy?.id === v.id && !busy.error ? "mbm-save-pulse ring-4 ring-[#3e281b]/30" : on && !replay ? "ring-4 ring-[#d4a373]/60" : ""
                  }`}
                  style={{ width: DOT, height: DOT }}
                />
                {name && mine && (
                  <span
                    className={`absolute left-1/2 top-full -mt-[3px] -translate-x-1/2 whitespace-nowrap rounded-full font-semibold shadow-sm ${small ? "px-1.5 py-px text-[10px]" : "px-2 py-0.5 text-[11px]"} ${
                      v.place ? "bg-[#3e281b] text-[#faf6f0]" : "bg-[#faf6f0] text-[#3e281b] ring-1 ring-[#3e281b]/30"
                    } ${hovered ? "opacity-0" : ""}`}
                  >
                    {name}
                  </span>
                )}
              </button>
            </HtmlMarker>
          );
        })}
        {rideWaits.filter((w) => until === null || w.start <= until).map((w) => (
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
        {busWaits.filter((w) => until === null || w.waits[0].start <= until).map((w) => (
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
          <InfoWindow position={{ lat: open.lat, lng: open.lng }} pixelOffset={[0, -(DOT + 12)]} onCloseClick={() => setOpen(null)} headerDisabled>
            <KeepInView>
              <NameStop
                key={open.id}
                visit={open}
                tz={tz}
                // (Every stop today on this same dot: if there's more than one, changing the stop
                // asks which.)
                here={samePlace(visits, open)
                  .filter((x) => !x.arriving && Math.hypot((x.lat - open.lat) * 111_000, (x.lng - open.lng) * 111_000 * Math.cos((open.lat * Math.PI) / 180)) < 25)
                  .sort((a, b) => +new Date(a.arrived_at) - +new Date(b.arrived_at))}
                onShow={hold}
                onDone={() => setOpen(null)}
                work={(text, job, id) => {
                  setOpen(null);
                  work(id ?? open.id, text, job);
                }}
                onMove={() => {
                  setMoving(open);
                  setOpen(null);
                }}
              />
            </KeepInView>
          </InfoWindow>
        )}
    </>
  );
  // (Compare: just this person's drawing, on the map it's put in. Its zoom, for the labels, from that map.)
  if (layer)
    return (
      <>
        <ZoomOf onZoom={setZoom} />
        {inner}
      </>
    );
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
        // (On a phone, no "Keyboard shortcuts" link in the corner: no keyboard there. Google's logo
        // and "Map data" stay: its terms ask for them.)
        keyboardShortcuts={!small}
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
            const below = !!pointed && tipAt.current.y - coveredIn(box.current) < 190;
            setAdding(t && pointed ? { trip: t, x: tipAt.current.x, y: tipAt.current.y, below, untracked: tripRow(t, blocks, activities, tz).untracked ?? false } : null);
            return;
          }
          if (!at) return;
          const v = moving;
          setMoving(null);
          setMoveNote(null);
          work(v.id, "Moving stop…", async () => {
            const no = await cantMoveTo(v.id, at.lat, at.lng);
            if (no) return { ok: false, message: no };
            const res = await moveStop(v.id, at.lat, at.lng);
            if (res.ok && v.placeId) lookedUp.delete(v.placeId); // (its building is looked up again at the new spot)
            return res;
          });
        }}
        className="size-full"
      >
        <WorkOn.Provider value={work}>{inner}</WorkOn.Provider>
      </Map>
      {/* The close-up while you press and hold: the map under your finger, nearer, a crosshair on
          the spot, and what's there. */}
      {/* (Over everything, the phone app's day bar too: in the page's body.) */}
      {peek &&
        typeof document !== "undefined" &&
        createPortal(
          <>
        {peek && peekUsed && (
          <div
            aria-hidden={!peekAt}
            className={`pointer-events-none fixed z-[60] overflow-hidden rounded-[18px] bg-paper shadow-[0_6px_24px_rgb(62_40_27/0.25)] ring-1 ring-line transition-opacity duration-150 ${peekAt ? "opacity-100" : "opacity-0"}`}
            style={peek.box}
          >
            <Map
              id="peek"
              styles={stylesFor(Math.min(20, zoom + 2), dark, look, paintHere.route)}
              backgroundColor={ground}
              center={peekAt?.at ?? all[0] ?? { lat: 43.0731, lng: -89.4012 }}
              // (How much closer depends on how close the map already is: zoomed out (a whole
            // city), up to 3 steps in; zoomed in on a few streets, only half a step, or every
            // small move of your finger swung the close-up about.)
            zoom={Math.min(20, zoom + Math.min(3, Math.max(0.5, (18 - zoom) * 0.4)))}
            isFractionalZoomEnabled
              gestureHandling="none"
              disableDefaultUI
              keyboardShortcuts={false}
              clickableIcons={false}
              className="size-full"
            >
              {trips.map((t) => {
                const on = peekAt?.hit?.kind === "trip" && peekAt.hit.t.key === t.key;
                return <TripLine key={t.key} pieces={t.pieces} joins={t.joins} lit={on} faded={!!peekAt?.hit && !on} hidden={loadingTrip(t)} />;
              })}
              {peekAt?.hit?.kind === "stop" && peekAt.hit.v.outline && <Building outline={peekAt.hit.v.outline} />}
              {visits.map((v) => (
                <HtmlMarker key={v.id} position={{ lat: v.lat, lng: v.lng }} zIndex={1} passive>
                  <span className="block size-3 rounded-full border-2 border-[#3e281b] bg-[#faf6f0] shadow" />
                </HtmlMarker>
              ))}
            </Map>
            </div>
        )}
        {/* Under the close-up: what's under your finger, its times, and how long (in bold). */}
        {peek && peekAt?.hit && (
          <p
            className="pointer-events-none fixed z-[60] flex items-center gap-2 overflow-hidden whitespace-nowrap rounded-full bg-paper px-3.5 py-1.5 text-[13px] text-ink shadow-[0_4px_14px_rgb(62_40_27/0.2)] ring-1 ring-line"
            style={{ left: peek.box.left, maxWidth: `calc(100% - ${peek.box.left + peek.box.right}px)`, top: peek.box.top + peek.box.height + 8 }}
          >
            {(() => {
              const h = peekAt.hit;
              const [name, a, b, until] =
                h.kind === "stop"
                  ? [h.v.place ?? h.v.auto_name ?? "A stop", +new Date(h.v.arrived_at), h.v.departed_at ? +new Date(h.v.departed_at) : null, points.length ? +new Date(points[points.length - 1].at) : +new Date(h.v.arrived_at)]
                  : ["On the way", h.t.start, h.t.end, h.t.end];
              return (
                <>
                  <span className="min-w-0 truncate font-semibold">{name}</span>
                  <span className="num shrink-0 text-muted">
                    {clock(new Date(a), tz)}–{b ? clock(new Date(b), tz) : "now"}
                  </span>
                  <span className="num shrink-0 rounded-full bg-surface px-2 py-px text-[12px] font-bold">{span((b ?? until) - a)}</span>
                </>
              );
            })()}
          </p>
        )}
          </>,
          document.body,
        )}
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
      {routesLoading && (
        // (At the bottom: with the map opened up, the day's box floats over the top of it and hid this.)
        <p className="pointer-events-none absolute left-1/2 z-30 -translate-x-1/2 animate-pulse rounded-full bg-paper/95 px-3 py-1 text-xs text-muted shadow ring-1 ring-line" style={{ bottom: bottomCover + 16 }}>
          Commutes loading… {shownTrips.length} of {trips.length}
        </p>
      )}
      {moveNote && (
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
      {/* (Not on the phone app's map: it pointed at times all the time, and it was just noise.) */}
      {busy && (
        <p
          role="status"
          aria-live="polite"
          style={{ ...(follow ? { top: follow.top } : topCover ? { top: topCover + 28 } : {}), ...(leftCover ? { left: leftCover + 12 } : {}) }}
          className={`pointer-events-none absolute left-3 top-3 z-[5] flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold shadow-sm ring-1 ${
            busy.error ? "bg-[#a3473a] text-[#faf6f0] ring-transparent" : "bg-paper/95 text-ink ring-line"
          }`}
        >
          {!busy.error && <span aria-hidden="true" className="mbm-save-pulse size-2 rounded-full bg-[#3e281b]" />}
          {busy.text}
        </p>
      )}
      {nothingLit && !moving && !pin && !peek && !busy && (
        // (Below the day bar when it floats over the map: it was hidden behind it.)
        <p style={{ ...(follow ? { top: follow.top } : topCover ? { top: topCover + 28 } : {}), ...(leftCover ? { left: leftCover + 12 } : {}) }} className="pointer-events-none absolute left-3 top-3 rounded-full bg-paper/95 px-3 py-1 text-xs text-muted shadow-sm ring-1 ring-line">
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
          atRef={tipAt}
          moverRef={tipMove}
          tz={tz}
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

// (start–end and ms: when, and for how long, one line: TimeSpan.)
type Row = { key: string; color: string; title: string; start: number; end: number; ms?: number; untracked?: boolean; hint?: string; how?: How };

// How a trip went: the way it spent the most time moving (walk, bike, or a ride), a ride that
// waited at a bus stop being a bus. No dots: by its overall pace.
function howOf(t: Trip): How {
  const time = { walk: 0, bike: 0, ride: 0 };
  for (const p of t.pieces) for (const l of p.dots ? splitLegs(p.dots) : []) if (l.mode in time) time[l.mode as keyof typeof time] += l.end - l.start;
  const top = (Object.keys(time) as (keyof typeof time)[]).sort((a, b) => time[b] - time[a])[0];
  const ride = time[top] ? top === "ride" : (t.pace ?? 0) > 4;
  if (ride) return t.waits.length ? "bus" : "car";
  return time[top] ? (top as How) : (t.pace ?? 0) > 2.5 ? "bike" : "walk";
}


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
    start: t.start,
    end: t.end,
    untracked: !best,
    how: howOf(t),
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

// (Each thing done there: from when it first started there to when it last ended, and how long in
// all, which is less when it was there more than once.)
function stopRows(group: Visit[], blocks: Block[], activities: Activity[], day: Span | null, around?: Around): Row[] {
  const { tracked, untracked, untrackedMs } = placeTime(group, blocks, activities, day, around);
  const rows: Row[] = tracked.map((t) => ({ key: t.activity.id, color: t.activity.color, title: t.activity.name, start: t.spans[0].start, end: t.spans[t.spans.length - 1].end, ms: t.ms }));
  const gaps = untracked.filter((u) => u.end > u.start);
  if (untrackedMs >= 60_000 && gaps.length)
    rows.push({ key: "untracked", color: "#d6cbbd", title: "Untracked", start: Math.min(...gaps.map((u) => u.start)), end: Math.max(...gaps.map((u) => u.end)), ms: untrackedMs });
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
type Box = { l: number; t: number; r: number; b: number };
const AVOID = 10; // px: kept clear of what a bubble's about (a stop's building)
function Tip({
  atRef,
  moverRef,
  rows: all,
  heading,
  tz,
}: {
  atRef: React.RefObject<{ x: number; y: number; under?: number; gap?: number; cover: number; avoid?: Box }>;
  moverRef: React.RefObject<(() => void) | null>;
  rows: Row[];
  heading?: string;
  tz: string;
}) {
  const viewOnly = useContext(ViewOnly);
  const rows = viewOnly ? all.map((r) => (r.hint ? { ...r, hint: undefined, title: r.title.replace("Commute detected", "On the move") } : r)) : all;
  const ref = useRef<HTMLDivElement>(null);
  // Placed (and placed again as the pointer moves, straight from where it is: mover) once it's
  // drawn and its size is known: above the pointer; under it when that runs into the top (or what
  // covers the map); beside it when neither fits (the bottom of the map or the window cut it off).
  // Never over what it's about (avoid), with room to spare.
  useLayoutEffect(() => {
    const place = () => {
      const el = ref.current;
      const box = el?.offsetParent as HTMLElement | null;
      if (!el || !box) return;
      const { x, y, under, gap = 14, cover = 0, avoid } = atRef.current;
      const b = box.getBoundingClientRect();
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const topLimit = Math.max(cover, -b.top) + 8;
      const bottomLimit = Math.min(b.height, window.innerHeight - b.top) - 8;
      const aboveTop = Math.min(y - gap - h, avoid ? avoid.t - AVOID - h : Infinity);
      const belowTop = Math.max((under ?? y) + gap + 4, avoid ? avoid.b + AVOID : -Infinity);
      let left = x - w / 2;
      let top: number;
      if (aboveTop >= topLimit) top = aboveTop;
      else if (belowTop + h <= bottomLimit) top = belowTop;
      else {
        top = Math.max(topLimit, Math.min(y - h / 2, bottomLimit - h));
        const right = avoid ? avoid.r + AVOID : x + gap + 6;
        const leftSide = avoid ? avoid.l - AVOID - w : x - gap - 6 - w;
        left = right + w <= b.width - 8 ? right : leftSide;
      }
      left = Math.max(8, Math.min(left, b.width - w - 8));
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
      el.style.visibility = "visible";
    };
    place();
    moverRef.current = place;
    return () => {
      if (moverRef.current === place) moverRef.current = null;
    };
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
          <li key={r.key} className="flex items-center gap-2.5 leading-tight">
            {r.how && <HowIcon how={r.how} className="size-5 text-paper/80" />}
            <div>
              <p className={`flex items-center gap-1.5 text-sm font-semibold ${r.hint ? "whitespace-nowrap" : ""}`}>
                <span className="size-2 shrink-0 rounded-full ring-1 ring-paper/40" style={{ background: r.color }} />
                {r.title}
                {r.hint && <span className="whitespace-nowrap font-normal text-paper/50">· {r.hint}</span>}
              </p>
              <p className="text-xs text-paper/75">
                <TimeSpan start={r.start} end={r.end} ms={r.ms} tz={tz} />
              </p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Which trips are under the pointer (within ~10 px of their line), as it moves over the map.
// (guesses: the ones where the pointer is on a bit the phone missed, filled in.)
const ON_ROUTE = 10; // px: this near a route is pointing at it…
const OFF_ROUTE = 14; // …and once pointed at, this far away to leave it (no flicker at the edge)
// A spot in world pixels at zoom 0 (Web Mercator, 256 across): what Google's projection gives,
// without asking it each time.
function mercator(s: Spot) {
  const sin = Math.min(Math.max(Math.sin((s.lat * Math.PI) / 180), -0.9999), 0.9999);
  return { x: ((s.lng + 180) / 360) * 256, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * 256 };
}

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
    // (Dragging the map: no looking for routes under the pointer till it's let go. Each look
    // could light a route, and a re-draw mid-drag made dragging stutter, Dec 19.)
    let dragging = false;
    // Every path's points in world pixels at zoom 0, worked out once (not on every move), with
    // the box around them, to skip a path at once when the pointer's nowhere near it.
    const world = new WeakMap<Spot[], { xs: Float64Array; ys: Float64Array; box: [number, number, number, number] }>();
    const worldOf = (path: Spot[]) => {
      let w = world.get(path);
      if (!w) {
        const xs = new Float64Array(path.length);
        const ys = new Float64Array(path.length);
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        path.forEach((s, i) => {
          const q = mercator(s);
          xs[i] = q.x;
          ys[i] = q.y;
          x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y);
        });
        w = { xs, ys, box: [x0, y0, x1, y1] };
        world.set(path, w);
      }
      return w;
    };
    const start = map.addListener("dragstart", () => {
      dragging = true;
      cancelAnimationFrame(frame);
    });
    const end = map.addListener("dragend", () => {
      dragging = false;
    });
    const move = map.addListener("mousemove", (e: google.maps.MapMouseEvent) => {
      const dom = e.domEvent as MouseEvent | undefined;
      const at = e.latLng;
      if (!dom || !at || dragging) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const zoom = map.getZoom();
        if (zoom == null) return;
        const k = 2 ** zoom;
        const m = mercator({ lat: at.lat(), lng: at.lng() });
        const c = { x: m.x * k, y: m.y * k };
        const near = (ax: number, ay: number, bx: number, by: number) => {
          const dx = bx - ax;
          const dy = by - ay;
          const len = dx * dx + dy * dy;
          const u = len ? Math.max(0, Math.min(1, ((c.x - ax) * dx + (c.y - ay) * dy) / len)) : 0;
          return Math.hypot(ax + u * dx - c.x, ay + u * dy - c.y);
        };
        const under = (p: Piece, within = ON_ROUTE) => {
          if (p.path.length < 2) return false;
          const { xs, ys, box } = worldOf(p.path);
          const r = within / k;
          if (m.x < box[0] - r || m.x > box[2] + r || m.y < box[1] - r || m.y > box[3] + r) return false;
          for (let i = 1; i < xs.length; i++) {
            if (near(xs[i - 1] * k, ys[i - 1] * k, xs[i] * k, ys[i] * k) < within) return true;
          }
          return false;
        };
        const held = new Set(last.split("/")[0].split("|").filter(Boolean));
        const hitTrips = trips.filter((t) => t.pieces.some((p) => under(p, held.has(t.key) ? OFF_ROUTE : ON_ROUTE)));
        const hit = hitTrips.map((t) => t.key);
        // (Or on a bit of it drawn from your dots because no route fit them: a guess too.)
        const guesses = hitTrips
          .filter((t) => t.pieces.some((p) => (p.missing && !plainly(p.path) && under(p)) || (p.guessed ?? []).some((g) => g.length >= 2 && under({ path: g, missing: true }))))
          .map((t) => t.key);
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
      start.remove();
      end.remove();
    };
  }, [map, trips]);
  return null;
}

// Trips drawn as realistically as we can, piece by piece. Stretches the phone recorded are
// snapped onto the real paths and roads (solid; see snap.ts). Bits it missed are filled in and
// stay dashed: a whole missed trip uses a walk you recorded before between the same two places,
// otherwise Google's walking route. Answers are kept in this browser.
// (useFilledTrips: what it reads and saves, yours; or nothing, for someone else's day.)
// Saving a line: thinned first to what draws the same (within a metre and a half), so even a long
// drive fits. (A line over 5,000 points wasn't saved at all, and was worked out again on every
// reload: a highway drive drawn from Google's route can be thousands of points.)
const thinThenSave: typeof saveDrawing = (d) => saveDrawing({ ...d, path: thin(d.path, 1.5) });
const YOURS = { trailCells, savedDrawings, saveDrawing: thinThenSave, trustedRoutes, pastDrawings, rememberedRoute };

// A line with the points that change nothing taken out (Douglas-Peucker, tol in metres), its ends kept.
function thin(path: Spot[], tol: number): Spot[] {
  if (path.length < 3) return path;
  const lat0 = path[0].lat * (Math.PI / 180);
  const xy = path.map((q) => [q.lng * 111320 * Math.cos(lat0), q.lat * 110540] as const);
  const keep = new Uint8Array(path.length);
  keep[0] = keep[path.length - 1] = 1;
  const stack: [number, number][] = [[0, path.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = xy[a];
    const [bx, by] = xy[b];
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    let far = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * (xy[i][0] - ax) - dx * (xy[i][1] - ay)) / len;
      if (d > far) [far, at] = [d, i];
    }
    if (far > tol && at > 0) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return path.filter((_, i) => keep[i]);
}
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
  const [guessParts, setGuessParts] = useState<Record<string, Spot[][]>>({}); // (bits drawn from your dots, no route fit: guesses)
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
    // (Saved lines are kept per way of drawing (drawKey has it): another way's are never used.)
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
        const before = googleOn() ? undefined : keptPieceBefore(key);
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
        const whole = t.pieces.length === 1 && t.fromId && t.toId;
        const res = await drawPiece(t, i, {
          center,
          trusted: async () => [
            ...(await io.trustedRoutes(t.fromId!, t.toId!).catch(() => [])),
            ...(fromScratch.current.has(t.key) ? [] : await io.pastDrawings(t.fromId!, t.toId!, PATH_ENGINE.slice(0, 24)).catch(() => [])),
          ],
          remembered: async () => (whole ? await io.rememberedRoute(t.fromId!, t.toId!).catch(() => null) : null),
        });
        const { path, later } = res;
        const guessedNow = res.guess;
        if (guessedNow) setGuessed((g) => new Set(g).add(key));
        if (res.skip) setBetter((m) => ({ ...m, [key]: [] }));
        else if (path && path.length >= 2) setBetter((m) => ({ ...m, [key]: noOvershoot(path!, p) }));
        if (res.guessed?.length) setGuessParts((m) => ({ ...m, [key]: res.guessed! }));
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
      assemble(trips, (t, i) => {
        const k = pieceKey(t, i);
        if (better[k]) return { path: better[k], guess: guessed.has(k), guessed: guessParts[k] };
        const kept = keptPiece(k);
        return kept?.path ? { path: kept.path, guess: kept.guess } : undefined;
      }),
    [trips, better, guessed, guessParts],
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






// A trip: always a solid line. Where the way is really a guess (the phone missed it), hovering
// that bit says so ("Commute ✦"). Lit = the hovered stretch (thicker, caramel); faded = the rest of the day
// while hovering. hidden: being drawn in by Reflect right now (it draws its own).
// (Simpler routes: a short dotted line from where the route starts and ends on the streets to the
// stops' pins, like a map app's last few steps.)
function TripLine({ pieces, joins, lit, faded, hidden = false }: { pieces: Piece[]; joins?: Spot[][]; lit: boolean; faded: boolean; hidden?: boolean }) {
  if (hidden) return null;
  return (
    <>
      {pieces.map((p, i) => (
        <Fragment key={i}>
          <Route path={p.path} dashed={false} lit={lit} faded={faded} />
        </Fragment>
      ))}
      {(joins ?? []).map((j, i) => (
        <Route key={`j${i}`} path={j} dashed dotted lit={lit} faded={faded} />
      ))}
    </>
  );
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

// a toward b, by f (0 to 1), for #rrggbb colors.
function mixHex(a: string, b: string, f: number): string {
  const n = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const x = n(a), y = n(b);
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * f).toString(16).padStart(2, "0")).join("");
}

function Route({ path, dashed, dotted = false, lit, faded }: { path: Spot[]; dashed: boolean; dotted?: boolean; lit: boolean; faded: boolean }) {
  const map = useMap();
  const maps = useMapsLibrary("maps");
  const paint = useContext(PaintOf);
  const small = useSmall();
  // The line is made once per path; pointing at things only changes its look (setOptions). It
  // was thrown away and made again for every route each time the hover changed (all of them
  // fade): slow on a full day, Dec 19.
  const line = useRef<google.maps.Polyline | null>(null);
  const look = (): google.maps.PolylineOptions => {
    // (Solid, never see-through: see-through lines darken wherever trips overlap (Reflect, Dec 6).
    // Faded: the route's color paled toward the map's land instead.)
    const color = lit ? paint.lit : faded ? mixHex(paint.route, "#e8e6e1", 0.7) : paint.route;
    // (Wide, like a map app's directions, with no edge: a few metres either way don't show. On a
    // phone's small screen, thinner: 7 px drowned the streets.)
    const weight = small ? (lit ? 7 : 5) : lit ? 9 : 7;
    const zIndex = lit ? 4 : 2;
    // Dotted: round dots along it (from a route's end to its stop's pin).
    if (dotted)
      return { strokeOpacity: 0, zIndex, icons: [{ icon: { path: google.maps.SymbolPath.CIRCLE, fillColor: color, fillOpacity: 1, strokeColor: "#ffffff", strokeWeight: 1, scale: lit ? 3 : 2.5 }, offset: "0", repeat: "9px" }] };
    // Dashed: no line, just a repeating dash along it.
    return {
      strokeColor: color,
      strokeWeight: weight,
      zIndex,
      strokeOpacity: dashed ? 0 : 1,
      icons: dashed ? [{ icon: { path: "M 0,-1 0,1", strokeColor: color, strokeOpacity: 1, strokeWeight: weight - 1, scale: 3 }, offset: "0", repeat: "14px" }] : undefined,
    };
  };
  const lookRef = useRef(look);
  useEffect(() => {
    lookRef.current = look;
  });
  useEffect(() => {
    if (!map || !maps) return;
    const made = new maps.Polyline({ path, map, clickable: false, ...lookRef.current() });
    line.current = made;
    return () => {
      made.setMap(null);
      line.current = null;
    };
  }, [map, maps, path, dashed, dotted]);
  useEffect(() => {
    line.current?.setOptions(lookRef.current());
  }, [lit, faded, paint, small, dashed, dotted]);
  return null;
}

// A building's outline, filled in (bare: just the outline).
function Building({ outline, bare = false }: { outline: [number, number][]; bare?: boolean }) {
  const map = useMap();
  const maps = useMapsLibrary("maps");
  const paint = useContext(PaintOf);
  const small = useSmall();
  useEffect(() => {
    if (!map || !maps) return;
    const shape = new maps.Polygon({
      map,
      paths: outline.map(([lat, lng]) => ({ lat, lng })),
      strokeColor: paint.edge,
      strokeOpacity: bare ? 0.7 : 0.9,
      strokeWeight: (bare ? 1.5 : 2) + (small ? 1 : 0), // (on a phone, a little bolder)
      fillColor: paint.fill,
      fillOpacity: bare ? 0 : 0.45,
      clickable: false,
      // (Shown when you point at its stop: on top of every route, not under one you're not even
      // pointing at, Dec 6.)
      zIndex: 10,
    });
    return () => shape.setMap(null);
  }, [map, maps, outline, paint, bare, small]);
  return null;
}

// Every recorded dot, small, with its time on hover (one map layer, so thousands are fine).
// "Show dots": the recorded dots, but only those in view, and at most one per few pixels of
// screen (thousands of dots on top of each other drew slowly and told you nothing more). Worked
// out again each time the map settles after a move or zoom; zoomed in, you see them all.
function Dots({ points, tz }: { points: RoutePoint[]; tz: string }) {
  const map = useMap();
  const maps = useMapsLibrary("maps");
  useEffect(() => {
    if (!map || !maps) return;
    const layer = new maps.Data({ map });
    layer.setStyle((f) => ({
      title: String(f.getProperty("title")),
      icon: { path: google.maps.SymbolPath.CIRCLE, scale: 3, fillColor: "#3e281b", fillOpacity: 0.9, strokeColor: "#faf6f0", strokeWeight: 1 },
      zIndex: 3,
    }));
    const CELL = 7; // (px: one dot per this much screen)
    const MAX = 4000;
    const draw = () => {
      const bounds = map.getBounds();
      const zoom = map.getZoom();
      if (!bounds || zoom == null) return;
      const scale = 256 * 2 ** zoom;
      const sw = bounds.getSouthWest();
      const ne = bounds.getNorthEast();
      // (A little past the edges, so panning a bit doesn't show an empty margin first.)
      const padLat = (ne.lat() - sw.lat()) * 0.15;
      const padLng = (ne.lng() - sw.lng()) * 0.15;
      const seen = new Set<string>();
      const keep: RoutePoint[] = [];
      for (const p of points) {
        if (p.lat < sw.lat() - padLat || p.lat > ne.lat() + padLat || p.lng < sw.lng() - padLng || p.lng > ne.lng() + padLng) continue;
        const x = ((p.lng + 180) / 360) * scale;
        const s = Math.sin((p.lat * Math.PI) / 180);
        const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale;
        const cell = `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
        if (seen.has(cell)) continue;
        seen.add(cell);
        keep.push(p);
        if (keep.length >= MAX) break;
      }
      const old: google.maps.Data.Feature[] = [];
      layer.forEach((f) => old.push(f));
      for (const f of old) layer.remove(f);
      for (const p of keep) {
        const acc = p.accuracy_m != null ? ` · ±${Math.round(p.accuracy_m)} m` : "";
        layer.add({ geometry: { lat: p.lat, lng: p.lng }, properties: { title: `${clock(p.at, tz)}${acc}` } });
      }
    };
    draw();
    const idle = map.addListener("idle", draw);
    return () => {
      idle.remove();
      layer.setMap(null);
    };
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
function FitTo({ spots, top = 0, bottom = 0, left = 0, again = 0 }: { spots: Spot[]; top?: number; bottom?: number; left?: number; again?: number }) {
  const map = useMap();
  const core = useMapsLibrary("core");
  const key = spots.length ? `${spots[0].lat},${spots[0].lng}` : "";
  useEffect(() => {
    if (!map || !core || spots.length === 0) return;
    // (What floats over the top of the map, measured now: the day's bubble is as tall as its bar
    // makes it, more than a fixed guess. Never more than leaves the map room to show something.)
    const h = map.getDiv().getBoundingClientRect().height;
    const over = Math.min(Math.max(top, coveredIn(map.getDiv())), Math.max(0, h - bottom - 160));
    const bounds = new core.LatLngBounds();
    for (const s of spots) bounds.extend(s);
    // One spot: a small box around it, fitted like the rest, so it lands in the middle of what's
    // left in view under the cover. (It was centred, then nudged with panBy straight after
    // setZoom, which the map could drop: the spot stayed half under the cover.)
    if (spots.length === 1) {
      const d = 0.0006;
      bounds.extend({ lat: spots[0].lat + d, lng: spots[0].lng + d });
      bounds.extend({ lat: spots[0].lat - d, lng: spots[0].lng - d });
    }
    // (+40 at the top: a stop's name sits over its pin.)
    map.fitBounds(bounds, over || bottom || left ? { top: over + 40, right: 48, bottom: bottom + 48, left: left + 48 } : 48);
    // Stops all in one place (the same building all day): don't zoom in past the building and
    // its neighbours.
    // (Zooming out keeps the map's middle still, and with a cover the day's middle isn't the map's
    // middle: zoomed about that, it slid up under the cover. So the centre is set to match.)
    const once = core.event.addListenerOnce(map, "idle", () => {
      if ((map.getZoom() ?? 0) <= 17) return;
      const proj = map.getProjection();
      const mid = bounds.getCenter();
      const p = proj?.fromLatLngToPoint(mid);
      map.setZoom(17);
      if (!proj || !p) return map.setCenter(mid);
      // Where the day's middle should sit: the middle of what's left in view, below the cover.
      const shift = over || bottom || left ? (over + 40 - bottom - 48) / 2 : 0; // px from the map's middle (down)
      const across = left / 2; // (…and right, clear of what covers the left)
      map.setCenter(proj.fromPointToLatLng(new core.Point(p.x - across / 2 ** 17, p.y - shift / 2 ** 17)) ?? mid);
    });
    return () => once.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only for a new day (or a new cover)
  }, [map, core, key, top, bottom, left, again]);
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
export function Follow({ spots, cover, what }: { spots: Spot[]; cover: { top: number; bottom: number; left?: number; right?: number }; what: string }) {
  const map = useMap();
  const core = useMapsLibrary("core");
  const key = spots.length ? `${spots.length}:${spots[0].lat.toFixed(5)},${spots[0].lng.toFixed(5)}:${spots.at(-1)!.lat.toFixed(5)}` : "";
  const shown = useRef<string | null>(null);
  useEffect(() => {
    if (!map || !core || !spots.length) return;
    const left = cover.left ?? 0;
    const right = cover.right ?? 0;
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
        return x >= left + 10 && x <= w - right - 10 && y >= cover.top + 10 && y <= h - cover.bottom - 10;
      });
      if (clear) return;
    }
    shown.current = what;
    // (Never more padding than the map has room for: Google then zooms out to the whole country.)
    const room = Math.max(0, h - 160);
    const want = cover.top + cover.bottom + 80;
    const k = want > room ? room / want : 1;
    const wideRoom = Math.max(0, w - 200);
    const kw = left + right + 100 > wideRoom ? wideRoom / (left + right + 100) : 1;
    const pad = { top: Math.round((cover.top + 40) * k), bottom: Math.round((cover.bottom + 40) * k), left: Math.round((left + 40) * kw) || 60, right: Math.round((right + 40) * kw) || 60 };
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
        lng: c.lng() - (((left - right) / 2) * perPx) / (111_320 * Math.cos((c.lat() * Math.PI) / 180)),
      });
      return;
    }
    map.fitBounds(bounds, pad);
    const once = core.event.addListenerOnce(map, "idle", () => {
      if ((map.getZoom() ?? 0) > 18) map.setZoom(18);
    });
    return () => once.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when what's shown changes
  }, [map, core, key, what, cover.top, cover.bottom, cover.left, cover.right]);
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

// A stop's panel. A stop at one of your places has two tabs (icons): this stop (Stop), and the
// place (Place: its name and actual place, for all its visits). Stop shows the place it's at, with
// a wrong-place pin: the place is struck through, and under it you say where you really were
// (search, and your name for it, blank: a new place, not that one). Place changes the place
// itself: a different actual place there links the place to it, its name kept. (It was one form for
// both: picking another business under the place's name made a second place with that name, Mochi
// Mochi at Pink Flamingo, Dec 16.) A stop with no place yet: just naming it.
// (Google's popup pads only its left side; the extra right padding below evens it out.)
// (work: hands the saving over, the panel closing at once; the map shows it's under way.)
function NameStop({
  visit,
  tz,
  here,
  onShow,
  onDone,
  onMove,
  work,
}: {
  visit: Visit;
  tz: string;
  here: Visit[];
  onShow: (v: Visit | null) => void; // (outlines it on the day bar)
  onDone: () => void;
  onMove: () => void;
  work: (text: string, job: () => Promise<{ ok: boolean; message?: string }>, id?: string) => void; // (id: the stop it's for, if not this one)
}) {
  const placesLib = useMapsLibrary("places");
  const legacy = visit.placeReal === undefined; // (047 not run yet: just a name)
  const atPlace = !legacy && !!visit.placeId;
  const [tab, setTab] = useState<"stop" | "place">("stop");
  const [now] = useState(() => Date.now()); // (still going: up to when this opened)
  const mode = !atPlace ? "name" : tab;
  // Naming (no place yet), or the place (Place tab): your name for it, and the actual place.
  const startOwn = visit.placeOwn ?? (visit.placeReal ? "" : (visit.place ?? (legacy ? (visit.auto_name ?? "") : "")));
  const [own, setOwn] = useState(startOwn);
  const [real, setReal] = useState<Found | null>(null);
  const [searching, setSearching] = useState(!legacy && !visit.placeReal);
  // Wrong place (Stop tab): where you really were, and your name for it.
  const [wrong, setWrong] = useState(false);
  // Several stops on this dot today: which one you're changing (asked once you say it was wrong).
  const many = here.length > 1;
  const [chosen, setChosen] = useState<Visit | null>(null);
  const target = many ? chosen : visit;
  const [there, setThere] = useState<Found | null>(null);
  const [thereName, setThereName] = useState("");
  const [places, setPlaces] = useState<PlaceLite[]>([]);
  const confirm = useConfirm();
  const [message, setMessage] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    if (legacy) return;
    let live = true;
    myPlaces().then((p) => live && setPlaces(p));
    return () => {
      live = false;
    };
  }, [legacy]);
  // An unmarked stop the app already named (Tipsy Cow): that actual place, filled in, waiting on
  // your check mark. Only Google's place by that name right by the stop (within 100 m), so an
  // address or a building's name fills in nothing. Not once you've picked something yourself.
  const [guessed, setGuessed] = useState(false);
  const pickedRef = useRef(false);
  useEffect(() => {
    const name = visit.auto_name?.trim();
    if (legacy || atPlace || visit.placeReal || !name || !placesLib) return;
    let live = true;
    const near = { lat: visit.lat, lng: visit.lng };
    const flat = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "");
    const same = (a: string) => !!flat(a) && (flat(a).includes(flat(name)) || flat(name).includes(flat(a)));
    const close = (p: google.maps.places.Place) => {
      const at = p.location;
      if (!at) return false;
      const k = Math.cos((near.lat * Math.PI) / 180);
      return Math.hypot((at.lat() - near.lat) * 111_320, (at.lng() - near.lng) * 111_320 * k) <= 100;
    };
    const fields = ["id", "displayName", "formattedAddress", "location"];
    (async () => {
      let hit: google.maps.places.Place | undefined;
      try {
        const { places } = await placesLib.Place.searchNearby({ fields, locationRestriction: { center: near, radius: 100 }, maxResultCount: 20, rankPreference: placesLib.SearchNearbyRankPreference.DISTANCE });
        hit = places.find((p) => p.displayName && same(p.displayName) && close(p));
        if (!hit) {
          // (Nearby only gives 20, the closest: a busy block can push it out.)
          const r = await placesLib.Place.searchByText({ textQuery: name, fields, locationBias: { center: near, radius: 100 }, maxResultCount: 3 });
          hit = r.places.find((p) => p.displayName && same(p.displayName) && close(p));
        }
      } catch {
        return;
      }
      if (!live || !hit?.location) return;
      const f: Found = {
        kind: "real",
        googleId: hit.id,
        name: hit.displayName!,
        address: hit.formattedAddress ?? null,
        lat: hit.location.lat(),
        lng: hit.location.lng(),
        label: hit.displayName!,
        detail: hit.formattedAddress ?? null,
      };
      if (pickedRef.current) return;
      setReal(f);
      setSearching(false);
      setGuessed(true);
    })();
    return () => {
      live = false;
    };
  }, [legacy, atPlace, visit.placeReal, visit.auto_name, visit.lat, visit.lng, placesLib]);
  const linked = real ? { name: real.label, address: real.detail } : (visit.placeReal ?? null);
  const changed =
    mode === "stop" ? wrong && !!target && (!!there || !!thereName.trim()) : own.trim() !== startOwn.trim() || !!real;
  // Saving: the panel closes at once, the stop's dot pulses and the map says what's happening
  // (work). Checking a picked place is next to where the phone had you happens in the background
  // too: it's a trip to the server, and it held the panel open with nothing to show for it, Dec 17.
  // (A pick a little off: asked about then, in the site's own dialog, the panel long gone.)
  const save = () => {
    setMessage(null);
    if (mode === "stop") {
      if (!wrong || !target) return;
      const pick = there;
      const name = thereName.trim() ? thereName : null;
      const id = target.id;
      work("Changing stop…", async () => {
        const far = pick ? await pickIsNear({ visitId: id }, pick) : null;
        if (far) {
          const ok = await confirm({
            title: `Use ${pick?.label ?? "it"} anyway?`,
            body: "It's a little away from where your phone had you. If that's where you were, go ahead.",
            confirmLabel: "Use it",
          });
          if (!ok) return { ok: true };
        }
        return stopWasReally(id, name, pick ?? null);
      }, id);
      return;
    }
    if (mode === "place" && visit.placeId) {
      // (The place itself, for all its visits: its name, and/or the actual place it is.)
      const placeId = visit.placeId;
      work(`Updating ${placeName}…`, () => editPlace(placeId, own.trim() !== startOwn.trim() ? own : null, real?.kind === "real" ? real : null));
      return;
    }
    const pick: PlacePick | null = real ?? (visit.placeId ? { kind: "mine", id: visit.placeId } : null);
    // (Picking one of your places keeps its name, unless you typed a new one: "Home!" stays.)
    const ownArg = own.trim() !== startOwn.trim() || real?.kind === "real" ? own : null;
    const picked = real;
    work("Saving stop…", async () => {
      // (A newly picked place: only one next to where the phone had you.)
      const far = picked ? await pickIsNear({ visitId: visit.id }, picked) : null;
      if (far) return { ok: false, message: far };
      return setStopPlace(visit.id, ownArg, pick);
    });
  };
  const label = "text-[11px] font-semibold text-[#86705f]";
  // (Where you type: white, a firmer edge, so they read as boxes to fill in. Your name for it:
  // compact. The search for the actual place: roomier, it's the main thing.)
  const field = "rounded-[10px] border-[1.5px] border-[#d6c4ae] bg-white px-2.5 py-1.5 text-sm text-[#2b1c14] outline-none placeholder:text-[#a8957f] focus:border-[#3e281b]";
  const searchField = "rounded-[10px] border-[1.5px] border-[#d6c4ae] bg-white px-3 py-3 text-base text-[#2b1c14] outline-none placeholder:text-[#a8957f] focus:border-[#3e281b]";
  const placeName = visit.place ?? visit.placeReal?.name ?? "This place";
  const placeDetail = visit.placeReal && visit.placeReal.name !== visit.place ? visit.placeReal.name : (visit.placeReal?.address ?? null);

  // (Rarely needed, so tucked away: a bus stop isn't a stop, just waiting on your way.)
  const moreMenu = (boxed = false) => (
    <MoreMenu open={more} setOpen={setMore} boxed={boxed}>
      <button
        type="button"
        onClick={async () => {
          setMore(false);
          const ok = await confirm({
            title: "Make this a bus stop?",
            body: "It stops being a stop: the wait becomes part of your trip, and the trips on either side join into one Commute. Waiting here again counts the same way.",
            confirmLabel: "Make bus stop",
          });
          if (!ok) return;
          work("Making it a bus stop…", async () => markBusStop(visit.id, await officialStop(placesLib, { lat: visit.lat, lng: visit.lng }, null)));
        }}
        className="block w-full whitespace-nowrap rounded-[8px] px-2.5 py-1.5 text-left text-sm text-[#2b1c14] hover:bg-[#f0e7db]"
      >
        Make this a bus stop
      </button>
    </MoreMenu>
  );
  // (The actual place: what it's linked to, with Change; or the search.)
  const actual = (places: PlaceLite[]) =>
    linked && !searching ? (
      <>
        <div className="flex items-start gap-2 rounded-[10px] bg-[#f0e7db] px-2.5 py-2">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-[#2b1c14]">{linked.name}</span>
            {linked.address && <span className="block truncate text-xs text-[#86705f]">{linked.address}</span>}
          </span>
          <button type="button" onClick={() => setSearching(true)} className="shrink-0 text-xs font-semibold text-[#3e281b] underline underline-offset-2">
            Change
          </button>
        </div>
        {guessed && real && <p className="text-xs text-[#86705f]">Looks like you were here. Check it to mark the stop.</p>}
      </>
    ) : (
      <>
        <PlaceSearch
          places={places}
          initial=""
          near={{ lat: visit.lat, lng: visit.lng }}
          autoFocus
          quiet
          nearby
          placeholder={!linked && visit.auto_name ? `Search, e.g. “${visit.auto_name}”` : "Search: Pres House, Target…"}
          inputClassName={`w-full ${searchField}`}
          onPick={(p) => {
            pickedRef.current = true;
            setReal(p);
            setGuessed(false);
            setSearching(false);
          }}
        />
        {linked && (
          <button type="button" onClick={() => setSearching(false)} className="self-start text-xs text-[#86705f] underline underline-offset-2">
            Keep {linked.name}
          </button>
        )}
      </>
    );

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="flex w-72 flex-col gap-2 p-1 pr-4 font-sans"
    >
      {atPlace ? (
        <>
          {/* Stop (this visit) or Place (the place, all its visits). */}
          <div className="flex items-center gap-1.5">
            <div role="tablist" className="flex flex-1 rounded-[10px] bg-[#f0e7db] p-0.5">
              {(
                [
                  ["stop", "Stop", <><circle key="a" cx="12" cy="12" r="3.2" /><circle key="b" cx="12" cy="12" r="8" /></>],
                  ["place", "Place", <><path key="a" d="M4 10l1.5-5h13L20 10" /><path key="b" d="M4 10v10h16V10M4 10h16M10 20v-5h4v5" /></>],
                ] as const
              ).map(([id, name, icon]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  onClick={() => {
                    setTab(id);
                    setMessage(null);
                  }}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-[8px] py-1.5 text-xs font-semibold transition-colors ${
                    tab === id ? "bg-[#3e281b] text-[#faf6f0] shadow-sm" : "text-[#86705f] hover:text-[#2b1c14]"
                  }`}
                >
                  <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    {icon}
                  </svg>
                  {name}
                </button>
              ))}
            </div>
            {tab === "place" ? (
              // (All its settings, its building too, on Places.)
              <Link
                href={`/account/places?open=${visit.placeId}`}
                scroll={false}
                aria-label={`${placeName}'s settings`}
                title="Place settings"
                className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-[#f0e7db] text-[#86705f] hover:bg-[#e6dccd] hover:text-[#2b1c14]"
              >
                <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
                </svg>
              </Link>
            ) : (
              moreMenu(true)
            )}
          </div>

          {tab === "stop" ? (
            <>
              {/* Where this stop is: the place, with the wrong-place pin. Wrong: struck through, an
                  arrow, and where you really were. */}
              <div
                className={`flex items-center gap-2 rounded-[10px] px-2.5 py-2 transition-colors ${
                  wrong ? "border border-dashed border-[#c9b8a3] bg-transparent" : "border border-transparent bg-[#f0e7db]"
                }`}
              >
                <svg viewBox="0 0 24 24" className={`size-4 shrink-0 ${wrong ? "text-[#a3473a]" : "text-[#3e281b]"}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10z" />
                  <circle cx="12" cy="11" r="2.2" />
                </svg>
                <span className={`min-w-0 flex-1 ${wrong ? "text-[#86705f] line-through decoration-[#a3473a] decoration-2" : ""}`}>
                  <span className={`block truncate text-sm font-semibold ${wrong ? "" : "text-[#2b1c14]"}`}>{placeName}</span>
                  {placeDetail && <span className="block truncate text-xs text-[#86705f]">{placeDetail}</span>}
                </span>
              </div>
              {!wrong && (
                <div className="px-0.5 text-xs text-[#86705f]">
                  <p>Weren&apos;t actually at {placeName}?</p>
                  <button
                    type="button"
                    onClick={() => {
                      setWrong(true);
                      setThere(null);
                      setThereName("");
                      setMessage(null);
                    }}
                    className="mt-0.5 font-semibold text-[#3e281b] underline underline-offset-2 hover:text-[#2b1c14]"
                  >
                    Change this stop
                  </button>
                </div>
              )}
              {wrong && (
                <>
                  <svg viewBox="0 0 24 24" className="mx-auto -my-1 size-4 text-[#86705f]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 5v14M6 13l6 6 6-6" />
                  </svg>
                  {/* More than one stop on this dot today: which one, by its time (pointing at one
                      outlines it on the day bar). Picked: just that one, then the rest. */}
                  {many && (
                    <div className="flex flex-col gap-1" onMouseLeave={() => onShow(chosen)}>
                      {!chosen && (
                        <p className="px-0.5 text-xs text-[#86705f]">
                          <b className="text-[#2b1c14]">{here.length} stops</b> detected here. Which one?
                        </p>
                      )}
                      {(chosen ? [chosen] : here).map((v) => (
                        <button
                          key={v.id}
                          type="button"
                          onMouseEnter={() => onShow(v)}
                          onFocus={() => onShow(v)}
                          onClick={() => {
                            setChosen(chosen ? null : v);
                            onShow(chosen ? null : v);
                          }}
                          aria-pressed={chosen?.id === v.id}
                          className={`flex items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 text-left text-sm transition-colors ${
                            chosen ? "bg-[#3e281b] text-[#faf6f0]" : "bg-[#f0e7db] text-[#2b1c14] hover:bg-[#e6d8c6]"
                          }`}
                        >
                          <TimeSpan start={+new Date(v.arrived_at)} end={v.departed_at ? +new Date(v.departed_at) : null} now={now} tz={tz} />
                          {chosen && <span className="text-xs font-semibold underline underline-offset-2">Change</span>}
                        </button>
                      ))}
                    </div>
                  )}
                  {many && chosen && (
                    <svg viewBox="0 0 24 24" className="mx-auto -my-1 size-4 text-[#86705f]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 5v14M6 13l6 6 6-6" />
                    </svg>
                  )}
                  {many && !chosen ? null : there ? (
                    <div className="flex items-start gap-2 rounded-[10px] bg-[#f0e7db] px-2.5 py-2">
                      <svg viewBox="0 0 24 24" className="mt-0.5 size-4 shrink-0 text-[#3e281b]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10z" />
                        <circle cx="12" cy="11" r="2.2" />
                      </svg>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-[#2b1c14]">{there.label}</span>
                        {there.detail && <span className="block truncate text-xs text-[#86705f]">{there.detail}</span>}
                      </span>
                      <button type="button" onClick={() => setThere(null)} className="shrink-0 text-xs font-semibold text-[#3e281b] underline underline-offset-2">
                        Change
                      </button>
                    </div>
                  ) : (
                    <PlaceSearch
                      places={places.filter((p) => p.id !== visit.placeId)}
                      initial=""
                      near={{ lat: visit.lat, lng: visit.lng }}
                      autoFocus
                      quiet
                      nearby
                      placeholder="Where were you?"
                      inputClassName={`w-full ${searchField}`}
                      onPick={(p) => setThere(p)}
                    />
                  )}
                  {(!many || chosen) && (
                    <input
                      value={thereName}
                      onChange={(e) => setThereName(e.target.value)}
                      placeholder={there ? `Your name for it (else “${there.label}”)` : "Your name for it (optional)"}
                      maxLength={80}
                      className={field}
                    />
                  )}
                </>
              )}
            </>
          ) : (
            <>
              <p className="px-0.5 text-xs text-[#86705f]">Change your custom name, or change the actual location.</p>
              <p className={`${label} mt-1`}>Your name for it</p>
              <input value={own} onChange={(e) => setOwn(e.target.value)} placeholder={linked ? `Optional (else “${linked.name}”)` : "Home, Theory… (optional)"} maxLength={80} className={field} />
              <p className={`${label} mt-1`}>Actual place</p>
              {/* (Only places from Google here: this links the place itself to one.) */}
              {actual([])}
            </>
          )}
        </>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <p className={label}>{legacy ? (!visit.place && visit.auto_name ? "Name found by your phone" : "Name") : "Your name for it"}</p>
            {moreMenu()}
          </div>
          <input
            value={own}
            onChange={(e) => setOwn(e.target.value)}
            placeholder={linked ? `Optional (else “${linked.name}”)` : "Home, Theory… (optional)"}
            maxLength={80}
            autoFocus={!searching}
            className={field}
          />
          {!legacy && (
            <>
              <p className={`${label} mt-1`}>Actual place</p>
              {actual(places)}
            </>
          )}
        </>
      )}
      {/* Close, Move (a stop with no place yet), Remove (not a real stop), Save: one row of icons. */}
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
          onClick={async () => {
            const ok = await confirm({
              title: "Remove this stop?",
              body: "For a stop the phone made up. The trips on either side join up. Your entries stay as they are.",
              confirmLabel: "Remove",
            });
            if (!ok) return;
            work("Removing stop…", () => removeStop(visit.id));
          }}
          className="text-[#a3473a] hover:bg-[#f0e7db]"
        >
          <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
        </IconButton>
        <IconButton
          label="Save"
          submit
          disabled={!changed || (mode !== "stop" && !own.trim() && !linked)}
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
  const good = points.filter((p) => (p.accuracy_m ?? 0) <= 65).map((p) => ({ t: +new Date(p.at), lat: p.lat, lng: p.lng, motion: p.motion ?? null }));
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
    // (Only a wait when a ride came after it: in the next 10 minutes the phone said bus or car, or
    // you were 300 m+ off at more than walking pace. Standing outside University Theatre by East
    // Campus's stop wasn't waiting for a bus, Dec 5.)
    const rode = good.some(
      (p) =>
        p.t > r.end &&
        p.t <= r.end + 10 * 60_000 &&
        (["automotive", "bus", "train"].includes(p.motion ?? "") || (metres(p, mid) >= 300 && metres(p, mid) / Math.max(1, (p.t - r.end) / 1000) >= 3)),
    );
    if (!rode) continue;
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
  return { key: `bus${w.start}`, color, title: name || "Bus stop", start: w.start, end: w.end };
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
  const work = useContext(WorkOn);
  const [menu, setMenu] = useState(false);
  return (
    <div className="flex w-72 flex-col gap-2 p-1 pr-4 font-sans">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-semibold text-[#86705f]">Wait</p>
        <MoreMenu open={menu} setOpen={setMenu}>
          <button
            type="button"
            onClick={() => {
              onDone();
              work(`wait${wait.start}`, "Making it a bus stop…", async () =>
                markBusStopAt(wait.at.lat, wait.at.lng, new Date(wait.start).toISOString(), new Date(wait.end).toISOString(), await officialStop(lib, wait.at, wait.next ?? null)),
              );
            }}
            className="block w-full whitespace-nowrap rounded-[8px] px-2.5 py-1.5 text-left text-sm text-[#2b1c14] hover:bg-[#f0e7db]"
          >
            Make this a bus stop
          </button>
        </MoreMenu>
      </div>
      <p className="text-sm text-[#2b1c14]">
        <TimeSpan start={wait.start} end={wait.end} tz={tz} />
      </p>
      <div className="mt-1 flex gap-1.5 border-t border-[#e2d5c4] pt-2">
        <IconButton label="Close" onClick={onDone} className="text-[#86705f] hover:bg-[#f0e7db]">
          <path d="M6 6l12 12M18 6L6 18" />
        </IconButton>
      </div>
    </div>
  );
}

function BusStopBox({ wait, name, route, onRename, onDone }: { wait: BusWait; name: string | null; tz?: string; route: Spot[][]; onRename: (name: string) => void; onDone: () => void }) {
  const work = useContext(WorkOn);
  const [menu, setMenu] = useState(false);
  const [text, setText] = useState(name ?? "");
  const [pick, setPick] = useState<Spot | null>(null); // (a stop picked from the search: its spot too)
  const changed = (text.trim() !== (name ?? "") || !!pick) && !!text.trim();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!changed) return onDone();
        // (Its new name shows at once; saved in the background.)
        onRename(text.trim());
        onDone();
        work(`bus${wait.stop.id}`, "Renaming bus stop…", () => nameBusStop(wait.stop.id, text, false, pick));
      }}
      className="flex w-72 flex-col gap-2 p-1 pr-4 font-sans"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-semibold text-[#86705f]">Bus stop</p>
        <MoreMenu open={menu} setOpen={setMenu}>
          <button
            type="button"
            onClick={() => {
              onDone();
              work(`bus${wait.stop.id}`, "Forgetting bus stop…", () => unmarkBusStop(wait.stop.id));
            }}
            className="block w-full whitespace-nowrap rounded-[8px] px-2.5 py-1.5 text-left text-sm text-[#2b1c14] hover:bg-[#f0e7db]"
          >
            Not a bus stop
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
        <IconButton label="Save" submit disabled={!changed} className="bg-[#3e281b] text-[#faf6f0] disabled:opacity-50">
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </IconButton>
      </div>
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
// (boxed: on a row of tabs, in a box like theirs, its corners matching; else just the dots.)
function MoreMenu({ open, setOpen, children, boxed = false }: { open: boolean; setOpen: (o: boolean) => void; children: ReactNode; boxed?: boolean }) {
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
        className={
          boxed
            ? "grid size-8 shrink-0 place-items-center rounded-[10px] bg-[#f0e7db] text-[#86705f] hover:bg-[#e6dccd] hover:text-[#2b1c14]"
            : "-my-1 grid size-7 place-items-center rounded-full text-[#86705f] hover:bg-[#f0e7db] hover:text-[#2b1c14]"
        }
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



// The middle of a building's outline (the average of its corners: fine for a building).
function middleOf(outline: [number, number][]) {
  const n = outline.length || 1;
  return { lat: outline.reduce((t, [lat]) => t + lat, 0) / n, lng: outline.reduce((t, [, lng]) => t + lng, 0) / n };
}

// ---------- Saving in the background ----------

// A change handed over to the map (DayMapAll's work): what it's on (a stop's id: its dot pulses),
// what to say up in the corner meanwhile, and the saving itself. The popup it came from closes.
type Work = (id: string, text: string, job: () => Promise<{ ok: boolean; message?: string }>) => void;
const WorkOn = createContext<Work>((_id, _text, job) => void job());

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
// Where you are now, like Find My: your picture in a white bubble, its point on the spot, with a
// dot there pulsing in the colour of what you're doing. (No picture: your initial.)
// At a stop, its point is in the middle of the stop's own dot (no second dot), which pulses.
// The pulse: at a stop, from the middle of the stop's own dot (dot: its size), outwards; on the
// move, from your picture itself (its point on the spot).
function MeHere({ at, color, me, onStop = false, dot = 32 }: { at: Spot; color: string; me: { avatar: string | null; name: string | null } | null; onStop?: boolean; dot?: number }) {
  return (
    <HtmlMarker position={at} zIndex={20} passive above>
      <span className="pointer-events-none relative flex flex-col items-center">
        {/* (Picture and point over the stop's pulse, which now reaches up under the point.) */}
        <span className="relative z-[1] rounded-full bg-white p-[3px] shadow-[0_4px_14px_rgb(0_0_0/0.28)]">
          {!onStop && <span aria-hidden="true" className="mbm-me-ping absolute inset-0 rounded-full" style={{ background: color }} />}
          <span className="relative block">
            <Avatar src={me?.avatar} name={me?.name} size={38} />
          </span>
        </span>
        <svg width="16" height="9" viewBox="0 0 16 9" aria-hidden="true" className="relative z-[1] -mt-px drop-shadow-[0_2px_2px_rgb(0_0_0/0.18)]">
          <path d="M0 0h16L9.2 8.2a1.6 1.6 0 0 1-2.4 0z" fill="#fff" />
        </svg>
        {onStop && (
          // (A stop's dot sits with its bottom on the spot, so its middle is half a dot up. The
          // point goes there: half a dot's room under it. The pulse is centred on the point,
          // which is the dot's middle. Dec 18: the point stopped at the dot's top edge.)
          <span className="relative block" style={{ width: dot, height: dot / 2 }}>
            <span className="mbm-me-ping absolute left-0 inline-flex rounded-full" style={{ background: color, width: dot, height: dot, top: -dot / 2 }} />
          </span>
        )}
      </span>
    </HtmlMarker>
  );
}

const PAD = 32; // px
function KeepInView({ children }: { children: ReactNode }) {
  const map = useMap();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !map) return;
    // (Room all round it, inside the map's own edges and the window's, below the bars over it:
    // PAD, plus the popup's own frame round what's measured here. Up and down, and side to side.)
    const fit = () => {
      const r = el.getBoundingClientRect();
      const m = map.getDiv().getBoundingClientRect();
      const top = Math.max(m.top, coveredTop()) + PAD;
      const bottom = Math.min(m.bottom, window.innerHeight) - PAD;
      const left = Math.max(m.left, 0) + PAD;
      const right = Math.min(m.right, window.innerWidth) - PAD;
      let dy = 0;
      if (r.top < top) dy = r.top - top;
      else if (r.bottom > bottom) dy = Math.min(r.bottom - bottom, r.top - top);
      let dx = 0;
      if (r.left < left) dx = r.left - left;
      else if (r.right > right) dx = Math.min(r.right - right, r.left - left);
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) map.panBy(dx, dy);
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

// A phone-sized screen (or a narrow window): thinner routes, smaller stop names.
const SMALL = "(max-width: 640px)";
function useSmall() {
  return useSyncExternalStore(
    (on) => {
      const m = window.matchMedia(SMALL);
      m.addEventListener("change", on);
      return () => m.removeEventListener("change", on);
    },
    () => window.matchMedia(SMALL).matches,
    () => false,
  );
}

// How wide a stop's name is, in px (to keep names from overlapping).
let measurer: CanvasRenderingContext2D | null = null;
function textWidth(text: string, small: boolean) {
  if (typeof document === "undefined") return text.length * 6.5;
  measurer ??= document.createElement("canvas").getContext("2d");
  if (!measurer) return text.length * 6.5;
  measurer.font = `600 ${small ? 10 : 11}px ${getComputedStyle(document.body).fontFamily}`;
  return Math.ceil(measurer.measureText(text).width);
}
const worldPxOf = (s: Spot, zoom: number) => worldPx(s.lat, s.lng, zoom);

// A stop's name where stopLabels.ts put it: over its dot as usual, or moved off to one side or up,
// with a thin string back to its dot.
function StopLabel({ name, named, hidden, spot, dot, small }: { name: string; named: boolean; hidden: boolean; spot: LabelOut; dot: number; small: boolean }) {
  const w = textWidth(name, small) + (small ? 12 : 16);
  const h = small ? 17 : 20;
  // (The string: from the dot's middle to the nearest point of the name.)
  const nx = Math.max(spot.x - w / 2, Math.min(0, spot.x + w / 2));
  const ny = Math.max(spot.y, Math.min(0, spot.y + h));
  const len = Math.hypot(nx, ny) - dot / 2;
  return (
    <>
      {spot.string && len > 2 && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute h-px origin-left bg-[#3e281b]/55 ${hidden ? "invisible" : ""}`}
          style={{ left: dot / 2, top: dot / 2, width: Math.hypot(nx, ny), transform: `rotate(${Math.atan2(ny, nx)}rad)` }}
        />
      )}
      <span
        className={`absolute -translate-x-1/2 whitespace-nowrap rounded-full font-semibold leading-none shadow-sm flex items-center ${small ? "px-1.5 text-[10px]" : "px-2 text-[11px]"} ${
          named ? "bg-[#3e281b] text-[#faf6f0]" : "bg-[#faf6f0] text-[#3e281b] ring-1 ring-[#3e281b]/30"
        } ${hidden ? "opacity-0" : ""}`}
        // (Hidden while its stop's pointed at, but still there to the pointer: made invisible, it
        // let go of the pointer, the stop counted as left, its name came back, and so on: flashing.)
        style={{ left: dot / 2 + spot.x, top: dot / 2 + spot.y, height: h }}
      >
        {name}
      </span>
    </>
  );
}

// ---- Press and hold (the phone app's map) ----
export type Peek = {
  box: { left: number; top: number; right: number; height: number }; // where the close-up goes (px in the map)
  onStart?: () => void; // the hold began (the app's day bar closes)
  onPick?: (span: { start: number; end: number; kind: "still" | "moving" } | null) => void; // let go: what was under your finger
  onTap?: () => void; // a plain tap on the map
  onHover?: (spans: { start: number; end: number }[] | null) => void; // while holding: the times of what's under your finger
  onStop?: () => void; // the hold's over (let go, or a second finger)
};
type PeekHit = { kind: "stop"; v: Visit } | { kind: "trip"; t: Trip };

// Hold a finger still on the map for 0.4 s (a bump you feel): from then, sliding moves what's
// looked at, not the map, and what's under your finger (a stop, or the nearest route) lights up
// and shows close up. Letting go says what it was. A quick tap is just a tap.
function PeekHold({
  box,
  visits,
  trips,
  onStart,
  onMove,
  onEnd,
  onTap,
}: {
  box: React.RefObject<HTMLDivElement | null>;
  visits: Visit[];
  trips: Trip[];
  onStart: () => void;
  onMove: (p: { at: Spot; hit: PeekHit | null } | null) => void;
  onEnd: (hit: PeekHit | null) => void;
  onTap: () => void;
}) {
  const map = useMap();
  const latest = useRef({ visits, trips, onStart, onMove, onEnd, onTap });
  useEffect(() => {
    latest.current = { visits, trips, onStart, onMove, onEnd, onTap };
  });
  useEffect(() => {
    const el = box.current;
    if (!map || !el) return;
    // (A way to turn screen points into places and back.)
    const overlay = new google.maps.OverlayView();
    overlay.draw = () => {};
    overlay.setMap(map);
    const send = (m: string) => (window as unknown as { webkit?: { messageHandlers?: { mbm?: { postMessage: (m: string) => void } } } }).webkit?.messageHandlers?.mbm?.postMessage(m);
    let down: { x: number; y: number; t: number } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active = false;
    let hit: PeekHit | null = null;
    let frame = 0;

    const look = (cx: number, cy: number) => {
      const proj = overlay.getProjection();
      if (!proj) return;
      const r = el.getBoundingClientRect();
      const x = cx - r.left;
      const y = cy - r.top;
      const at = proj.fromContainerPixelToLatLng(new google.maps.Point(x, y));
      if (!at) return;
      const px = (s: Spot) => proj.fromLatLngToContainerPixel(new google.maps.LatLng(s.lat, s.lng));
      // A stop within 26 px, else a route within 22 px: the nearest.
      let best: { d: number; hit: PeekHit } | null = null;
      for (const v of latest.current.visits) {
        const p = px(v);
        if (!p) continue;
        const d = Math.hypot(p.x - x, p.y - y);
        if (d <= 26 && (!best || d < best.d)) best = { d, hit: { kind: "stop", v } };
      }
      if (!best)
        for (const t of latest.current.trips)
          for (const piece of t.pieces) {
            let prev: google.maps.Point | null = null;
            for (const s of piece.path) {
              const p = px(s);
              if (p && prev) {
                const d = pxToSegment(x, y, prev.x, prev.y, p.x, p.y);
                if (d <= 22 && (!best || d < best.d)) best = { d, hit: { kind: "trip", t } };
              }
              prev = p;
            }
          }
      const next = best?.hit ?? null;
      const key = (h: PeekHit | null) => (h ? (h.kind === "stop" ? `s${h.v.id}` : `t${h.t.key}`) : "");
      if (key(next) !== key(hit) && next) send("tick");
      hit = next;
      latest.current.onMove({ at: { lat: at.lat(), lng: at.lng() }, hit });
    };
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 1) return cancel();
      const t = e.touches[0];
      down = { x: t.clientX, y: t.clientY, t: Date.now() };
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!down) return;
        active = true;
        map.setOptions({ gestureHandling: "none", draggable: false });
        send("longpress");
        latest.current.onStart();
        look(down.x, down.y);
      }, 400);
    };
    const move = (e: TouchEvent) => {
      if (!down) return;
      const t = e.touches[0];
      if (!active) {
        if (e.touches.length !== 1 || Math.hypot(t.clientX - down.x, t.clientY - down.y) > 8) cancel();
        return;
      }
      // Holding: the finger moves what's looked at, and the map stays put.
      e.preventDefault();
      e.stopPropagation();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => look(t.clientX, t.clientY));
    };
    const end = (e: TouchEvent) => {
      if (!down) return;
      const wasTap = !active && Date.now() - down.t < 400;
      if (active) {
        e.stopPropagation();
        latest.current.onEnd(hit);
      } else if (wasTap) latest.current.onTap();
      cancel();
    };
    const cancel = () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      if (active) {
        latest.current.onMove(null);
        map.setOptions({ gestureHandling: "greedy", draggable: true });
      }
      down = null;
      active = false;
      hit = null;
    };
    // (Holding: the map's own pointer handling gets nothing either.)
    const still = (e: PointerEvent) => {
      if (!active) return;
      e.stopPropagation();
      e.preventDefault();
    };
    el.addEventListener("pointermove", still, { capture: true });
    el.addEventListener("touchstart", start, { capture: true, passive: true });
    el.addEventListener("touchmove", move, { capture: true, passive: false });
    el.addEventListener("touchend", end, { capture: true });
    el.addEventListener("touchcancel", cancel, { capture: true });
    return () => {
      el.removeEventListener("pointermove", still, { capture: true });
      el.removeEventListener("touchstart", start, { capture: true });
      el.removeEventListener("touchmove", move, { capture: true });
      el.removeEventListener("touchend", end, { capture: true });
      el.removeEventListener("touchcancel", cancel, { capture: true });
      cancel();
      overlay.setMap(null);
    };
  }, [map, box]);
  return null;
}

// How far a point is from a line segment (px).
function pxToSegment(x: number, y: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const k = dx || dy ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(x - (ax + k * dx), y - (ay + k * dy));
}

// (Compare) The zoom of the map a drawing's been put on (it has no map of its own to ask).
function ZoomOf({ onZoom }: { onZoom: (z: number) => void }) {
  const map = useMap();
  useEffect(() => {
    if (!map) return;
    // (Once the camera's settled, not every frame of a glide: the names are placed again each time.)
    const tell = () => onZoom(map.getZoom() ?? 15);
    tell();
    const l = map.addListener("idle", tell);
    return () => l.remove();
  }, [map, onZoom]);
  return null;
}

// (Compare) Someone at a moment: at the stop they were at, or along the route they were on (the
// one drawn, so the picture rides the snapped line), else at the stop they last left. Their
// picture ringed in their route's color, what they were doing under it. Where that is goes back
// (onAt) for the camera.
// (Compare) Someone's picture: on their route as they go (over everything: it covers a stop's
// name as it passes over it), or at a stop, resting on the top of the stop's name (perch). Where
// they are and where it would rest go back to Compare (onAt), which can put two of you on one
// spot like a deck of cards: pin (the spot), perch (the rest), dx (sideways), z (which on top).
export type Who = {
  t: number;
  avatar: string | null;
  name: string;
  ring: string;
  pin?: Spot | null;
  perch?: { up: number; x: number } | null;
  dx?: number;
  z?: number;
  onAt?: (at: Spot | null, perch: { up: number; x: number } | null) => void;
};
function WhoMarker({ who, trips, visits, perch: own }: { who: Who; trips: Trip[]; visits: Visit[]; perch: { up: number; x: number } | null }) {
  const t = who.t;
  let at: Spot | null = null;
  const v = visits.find((x) => +new Date(x.arrived_at) <= t && t < (x.departed_at ? +new Date(x.departed_at) : Infinity));
  if (v) at = { lat: v.lat, lng: v.lng };
  else {
    const trip = trips.find((x) => x.start <= t && t < x.end);
    if (trip) {
      const path = trip.pieces.flatMap((p) => p.path);
      if (path.length) {
        const dist = [0];
        for (let i = 1; i < path.length; i++) dist.push(dist[i - 1] + metres(path[i - 1], path[i]));
        const want = ((t - trip.start) / Math.max(1, trip.end - trip.start)) * dist[dist.length - 1];
        let i = 1;
        while (i < path.length && dist[i] < want) i++;
        if (i >= path.length) at = path[path.length - 1];
        else {
          const k = dist[i] - dist[i - 1] ? (want - dist[i - 1]) / (dist[i] - dist[i - 1]) : 0;
          at = { lat: path[i - 1].lat + (path[i].lat - path[i - 1].lat) * k, lng: path[i - 1].lng + (path[i].lng - path[i - 1].lng) * k };
        }
      }
    }
    if (!at) {
      const before = visits.filter((x) => +new Date(x.arrived_at) <= t).at(-1) ?? visits[0];
      if (before) at = { lat: before.lat, lng: before.lng };
    }
  }
  const mine = v ? own : null;
  const tell = useRef(who.onAt);
  useEffect(() => {
    tell.current = who.onAt;
  });
  const key = `${at ? `${at.lat.toFixed(5)},${at.lng.toFixed(5)}` : ""}|${mine ? `${mine.up},${mine.x}` : ""}`;
  useEffect(() => {
    tell.current?.(at, mine);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- (each time it moves a little)
  }, [key]);
  const spot = who.pin ?? at;
  if (!spot) return null;
  const rest = who.perch !== undefined ? who.perch : mine;
  const dx = who.dx ?? 0;
  return (
    <HtmlMarker position={spot} zIndex={who.z ?? 20} passive above>
      <span
        className="block rounded-full p-[3px] shadow-lg transition-transform duration-300 ease-out"
        // (Resting: its bottom on the spot, up by perch. Passing: its middle on the spot.)
        style={{ background: who.ring, transform: rest ? `translate(${dx + rest.x}px, ${-rest.up}px)` : `translate(${dx}px, 50%)` }}
      >
        <Avatar src={who.avatar} name={who.name} size={40} />
      </span>
    </HtmlMarker>
  );
}
