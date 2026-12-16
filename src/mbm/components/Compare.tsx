"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Day, RoutePoint, Visit } from "@/mbm/data";
import type { Profile } from "@/app/mbm/social/actions";
import { clock, dayRange, span } from "@/mbm/time";
import { metres } from "@/mbm/trips";
import { isMoving } from "@/mbm/moving";
import { useDayPoints } from "@/mbm/useDayPoints";
import { useRouteColor } from "@/mbm/mapLook";
import { isRouteColor, paintOf, type RouteColor } from "@/mbm/mapLooks";
import { friendBlocks, friendDrawn, friendVisits } from "@/mbm/friendDay";
import { playFor } from "@/mbm/playFor";
import { layOut } from "./segments";
import Avatar from "./Avatar";
import type { Layer, Live } from "./CompareMaps";

const Maps = dynamic(() => import("./CompareMaps"), { ssr: false, loading: () => <div className="size-full bg-surface" /> });

// Compare: your day and someone else's, played together. One clock through the day, timed the
// way Reflect times a day (playFor): long stretches pass quicker, a short job or a trip slows it
// down so it can be seen. Each of you is your picture on the Day page's own map (the same snapped
// routes), your route drawing in behind you as you go, the camera keeping what you're both doing
// in view. When you're far apart, the screen splits: one map each, back to one when you're near
// again. Down each side what each of you has done so far (you on the left), the two bars along
// the bottom with one playhead, and at the end, the two days side by side. Only what they already
// let you see.

type Scene = { start: number; end: number; name: string; color: string; moving: boolean; gap: boolean; where: string | null; ms: number };
type Person = {
  name: string;
  avatar: string | null;
  route: RouteColor;
  ring: string;
  layer: Layer;
  slices: { start: number; end: number; name: string; color: string }[];
  scenes: Scene[];
  tracked: number;
  km: number;
};

const SPEEDS = [1, 2, 4];
const SPEED_KEY = "mbm-reflect-speed"; // (the same speed as Reflect's)
const GAP_COLOR = "#b9ab9b";
const APART = 25_000; // m: further apart than this, the screen splits…
const TOGETHER = 12_000; // …and nearer than this, one map again
const speeds = new Set<() => void>();
const readSpeed = () => {
  try {
    const v = Number(localStorage.getItem(SPEED_KEY));
    return SPEEDS.includes(v) ? v : 2;
  } catch {
    return 2;
  }
};
const saveSpeed = (v: number) => {
  try {
    localStorage.setItem(SPEED_KEY, String(v));
  } catch {}
  speeds.forEach((l) => l());
};
const onSpeed = (l: () => void) => {
  speeds.add(l);
  return () => speeds.delete(l);
};
const subscribeWide = (on: () => void) => {
  const m = window.matchMedia("(min-width: 1024px)");
  m.addEventListener("change", on);
  return () => m.removeEventListener("change", on);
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
  const router = useRouter();
  const mine = useDayPoints(loaded); // (your dots, straight from the database)
  const myRoute = useRouteColor();
  const { start, end } = dayRange(mine.dayKey, tz);
  const dayStart = start.getTime();
  const dayEnd = end.getTime();
  const now = today ? Math.min(dayEnd, mine.loadedAt) : dayEnd;

  // ---- The two of you, the same shape ----
  const people = useMemo(() => {
    const theirs = friendBlocks(them.bar ?? []);
    const theirRoute: RouteColor = isRouteColor(them.routeColor) ? them.routeColor : "pink";
    const theirPoints: RoutePoint[] = (them.route ?? []).map(([lat, lng, at, accuracy_m, speed_mps, motion]) => ({ lat, lng, at, accuracy_m: accuracy_m ?? null, speed_mps: speed_mps ?? null, motion: motion ?? null }));
    const mk = (name: string, avatar: string | null, route: RouteColor, layer: Layer): Person => {
      const { scenes, slices, tracked } = scenesOf(layer, dayStart, dayEnd, now);
      return { name, avatar, route, ring: paintOf(route).route, layer, slices, scenes, tracked, km: distance(layer.points) / 1000 };
    };
    return [
      mk(me.name?.split(" ")[0] ?? "You", me.avatar, myRoute, {
        visits: mine.visits,
        points: mine.points,
        blocks: mine.blocks,
        activities: mine.activities,
        dayKey: mine.dayKey,
        finished: mine.finished,
        locked: mine.locked,
        lockedVersion: mine.lockedVersion ?? null,
        drawn: null,
        route: myRoute,
        theirs: false,
      }),
      mk(them.name?.split(" ")[0] ?? `@${them.username}`, them.avatar, theirRoute, {
        visits: friendVisits(them.stops ?? []),
        points: theirPoints,
        blocks: theirs.blocks,
        activities: theirs.activities,
        dayKey: them.day,
        finished: !them.today,
        locked: Array.isArray(them.locked) && them.locked.length ? (them.locked as Layer["locked"]) : null,
        lockedVersion: null,
        drawn: friendDrawn(them),
        route: theirRoute,
        theirs: true,
      }),
    ] as const;
  }, [mine, me, them, myRoute, dayStart, dayEnd, now]);

  // ---- One clock for both, timed like Reflect ----
  // The day cut wherever either of you starts or stops something; each piece plays for as long as
  // the slower of you needs (your thing's play time, shared out over its length).
  const timeline = useMemo(() => {
    const all = people.flatMap((p) => p.scenes);
    if (!all.length) return null;
    const from = Math.min(...all.map((s) => s.start));
    const to = Math.max(...all.map((s) => s.end));
    const cuts = [...new Set([from, to, ...all.flatMap((s) => [s.start, s.end])])].filter((x) => x >= from && x <= to).sort((a, b) => a - b);
    const segs: { a: number; b: number; p0: number; ms: number }[] = [];
    let p0 = 0;
    for (let i = 0; i + 1 < cuts.length; i++) {
      const a = cuts[i];
      const b = cuts[i + 1];
      if (b <= a) continue;
      const mid = (a + b) / 2;
      let ms = 0;
      for (const p of people) {
        const s = p.scenes.find((x) => x.start <= mid && mid < x.end);
        if (s) ms = Math.max(ms, (s.ms * (b - a)) / Math.max(1, s.end - s.start));
      }
      if (!ms) ms = 500; // (neither of you up to anything long enough to show: a moment)
      segs.push({ a, b, p0, ms });
      p0 += ms;
    }
    return { from, to, segs, total: p0 };
  }, [people]);

  const tOf = useCallback(
    (p: number) => {
      if (!timeline) return dayStart;
      const s = timeline.segs.find((x) => p < x.p0 + x.ms) ?? timeline.segs.at(-1)!;
      const k = Math.min(1, Math.max(0, (p - s.p0) / s.ms));
      return s.a + k * (s.b - s.a);
    },
    [timeline, dayStart],
  );
  const pOf = (t: number) => {
    if (!timeline) return 0;
    const s = timeline.segs.find((x) => t < x.b) ?? timeline.segs.at(-1)!;
    return s.p0 + Math.min(1, Math.max(0, (t - s.a) / Math.max(1, s.b - s.a))) * s.ms;
  };

  const [p, setP] = useState(0);
  const [playing, setPlaying] = useState(true);
  const speed = useSyncExternalStore(onSpeed, readSpeed, () => 2);
  const done = !!timeline && p >= timeline.total;
  useEffect(() => {
    if (!timeline || !playing || done) return;
    let last = performance.now();
    let raf = requestAnimationFrame(function tick(n) {
      const dt = Math.min(100, n - last) * speed;
      last = n;
      setP((x) => Math.min(timeline.total, x + dt));
      raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [timeline, playing, done, speed]);
  const t = tOf(p);

  // Keys: space plays / pauses, Esc back to their profile.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === " ") {
        e.preventDefault();
        setPlaying((v) => !v);
      } else if (e.key === "Escape") router.push(`/social/${them.username}`);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router, them.username]);

  // ---- Where each of you is (from the map: on your snapped route), and the split ----
  const [at, setAt] = useState<[{ lat: number; lng: number } | null, { lat: number; lng: number } | null]>([null, null]);
  const onAt0 = useCallback((s: { lat: number; lng: number } | null) => setAt((x) => (x[0] === s ? x : [s, x[1]])), []);
  const onAt1 = useCallback((s: { lat: number; lng: number } | null) => setAt((x) => (x[1] === s ? x : [x[0], s])), []);
  const apart = at[0] && at[1] ? metres(at[0], at[1]) : 0;
  const [split, setSplit] = useState(false);
  if (!split && apart > APART) setSplit(true);
  if (split && at[0] && at[1] && apart < TOGETHER) setSplit(false);

  // ---- What each of you is doing now, for the map ----
  const current = people.map((x) => x.scenes.find((s) => s.start <= t && t < s.end) ?? null);
  const live = people.map((x, i): Live => {
    const s = current[i];
    const pos = at[i];
    // (What the camera keeps in view: where you are, and on a trip, the whole of it.)
    const tripDots = s?.moving ? x.layer.points.filter((d) => +new Date(d.at) >= s.start && +new Date(d.at) <= s.end).map((d) => ({ lat: d.lat, lng: d.lng })) : [];
    return {
      focus: s ? { start: s.start, end: s.end, kind: s.moving ? "moving" : s.gap ? "any" : "still" } : null,
      walk: s && (s.moving || s.gap) ? { start: s.start, end: s.end, t, color: s.moving ? s.color : "#7f5539" } : null,
      who: { t, avatar: x.avatar, name: x.name, ring: x.ring, doing: s && !s.gap ? { name: s.name, color: s.color } : null, onAt: i === 0 ? onAt0 : onAt1 },
      spots: [...(pos ? [pos] : []), ...thin(tripDots)],
      what: s ? `${i}:${s.start}` : `${i}:none`,
    };
  }) as unknown as readonly [Live, Live];

  const wide = useSyncExternalStore(subscribeWide, () => window.matchMedia("(min-width: 1024px)").matches, () => false);

  if (!timeline) {
    return (
      <div className="grid size-full place-items-center bg-surface p-6 text-center">
        <div>
          <p className="font-display text-2xl font-semibold text-ink">Nothing to compare yet</p>
          <p className="mt-1 text-sm text-muted">Neither of you has anything tracked on {title}.</p>
          <Link href={`/social/${them.username}`} className="mt-4 inline-block rounded-full bg-ink px-4 py-2 text-sm font-semibold text-paper">
            Back
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="relative size-full">
      <div className="pointer-events-none absolute inset-0">
        <Maps layers={[people[0].layer, people[1].layer]} live={live} t={t} tz={tz} split={split} cover={{ top: 84, bottom: 260, side: wide ? 356 : 0 }} />
      </div>

      {/* Top: back, and what you're looking at. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center gap-2 p-4 sm:p-5">
        <button
          type="button"
          onClick={() => router.push(`/social/${them.username}`)}
          aria-label="Back to their profile"
          className="pointer-events-auto grid size-10 place-items-center rounded-full bg-paper/90 text-ink shadow-lg shadow-ink/10 ring-1 ring-ink/10 backdrop-blur-md transition-colors hover:bg-paper"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <div className="pointer-events-auto flex min-w-0 items-center gap-2.5 rounded-full bg-paper/90 py-1.5 pl-1.5 pr-4 shadow-lg shadow-ink/10 ring-1 ring-ink/10 backdrop-blur-md">
          <span className="flex -space-x-2">
            {people.map((x, i) => (
              <span key={i} className="rounded-full p-[2px]" style={{ background: x.ring }}>
                <Avatar src={x.avatar} name={x.name} size={26} />
              </span>
            ))}
          </span>
          <span className="min-w-0 truncate text-sm">
            <span className="font-semibold text-ink">You and {people[1].name}</span>
            <span className="text-muted"> · {title}</span>
          </span>
        </div>
        <DayChips them={them} />
      </div>

      {/* Down each side: what each of you has done so far (you on the left), and the player
          between them along the bottom. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 top-20 z-20 flex items-end gap-4 p-3 sm:p-5">
        <Story person={people[0]} t={t} tz={tz} label="Your day so far" />
        <div className="pointer-events-auto mx-auto min-w-0 max-w-4xl flex-1 rounded-[28px] bg-paper/90 p-4 shadow-2xl shadow-ink/25 ring-1 ring-ink/10 backdrop-blur-xl sm:p-5">
          <div className="mb-3 flex items-center gap-3">
            <button
              type="button"
              onClick={() => (done ? (setP(0), setPlaying(true)) : setPlaying((v) => !v))}
              aria-label={done ? "Play again" : playing ? "Pause" : "Play"}
              className="grid size-12 place-items-center rounded-full bg-accent text-accent-ink shadow-lg shadow-accent/30 transition-transform hover:scale-105 active:scale-95"
            >
              {playing && !done ? (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M6.5 5h4v14h-4zM13.5 5h4v14h-4z" />
                </svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M8 5.5v13l10.5-6.5z" />
                </svg>
              )}
            </button>
            <p className="num font-display text-3xl font-bold tracking-tight text-ink">{clock(new Date(t), tz)}</p>
            {split && <span className="rounded-full bg-surface px-2.5 py-1 text-xs font-semibold text-muted">{Math.round(apart / 1000)} km apart</span>}
            <div className="ml-auto flex items-center gap-1 rounded-full bg-surface p-1 text-xs font-semibold">
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => saveSpeed(s)}
                  aria-pressed={speed === s}
                  className={`num rounded-full px-2.5 py-1 transition-colors ${speed === s ? "bg-paper text-ink shadow-sm" : "text-muted hover:text-ink"}`}
                >
                  {s}×
                </button>
              ))}
            </div>
          </div>
          <Bars people={people} from={timeline.from} to={timeline.to} t={t} tz={tz} onScrub={(x) => setP(pOf(x))} onScrubStart={() => setPlaying(false)} />
        </div>
        <Story person={people[1]} t={t} tz={tz} label={`${people[1].name}'s day so far`} right />
      </div>

      {done && <Summary people={people} onAgain={() => (setP(0), setPlaying(true))} back={`/social/${them.username}`} />}
    </div>
  );
}

// ---- The engine: each of you as Reflect sees a day ----

// Each thing worth showing (as Reflect: under 2 minutes is left out, but not a trip; untracked
// stretches of 5 minutes or more), with how long it plays for (playFor).
function scenesOf(layer: Layer, dayStart: number, dayEnd: number, now: number) {
  const laid = layOut(layer.blocks, dayStart, dayEnd, now);
  const byId = new Map(layer.activities.map((a) => [a.id, a]));
  const placesIn = (a: number, b: number) =>
    layer.visits
      .filter((v) => Math.min(b, v.departed_at ? +new Date(v.departed_at) : now) - Math.max(a, +new Date(v.arrived_at)) > 60_000)
      .map((v) => v.place ?? v.auto_name)
      .filter((n): n is string => !!n)
      .filter((n, i, all) => all.indexOf(n) === i);
  const scenes: Scene[] = [];
  for (const p of laid.placed.filter((x) => x.lane === 0)) {
    const a = p.block.activity_id ? byId.get(p.block.activity_id) : undefined;
    const moving = isMoving(a?.name);
    if (p.end - p.start < (moving ? 20_000 : 2 * 60_000)) continue;
    const places = placesIn(p.start, p.end);
    scenes.push({
      start: p.start,
      end: p.end,
      name: a?.name ?? "Something",
      color: a?.color ?? "#a98467",
      moving,
      gap: false,
      where: moving ? tripWhere(layer.visits, p.start, p.end, now) : places.length ? places.join(", then ") : null,
      ms: playFor(p.end - p.start, moving, false),
    });
  }
  for (const g of laid.gaps) {
    if (g.end - g.start < 5 * 60_000) continue;
    const places = placesIn(g.start, g.end);
    scenes.push({ start: g.start, end: g.end, name: "Untracked", color: GAP_COLOR, moving: false, gap: true, where: places.length ? places.join(", then ") : null, ms: playFor(g.end - g.start, false, true) });
  }
  scenes.sort((x, y) => x.start - y.start);
  const slices = laid.placed
    .filter((x) => x.lane === 0)
    .map((x) => {
      const a = x.block.activity_id ? byId.get(x.block.activity_id) : undefined;
      return { start: x.start, end: x.end, name: a?.name ?? "Something", color: a?.color ?? "#a98467" };
    });
  return { scenes, slices, tracked: laid.covered };
}

function tripWhere(visits: Visit[], start: number, end: number, now: number) {
  const nameOf = (v: Visit | undefined) => (v ? (v.place ?? v.auto_name) : null);
  const before = [...visits].filter((v) => +new Date(v.arrived_at) <= start + 5 * 60_000).sort((a, b) => +new Date(b.arrived_at) - +new Date(a.arrived_at))[0];
  const after = visits
    .filter((v) => +new Date(v.arrived_at) >= start + 60_000 && +new Date(v.arrived_at) <= Math.min(end, now) + 10 * 60_000)
    .sort((a, b) => +new Date(a.arrived_at) - +new Date(b.arrived_at))[0];
  const a = nameOf(before);
  const b = nameOf(after);
  return a && b && a !== b ? `${a} → ${b}` : (b ?? a);
}

// How far: along the dots, leaving out standing still and jumps over missed stretches (as Reflect).
function distance(points: RoutePoint[]) {
  let m = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a.motion === "still" || b.motion === "still") continue;
    if (+new Date(b.at) - +new Date(a.at) > 10 * 60_000) continue;
    const d = metres(a, b);
    if (d < 3000) m += d;
  }
  return m;
}

// (A trip's dots for the camera: every few is plenty.)
function thin<T>(xs: T[]) {
  if (xs.length <= 40) return xs;
  const step = Math.ceil(xs.length / 40);
  return xs.filter((_, i) => i % step === 0 || i === xs.length - 1);
}

// ---- What's on screen ----

// Down one side: what someone's done so far, one after another, the one playing now at the
// bottom (as Reflect's). You on the left, them on the right. (Wide screens.)
function Story({ person, t, tz, label, right = false }: { person: Person; t: number; tz: string; label: string; right?: boolean }) {
  const box = useRef<HTMLOListElement>(null);
  const shown = person.scenes.filter((s) => s.start <= t);
  const count = shown.length;
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [count]);
  return (
    <aside aria-label={label} className={`pointer-events-none hidden max-h-full w-80 shrink-0 flex-col justify-end self-stretch lg:flex ${right ? "order-last" : ""}`}>
      <div className="pointer-events-auto max-h-full overflow-hidden rounded-[24px] bg-paper/88 shadow-xl shadow-ink/15 ring-1 ring-ink/10 backdrop-blur-md">
        <p className="flex items-center gap-2 px-5 pb-1 pt-4 text-xs font-semibold text-muted">
          <span className="rounded-full p-[2px]" style={{ background: person.ring }}>
            <Avatar src={person.avatar} name={person.name} size={18} />
          </span>
          {label}
        </p>
        <ol ref={box} className="max-h-[calc(100dvh-12rem)] overflow-y-auto px-3 pb-3 [scrollbar-width:none]">
          {!shown.length && <li className="px-2 py-2.5 text-sm text-muted">Nothing yet.</li>}
          {shown.map((s, i) => {
            const now = i === shown.length - 1 && t < s.end;
            const ms = now ? Math.max(60_000, t - s.start) : s.end - s.start;
            return (
              <li key={s.start} className={`reflect-in relative flex gap-3 rounded-[16px] px-2 py-2.5 transition-colors ${now ? "bg-surface/80" : ""}`}>
                <span aria-hidden="true" className="relative flex w-3 shrink-0 justify-center">
                  <span className="absolute inset-y-[-10px] w-[3px] rounded-full" style={{ background: s.gap ? "var(--line)" : `color-mix(in srgb, ${s.color} 45%, transparent)` }} />
                  <span className="relative mt-1.5 size-3 rounded-full ring-[3px] ring-paper" style={{ background: s.color }} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className={`truncate font-display text-[15px] font-semibold ${s.gap ? "text-muted" : ""}`}>{s.name}</span>
                    <span className="num shrink-0 text-sm font-semibold" style={{ color: s.gap ? "var(--muted)" : s.color }}>
                      {span(ms)}
                    </span>
                  </span>
                  <span className="num block text-xs text-muted">
                    {clock(new Date(s.start), tz)} – {clock(new Date(s.end), tz)}
                  </span>
                  {s.where && <span className="mt-0.5 block truncate text-xs text-muted">{s.where}</span>}
                </span>
              </li>
            );
          })}
        </ol>
      </div>
    </aside>
  );
}

// Both days' bars, one over the other, with one playhead you can drag.
function Bars({
  people,
  from,
  to,
  t,
  tz,
  onScrub,
  onScrubStart,
}: {
  people: readonly Person[];
  from: number;
  to: number;
  t: number;
  tz: string;
  onScrub: (t: number) => void;
  onScrubStart: () => void;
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
        {people.map((x, i) => (
          <span key={i} className="flex h-7 items-center gap-2 text-sm font-semibold text-ink">
            <span className="rounded-full p-[2px]" style={{ background: x.ring }}>
              <Avatar src={x.avatar} name={x.name} size={22} />
            </span>
            {x.name}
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
          {people.map((x, i) => (
            <div key={i} className="relative h-7 overflow-hidden rounded-[9px] bg-surface ring-1 ring-line">
              {x.slices
                .filter((s) => s.end > from && s.start < to)
                .map((s, k) => (
                  <span
                    key={k}
                    title={`${s.name} · ${clock(new Date(s.start), tz)}–${clock(new Date(s.end), tz)}`}
                    className="absolute inset-y-[3px] rounded-[6px]"
                    style={{
                      left: `${at(Math.max(from, s.start))}%`,
                      width: `max(2px, calc(${at(Math.min(to, s.end)) - at(Math.max(from, s.start))}% - 2px))`,
                      background: s.color,
                      opacity: s.start >= t ? 0.25 : 1, // (not played yet: faint)
                    }}
                  />
                ))}
            </div>
          ))}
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
    <div className="pointer-events-auto ml-auto flex flex-wrap items-center gap-1.5 rounded-full bg-paper/90 p-1 shadow-lg shadow-ink/10 ring-1 ring-ink/10 backdrop-blur-md">
      <Link href={href(null)} className={`rounded-full px-3 py-1 text-xs font-semibold ${them.today ? "bg-ink text-paper" : "hover:bg-surface"}`}>
        Today
      </Link>
      {days.slice(0, 6).map((d) => (
        <Link key={d} href={href(d)} className={`num rounded-full px-3 py-1 text-xs font-semibold ${them.day === d ? "bg-ink text-paper" : "hover:bg-surface"}`}>
          {new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}
        </Link>
      ))}
    </div>
  );
}

// At the end: the two days side by side.
function Summary({ people, onAgain, back }: { people: readonly Person[]; onAgain: () => void; back: string }) {
  const top = (x: Person) => {
    const by = new Map<string, { color: string; ms: number }>();
    for (const s of x.slices) {
      const cur = by.get(s.name) ?? { color: s.color, ms: 0 };
      cur.ms += s.end - s.start;
      by.set(s.name, cur);
    }
    return [...by.entries()].sort((a, b) => b[1].ms - a[1].ms).slice(0, 3);
  };
  // Time at the same place at the same time (stops within 150 m of each other).
  let together = 0;
  for (const a of people[0].layer.visits)
    for (const b of people[1].layer.visits) {
      const end = (v: Visit) => (v.departed_at ? +new Date(v.departed_at) : +new Date(v.arrived_at));
      const overlap = Math.min(end(a), end(b)) - Math.max(+new Date(a.arrived_at), +new Date(b.arrived_at));
      if (overlap > 0 && metres(a, b) < 150) together += overlap;
    }
  return (
    <div className="absolute inset-0 z-30 grid place-items-center bg-ink/30 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-2xl rounded-card bg-paper p-6 shadow-2xl ring-1 ring-line">
        <h2 className="font-display text-2xl font-semibold text-ink">Your days, side by side</h2>
        {together > 0 && <p className="mt-1 text-sm text-muted">Together (same place, same time) for {span(together)}.</p>}
        <div className="mt-5 grid grid-cols-2 gap-5">
          {people.map((x, i) => (
            <div key={i} className="rounded-card bg-surface p-4">
              <p className="flex items-center gap-2 font-semibold text-ink">
                <span className="rounded-full p-[2px]" style={{ background: x.ring }}>
                  <Avatar src={x.avatar} name={x.name} size={26} />
                </span>
                {x.name}
              </p>
              <dl className="mt-3 grid grid-cols-2 gap-y-2 text-sm">
                <dt className="text-muted">Tracked</dt>
                <dd className="num text-right font-semibold text-ink">{span(x.tracked)}</dd>
                <dt className="text-muted">Stops</dt>
                <dd className="num text-right font-semibold text-ink">{x.layer.visits.length}</dd>
                <dt className="text-muted">Moved</dt>
                <dd className="num text-right font-semibold text-ink">{x.km.toFixed(1)} km</dd>
              </dl>
              <ul className="mt-3 space-y-1.5">
                {top(x).map(([name, v]) => (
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
