"use client";

import dynamic from "next/dynamic";
import type { MapLook } from "./mapBits";
import type { RouteColor } from "@/mbm/mapLooks";
import { useEffect, useMemo, useRef, useState } from "react";
import { withArrival } from "@/mbm/arrival";
import type { Day, RoutePoint, Visit } from "@/mbm/data";
import { nearOutline } from "@/mbm/buildings";
import { useNow } from "./useNow";
import PhoneDayBar, { BAR_CLOSED } from "./PhoneDayBar";

const Inner = dynamic(() => import("./DayMapInner"), { ssr: false, loading: () => <div className="size-full animate-pulse bg-surface" /> });

// Today's map for the phone app (/embed/map): the Day page's own map, still (nothing opens, no
// hover bubbles), with where you are now pulsing in the color of what's running. Over it, down the
// left side: the day's bar standing up (PhoneDayBar), with what you're doing and where you are at
// its top. Bottom right: a round button back to the whole day.
// top: where the phone's clock and battery end (points), from the app.
// bottom: the phone's home-bar space (points), from the app.
export default function PhoneMap({ day, today, top, bottom, look = null, route = null, me = null }: { day: Day; today: string; top: number; bottom: number; look?: MapLook | null; route?: RouteColor | null; me?: { avatar: string | null; name: string | null } | null }) {
  const shown = useMemo(() => withArrival(day, day.loadedAt), [day]);
  const running = day.running[0]?.activity_id ? day.activities.find((a) => a.id === day.running[0].activity_id) : undefined;
  const now = useNow(day.loadedAt);
  // Where you are, up top: the stop you're at, and since when you've really been there (see stay()).
  const stayed = useMemo(() => stay(shown.visits, shown.points), [shown]);
  const [refit, setRefit] = useState(0);
  const [pressed, setPressed] = useState(false);
  const [open, setOpen] = useState(false); // (the day bar slid out over the map)
  // (Another day picked: the bar starts closed, zoomed out to the whole of it.)
  const [openFor, setOpenFor] = useState(shown.dayKey);
  if (openFor !== shown.dayKey) {
    setOpenFor(shown.dayKey);
    setOpen(false);
  }
  const isToday = shown.dayKey === today;
  // The day bar's pointer: what you were doing at that moment lights up on the map.
  const [pointAt, setPointAt] = useState<number | null>(null);
  // A stop or route you pressed and held on the map, then let go of: lit up and zoomed to (until
  // you tap the map), the day bar gone to its time.
  const [picked, setPicked] = useState<{ start: number; end: number; kind: "still" | "moving" } | null>(null);
  const [topH, setTopH] = useState(120);
  const [peeking, setPeeking] = useState(false); // (pressing and holding on the map)
  const [marks, setMarks] = useState<{ start: number; end: number }[] | null>(null); // (…and the times of what's under the finger)
  // (The pointer past now, later today: nothing to light up, and no "No location recorded then".)
  const pointing = pointAt !== null && pointAt <= now ? pointAt : null;
  const focus = useMemo(
    () => (picked ? { start: picked.start, end: picked.end, kind: picked.kind } : pointing === null ? null : { start: pointing - 90_000, end: pointing + 90_000, kind: "any" as const }),
    [pointing, picked],
  );
  // The whole-day button: shows while you move the map (not when the map moves itself, as it
  // fits the day), and fades out 3 seconds after it stops.
  const [showFit, setShowFit] = useState(false);
  const selfMoveUntil = useRef(0);
  const hideFit = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    selfMoveUntil.current = Date.now() + 1500; // (opening: the map fits the day)
  }, [shown.dayKey]);
  const onMoving = (moving: boolean) => {
    if (Date.now() < selfMoveUntil.current) return;
    clearTimeout(hideFit.current);
    if (moving) setShowFit(true);
    else hideFit.current = setTimeout(() => setShowFit(false), 3000);
  };
  // The app's tab bar, folded down to its dots: 22 tall, 6 above the home bar. (Opened, it's 46
  // and floats over the bottom of the day bar for a moment.)
  const overBar = bottom + 6 + 22 + 10;
  const barTop = top + 8; // (just under the clock and battery)

  // (The whole screen; the app's tab bar floats over the bottom, so the day fits above it, and the
  // "whole day" button sits above it. The top: the phone's clock and battery.)
  return (
    // (No iOS text selection or callout from pressing and holding: it got in the way of the map's own.)
    <div className="absolute inset-0 select-none [-webkit-touch-callout:none] [-webkit-user-select:none]">
      <Inner
        look={look}
        route={route}
        visits={shown.visits}
        points={shown.points}
        blocks={shown.blocks}
        activities={shown.activities}
        tz={shown.tz}
        focus={focus}
        liveColor={isToday ? (running?.color ?? "#7f5539") : null}
        me={me}
        gestures="greedy"
        dayKey={shown.dayKey}
        finished={shown.finished}
        locked={shown.locked}
        lockedVersion={shown.lockedVersion ?? null}
        busStops={shown.busStops}
        topCover={barTop}
        bottomCover={overBar}
        leftCover={12 + BAR_CLOSED}
        peek={{
          // (Right of the day bar, so it and what's running stay in view; over everything else, a
          // little over twice as tall as the bar's top card.)
          box: { left: 12 + BAR_CLOSED + 8, top: barTop, right: 12, height: Math.round(topH * 2.2) },
          onStart: () => {
            setOpen(false);
            setPeeking(true);
          },
          onHover: setMarks,
          onStop: () => {
            setPeeking(false);
            setMarks(null);
          },
          // Let go on something: it stays lit on the map (the map stays where it is) until you tap.
          onPick: setPicked,
          onTap: () => {
            if (open) return setOpen(false);
            setPicked(null);
          },
        }}
        onMoving={onMoving}
        refitFrom={refit}
        still
      />
      <PhoneDayBar
        blocks={shown.blocks}
        activities={shown.activities}
        visits={shown.visits}
        dayKey={shown.dayKey}
        today={today}
        tz={shown.tz}
        now={now}
        stayed={stayed}
        open={open}
        onOpen={setOpen}
        onPoint={setPointAt}
        onTopHeight={setTopH}
        peeking={peeking}
        marks={marks}
        // (Down past the folded tab bar, which sits over its bottom: just clear of the home bar.)
        style={{ top: barTop, bottom: bottom + 8 }}
      />
      {/* Back to the whole day: a round button at the bottom right, above the app's tab bar. */}
      <button
        type="button"
        onClick={() => {
          selfMoveUntil.current = Date.now() + 1500; // (the map moving to the day isn't you)
          setRefit((n) => n + 1);
          setPressed(true);
          setTimeout(() => setPressed(false), 160);
          // (A tap you can feel: the app turns this into a haptic, see MapCard.swift.)
          (window as unknown as { webkit?: { messageHandlers?: { mbm?: { postMessage: (m: string) => void } } } }).webkit?.messageHandlers?.mbm?.postMessage("tap");
        }}
        aria-label="Show the whole day"
        tabIndex={showFit ? 0 : -1}
        className={`absolute right-3 z-20 grid size-11 place-items-center rounded-full bg-paper/95 text-ink shadow-[0_4px_14px_rgb(62_40_27/0.2)] ring-1 ring-line backdrop-blur transition-[transform,opacity] duration-300 ${pressed ? "scale-90" : ""} ${showFit ? "opacity-100" : "pointer-events-none opacity-0"}`}
        // (Its bottom level with the day bar's.)
        style={{ bottom: bottom + 8 }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </div>
  );
}

// Where you are, and since when you've really been there. The phone sometimes ends a stay and
// starts it again later (Home! from 12:26 AM to 12:40 AM, then again from 2:37 PM, without
// leaving), so: a stop you "left" with no moving dots since is still where you are; and back-to-back
// stays at the same place with nothing moving in between are one stay, from the first.
const key = (v: Visit) => v.placeId ?? v.place ?? null;
// (Moved away from v between those times: a dot that isn't "still" and isn't at v — inside its
// building, or within twice its accuracy of it.)
const metres = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const r = Math.PI / 180;
  const x = (b.lng - a.lng) * r * Math.cos(((a.lat + b.lat) / 2) * r);
  return Math.hypot(x, (b.lat - a.lat) * r) * 6371000;
};
const moved = (points: RoutePoint[], v: Visit, from: number, to: number) =>
  points.some((p) => {
    const t = +new Date(p.at);
    if (t <= from || t >= to || p.motion === "still") return false;
    const at = v.outline && nearOutline(v.outline, p.lat, p.lng, 0);
    return !at && metres(v, p) > Math.max(60, 2 * (p.accuracy_m ?? 30));
  });

export function stay(visits: Visit[], points: RoutePoint[]): { at: string | null; since: string } | null {
  const vs = [...visits].sort((a, b) => +new Date(a.arrived_at) - +new Date(b.arrived_at));
  if (!vs.length) return null;
  let i = vs.findIndex((v) => !v.departed_at);
  const last = vs[vs.length - 1];
  if (i < 0) {
    // "Left" the last stop: still there if nothing's moved since.
    if (moved(points, last, +new Date(last.departed_at!), Infinity)) return { at: null, since: last.departed_at! };
    i = vs.length - 1;
  }
  while (i > 0) {
    const a = vs[i - 1];
    const b = vs[i];
    if (!key(a) || key(a) !== key(b) || !a.departed_at || moved(points, a, +new Date(a.departed_at), +new Date(b.arrived_at))) break;
    i--;
  }
  const v = vs[i];
  return { at: v.place ?? v.auto_name ?? "a stop", since: v.arrived_at };
}
