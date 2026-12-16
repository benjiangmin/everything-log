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
import { contains } from "@/mbm/buildings";
import { playFor } from "@/mbm/playFor";
import { layOut } from "./segments";
import Avatar from "./Avatar";
import type { Layer, Live } from "./CompareMaps";
import { namesAt, SHARED_GAP, SHARED_ROW, STOP_DOT, type Shared } from "./compareBits";
import type { Who } from "./DayMapInner";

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

type Spot = { lat: number; lng: number };
type Rest = { up: number; x: number } | null;
const sameRest = (a: Rest, b: Rest) => a === b || (!!a && !!b && a.up === b.up && a.x === b.x);
const SPEEDS = [1, 2, 4];
const STORIES = 20 + 288 + 16 + 288 + 16; // px: the two lists down the left (with the padding and gaps), on wide screens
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
  const [playing, setPlaying] = useState(false); // (waits for you to press play)
  const speed = useSyncExternalStore(onSpeed, readSpeed, () => 2);
  // (Played to the end, or skipped there: it stays at the end. Today's day goes on growing (it's
  // fetched again every so often), which moved the end on, so it counted as not over any more, and
  // the map and lists stopped being yours.)
  const [ended, setEnded] = useState(false);
  if (timeline && !ended && p >= timeline.total) setEnded(true);
  const done = !!timeline && ended;
  // Once it's played (or skipped to the end): the summary, until you close it. Then the map and
  // the lists are yours: move the map, point at things on it or in the lists, each lighting up the
  // other (explore). Not before: while it plays, it's the replay's.
  const [closed, setClosed] = useState(false);
  const explore = done && closed;
  const skip = () => {
    if (!timeline) return;
    setP(timeline.total);
    setEnded(true);
    setPlaying(false);
    setClosed(false);
  };
  const again = () => {
    setP(0);
    setEnded(false);
    setClosed(false);
    setPlaying(true);
  };
  // What's pointed at: in a list (a thing someone did), or on the map (the times it covers).
  const [hover, setHover] = useState<{ i: 0 | 1; s: Scene } | null>(null);
  // (Each of you on your own: where your routes run together, both can be pointed at at once. One
  // for the two of you, each overwrote the other with every move of the pointer: flashing.)
  type Spans = { start: number; end: number }[] | null;
  const [pointed, setPointed] = useState<[Spans, Spans]>([null, null]);
  const onPointer0 = useCallback((spans: Spans) => setPointed((x) => [spans?.length ? spans : null, x[1]]), []);
  const onPointer1 = useCallback((spans: Spans) => setPointed((x) => [x[0], spans?.length ? spans : null]), []);
  // (Or a building you both went to: both of your times there.)
  const [sharedOn, setSharedOn] = useState<Shared | null>(null);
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
  const t = tOf(done ? timeline.total : p);

  // Keys: space plays / pauses, Esc back to their profile.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === " ") {
        e.preventDefault();
        if (done) again();
        else setPlaying((v) => !v);
      } else if (e.key === "Escape") {
        if (done && !closed) setClosed(true); // (the summary first)
        else router.push(`/social/${them.username}`);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router, them.username, done, closed]);

  // ---- Where each of you is (from the map: on your snapped route), and the split ----
  // (And where each of your pictures rests at the stop you're at, on its name: rest.)
  const [at, setAt] = useState<[Spot | null, Spot | null]>([null, null]);
  const [rest, setRest] = useState<[Rest, Rest]>([null, null]);
  const onAt0 = useCallback((s: Spot | null, r: Rest) => {
    setAt((x) => (x[0] === s ? x : [s, x[1]]));
    setRest((x) => (sameRest(x[0], r) ? x : [r, x[1]]));
  }, []);
  const onAt1 = useCallback((s: Spot | null, r: Rest) => {
    setAt((x) => (x[1] === s ? x : [x[0], s]));
    setRest((x) => (sameRest(x[1], r) ? x : [x[0], r]));
  }, []);
  const apart = at[0] && at[1] ? metres(at[0], at[1]) : 0;
  const [split, setSplit] = useState(false);
  if (!split && apart > APART && !explore) setSplit(true);
  if (split && explore) setSplit(false); // (once it's played: one map, both days)
  if (split && at[0] && at[1] && apart < TOGETHER) setSplit(false);

  // ---- Buildings you both went to (one marker each), and where your paths crossed ----
  const { shared, hide, crossings } = useMemo(() => meet(people[0].layer.visits, people[1].layer.visits, people[0].layer.points, people[1].layer.points, timeline?.from ?? dayStart, Math.min(timeline?.to ?? dayEnd, now)), [people, timeline, dayStart, dayEnd, now]);

  // ---- Where your pictures go ----
  // At a building you both went to (drawn by Compare, one marker): on its dot, resting on its
  // names. Both of you at one place: one spot, like a deck of cards, them in front and you just
  // behind, a little to the left, at the same height.
  const sharedAt = people.map((x, i) => {
    const v = x.layer.visits.find((v) => +new Date(v.arrived_at) <= t && t < (v.departed_at ? +new Date(v.departed_at) : Infinity));
    const g = v && hide[i].has(v.id) ? shared.find((g) => g.stops.some((s) => s.id === v.id && s.who === i)) : undefined;
    if (!g) return null;
    const rows = namesAt(g.stops.filter((s) => s.arrived <= t)).length;
    return { key: g.key, pin: g.at, rest: { up: STOP_DOT + 3 + rows * SHARED_ROW + (rows - 1) * SHARED_GAP - 3, x: 0 } };
  });
  const anchor = [0, 1].map((i) => sharedAt[i]?.pin ?? at[i]);
  const together =
    !split && !!anchor[0] && !!anchor[1] && ((!!sharedAt[0] && sharedAt[0].key === sharedAt[1]?.key) || metres(anchor[0], anchor[1]) < 40);
  const place = (i: 0 | 1): Pick<Who, "pin" | "perch" | "dx" | "z"> =>
    together
      ? { pin: anchor[1], perch: sharedAt[1]?.rest ?? rest[1], dx: i === 0 ? -12 : 4, z: i === 0 ? 19 : 21 }
      : sharedAt[i]
        ? { pin: sharedAt[i]!.pin, perch: sharedAt[i]!.rest }
        : {};

  // ---- What each of you is doing now, for the map ----
  const current = people.map((x) => x.scenes.find((s) => s.start <= t && t < s.end) ?? null);
  // (Once it's played: all of each day for the camera, shown once.)
  const whole = useMemo(() => people.map((x) => [...x.layer.visits.map((v) => ({ lat: v.lat, lng: v.lng })), ...thin(x.layer.points.map((d) => ({ lat: d.lat, lng: d.lng })))]), [people]);
  // (What each of you has pointed at on the map: your times there, if any.)
  const spansOn = (i: 0 | 1): { start: number; end: number }[] | null => {
    if (sharedOn) {
      const xs = sharedOn.stops.filter((s) => s.who === i).map((s) => ({ start: s.arrived, end: s.left ?? Math.min(dayEnd, now) }));
      return xs.length ? xs : null;
    }
    return pointed[i];
  };
  const anyPointed = !!sharedOn || !!pointed[0] || !!pointed[1];
  const litIn = (i: 0 | 1): Set<number> => {
    if (hover) return hover.i === i ? new Set([hover.s.start]) : new Set();
    const spans = spansOn(i);
    return spans ? new Set(people[i].scenes.filter((s) => spans.some((x) => Math.min(x.end, s.end) - Math.max(x.start, s.start) > 30_000)).map((s) => s.start)) : new Set();
  };
  // (A building you both went to, pointed at: lit on each of your maps, your stops there.)
  const sharedFocus = (i: 0 | 1): Live["focus"] => {
    const spans = sharedOn ? spansOn(i) : null;
    return spans ? { start: Math.min(...spans.map((x) => x.start)), end: Math.max(...spans.map((x) => x.end)), kind: "still", spans } : null;
  };
  const live = people.map((x, i): Live => {
    if (explore)
      return {
        focus: hover ? (hover.i === i ? { start: hover.s.start, end: hover.s.end, kind: hover.s.moving ? "moving" : hover.s.gap ? "any" : "still" } : null) : sharedFocus(i as 0 | 1),
        dimAll: hover ? hover.i !== i : anyPointed && !spansOn(i as 0 | 1),
        onPointer: i === 0 ? onPointer0 : onPointer1,
        walk: null,
        who: null,
        spots: whole[i],
      };
    const s = current[i];
    const pos = at[i];
    // (What the camera keeps in view: where you are, and all of what you're doing now: a trip's
    // whole route, the stop you're at. The whole of it, so it isn't chased along.)
    const tripDots = s?.moving ? x.layer.points.filter((d) => +new Date(d.at) >= s.start && +new Date(d.at) <= s.end).map((d) => ({ lat: d.lat, lng: d.lng })) : [];
    const stops = s && !s.moving ? x.layer.visits.filter((v) => +new Date(v.arrived_at) < s.end && (v.departed_at ? +new Date(v.departed_at) : Infinity) > s.start && +new Date(v.arrived_at) <= t).map((v) => ({ lat: v.lat, lng: v.lng })) : [];
    return {
      focus: s ? { start: s.start, end: s.end, kind: s.moving ? "moving" : s.gap ? "any" : "still" } : null,
      // (Drawn in your route's color, as it stays once drawn.)
      walk: s && (s.moving || s.gap) ? { start: s.start, end: s.end, t, color: x.ring } : null,
      who: { t, avatar: x.avatar, name: x.name, ring: x.ring, ...place(i as 0 | 1), onAt: i === 0 ? onAt0 : onAt1 },
      spots: [...(pos ? [pos] : []), ...thin(tripDots), ...stops],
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
      <div className={`absolute inset-0 ${explore ? "" : "pointer-events-none"}`}>
        <Maps layers={[people[0].layer, people[1].layer]} live={live} people={people} shared={shared} hide={hide} t={t} tz={tz} split={split} explore={explore} onShared={setSharedOn} cover={{ top: 84, bottom: 260, left: wide ? STORIES : 0 }} />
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
        <Story person={people[0]} t={t} tz={tz} label={explore ? "Your day" : "Your day so far"} explore={explore} lit={litIn(0)} fromMap={!hover} onHover={(s) => setHover(s ? { i: 0, s } : null)} />
        <Story person={people[1]} t={t} tz={tz} label={explore ? `${people[1].name}'s day` : `${people[1].name}'s day so far`} explore={explore} lit={litIn(1)} fromMap={!hover} onHover={(s) => setHover(s ? { i: 1, s } : null)} />
        <div className="pointer-events-auto ml-auto min-w-0 max-w-4xl flex-1 rounded-[28px] bg-paper/90 p-4 shadow-2xl shadow-ink/25 ring-1 ring-ink/10 backdrop-blur-xl sm:p-5">
          <div className="mb-3 flex items-center gap-3">
            <button
              type="button"
              onClick={() => (done ? again() : setPlaying((v) => !v))}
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
            {/* Skip to the end: the summary, then the map's yours. */}
            <button
              type="button"
              onClick={skip}
              disabled={done}
              aria-label="Skip to the end"
              title="Skip to the end"
              className="grid size-10 place-items-center rounded-full bg-surface text-ink ring-1 ring-line transition-[transform,opacity] hover:scale-105 active:scale-95 disabled:pointer-events-none disabled:opacity-35"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M5 5.5v13l9.5-6.5z" />
                <path d="M16 5h2.6v14H16z" />
              </svg>
            </button>
            <p className="num font-display text-3xl font-bold tracking-tight text-ink">{clock(new Date(t), tz)}</p>
            {split && <span className="rounded-full bg-surface px-2.5 py-1 text-xs font-semibold text-muted">{Math.round(apart / 1000)} km apart</span>}
            {explore ? (
              // (Once it's played and the summary's closed: it again.)
              <button
                type="button"
                onClick={() => setClosed(false)}
                className="ml-auto flex items-center gap-1.5 rounded-full bg-ink px-3.5 py-1.5 text-xs font-semibold text-paper transition-transform hover:scale-[1.03] active:scale-95"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                  <rect x="4" y="4" width="16" height="16" rx="3" />
                  <path d="M8 9h8M8 13h8M8 17h5" />
                </svg>
                See the summary
              </button>
            ) : (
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
            )}
          </div>
          <Bars people={people} from={timeline.from} to={timeline.to} t={t} tz={tz} onScrub={(x) => (setP(pOf(x)), setEnded(false))} onScrubStart={() => setPlaying(false)} />
        </div>
      </div>

      {done && !closed && <Summary people={people} crossings={crossings} tz={tz} onAgain={again} onClose={() => setClosed(true)} back={`/social/${them.username}`} />}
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

// Down the left: what someone's done so far, one after another, the latest at the bottom (you,
// then them, side by side). The latest is in brown, and the brown stays at the bottom: the list is
// built from the bottom up (column-reverse), so a new one goes in under the brown's place at once,
// with no scrolling to catch up; just its words fade in. (Wide screens.)
// (Once it's played: all of it, yours to scroll; what you point at here lights up on the map
// (onHover), and what you point at on the map lights up here (lit), in the brown, brought into view.)
function Story({
  person,
  t,
  tz,
  label,
  explore = false,
  lit,
  fromMap,
  onHover,
}: {
  fromMap: boolean; // (what's lit was pointed at on the map: brought into view; pointed at here, left where it is)
  person: Person;
  t: number;
  tz: string;
  label: string;
  explore?: boolean;
  lit: Set<number>;
  onHover: (s: Scene | null) => void;
}) {
  const shown = person.scenes.filter((s) => s.start <= t);
  const list = useRef<HTMLOListElement>(null);
  const litKey = [...lit].join(",");
  // (What's lit, brought as near the middle of the list as it'll go: the middle of all of it, when
  // it's more than one. At the list's ends, as far as it scrolls.)
  useEffect(() => {
    const box = list.current;
    if (!explore || !litKey || !box || !fromMap) return;
    const els = litKey.split(",").map((k) => box.querySelector<HTMLElement>(`[data-start="${k}"]`)).filter((e): e is HTMLElement => !!e);
    if (!els.length) return;
    const r = box.getBoundingClientRect();
    const top = Math.min(...els.map((e) => e.getBoundingClientRect().top));
    const bottom = Math.max(...els.map((e) => e.getBoundingClientRect().bottom));
    if (top >= r.top && bottom <= r.bottom) return; // (all in view already: the list stays put)
    box.scrollBy({ top: (top + bottom) / 2 - (r.top + r.height / 2), behavior: "smooth" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- (when what's lit changes)
  }, [explore, litKey]);
  return (
    <aside aria-label={label} className="pointer-events-none hidden max-h-full w-72 shrink-0 flex-col justify-end self-stretch lg:flex">
      <div className="pointer-events-auto flex max-h-full flex-col overflow-hidden rounded-[24px] bg-paper/88 shadow-xl shadow-ink/15 ring-1 ring-ink/10 backdrop-blur-md">
        <p className="flex shrink-0 items-center gap-2 px-5 pb-1 pt-4 text-xs font-semibold text-muted">
          <span className="rounded-full p-[2px]" style={{ background: person.ring }}>
            <Avatar src={person.avatar} name={person.name} size={18} />
          </span>
          {label}
        </p>
        <ol ref={list} onMouseLeave={() => explore && onHover(null)} className="flex min-h-0 flex-col-reverse gap-1 overflow-y-auto px-3 pb-3 [scrollbar-width:none]">
          {!shown.length && <li className="px-2 py-2.5 text-sm text-muted">Nothing yet.</li>}
          {[...shown].reverse().map((s, k) => {
            const latest = explore ? lit.has(s.start) : k === 0;
            const ms = latest && t < s.end ? Math.max(60_000, t - s.start) : s.end - s.start;
            return (
              <li
                key={s.start}
                data-start={s.start}
                onMouseEnter={() => explore && onHover(s)}
                className={`relative flex gap-3 rounded-[16px] px-2 py-2.5 ${latest ? "bg-[#3e281b] text-[#faf6f0]" : ""} ${explore ? "cursor-default" : ""}`}
              >
                <span aria-hidden="true" className="relative flex w-3 shrink-0 justify-center">
                  <span className="absolute inset-y-[-10px] w-[3px] rounded-full" style={{ background: s.gap ? "var(--line)" : `color-mix(in srgb, ${s.color} 45%, transparent)` }} />
                  <span className={`relative mt-1.5 size-3 rounded-full ring-[3px] ${latest ? "ring-[#3e281b]" : "ring-paper"}`} style={{ background: s.color }} />
                </span>
                <span className={`min-w-0 flex-1 ${explore ? "" : "reflect-in"}`}>
                  <span className="flex items-baseline justify-between gap-2">
                    <span className={`truncate font-display text-[15px] font-semibold ${!latest && s.gap ? "text-muted" : ""}`}>{s.name}</span>
                    <span className="num shrink-0 text-sm font-semibold" style={{ color: latest ? "#faf6f0" : s.gap ? "var(--muted)" : s.color }}>
                      {span(ms)}
                    </span>
                  </span>
                  <span className={`num block text-xs ${latest ? "text-[#faf6f0]/70" : "text-muted"}`}>
                    {clock(new Date(s.start), tz)} – {clock(new Date(s.end), tz)}
                  </span>
                  {s.where && <span className={`mt-0.5 block truncate text-xs ${latest ? "text-[#faf6f0]/70" : "text-muted"}`}>{s.where}</span>}
                </span>
              </li>
            );
          })}
        </ol>
      </div>
    </aside>
  );
}

// Both days' bars, one over the other, each name beside its own bar, with one playhead you can
// drag. A job too slim to look like a block isn't drawn (it'd be a stray line beside the rounded
// ones): its time goes to the jobs either side of it, as on the phone's bar (still there in the
// day; just not drawn on its own).
const MIN_PX = 12;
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
  const [width, setWidth] = useState(600);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const o = new ResizeObserver(() => setWidth(el.clientWidth || 600));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const at = (x: number) => ((x - from) / Math.max(1, to - from)) * 100;
  const scrub = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    onScrub(from + Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * (to - from));
  };
  const rows = useMemo(() => people.map((x) => fold(x.slices.filter((s) => s.end > from && s.start < to), ((to - from) / Math.max(1, width)) * MIN_PX)), [people, from, to, width]);
  const hours: number[] = [];
  for (let h = Math.ceil(from / 3_600_000) * 3_600_000; h <= to; h += 3_600_000) hours.push(h);
  const every = hours.length > 12 ? 3 : 1;
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
      <div className="flex flex-col gap-2 py-0.5">
        {people.map((x, i) => (
          <span key={i} className="flex h-7 items-center gap-2 text-sm font-semibold text-ink">
            <span className="rounded-full p-[2px]" style={{ background: x.ring }}>
              <Avatar src={x.avatar} name={x.name} size={22} />
            </span>
            {x.name}
          </span>
        ))}
      </div>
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
        {rows.map((slices, i) => (
          <div key={i} className="relative h-7 overflow-hidden rounded-[9px] bg-surface ring-1 ring-line">
            {slices.map((s, k) => (
              <span
                key={k}
                title={`${s.name} · ${clock(new Date(s.start), tz)}–${clock(new Date(s.end), tz)}`}
                className="absolute inset-y-[3px] rounded-[6px]"
                style={{
                  left: `calc(${at(Math.max(from, s.start))}% + 1px)`,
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
      <span />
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
  );
}

// A day's jobs with the ones under min (ms) folded into their neighbours: in a run of jobs back to
// back, each slim one's time split between the drawn ones either side (all of it to the one side
// there is, at the run's ends). A run with nothing big enough: drawn as one, in its longest job's
// color, if it's big enough itself.
type Slice = Person["slices"][number];
function fold(slices: Slice[], min: number): Slice[] {
  const sorted = [...slices].sort((a, b) => a.start - b.start);
  const runs: Slice[][] = [];
  for (const s of sorted) {
    const run = runs.at(-1);
    if (run && s.start - run.at(-1)!.end <= 60_000) run.push(s);
    else runs.push([s]);
  }
  const out: Slice[] = [];
  for (const run of runs) {
    const start = run[0].start;
    const end = Math.max(...run.map((s) => s.end));
    const big = run.filter((s) => s.end - s.start >= min);
    if (!big.length) {
      if (end - start >= min) out.push({ ...run.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a)), start, end });
      continue;
    }
    big.forEach((s, k) => {
      const prev = big[k - 1];
      const next = big[k + 1];
      out.push({ ...s, start: prev ? (prev.end + s.start) / 2 : start, end: next ? (s.end + next.start) / 2 : end });
    });
  }
  return out;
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

// At the end: the two days side by side, and where your paths crossed.
function Summary({ people, crossings, tz, onAgain, onClose, back }: { people: readonly Person[]; crossings: Crossing[]; tz: string; onAgain: () => void; onClose: () => void; back: string }) {
  const total = crossings.reduce((n, c) => n + (c.end - c.start), 0);
  const ring = (i: number) => people[i].ring;
  return (
    <div className="absolute inset-0 z-30 grid place-items-center overflow-y-auto bg-ink/30 p-4 backdrop-blur-[2px]">
      <div className="relative w-full max-w-2xl rounded-card bg-paper p-6 shadow-2xl ring-1 ring-line">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close the summary and look around"
          title="Close"
          className="absolute right-4 top-4 grid size-9 place-items-center rounded-full text-muted transition-colors hover:bg-surface hover:text-ink"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
        <h2 className="font-display text-2xl font-semibold text-ink">Your days, side by side</h2>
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
            </div>
          ))}
        </div>

        {/* Where you crossed paths: within 10 m of each other (or in the same building) at the same time. */}
        <section aria-label="Where your paths crossed" className="relative mt-5 overflow-hidden rounded-card bg-surface p-4">
          <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1" style={{ background: `linear-gradient(90deg, ${ring(0)}, ${ring(1)})` }} />
          <div className="flex items-center gap-2.5">
            <span className="flex -space-x-2">
              {people.map((x, i) => (
                <span key={i} className="rounded-full p-[2px]" style={{ background: x.ring }}>
                  <Avatar src={x.avatar} name={x.name} size={22} />
                </span>
              ))}
            </span>
            <p className="font-display text-[17px] font-semibold text-ink">{crossings.length ? "Where your paths crossed" : "Your paths didn't cross"}</p>
            {crossings.length > 0 && <span className="num ml-auto text-sm font-semibold text-muted">{span(total)} in all</span>}
          </div>
          {crossings.length > 0 && (
            <ol className="mt-3 space-y-1.5">
              {crossings.map((c) => (
                <li key={c.start} className="flex items-center gap-3 rounded-[14px] bg-paper px-3 py-2.5">
                  <span aria-hidden="true" className="h-8 w-1 shrink-0 rounded-full" style={{ background: `linear-gradient(${ring(0)}, ${ring(1)})` }} />
                  <span className="min-w-0 flex-1">
                    {c.names[0] && c.names[1] && c.names[0].toLowerCase() !== c.names[1].toLowerCase() ? (
                      <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                        {c.names.map((n, i) => (
                          <span key={i} className="flex min-w-0 items-center gap-1.5 text-[15px] font-semibold text-ink">
                            <span className="rounded-full p-[1.5px]" style={{ background: ring(i) }}>
                              <Avatar src={people[i].avatar} name={people[i].name} size={16} />
                            </span>
                            <span className="truncate">{n}</span>
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span className="block truncate text-[15px] font-semibold text-ink">{c.names[0] ?? c.names[1] ?? "On the move"}</span>
                    )}
                    <span className="num block text-xs text-muted">
                      {clock(new Date(c.start), tz)} – {clock(new Date(c.end), tz)}
                    </span>
                  </span>
                  <span className="num shrink-0 text-sm font-bold text-ink">{span(c.end - c.start)}</span>
                </li>
              ))}
            </ol>
          )}
        </section>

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

// ---- Where you met ----

type Crossing = { start: number; end: number; names: [string | null, string | null] };
const NEAR = 10; // m: this close at the same moment is crossing paths
const SAME_SPOT = 40; // m: two stops this close are the same place

// Two stops in the same building: the same real place, one inside the other's building, or right
// next to each other.
function sameBuilding(a: Visit, b: Visit) {
  const ga = a.placeReal?.googleId;
  if (ga && ga === b.placeReal?.googleId) return true;
  if (a.placeId && a.placeId === b.placeId) return true;
  const inside = (o: Visit["outline"], q: { lat: number; lng: number }) => !!o && o.length >= 3 && contains(o, q.lat, q.lng);
  if (inside(a.outline, b) || inside(b.outline, a) || (b.gps && inside(a.outline, b.gps)) || (a.gps && inside(b.outline, a.gps))) return true;
  return metres(a, b) < SAME_SPOT;
}

function meet(mine: Visit[], theirs: Visit[], myDots: RoutePoint[], theirDots: RoutePoint[], from: number, to: number) {
  // Buildings: every stop of either of you, grouped by building (union-find); a group with both of
  // you in it is one marker.
  const all = [...mine.map((v) => ({ v, who: 0 as const })), ...theirs.map((v) => ({ v, who: 1 as const }))];
  const up = all.map((_, i) => i);
  const root = (i: number): number => (up[i] === i ? i : (up[i] = root(up[i])));
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) if (sameBuilding(all[i].v, all[j].v)) up[root(i)] = root(j);
  const groups = new Map<number, typeof all>();
  all.forEach((x, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), x]));
  const shared: Shared[] = [];
  const hide = [new Set<string>(), new Set<string>()] as const;
  const groupOf = new Map<string, number>(); // (visit id, per person → its shared building)
  for (const [g, xs] of groups) {
    if (!xs.some((x) => x.who === 0) || !xs.some((x) => x.who === 1)) continue;
    // (Its dot: a stop of yours that's inside the building, or the building's middle, or your stop.)
    const outline = xs.find((x) => x.v.outline && x.v.outline.length >= 3)?.v.outline;
    const inside = outline && xs.find((x) => contains(outline, x.v.lat, x.v.lng));
    const at = inside ? inside.v : outline ? { lat: outline.reduce((n, p) => n + p[0], 0) / outline.length, lng: outline.reduce((n, p) => n + p[1], 0) / outline.length } : xs[0].v;
    shared.push({ key: `g${g}`, at: { lat: at.lat, lng: at.lng }, stops: xs.map((x) => ({ id: x.v.id, who: x.who, name: x.v.place ?? x.v.auto_name, arrived: +new Date(x.v.arrived_at), left: x.v.departed_at ? +new Date(x.v.departed_at) : null })) });
    for (const x of xs) {
      hide[x.who].add(x.v.id);
      groupOf.set(`${x.who}:${x.v.id}`, g);
    }
  }

  // Crossings: each minute, where each of you was (at a stop, or along your dots); within NEAR of
  // each other, or both in the same building, is together. Minutes in a row make one crossing.
  const dots = [myDots, theirDots].map((d) => [...d].map((p) => ({ t: +new Date(p.at), lat: p.lat, lng: p.lng })).sort((a, b) => a.t - b.t));
  const stops = [mine, theirs];
  const cursor = [0, 0];
  const where = (who: 0 | 1, t: number) => {
    const v = stops[who].find((x) => +new Date(x.arrived_at) <= t && t < (x.departed_at ? +new Date(x.departed_at) : Infinity));
    if (v) return { lat: v.lat, lng: v.lng, v };
    const d = dots[who];
    while (cursor[who] + 1 < d.length && d[cursor[who] + 1].t <= t) cursor[who]++;
    const a = d[cursor[who]];
    const b = d[cursor[who] + 1];
    if (!a || a.t > t || !b || b.t - a.t > 5 * 60_000) return a && Math.abs(a.t - t) < 60_000 ? { lat: a.lat, lng: a.lng, v: null } : null;
    const k = (t - a.t) / Math.max(1, b.t - a.t);
    return { lat: a.lat + (b.lat - a.lat) * k, lng: a.lng + (b.lng - a.lng) * k, v: null };
  };
  const crossings: Crossing[] = [];
  let open: { start: number; last: number; names: [Map<string, number>, Map<string, number>] } | null = null;
  const close = () => {
    if (!open) return;
    const most = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    crossings.push({ start: open.start, end: open.last + 60_000, names: [most(open.names[0]), most(open.names[1])] });
    open = null;
  };
  for (let t = Math.ceil(from / 60_000) * 60_000; t <= to; t += 60_000) {
    const a = where(0, t);
    const b = where(1, t);
    const same =
      !!a && !!b && ((a.v && b.v && groupOf.get(`0:${a.v.id}`) !== undefined && groupOf.get(`0:${a.v.id}`) === groupOf.get(`1:${b.v.id}`)) || metres(a, b) <= NEAR);
    if (!same) {
      if (open && t - open.last > 2 * 60_000) close(); // (a minute or two apart is still together)
      continue;
    }
    open ??= { start: t, last: t, names: [new Map(), new Map()] };
    open.last = t;
    [a, b].forEach((x, i) => {
      const n = x.v ? (x.v.place ?? x.v.auto_name) : null;
      if (n) open!.names[i].set(n, (open!.names[i].get(n) ?? 0) + 1);
    });
  }
  close();
  return { shared, hide, crossings };
}
