"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { APIProvider, Map as GoogleMap, useMap } from "@vis.gl/react-google-maps";
import { readDark, readDarkServer, subscribeDark } from "@/components/ui/theme";
import type { Day } from "@/mbm/data";
import type { Profile } from "@/app/mbm/social/actions";
import { clock, dayRange, span } from "@/mbm/time";
import { metres } from "@/mbm/trips";
import { useDayPoints } from "@/mbm/useDayPoints";
import { useMapLook, useRouteColor } from "@/mbm/mapLook";
import { isRouteColor, paintOf } from "@/mbm/mapLooks";
import { groundFor, HtmlMarker, KEY, stylesFor } from "./mapBits";
import { layOut } from "./segments";
import Avatar from "./Avatar";

// Compare: your day and someone else's, played together on one map on one clock. A clock sweeps
// through the day; each of you is your picture, moving along your route (drawn in behind you, in
// your own route color) and sitting at your stops, with what you were doing under you. The map
// keeps you both in view. Underneath, both days' bars, one over the other, with one playhead you
// can drag. At the end, the two days side by side. Only what they already let you see.

type Spot = { lat: number; lng: number };
type Stop = { arrived: number; departed: number; lat: number; lng: number; name: string | null };
type Slice = { start: number; end: number; name: string; color: string };
type Dot = { t: number; lat: number; lng: number };
type Person = { name: string; avatar: string | null; route: string; slices: Slice[]; stops: Stop[]; dots: Dot[] };

const SPEEDS = [1, 2, 4];
const SPEED_KEY = "mbm-compare-speed";
const WHOLE_DAY_MS = 120_000; // (the day, played at 1×: two minutes)
const readSpeed = () => {
  try {
    const v = Number(localStorage.getItem(SPEED_KEY));
    return SPEEDS.includes(v) ? v : 2;
  } catch {
    return 2;
  }
};

export default function Compare({
  mine: loaded,
  me,
  them,
  tz,
  today,
  title,
}: {
  mine: Day;
  me: { name: string | null; avatar: string | null };
  them: Profile;
  tz: string;
  today: boolean;
  title: string;
}) {
  const mine = useDayPoints(loaded); // (your dots, straight from the database)
  const myRoute = useRouteColor();
  const { start, end } = dayRange(mine.dayKey, tz);
  const dayStart = start.getTime();
  const dayEnd = end.getTime();
  const now = today ? Math.min(dayEnd, mine.loadedAt) : dayEnd;

  // The two of you, the same shape.
  const people = useMemo(() => {
    const byId = new Map(mine.activities.map((a) => [a.id, a]));
    const you: Person = {
      name: me.name?.split(" ")[0] ?? "You",
      avatar: me.avatar,
      route: paintOf(myRoute).route,
      slices: layOut(mine.blocks, dayStart, dayEnd, now)
        .placed.filter((p) => p.lane === 0)
        .map((p) => {
          const a = p.block.activity_id ? byId.get(p.block.activity_id) : undefined;
          return { start: p.start, end: p.end, name: a?.name ?? "Something", color: a?.color ?? "#a98467" };
        }),
      stops: mine.visits.map((v) => ({
        arrived: +new Date(v.arrived_at),
        departed: v.departed_at ? +new Date(v.departed_at) : now,
        lat: v.lat,
        lng: v.lng,
        name: v.place ?? v.auto_name ?? null,
      })),
      dots: trail(mine.points.filter((p) => (p.accuracy_m ?? 0) <= 60).map((p) => ({ t: +new Date(p.at), lat: p.lat, lng: p.lng }))),
    };
    const other: Person = {
      name: them.name?.split(" ")[0] ?? `@${them.username}`,
      avatar: them.avatar,
      route: paintOf(isRouteColor(them.routeColor) ? them.routeColor : "pink").route,
      slices: (them.bar ?? []).map((s) => ({ start: +new Date(s.start), end: +new Date(s.end), name: s.name, color: s.color })),
      stops: (them.stops ?? []).map((s) => ({
        arrived: +new Date(s.arrived),
        departed: s.departed ? +new Date(s.departed) : now,
        lat: s.lat,
        lng: s.lng,
        name: s.name,
      })),
      dots: trail((them.route ?? []).filter((r) => (r[3] ?? 0) <= 60).map(([lat, lng, at]) => ({ t: +new Date(at), lat, lng }))),
    };
    return [you, other] as const;
  }, [mine, me, them, myRoute, dayStart, dayEnd, now]);

  // The stretch played: from the first thing either of you did to the last (or now).
  const [from, to] = useMemo(() => {
    const times = people.flatMap((p) => [...p.slices.flatMap((s) => [s.start, s.end]), ...p.stops.flatMap((s) => [s.arrived, s.departed]), ...p.dots.map((d) => d.t)]);
    if (!times.length) return [dayStart, now];
    return [Math.max(dayStart, Math.min(...times)), Math.min(now, Math.max(...times))];
  }, [people, dayStart, now]);

  // ---- The clock ----
  const [t, setT] = useState(from);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeedState] = useState(2);
  useEffect(() => setSpeedState(readSpeed()), []); // (after the page loads: the browser's saved speed)
  const setSpeed = (v: number) => {
    setSpeedState(v);
    try {
      localStorage.setItem(SPEED_KEY, String(v));
    } catch {}
  };
  const done = t >= to;
  useEffect(() => {
    if (!playing || done) return;
    let last = performance.now();
    let frame = requestAnimationFrame(function step(n) {
      const dt = n - last;
      last = n;
      setT((x) => Math.min(to, x + ((to - from) / WHOLE_DAY_MS) * speed * dt));
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, done, speed, from, to]);

  const where = people.map((p) => placeAt(p, t));
  const doing = people.map((p) => p.slices.find((s) => s.start <= t && t < s.end) ?? null);

  // ---- The map's look: yours ----
  const dark = useSyncExternalStore(subscribeDark, readDark, readDarkServer);
  const look = useMapLook();
  const [zoom, setZoom] = useState(13);

  if (!KEY) return <p className="m-6 rounded-card bg-surface px-5 py-4 text-sm text-muted">The map needs NEXT_PUBLIC_GOOGLE_MAPS_KEY.</p>;
  const first = where.find(Boolean) ?? people.flatMap((p) => p.stops)[0] ?? { lat: 43.0731, lng: -89.4012 };

  return (
    <div className="relative size-full">
      <APIProvider apiKey={KEY}>
        <GoogleMap
          id="compare"
          defaultCenter={first}
          defaultZoom={14}
          styles={stylesFor(zoom, dark, look, people[0].route)}
          backgroundColor={groundFor(look, dark)}
          gestureHandling="greedy"
          disableDefaultUI
          clickableIcons={false}
          onZoomChanged={(e) => setZoom(e.detail.zoom)}
          className="absolute inset-0"
        >
          {people.map((p, i) => (
            <Trail key={i} dots={p.dots} stops={p.stops} until={t} color={p.route} />
          ))}
          {/* Stops reached so far: a dot each. */}
          {people.flatMap((p, i) =>
            p.stops
              .filter((s) => s.arrived <= t)
              .map((s, k) => (
                <HtmlMarker key={`${i}-${k}`} position={s} zIndex={2} passive>
                  <span className="block size-3 rounded-full border-2 bg-paper shadow" style={{ borderColor: p.route }} />
                </HtmlMarker>
              )),
          )}
          {/* The two of you: your picture, and what you're doing under it. */}
          {people.map((p, i) => {
            const at = where[i];
            if (!at) return null;
            const d = doing[i];
            return (
              <HtmlMarker key={`me${i}`} position={at} zIndex={10 + i}>
                <span className="flex flex-col items-center">
                  <span className="rounded-full p-[3px] shadow-lg" style={{ background: p.route }}>
                    <Avatar src={p.avatar} name={p.name} size={40} />
                  </span>
                  <span className="mt-1 flex max-w-40 items-center gap-1.5 whitespace-nowrap rounded-full bg-paper px-2 py-0.5 text-[11px] font-semibold text-ink shadow ring-1 ring-line">
                    <span className="size-2 shrink-0 rounded-full" style={{ background: d?.color ?? "var(--line)" }} />
                    <span className="truncate">{d?.name ?? p.name}</span>
                  </span>
                </span>
              </HtmlMarker>
            );
          })}
          <KeepInView spots={where.filter((x): x is Spot => !!x)} />
        </GoogleMap>
      </APIProvider>

      {/* The day, the clock, and both bars. */}
      <div className="absolute inset-x-0 bottom-0 z-10 p-4">
        <div className="mx-auto max-w-4xl rounded-card bg-paper/95 p-4 shadow-[0_8px_30px_rgb(62_40_27/0.18)] ring-1 ring-line backdrop-blur">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => (done ? (setT(from), setPlaying(true)) : setPlaying((x) => !x))}
              aria-label={done ? "Play again" : playing ? "Pause" : "Play"}
              className="grid size-10 place-items-center rounded-full bg-ink text-paper"
            >
              {playing && !done ? (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <rect x="5" y="4" width="5" height="16" rx="1.5" />
                  <rect x="14" y="4" width="5" height="16" rx="1.5" />
                </svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M7 4.5v15l13-7.5z" />
                </svg>
              )}
            </button>
            <div className="flex rounded-full bg-surface p-0.5">
              {SPEEDS.map((v) => (
                <button key={v} type="button" onClick={() => setSpeed(v)} className={`num rounded-full px-3 py-1 text-sm font-semibold ${speed === v ? "bg-paper text-ink shadow-sm" : "text-muted"}`}>
                  {v}×
                </button>
              ))}
            </div>
            <p className="num text-lg font-semibold text-ink">{clock(new Date(t), tz)}</p>
            <p className="text-sm text-muted">{title}</p>
            <DayChips them={them} />
          </div>
          <Bars people={people} from={from} to={to} t={t} onScrub={(x) => setT(x)} onScrubStart={() => setPlaying(false)} tz={tz} />
        </div>
      </div>

      {done && <Summary people={people} from={from} to={to} onAgain={() => (setT(from), setPlaying(true))} back={`/social/${them.username}`} />}
    </div>
  );
}

// ---- Bits ----

// A route's dots, in time order, without the ones repeating where it sat still.
function trail(dots: Dot[]) {
  const sorted = [...dots].sort((a, b) => a.t - b.t);
  const out: Dot[] = [];
  for (const d of sorted) {
    const last = out[out.length - 1];
    if (!last || metres(last, d) > 8) out.push(d);
  }
  return out;
}

// Where someone was at a moment: at a stop, or along their route between two dots.
function placeAt(p: Person, t: number): Spot | null {
  const s = p.stops.find((x) => x.arrived <= t && t < x.departed);
  if (s) return { lat: s.lat, lng: s.lng };
  const d = p.dots;
  if (!d.length || t < d[0].t) {
    const before = p.stops.filter((x) => x.departed <= t).at(-1);
    return before ? { lat: before.lat, lng: before.lng } : (p.stops[0] ?? null);
  }
  let lo = 0;
  let hi = d.length - 1;
  if (t >= d[hi].t) return d[hi];
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (d[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const k = (t - d[lo].t) / Math.max(1, d[hi].t - d[lo].t);
  return { lat: d[lo].lat + (d[hi].lat - d[lo].lat) * k, lng: d[lo].lng + (d[hi].lng - d[lo].lng) * k };
}

// Someone's route so far, drawing itself in behind them (outside their stops).
function Trail({ dots, stops, until, color }: { dots: Dot[]; stops: Stop[]; until: number; color: string }) {
  const map = useMap();
  const line = useRef<google.maps.Polyline | null>(null);
  useEffect(() => {
    if (!map) return;
    line.current = new google.maps.Polyline({ map, strokeColor: color, strokeWeight: 5, strokeOpacity: 0.95, zIndex: 1 });
    return () => line.current?.setMap(null);
  }, [map, color]);
  // (A new path at most every 100 ms of the page, not every frame.)
  const shownUpTo = Math.floor(until / 30_000);
  useEffect(() => {
    if (!line.current) return;
    const moving = dots.filter((d) => d.t <= until && !stops.some((s) => s.arrived < d.t && d.t < s.departed));
    line.current.setPath(moving);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- (redrawn as the clock passes each half minute)
  }, [shownUpTo, dots, stops]);
  return null;
}

// The map keeps both of you in view: it moves only when one of you gets near the edge, or you're
// both much closer together than it shows.
function KeepInView({ spots }: { spots: Spot[] }) {
  const map = useMap();
  const key = spots.map((s) => `${s.lat.toFixed(4)},${s.lng.toFixed(4)}`).join("|");
  useEffect(() => {
    if (!map || !spots.length) return;
    const view = map.getBounds();
    const want = new google.maps.LatLngBounds();
    for (const s of spots) want.extend(s);
    if (view) {
      const ne = view.getNorthEast();
      const sw = view.getSouthWest();
      const padLat = (ne.lat() - sw.lat()) * 0.15;
      const padLng = (ne.lng() - sw.lng()) * 0.15;
      const inside = spots.every((s) => s.lat < ne.lat() - padLat && s.lat > sw.lat() + padLat * 2.2 && s.lng < ne.lng() - padLng && s.lng > sw.lng() + padLng);
      const span = Math.max(want.getNorthEast().lat() - want.getSouthWest().lat(), want.getNorthEast().lng() - want.getSouthWest().lng());
      const shown = Math.max(ne.lat() - sw.lat(), ne.lng() - sw.lng());
      if (inside && (spots.length < 2 || span > shown / 6)) return;
    }
    map.fitBounds(want, { top: 90, right: 90, bottom: 260, left: 90 });
    google.maps.event.addListenerOnce(map, "idle", () => {
      if ((map.getZoom() ?? 0) > 16) map.setZoom(16);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- (each time either of you moves noticeably)
  }, [map, key]);
  return null;
}

// Both days' bars, one over the other, with one playhead you can drag.
function Bars({
  people,
  from,
  to,
  t,
  onScrub,
  onScrubStart,
  tz,
}: {
  people: readonly Person[];
  from: number;
  to: number;
  t: number;
  onScrub: (t: number) => void;
  onScrubStart: () => void;
  tz: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const at = (x: number) => ((x - from) / Math.max(1, to - from)) * 100;
  const scrub = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    onScrub(from + Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * (to - from));
  };
  const hours: number[] = [];
  for (let h = Math.ceil(from / 3_600_000) * 3_600_000; h <= to; h += 3_600_000) hours.push(h);
  const every = hours.length > 12 ? 3 : 1;
  return (
    <div className="flex gap-3">
      <div className="flex shrink-0 flex-col justify-around gap-2 py-0.5">
        {people.map((p, i) => (
          <span key={i} className="flex h-7 items-center gap-2 text-sm font-semibold text-ink">
            <span className="rounded-full p-[2px]" style={{ background: p.route }}>
              <Avatar src={p.avatar} name={p.name} size={22} />
            </span>
            {p.name}
          </span>
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <div
          ref={box}
          className="relative flex cursor-ew-resize touch-none select-none flex-col gap-2 py-0.5"
          onPointerDown={(e) => {
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            onScrubStart();
            scrub(e.clientX);
          }}
          onPointerMove={(e) => e.buttons && scrub(e.clientX)}
        >
          {people.map((p, i) => (
            <div key={i} className="relative h-7 overflow-hidden rounded-[9px] bg-surface ring-1 ring-line">
              {p.slices
                .filter((s) => s.end > from && s.start < to)
                .map((s, k) => (
                  <span
                    key={k}
                    title={`${s.name} · ${clock(new Date(s.start), tz)}–${clock(new Date(s.end), tz)}`}
                    className="absolute inset-y-[3px] rounded-[6px] transition-opacity"
                    style={{
                      left: `${at(Math.max(from, s.start))}%`,
                      width: `max(2px, calc(${at(Math.min(to, s.end)) - at(Math.max(from, s.start))}% - 2px))`,
                      background: s.color,
                      // (Not played yet: faint.)
                      opacity: s.start >= t ? 0.25 : 1,
                    }}
                  />
                ))}
            </div>
          ))}
          {/* The playhead, across both. */}
          <span aria-hidden="true" className="pointer-events-none absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-ink" style={{ left: `${at(t)}%` }} />
        </div>
        <div className="relative mt-1 h-4">
          {hours
            .filter((h) => Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: tz }).format(h)) % every === 0)
            .map((h) => (
              <span key={h} className="num absolute -translate-x-1/2 text-[10px] text-muted" style={{ left: `${at(h)}%` }}>
                {clock(new Date(h), tz).replace(":00", "").replace(" ", "").toLowerCase()}
              </span>
            ))}
        </div>
      </div>
    </div>
  );
}

// Their pinned days (and today): Compare on another day.
function DayChips({ them }: { them: Profile }) {
  const days = them.pinned ?? [];
  if (!days.length) return null;
  const href = (d: string | null) => `/social/${them.username}/compare${d ? `?day=${d}` : ""}`;
  return (
    <div className="ml-auto flex flex-wrap items-center gap-1.5">
      <Link href={href(null)} className={`rounded-full px-3 py-1 text-xs font-semibold ${them.today ? "bg-ink text-paper" : "ring-1 ring-line hover:bg-surface"}`}>
        Today
      </Link>
      {days.slice(0, 6).map((d) => (
        <Link key={d} href={href(d)} className={`num rounded-full px-3 py-1 text-xs font-semibold ${them.day === d ? "bg-ink text-paper" : "ring-1 ring-line hover:bg-surface"}`}>
          {new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}
        </Link>
      ))}
    </div>
  );
}

// At the end: the two days side by side.
function Summary({ people, from, to, onAgain, back }: { people: readonly Person[]; from: number; to: number; onAgain: () => void; back: string }) {
  const stats = people.map((p) => {
    const tracked = p.slices.reduce((n, s) => n + Math.max(0, Math.min(to, s.end) - Math.max(from, s.start)), 0);
    const by = new Map<string, { color: string; ms: number }>();
    for (const s of p.slices) {
      const cur = by.get(s.name) ?? { color: s.color, ms: 0 };
      cur.ms += s.end - s.start;
      by.set(s.name, cur);
    }
    const top = [...by.entries()].sort((a, b) => b[1].ms - a[1].ms).slice(0, 3);
    let km = 0;
    for (let i = 1; i < p.dots.length; i++) km += metres(p.dots[i - 1], p.dots[i]) / 1000;
    return { tracked, top, km, stops: p.stops.length };
  });
  // Time at the same place at the same time (stops within 150 m of each other).
  let together = 0;
  for (const a of people[0].stops)
    for (const b of people[1].stops) {
      const overlap = Math.min(a.departed, b.departed) - Math.max(a.arrived, b.arrived);
      if (overlap > 0 && metres(a, b) < 150) together += overlap;
    }
  return (
    <div className="absolute inset-0 z-20 grid place-items-center bg-ink/30 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-2xl rounded-card bg-paper p-6 shadow-2xl ring-1 ring-line">
        <h2 className="font-display text-2xl font-semibold text-ink">Your days, side by side</h2>
        {together > 0 && <p className="mt-1 text-sm text-muted">Together (same place, same time) for {span(together)}.</p>}
        <div className="mt-5 grid grid-cols-2 gap-5">
          {people.map((p, i) => (
            <div key={i} className="rounded-card bg-surface p-4">
              <p className="flex items-center gap-2 font-semibold text-ink">
                <span className="rounded-full p-[2px]" style={{ background: p.route }}>
                  <Avatar src={p.avatar} name={p.name} size={26} />
                </span>
                {p.name}
              </p>
              <dl className="mt-3 grid grid-cols-2 gap-y-2 text-sm">
                <dt className="text-muted">Tracked</dt>
                <dd className="num text-right font-semibold text-ink">{span(stats[i].tracked)}</dd>
                <dt className="text-muted">Stops</dt>
                <dd className="num text-right font-semibold text-ink">{stats[i].stops}</dd>
                <dt className="text-muted">Moved</dt>
                <dd className="num text-right font-semibold text-ink">{stats[i].km.toFixed(1)} km</dd>
              </dl>
              <ul className="mt-3 space-y-1.5">
                {stats[i].top.map(([name, v]) => (
                  <li key={name} className="flex items-center gap-2 text-sm">
                    <span className="size-2.5 shrink-0 rounded-full" style={{ background: v.color }} />
                    <span className="min-w-0 flex-1 truncate text-ink">{name}</span>
                    <span className="num text-muted">{span(v.ms)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="mt-6 flex gap-2">
          <button type="button" onClick={onAgain} className="rounded-full bg-ink px-4 py-2 text-sm font-semibold text-paper">
            Watch again
          </button>
          <Link href={back} className="rounded-full px-4 py-2 text-sm font-semibold text-ink ring-1 ring-line hover:bg-surface">
            Back to their profile
          </Link>
        </div>
      </div>
    </div>
  );
}
