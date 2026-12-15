"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import type { Activity, Block, Visit } from "@/mbm/data";
import { clock, dayRange, span } from "@/mbm/time";
import { layOut } from "./segments";

// The phone app's Map: the day's bar standing up along the left of the map, the website's day bar
// turned on its side (morning at the top). Closed, a slim strip of the day's colors; tapped, it
// slides out over the map with the names and times, and tapped again (or the map) it slides back.
//
// Zoomed in, it scrolls (the phone's own scrolling: smooth, and it coasts) under a pointer that
// stays in the middle; pinch it to zoom. The pointer's time shows beside it, what you were doing
// then lights up on the map, and while you scroll the top shows what the pointer's on (closed: the
// dot takes its color, with its name on a string beside it), going back to what's running 3
// seconds after you stop. A tick you can feel each time it moves onto something else. The bar
// runs midnight to midnight (today: plain past now), with empty space past its ends so the pointer
// can reach them, and a soft shadow at the top or bottom where there's more of it to scroll to.
// Zoomed out to the whole day, the day fits exactly: nothing to scroll, no pointer.
//
// Something too short to look like a block at this zoom isn't drawn: the ones either side of it
// share its time between them (closer to the truth as you zoom in).

export const BAR_CLOSED = 56; // px wide, closed (the map fits the day to the right of it)
const RADIUS = 6; // an entry's corners
const EDGE = 3; // the entries sit this far in from the bar's outline
const GAP = 3; // between entries (and untracked stretches)
const HOUR = 3_600_000;
const MAX_ZOOM = 480; // px an hour, zoomed all the way in (as the Day tab)
const WHOLE_PAD = 10; // the whole day: room above midnight and below the next, so their labels aren't cut off
const REST = 2000; // after you stop scrolling, back to what's running
const TITLE_H = 6 + 17 + 6; // an entry tall enough for its name (13 px text) with 6 px above and below
const TITLE_TIME_H = 6 + 17 + 14 + 6; // …and its times under it (11 px)
const SQUEEZE = 2 * RADIUS + 2; // (an entry too short to show, drawn while it's held over on the map)
const STRIPES = "repeating-linear-gradient(135deg, var(--line) 0 6px, var(--paper) 6px 12px)";

const SUN = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
);
const MOON = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
    <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
  </svg>
);
const CALENDAR = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <rect x="3.5" y="5" width="17" height="15" rx="3" />
    <path d="M3.5 10h17M8 3v4M16 3v4" />
  </svg>
);
// The lines past the ends: across the bar (% of its width), and how far out (of the most).
const RAYS = [
  { x: 22, len: 0.6 },
  { x: 50, len: 1 },
  { x: 78, len: 0.72 },
];
const CLOUD = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
    <path d="M7 18h10a4 4 0 0 0 .4-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18z" />
  </svg>
);
const STAR = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 2.5l2.6 6.2 6.7.6-5.1 4.4 1.6 6.6L12 16.8l-5.8 3.5 1.6-6.6-5.1-4.4 6.7-.6z" />
  </svg>
);
const ZOOM_IN = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5M11 8v6M8 11h6" />
  </svg>
);
const ZOOM_OUT = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5M8 11h6" />
  </svg>
);

// One thing drawn on the bar. a–b: where it's drawn (its time, give or take what it took over
// from things too short to show); start–end: its real time.
type Item = { key: string; block: Block | null; start: number; end: number; a: number; b: number; inner: boolean };

export default function PhoneDayBar({
  blocks,
  activities,
  visits,
  dayKey,
  today,
  tz,
  now,
  stayed,
  open,
  onOpen,
  onPoint,
  onTopHeight,
  goTo = null,
  peeking = false,
  marks = null,
  style,
}: {
  blocks: Block[];
  activities: Activity[];
  visits: Visit[];
  dayKey: string;
  today: string;
  tz: string;
  now: number;
  stayed: { at: string | null; since: string } | null;
  open: boolean;
  onOpen: (open: boolean) => void;
  onPoint?: (at: number | null) => void; // the pointer's moment, to light up on the map (null: nothing)
  onTopHeight?: (px: number) => void; // how tall its top card is (the map's close-up matches it)
  goTo?: { t: number; n: number } | null; // scroll to this moment (n: bumped each time)
  peeking?: boolean; // a press-and-hold on the map: the top card and the pointer step aside for its close-up
  marks?: { start: number; end: number }[] | null; // …and what's under the finger: lit, the rest dulled, the bar fitted to it
  style?: React.CSSProperties; // (where it sits: clear of the clock, and above the app's tab bar)
}) {
  const router = useRouter();
  const { start, end } = dayRange(dayKey, tz);
  const dayStart = start.getTime();
  const dayEnd = end.getTime();
  const live = dayKey === today && now >= dayStart && now < dayEnd;
  const barEnd = live ? now : dayEnd; // (what's happened: today, up to now; the bar runs on to midnight)
  const mid = dayStart + (dayEnd - dayStart) / 2;
  const dayHours = (dayEnd - dayStart) / HOUR;
  const byId = useMemo(() => new Map(activities.map((a) => [a.id, a])), [activities]);

  // How tall the visible part is (px), and where it sits in the bar (for the pointer's time).
  const box = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [H, setH] = useState(0);
  const [boxTop, setBoxTop] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      setH(el.clientHeight);
      if (root.current) setBoxTop(el.getBoundingClientRect().top - root.current.getBoundingClientRect().top);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);
  const fitZ = Math.max(1, H - 2 * EDGE - 2 * WHOLE_PAD) / dayHours; // px an hour for the whole day

  // The zoom (px an hour). The pointer's moment comes from how far it's scrolled.
  const [z, setZState] = useState(0);
  const zRef = useRef(0);
  // (The whole day is kept as 0, "fit it, whatever the height", not as a number of px an hour: the
  // bar's height can change after it's set (another day's top card is a different height), and a
  // past day that should have opened whole opened a little zoomed in, at noon.)
  const fitRef = useRef(fitZ);
  useLayoutEffect(() => {
    fitRef.current = fitZ;
  });
  const setZ = useCallback((v: number) => {
    const w = v <= fitRef.current * 1.002 ? 0 : v;
    zRef.current = w;
    setZState(w);
  }, []);
  const whole = z <= fitZ * 1.002;
  const Z = Math.max(z, fitZ);
  const yOf = (t: number) => ((t - dayStart) / HOUR) * Z; // px from the day's start
  // (Empty space past each end, so the pointer reaches them. The whole day: a little room. Seen
  // with the pointer at noon, the two are the same picture, so a glide between them never jumps.)
  const pad = whole ? WHOLE_PAD : H / 2;

  // Where to scroll to once the next render's in place: the moment to put under the pointer.
  // (The pointer's in the middle: scrolled s px, it's on the bar's s − EDGE px.)
  const want = useRef<number | null>(null);
  // (Scrolled by a glide or a pinch, not your finger, until this time: no ticks, no "pointed at".)
  const programmatic = useRef(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (whole) {
      if (el.scrollTop !== 0) el.scrollTop = 0;
      want.current = null;
      return;
    }
    if (want.current === null) return;
    programmatic.current = performance.now() + 120;
    el.scrollTop = yOf(want.current) + EDGE;
    want.current = null;
  });

  // Opens zoomed in on now (today), or on the whole day (another day). Again for each new day.
  const placedFor = useRef<string | null>(null);
  useEffect(() => {
    if (H <= 0 || placedFor.current === dayKey) return;
    placedFor.current = dayKey;
    // (Another day: the whole of it.)
    want.current = live ? now : null;
    setZ(live ? Math.min(MAX_ZOOM, H / 3) : Math.max(1, H - 2 * EDGE - 2 * WHOLE_PAD) / dayHours);
  }, [H, dayKey, live, now, dayHours, setZ]);

  // ---- The pointer: its moment, and whether you're scrolling it ----
  const [u, setU] = useState(live ? now : mid);
  const uRef = useRef(u);
  const readU = () => {
    const el = box.current;
    if (!el || zRef.current <= fitZ * 1.002) return mid; // (the whole day is the zoomed view with the pointer at noon)
    return Math.min(dayEnd, Math.max(dayStart, dayStart + ((el.scrollTop - EDGE) / zRef.current) * HOUR));
  };
  const [active, setActive] = useState(false); // (scrolling it, or did in the last 3 s)
  const rest = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const wake = () => {
    clearTimeout(rest.current);
    setActive(true);
    rest.current = setTimeout(() => setActive(false), REST);
  };
  useEffect(() => () => clearTimeout(rest.current), []);

  // ---- What's drawn ----
  const items = useMemo(() => {
    if (Z <= 0) return [] as Item[];
    const { placed, gaps } = layOut(blocks, dayStart, dayEnd, barEnd);
    const tall = (a: number, b: number) => ((b - a) / HOUR) * Z - GAP >= 2 * RADIUS;
    // The main row: entries and untracked stretches in order. Ones too short to look like a block
    // aren't drawn; the ones either side share their time (each up to the middle of it).
    const row: Item[] = [
      ...placed.filter((p) => p.lane === 0).map((p) => ({ key: p.block.id, block: p.block, start: p.start, end: p.end, a: p.start, b: p.end, inner: false })),
      ...gaps.map((g) => ({ key: `gap${g.start}`, block: null, start: g.start, end: g.end, a: g.start, b: g.end, inner: false })),
    ]
      .filter((x) => x.end > x.start)
      .sort((x, y) => x.start - y.start);
    const shown = row.filter((x) => tall(x.start, x.end));
    if (shown.length) {
      shown[0].a = row[0].start;
      shown[shown.length - 1].b = row[row.length - 1].end;
      for (let i = 0; i + 1 < shown.length; i++) {
        const left = shown[i];
        const right = shown[i + 1];
        if (right.start > left.end) {
          const half = (left.end + right.start) / 2;
          left.b = half;
          right.a = half;
        }
      }
    }
    // Something inside something else (a second row): on its right side, on top, if tall enough.
    const inside = placed
      .filter((p) => p.lane > 0 && tall(p.start, p.end))
      .map((p) => ({ key: p.block.id, block: p.block, start: p.start, end: p.end, a: p.start, b: p.end, inner: true }));
    return [...shown, ...inside];
  }, [blocks, dayStart, dayEnd, barEnd, Z]);

  // (How much of the day was tracked, overlaps counted once: a past day's top.)
  const tracked = useMemo(() => layOut(blocks, dayStart, dayEnd, barEnd).covered, [blocks, dayStart, dayEnd, barEnd]);

  // What the pointer's on: something inside something first (it's on top), else the main row.
  const under = (t: number) => items.find((x) => x.inner && x.a <= t && t < x.b) ?? items.find((x) => !x.inner && x.a <= t && t < x.b) ?? null;
  const pointedItem = !whole && z > 0 ? under(u) : null;

  // ---- A shadow at the top or bottom where there's more of the bar past the edge ----
  const [more, setMore] = useState({ up: false, down: false });
  const checkMore = () => {
    const el = box.current;
    if (!el) return;
    const p = whole ? WHOLE_PAD : el.clientHeight / 2;
    const up = !whole && el.scrollTop > p + 1;
    const down = !whole && p + yOf(dayEnd) + 2 * EDGE > el.scrollTop + el.clientHeight + 1;
    if (up !== more.up || down !== more.down) setMore({ up, down });
  };
  useEffect(checkMore);

  // ---- Scrolling: the pointer's moment, ticks you feel ----
  const lastKey = useRef<string | null>(null);
  const atEnd = useRef(false);
  const onScroll = () => {
    checkMore();
    const mine = performance.now() > programmatic.current; // (you, not a glide)
    if (mine && !whole) wake();
    const t = readU();
    uRef.current = t;
    const key = under(t)?.key ?? null;
    // (Drawn again only as the minute changes, or it moves onto something else.)
    if (Math.floor(t / 60_000) !== Math.floor(u / 60_000) || key !== lastKey.current) setU(t);
    if (key !== lastKey.current) {
      if (mine && lastKey.current !== null) post("tick");
      lastKey.current = key;
    }
    const el = box.current;
    const ended = !!el && !whole && (el.scrollTop <= 0.5 || el.scrollTop >= el.scrollHeight - el.clientHeight - 0.5);
    if (ended && !atEnd.current && mine) post("bump");
    atEnd.current = ended;
  };

  // ---- Gliding (the zoom buttons, opening it): eased, like the Day tab's ----
  const anim = useRef(0);
  const glideTo = (toZ: number, toU: number) => {
    cancelAnimationFrame(anim.current);
    const fromZ = Math.max(zRef.current, fitZ);
    const fromU = readU();
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 380);
      const e = 1 - (1 - k) ** 3;
      const nu = fromU + (toU - fromU) * e;
      want.current = nu;
      uRef.current = nu;
      setU(nu);
      setZ(fromZ * (toZ / fromZ) ** e); // (zoomed in proportion, so it feels even all the way)
      if (k < 1) anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(anim.current), []);
  // Pressing and holding on the map: the bar glides out to the whole day, and back to where it
  // was once you let go.
  const before = useRef<{ z: number; u: number } | null>(null);
  useEffect(() => {
    if (H <= 0) return;
    if (peeking) {
      before.current ??= { z: zRef.current, u: readU() };
      glideTo(fitZ, mid);
    } else if (before.current) {
      const back = before.current;
      before.current = null;
      glideTo(Math.max(back.z, fitZ), back.u);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only as a hold begins or ends
  }, [peeking]);
  // (Entries under what's held that aren't drawn at this zoom.)
  const squeezed = useMemo(() => {
    if (!marks?.length) return [];
    const shown = new Set(items.map((x) => x.key));
    return layOut(blocks, dayStart, dayEnd, barEnd).placed.filter((p) => !shown.has(p.block.id) && marks.some((m) => m.start < p.end && m.end > p.start));
  }, [marks, items, blocks, dayStart, dayEnd, barEnd]);
  const marked = (x: { a: number; b: number }) => !marks?.length || marks.some((m) => m.start < x.b && m.end > x.a);

  // Asked to go to a moment (a stop or route held on the map): glide there.
  useEffect(() => {
    if (!goTo) return;
    glideTo(zRef.current > fitZ * 1.002 ? zRef.current : Math.min(MAX_ZOOM, H / 3), goTo.t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only for a new request
  }, [goTo?.n]);
  const zoomIn = () => glideTo(Math.min(MAX_ZOOM, H / 3), live ? now : whole ? dayEnd : readU());
  // (To the middle of the day: that's exactly where the whole day sits, so the glide ends there with
  // no snap. To now, it zoomed out around now, then jumped.)
  const zoomOut = () => glideTo(fitZ, mid);

  // ---- Pinching (two fingers anywhere on it): the moment under the pointer stays under it ----
  const latest = useRef({ fitZ, readU, wake });
  useEffect(() => {
    latest.current = { fitZ, readU, wake };
  });
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let from: { dist: number; z: number; u: number } | null = null;
    let frame = 0;
    const dist = (e: TouchEvent) => Math.max(1, Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY));
    const startPinch = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      cancelAnimationFrame(anim.current);
      const { fitZ: f, readU: r } = latest.current;
      from = { dist: dist(e), z: Math.max(zRef.current, f), u: r() };
    };
    const movePinch = (e: TouchEvent) => {
      if (!from || e.touches.length !== 2) return;
      e.preventDefault(); // (not scrolling, nor the page zooming, while you pinch)
      const { fitZ: f, wake: w } = latest.current;
      const nz = Math.min(MAX_ZOOM, Math.max(f, (from.z * dist(e)) / from.dist));
      const nu = from.u;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        want.current = nu;
        setZ(nz);
        w();
      });
    };
    const endPinch = (e: TouchEvent) => {
      if (e.touches.length < 2) from = null;
    };
    el.addEventListener("touchstart", startPinch, { passive: true });
    el.addEventListener("touchmove", movePinch, { passive: false });
    el.addEventListener("touchend", endPinch, { passive: true });
    el.addEventListener("touchcancel", endPinch, { passive: true });
    return () => {
      el.removeEventListener("touchstart", startPinch);
      el.removeEventListener("touchmove", movePinch);
      el.removeEventListener("touchend", endPinch);
      el.removeEventListener("touchcancel", endPinch);
      cancelAnimationFrame(frame);
    };
  }, [setZ]);

  // The pointer's moment, to the map: while opened, or while you're scrolling it.
  const pointing = !whole && z > 0 && (open || active) ? u : null;
  const pointed = pointing === null ? null : Math.round(pointing / 30_000) * 30_000; // (every 30 s: not every frame)
  const tell = useRef(onPoint);
  useEffect(() => {
    tell.current = onPoint;
  });
  useEffect(() => {
    tell.current?.(pointed);
  }, [pointed]);

  // ---- The top: what's running, or (while you scroll, and 3 s after) what the pointer's on ----
  const running = [...blocks].reverse().find((b) => !b.ended_at);
  const runningJob = running?.activity_id ? byId.get(running.activity_id) : undefined;
  const runColor = live && running ? (runningJob?.color ?? "#7f5539") : null;
  const showPointed = active && !!pointedItem;
  // (What it's showing, kept while it fades back to what's running.)
  const [p, setP] = useState<Item | null>(null);
  if (showPointed && pointedItem !== p) setP(pointedItem);
  const pJob = p?.block?.activity_id ? byId.get(p.block.activity_id) : undefined;
  const pColor = p?.block ? (pJob?.color ?? "#a98467") : null;
  const pName = p ? (p.block ? (pJob?.name ?? "Something") : "Untracked") : "";
  const pWhere = p ? whereAt(visits, u, live ? now : dayEnd) : null;
  // (In quickly; back out slowly.)
  const fade = showPointed ? "opacity-100 transition-opacity duration-150" : "pointer-events-none opacity-0 transition-opacity duration-500";

  const colored = open && !!runColor;
  const topColor = open ? (showPointed ? pColor : runColor) : null;
  // (How tall the top card is, for the map's close-up beside it.)
  const topCard = useRef<HTMLDivElement>(null);
  const tellTop = useRef(onTopHeight);
  useEffect(() => {
    tellTop.current = onTopHeight;
  });
  useEffect(() => {
    const el = topCard.current;
    if (!el) return;
    const ro = new ResizeObserver(() => tellTop.current?.(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ---- Hours down the side (opened) ----
  const every = Z >= 40 ? 1 : Z >= 20 ? 3 : 6;
  const hours: { t: number; label: string }[] = [];
  for (let t = dayStart; t <= dayEnd + 1; t += HOUR) {
    const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: tz }).format(t));
    if (hour % every === 0) hours.push({ t, label: `${hour % 12 || 12}${hour < 12 ? "a" : "p"}` });
  }

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  // ---- Press and hold an entry (or untracked time): it swells a little while you hold, a firm
  // bump, and the app's sheet opens to change it (or fill it in), the same as the Day tab's ----
  const HOLD = 450;
  const [holding, setHolding] = useState<string | null>(null);
  const held = useRef(false);
  const hold = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const letGo = () => {
    if (hold.current) clearTimeout(hold.current.timer);
    hold.current = null;
    setHolding(null);
  };
  const pressProps = (x: Item) => ({
    onTouchStart: (e: React.TouchEvent) => {
      if (e.touches.length !== 1) return letGo();
      const t = e.touches[0];
      held.current = false;
      setHolding(x.key);
      const timer = setTimeout(() => {
        hold.current = null;
        setHolding(null);
        held.current = true; // (until the next touch: the tap that ends a hold, however long, is no tap)
        post("longpress");
        // Untracked: asked about the moment you're on (the pointer's, if it's in there).
        post(x.block ? `edit:${x.block.id}` : `gap:${Math.round(x.start)}|${Math.round(x.end)}|${Math.round(Math.min(x.end - 60_000, Math.max(x.start, uRef.current)))}`);
      }, HOLD);
      hold.current = { timer, x: t.clientX, y: t.clientY };
    },
    // (Moving: it's a scroll, not a hold.)
    onTouchMove: (e: React.TouchEvent) => {
      const h = hold.current;
      const t = e.touches[0];
      if (h && t && Math.hypot(t.clientX - h.x, t.clientY - h.y) > 8) letGo();
    },
    onTouchEnd: () => hold.current && letGo(),
    onTouchCancel: letGo,
  });
  const swell = (x: Item): React.CSSProperties =>
    holding === x.key ? { transform: "scale(1.04)", transition: `transform ${HOLD}ms cubic-bezier(0.22,1,0.36,1), filter ${HOLD}ms`, filter: "brightness(1.08)", zIndex: 15 } : { transition: "transform 180ms ease-out" };
  // Another day: its map and bar load (a shimmer over the bar meanwhile).
  const [loading, startLoading] = useTransition();
  const [picking, setPicking] = useState(false);
  const go = (d: string | null) => {
    setPicking(false);
    const q = new URLSearchParams(window.location.search);
    if (!d || d === today) q.delete("day");
    else q.set("day", d);
    startLoading(() => router.push(`?${q}`));
  };
  const barLen = yOf(dayEnd) + 2 * EDGE; // (midnight to midnight: today's rest is plain)
  const lineX = open ? { left: 42 } : { left: 6 }; // (the pointer starts at the bar's left edge)

  return (
    <div
      ref={root}
      role="button"
      tabIndex={0}
      aria-expanded={open}
      aria-label={open ? "Close the day" : "Open the day"}
      onClick={() => {
        if (held.current) {
          held.current = false; // (the end of a press-and-hold: not a tap)
          return;
        }
        onOpen(!open);
        post("tap");
      }}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onOpen(!open)}
      // (Fingers on it: the app's tabs hold still, so a pinch or a scroll doesn't swipe to Home.)
      onTouchStart={() => {
        held.current = false;
        post("hold");
      }}
      onTouchEnd={(e) => e.touches.length === 0 && post("release")}
      onTouchCancel={(e) => e.touches.length === 0 && post("release")}
      className="absolute left-3 z-40 select-none [-webkit-touch-callout:none]"
      style={{ ...style, width: open ? "min(65vw, 22rem)" : BAR_CLOSED, transition: "width 320ms cubic-bezier(0.22,1,0.36,1)" }}
    >
      <div
        // Two cards, a little apart: the top (what you're doing) and the day under it. (They used to
        // share an edge, where the day's outline poked up into the top's color.) A tap on either
        // opens or closes both.
        className="absolute inset-0 flex flex-col gap-1.5"
      >
        {/* What you're doing (or, scrolling, what the pointer's on), and where you are. */}
        <div
          ref={topCard}
          className={`relative shrink-0 overflow-hidden rounded-[18px] bg-paper shadow-[0_6px_24px_rgb(62_40_27/0.18)] ${topColor ? "" : "ring-1 ring-line"} ${open ? "px-3.5 pb-3 pt-3" : "px-1.5 pb-2 pt-2.5"}`}
          style={colored ? { background: runColor! } : undefined}
        >
          {/* Scrolling, opened: the top in the pointed-at thing's color (straight in; fading out). */}
          {open && p && <div aria-hidden="true" className={`absolute inset-0 ${fade}`} style={{ background: pColor ?? STRIPES }} />}
          {open ? (
            // (Both in the same spot, so the top is always as tall as the taller of the two: what's
            // pointed at never runs into the buttons under it.)
            <div className="relative grid">
              <div className={`[grid-area:1/1] ${showPointed ? "opacity-0 transition-opacity duration-150" : "opacity-100 transition-opacity duration-500"}`}>
                <Top colored={colored} color={runColor} live={live} running={running ?? null} name={runningJob?.name ?? "Something"} now={now} stayed={stayed} tz={tz} dayKey={dayKey} tracked={tracked} />
              </div>
              <div aria-hidden={!showPointed} className={`[grid-area:1/1] ${p ? fade : "invisible"} ${pColor && !isLight(pColor) ? "text-white" : "text-ink"}`}>
                <p className="num text-[11px]">
                  {p ? (
                    <>
                      <span className="opacity-80">
                        {clock(new Date(p.start), tz)}–{p.block && !p.block.ended_at ? "now" : clock(new Date(p.end), tz)}
                      </span>
                      <span className="ml-1.5 rounded-full bg-black/15 px-1.5 py-px font-bold">{span(p.end - p.start)}</span>
                    </>
                  ) : (
                    "–"
                  )}
                </p>
                <p className="truncate text-[15px] font-semibold leading-tight">{p ? pName : "–"}</p>
                <p className="mt-0.5 truncate text-[12px] opacity-85">{pWhere ?? " "}</p>
              </div>
            </div>
          ) : (
            // Closed: the color of what's running, pulsing, and how long (scrolling: what the
            // pointer's on, its name on a string beside it).
            <div className="flex flex-col items-center gap-1">
              <span className="relative grid size-5 place-items-center">
                {runColor && !showPointed && <span className="absolute inline-flex size-5 animate-ping rounded-full opacity-30" style={{ background: runColor }} />}
                <span
                  className={`relative size-3 rounded-full ring-2 ring-paper transition-colors ${showPointed ? "duration-150" : "duration-500"}`}
                  style={{ background: showPointed ? (pColor ?? "var(--line)") : (runColor ?? "var(--line)") }}
                />
              </span>
              <span className="num text-[10px] font-semibold leading-none text-ink">
                {showPointed && p ? span(p.end - p.start) : live && running ? span(now - +new Date(running.started_at)) : "–"}
              </span>
            </div>
          )}
          {/* The two views (as the website's two zoom icons) and, opened, other days: all in a row
              from the left, evenly spaced. */}
          <div className={`relative mt-2.5 flex items-center gap-1.5 ${open ? "" : "flex-col"}`} onClick={stop} onTouchStart={stop}>
            <div className={`flex rounded-full p-0.5 ${topColor ? "bg-black/15" : "bg-surface"} ${open ? "flex-row" : "flex-col"}`}>
              <ZoomButton label="Zoom in on now" on={!whole} dark={!!topColor && !isLight(topColor)} onClick={zoomIn}>
                {ZOOM_IN}
              </ZoomButton>
              <ZoomButton label="The whole day" on={whole} dark={!!topColor && !isLight(topColor)} onClick={zoomOut}>
                {ZOOM_OUT}
              </ZoomButton>
            </div>
            {open && (
              <button
                type="button"
                aria-label="Go to a day"
                onClick={() => {
                  setPicking(true);
                  post("tap");
                }}
                className="grid size-9 place-items-center rounded-full bg-paper text-ink shadow-sm"
              >
                {CALENDAR}
              </button>
            )}
            {open && !live && (
              <button type="button" onClick={() => go(null)} className="h-9 rounded-full bg-paper px-3.5 text-[12px] font-semibold text-ink shadow-sm">
                Today
              </button>
            )}
          </div>
        </div>

        {/* The day, top to bottom, scrolling under the pointer. Opened: the hours down its left. */}
        <div className={`relative min-h-0 flex-1 overflow-hidden rounded-[18px] bg-paper shadow-[0_6px_24px_rgb(62_40_27/0.18)] ring-1 ring-line ${open ? "px-2.5" : "px-1.5"}`}>
          {loading && <span aria-hidden="true" className="mbm-shimmer pointer-events-none absolute inset-0 z-30" />}
          <div
            ref={box}
            onScroll={onScroll}
            className={`relative size-full overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${whole ? "overflow-hidden" : "overflow-y-auto"}`}
            style={{ touchAction: "pan-y" }}
          >
            <div className="relative flex" style={{ paddingTop: pad, paddingBottom: pad, height: whole ? H || undefined : barLen + 2 * pad }}>
              {open && (
                <div className="relative w-8 shrink-0">
                  {hours.map((m) => (
                    <span key={m.t} className="num absolute right-1.5 -translate-y-1/2 text-[10px] leading-none text-muted" style={{ top: Math.max(6, EDGE + yOf(m.t)) }}>
                      {m.label}
                    </span>
                  ))}
                </div>
              )}
              {/* The bar itself: its outline from midnight to midnight (today: to now). */}
              {/* (Its outline drawn inside its edge, so the right side isn't cut off by the scrolling box.) */}
              <div className="relative min-w-0 flex-1 self-start bg-paper shadow-[inset_0_0_0_1px_var(--line)]" style={{ height: barLen, borderRadius: RADIUS + EDGE }}>
                {/* Past the ends: lines out into the space past the day, the middle one longest, to
                    the sun (before the day starts) and the moon (after), reaching 16 px short of
                    the edge. Opened: one more either side of it, shorter, to a cloud up top
                    and a star below. */}
                {!whole && pad > 70 &&
                  (open ? RAYS : RAYS.slice(1, 2)).map((r) => (
                    <span key={r.x} className="contents">
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute bottom-full flex -translate-x-1/2 flex-col items-center pb-2.5 text-muted"
                        style={{ left: open ? `${r.x}%` : "50%", height: (pad - 16) * r.len }}
                      >
                        {r.len === 1 ? SUN : CLOUD}
                        <span className="mt-2 w-px flex-1 bg-line" />
                      </span>
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute top-full flex -translate-x-1/2 flex-col items-center pt-2.5 text-muted"
                        style={{ left: open ? `${r.x}%` : "50%", height: (pad - 16) * r.len }}
                      >
                        <span className="mb-2 w-px flex-1 bg-line" />
                        {r.len === 1 ? MOON : STAR}
                      </span>
                    </span>
                  ))}
                {/* Held over on the map but too short to show at this zoom: drawn anyway, at its time,
                    just tall enough to see, over what's there (nothing else moves). */}
                {marks?.length
                  ? squeezed.map((p) => {
                      const a = p.block.activity_id ? byId.get(p.block.activity_id) : undefined;
                      const mid0 = EDGE + yOf((p.start + p.end) / 2);
                      return (
                        <div
                          key={`sq${p.block.id}`}
                          aria-hidden="true"
                          className="absolute inset-x-[3px] z-20 shadow-md ring-2 ring-paper"
                          style={{ top: mid0 - SQUEEZE / 2, height: SQUEEZE, background: a?.color ?? "#a98467", borderRadius: RADIUS }}
                        />
                      );
                    })
                  : null}
                {items.map((x) => {
                  const a = x.block?.activity_id ? byId.get(x.block.activity_id) : undefined;
                  const h = yOf(x.b) - yOf(x.a) - GAP;
                  const color = a?.color ?? "#a98467";
                  const top = EDGE + yOf(x.a) + GAP / 2;
                  const sideX = x.inner ? "left-[45%] right-[3px] z-10 ring-2 ring-paper" : "inset-x-[3px]";
                  if (!x.block)
                    return <div key={x.key} {...pressProps(x)} className={`absolute ${sideX} transition-[opacity,filter] duration-300 ${marked(x) ? "" : "opacity-30"}`} style={{ top, height: h, borderRadius: RADIUS, background: STRIPES, ...swell(x) }} />;
                  return (
                    <div
                      key={x.key}
                      {...pressProps(x)}
                      // (Something held on the map: the rest dulled.)
                      className={`absolute ${sideX} [overflow:clip] transition-[opacity,filter] duration-300 ${marked(x) ? "" : "opacity-35 saturate-[0.3]"}`}
                      style={{ top, height: h, background: color, borderRadius: RADIUS, ...swell(x) }}
                    >
                      {/* Its name, staying at the top while you scroll through it. */}
                      {/* (Only with as much room under it as over it: 6 px each side.) */}
                      {open && !x.inner && h >= TITLE_H && (
                        <span className={`pointer-events-none sticky top-0 block truncate px-2.5 pt-1.5 text-[13px] font-semibold leading-tight ${isLight(color) ? "text-ink" : "text-white"}`}>
                          {a?.name ?? "Something"}
                          {h >= TITLE_TIME_H && (
                            <span className="block text-[11px] font-normal opacity-85">
                              {clock(new Date(x.start), tz)}–{x.block.ended_at ? clock(new Date(x.end), tz) : "now"}
                            </span>
                          )}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
          {/* More of the bar past the top or bottom edge: a soft shadow there. */}
          <div aria-hidden="true" className={`pointer-events-none absolute inset-x-0 top-0 z-20 h-4 bg-gradient-to-b from-ink/25 to-transparent transition-opacity duration-200 ${more.up ? "opacity-100" : "opacity-0"}`} />
          <div aria-hidden="true" className={`pointer-events-none absolute inset-x-0 bottom-0 z-20 h-4 bg-gradient-to-t from-ink/25 to-transparent transition-opacity duration-200 ${more.down ? "opacity-100" : "opacity-0"}`} />
        </div>
      </div>
      {/* The pointer: one line from the bar's left edge, across it and out to its time. */}
      {!whole && z > 0 && (
        <span aria-hidden="true" className={`pointer-events-none absolute z-50 h-0.5 -translate-y-1/2 bg-ink transition-opacity duration-200 ${peeking ? "opacity-0" : ""}`} style={{ top: boxTop + H / 2, left: lineX.left, right: -6 }} />
      )}
      {/* The pointer's time, just right of the bar, over the map: hour over minutes, stacked, on a
          small paper card (not a pill like the map's stop names). */}
      {!whole && z > 0 && (
        <span aria-hidden="true" className={`pointer-events-none absolute left-full z-50 ml-1.5 flex -translate-y-1/2 items-center transition-opacity duration-200 ${peeking ? "opacity-0" : ""}`} style={{ top: boxTop + H / 2 }}>
          <span className="num flex w-9 flex-col items-center rounded-[10px] bg-paper py-1 leading-none text-ink shadow-md ring-1 ring-ink/15">
            <span className="text-[14px] font-semibold">{stack(u, tz).h}</span>
            <span className="mt-0.5 text-[14px] font-semibold">{stack(u, tz).m}</span>
            <span className="mt-0.5 text-[9px] font-semibold uppercase text-muted">{stack(u, tz).ap}</span>
          </span>
        </span>
      )}
      {picking && <DaySheet dayKey={dayKey} today={today} onPick={(d) => (d === dayKey ? setPicking(false) : go(d))} onClose={() => setPicking(false)} />}
      {/* Closed, scrolling: what the pointer's on, on a string from the top dot (fading away after). */}
      {!open && p && (
        <span aria-hidden="true" className={`pointer-events-none absolute left-[calc(50%+6px)] top-[20px] z-50 flex -translate-y-1/2 items-center ${fade}`}>
          <span className="h-px w-9 bg-ink/60" />
          <span className="flex items-center gap-1.5 whitespace-nowrap rounded-full bg-paper px-2.5 py-1 text-[12px] font-semibold text-ink shadow-md ring-1 ring-line">
            <span className="size-2.5 rounded-full" style={{ background: pColor ?? STRIPES }} />
            {pName}
          </span>
        </span>
      )}
    </div>
  );
}

// The top, opened: what's running and where you are (or, another day, which day).
function Top({
  colored,
  color,
  live,
  running,
  name,
  now,
  stayed,
  tz,
  dayKey,
  tracked,
}: {
  colored: boolean;
  color: string | null;
  live: boolean;
  running: Block | null;
  name: string;
  now: number;
  stayed: { at: string | null; since: string } | null;
  tz: string;
  dayKey: string;
  tracked: number;
}) {
  const ink = colored && color ? (isLight(color) ? "text-ink" : "text-white") : "text-ink";
  if (!live)
    return (
      <div className="min-w-0 text-ink">
        <p className="text-[11px] text-muted">Past day</p>
        <p className="truncate text-[15px] font-semibold leading-tight">{longDay(dayKey)}</p>
        <p className="mt-0.5 truncate text-[12px] text-muted">{tracked > 0 ? `${span(tracked)} tracked` : "Nothing tracked"}</p>
      </div>
    );
  return (
    <div className={`min-w-0 ${ink}`}>
      <p className={`text-[11px] ${colored ? "opacity-80" : "text-muted"}`}>{running ? "Doing now" : "Nothing running"}</p>
      {live && running && (
        <p className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-[15px] font-semibold leading-tight">{name}</span>
          <span className="num shrink-0 text-[13px] font-semibold">{span(now - +new Date(running.started_at))}</span>
        </p>
      )}
      {live && stayed && (
        <p className={`mt-0.5 truncate text-[12px] ${colored ? "opacity-85" : "text-muted"}`}>
          {stayed.at ? (
            <>
              At <span className="font-semibold">{stayed.at}</span> since {clock(stayed.since, tz)}
            </>
          ) : (
            <>On the way since {clock(stayed.since, tz)}</>
          )}
        </p>
      )}
    </div>
  );
}

// (dark: on a dark job's color, the one not picked is white, so it shows.)
function ZoomButton({ label, on, dark = false, onClick, children }: { label: string; on: boolean; dark?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={on}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
        post("tap");
      }}
      className={`grid size-8 place-items-center rounded-full transition-colors duration-200 ${on ? "bg-paper text-ink shadow-sm" : dark ? "text-white/85" : "text-ink/60"}`}
    >
      {children}
    </button>
  );
}

// Where you were at a moment: the stop you were at, or on the way.
function whereAt(visits: Visit[], t: number, end: number) {
  const v = visits.find((x) => +new Date(x.arrived_at) <= t && t < (x.departed_at ? +new Date(x.departed_at) : end));
  if (v) return `At ${v.place ?? v.auto_name ?? "a stop"}`;
  return visits.length ? "On the way" : null;
}

// To the app (MapCard.swift): "tap" and "tick" (haptics: a tap, moving onto something else),
// "bump" (reaching an end), "hold"/"release" (its tabs hold still while you touch the bar).
function post(m: string) {
  (window as unknown as { webkit?: { messageHandlers?: { mbm?: { postMessage: (m: string) => void } } } }).webkit?.messageHandlers?.mbm?.postMessage(m);
}

// (Light enough that ink reads better on it than white.)
function isLight(hex: string) {
  const h = hex.replace("#", "");
  if (h.length < 6) return false;
  const [r, g, b] = [0, 2, 4].map((k) => {
    const c = parseInt(h.slice(k, k + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45;
}

// The pointer's time, stacked: "07", "54", "pm".
function stack(t: number, tz: string) {
  const parts = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: tz }).formatToParts(t);
  const get = (k: string) => parts.find((x) => x.type === k)?.value ?? "";
  return { h: get("hour").padStart(2, "0"), m: get("minute"), ap: get("dayPeriod").toLowerCase() };
}

const longDay = (dayKey: string) => new Date(`${dayKey}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });

// Going to another day: a month calendar sliding up from the bottom (tap outside it, or swipe it
// down, to close). Any day up to today.
function DaySheet({ dayKey, today, onPick, onClose }: { dayKey: string; today: string; onPick: (d: string) => void; onClose: () => void }) {
  const [y0, m0] = dayKey.split("-").map(Number);
  const [month, setMonth] = useState({ y: y0, m: m0 - 1 });
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = requestAnimationFrame(() => setShown(true)); // (slides up once it's on the page)
    return () => cancelAnimationFrame(t);
  }, []);
  const close = () => {
    setShown(false);
    setTimeout(onClose, 220);
  };
  const first = new Date(Date.UTC(month.y, month.m, 1)).getUTCDay();
  const days = new Date(Date.UTC(month.y, month.m + 1, 0)).getUTCDate();
  const key = (d: number) => `${month.y}-${String(month.m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const [ty, tm] = today.split("-").map(Number);
  const atLatest = month.y * 12 + month.m >= ty * 12 + tm - 1;
  const step = (n: number) => setMonth(({ y, m }) => ({ y: y + Math.floor((m + n) / 12), m: (((m + n) % 12) + 12) % 12 }));
  const swipe = useRef<number | null>(null);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      className="fixed inset-0 z-[100]"
      onClick={(e) => {
        e.stopPropagation();
        close();
      }}
    >
      <div className={`absolute inset-0 bg-ink/25 transition-opacity duration-200 ${shown ? "opacity-100" : "opacity-0"}`} />
      <div
        role="dialog"
        aria-label="Go to a day"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => (swipe.current = e.touches[0].clientY)}
        onTouchEnd={(e) => {
          if (swipe.current !== null && e.changedTouches[0].clientY - swipe.current > 60) close();
          swipe.current = null;
        }}
        className={`absolute inset-x-0 bottom-0 rounded-t-[22px] bg-paper px-5 pb-[calc(env(safe-area-inset-bottom)+20px)] pt-3 shadow-[0_-8px_30px_rgb(62_40_27/0.18)] transition-transform duration-[220ms] ease-out ${shown ? "translate-y-0" : "translate-y-full"}`}
      >
        <span aria-hidden="true" className="mx-auto mb-3 block h-1 w-10 rounded-full bg-line" />
        <div className="mb-3 flex items-center justify-between">
          <button type="button" aria-label="Last month" onClick={() => step(-1)} className="grid size-10 place-items-center rounded-full text-ink active:bg-surface">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
          </button>
          <p className="text-[16px] font-semibold text-ink">{new Date(Date.UTC(month.y, month.m, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })}</p>
          <button type="button" aria-label="Next month" disabled={atLatest} onClick={() => step(1)} className="grid size-10 place-items-center rounded-full text-ink active:bg-surface disabled:opacity-30">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
          </button>
        </div>
        <div className="mb-1 grid grid-cols-7 text-center text-[11px] font-semibold text-muted">
          {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
            <span key={i}>{d}</span>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {Array.from({ length: first }, (_, i) => (
            <span key={`e${i}`} />
          ))}
          {Array.from({ length: days }, (_, i) => i + 1).map((d) => {
            const k = key(d);
            return (
              <button
                key={k}
                type="button"
                disabled={k > today}
                onClick={() => onPick(k)}
                className={`num mx-auto my-0.5 grid size-11 place-items-center rounded-full text-[15px] transition-colors disabled:opacity-25 ${
                  k === dayKey ? "bg-accent font-semibold text-accent-ink" : k === today ? "font-semibold text-ink ring-1 ring-line" : "text-ink active:bg-surface"
                }`}
              >
                {d}
              </button>
            );
          })}
        </div>
      </div>
    </div>,
    document.body,
  );
}
