"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Activity, Block } from "@/mbm/data";
import { clock, dayRange, span } from "@/mbm/time";
import { layOut } from "./segments";
import { DatePicker } from "./DateTime";

// The phone app's Map: the day's bar standing up along the left of the map, the website's day bar
// turned on its side (morning at the top). Closed, a slim strip of the day's colors; tapped, it
// slides out over the map with the names and times, and tapped again (or the map) it slides back.
//
// Zoomed in, it scrolls under a pointer that stays in the middle (drag it, and it coasts; pinch to
// zoom). The pointer's time shows beside the bar, and what you were doing then lights up on the
// map. Past either end of the day there's just empty space, so the pointer can reach midnight.
// Zoomed out to the whole day, the day fits the bar exactly: nothing to scroll, no pointer.
//
// At its top: what's running and where you are (opened: in the job's color), the two zoom buttons
// (the last couple of hours around now, or the whole day), and, opened, a calendar for other days.

export const BAR_CLOSED = 56; // px wide, closed (the map fits the day to the right of it)
const RADIUS = 6; // an entry's corners
const GAP = 3; // between entries (and untracked stretches)
const HOUR = 3_600_000;
const MAX_ZOOM = 480; // px an hour, zoomed all the way in (as the Day tab)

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

export default function PhoneDayBar({
  blocks,
  activities,
  dayKey,
  today,
  tz,
  now,
  stayed,
  open,
  onOpen,
  onPoint,
  style,
}: {
  blocks: Block[];
  activities: Activity[];
  dayKey: string;
  today: string;
  tz: string;
  now: number;
  stayed: { at: string | null; since: string } | null;
  open: boolean;
  onOpen: (open: boolean) => void;
  onPoint?: (at: number | null) => void; // the pointer's moment, to light up on the map (null: nothing)
  style?: React.CSSProperties; // (where it sits: clear of the clock, and above the app's tab bar)
}) {
  const router = useRouter();
  const { start, end } = dayRange(dayKey, tz);
  const dayStart = start.getTime();
  const dayEnd = end.getTime();
  const live = dayKey === today && now >= dayStart && now < dayEnd;
  const lastMoment = live ? now : dayEnd;
  const dayHours = (dayEnd - dayStart) / HOUR;

  // How tall the day is on screen (px), and where it starts within the bar (for the pointer's time).
  const frame = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [H, setH] = useState(0);
  const [frameTop, setFrameTop] = useState(0);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = () => {
      setH(el.clientHeight);
      if (root.current) setFrameTop(el.getBoundingClientRect().top - root.current.getBoundingClientRect().top);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);
  const fitZ = H > 0 ? H / dayHours : 1; // px an hour for the whole day
  const mid = dayStart + (dayEnd - dayStart) / 2;

  // The view: z, px an hour; u, the moment under the pointer (the bar's middle). Kept in a ref too,
  // for the animations and gestures, which run between renders.
  const [view, setViewState] = useState<{ z: number; u: number } | null>(null);
  const viewRef = useRef(view);
  const setView = (v: { z: number; u: number }) => {
    viewRef.current = v;
    setViewState(v);
  };
  const clampU = (u: number) => Math.min(lastMoment, Math.max(dayStart, u));
  const zoomedIn = () => ({ z: Math.min(MAX_ZOOM, H / 3), u: live ? now : clampU(viewRef.current && viewRef.current.z > fitZ * 1.002 ? viewRef.current.u : dayEnd) });
  const wholeDay = () => ({ z: fitZ, u: mid });

  // Opens on now, zoomed in (today), or on the whole day (another day). Again for each new day.
  const placedFor = useRef<string | null>(null);
  useEffect(() => {
    if (H <= 0 || placedFor.current === dayKey) return;
    placedFor.current = dayKey;
    const first = live ? { z: Math.min(MAX_ZOOM, H / 3), u: now } : { z: H / dayHours, u: dayStart + (dayEnd - dayStart) / 2 };
    viewRef.current = first;
    setViewState(first);
  }, [H, dayKey, live, now, dayHours, dayStart, dayEnd]);

  const v = view ?? { z: fitZ, u: mid };
  const whole = v.z <= fitZ * 1.002;
  const z = Math.max(v.z, fitZ);
  const u = whole ? mid : v.u;
  const y = (t: number) => H / 2 + ((t - u) / HOUR) * z;

  // ---- Gliding (the zoom buttons, opening it): eased, like the Day tab's ----
  const anim = useRef(0);
  const coast = useRef<{ vel: number; t: number } | null>(null); // vel: ms of the day per ms
  const glideTo = (to: { z: number; u: number }) => {
    cancelAnimationFrame(anim.current);
    coast.current = null;
    const from = viewRef.current ?? to;
    // (From the whole day, glide from its real middle, so it doesn't jump first.)
    const fromU = from.z <= fitZ * 1.002 ? mid : from.u;
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 380);
      const e = 1 - (1 - k) ** 3;
      // (Zoom in proportion, so it feels even all the way.)
      setView({ z: from.z * (to.z / from.z) ** e, u: fromU + (to.u - fromU) * e });
      if (k < 1) anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(anim.current), []);

  // Opened: the pointer goes to now (today, zoomed in), where the day ends so far.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open && !wasOpen.current && live && viewRef.current && viewRef.current.z > fitZ * 1.002) glideTo({ z: viewRef.current.z, u: now });
    wasOpen.current = open;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when it opens
  }, [open]);

  // ---- Dragging (it coasts), pinching, tapping ----
  const touches = useRef(new Map<number, number>()); // finger → its y
  const drag = useRef<{ y: number; u: number; moved: boolean; lastY: number; lastT: number; vel: number } | null>(null);
  const pinch = useRef<{ dist: number; z: number } | null>(null);
  const [active, setActive] = useState(false); // (touching it, or coasting: the map lights up)
  const quiet = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const wake = () => {
    clearTimeout(quiet.current);
    setActive(true);
  };
  const sleep = () => {
    clearTimeout(quiet.current);
    quiet.current = setTimeout(() => setActive(false), 2500);
  };
  const pinchDist = () => {
    const ys = [...touches.current.values()];
    return Math.max(1, Math.abs(ys[0] - ys[1]));
  };

  const onPointerDown = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    touches.current.set(e.pointerId, e.clientY);
    cancelAnimationFrame(anim.current);
    coast.current = null;
    wake();
    if (touches.current.size === 2) {
      pinch.current = { dist: pinchDist(), z: viewRef.current?.z ?? fitZ };
      if (drag.current) drag.current.moved = true; // (not a tap)
    } else if (touches.current.size === 1) {
      drag.current = { y: e.clientY, u: viewRef.current?.u ?? mid, moved: false, lastY: e.clientY, lastT: performance.now(), vel: 0 };
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!touches.current.has(e.pointerId)) return;
    touches.current.set(e.pointerId, e.clientY);
    const cur = viewRef.current;
    if (!cur) return;
    if (pinch.current && touches.current.size >= 2) {
      // Pinch: the moment under the pointer stays under it.
      const nz = Math.min(MAX_ZOOM, Math.max(fitZ, (pinch.current.z * pinchDist()) / pinch.current.dist));
      setView({ z: nz, u: cur.z <= fitZ * 1.002 ? mid : cur.u });
      return;
    }
    const d = drag.current;
    if (!d) return;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.abs(dy) < 6) return;
    d.moved = true;
    if (cur.z <= fitZ * 1.002) return; // (the whole day: nothing to scroll)
    const t = performance.now();
    // (How fast, for the coast: ms of the day per ms, smoothed.)
    if (t > d.lastT) d.vel = 0.7 * d.vel + (0.3 * ((-(e.clientY - d.lastY) / cur.z) * HOUR)) / (t - d.lastT);
    d.lastY = e.clientY;
    d.lastT = t;
    setView({ z: cur.z, u: clampU(d.u - (dy / cur.z) * HOUR) });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    touches.current.delete(e.pointerId);
    if (touches.current.size >= 1) return; // (still a finger down)
    const d = drag.current;
    const pinched = !!pinch.current;
    drag.current = null;
    pinch.current = null;
    if (d && !d.moved && !pinched) {
      // A tap: open or close.
      onOpen(!open);
      tap();
      sleep();
      return;
    }
    // Let go while moving: it coasts, slowing down (like any list).
    const cur = viewRef.current;
    if (d && !pinched && cur && Math.abs(d.vel) * 16 > 0.5 * (HOUR / cur.z) && performance.now() - d.lastT < 80) {
      coast.current = { vel: d.vel, t: performance.now() };
      const step = (t: number) => {
        const c = coast.current;
        const now = viewRef.current;
        if (!c || !now) return;
        const dt = Math.min(40, t - c.t);
        c.t = t;
        const nu = clampU(now.u + c.vel * dt);
        setView({ z: now.z, u: nu });
        c.vel *= 0.14 ** (dt / 1000);
        // (Stopped: slower than a pixel a frame, or at an end.)
        if (Math.abs(c.vel * 16) * (now.z / HOUR) < 1 || nu === dayStart || nu === lastMoment) {
          coast.current = null;
          sleep();
          return;
        }
        anim.current = requestAnimationFrame(step);
      };
      anim.current = requestAnimationFrame(step);
      return;
    }
    sleep();
  };

  // The pointer's moment, to the map: while opened, or while you're scrolling it (and a moment after).
  const pointing = !whole && view !== null && (open || active) ? u : null;
  const pointed = pointing === null ? null : Math.round(pointing / 30_000) * 30_000; // (every 30 s: not every frame)
  const tell = useRef(onPoint);
  useEffect(() => {
    tell.current = onPoint;
  });
  useEffect(() => {
    tell.current?.(pointed);
  }, [pointed]);

  // ---- What's drawn ----
  const { placed, gaps } = layOut(blocks, dayStart, dayEnd, now);
  const byId = new Map(activities.map((a) => [a.id, a]));
  const inView = (a: number, b: number) => y(b) > -20 && y(a) < H + 20;
  // (Too short to look like a block at this zoom: left out until you zoom in.)
  const tallEnough = (a: number, b: number) => y(b) - y(a) - GAP >= 2 * RADIUS;
  const running = [...blocks].reverse().find((b) => !b.ended_at);
  const runningJob = running?.activity_id ? byId.get(running.activity_id) : undefined;
  const runColor = live && running ? (runningJob?.color ?? "#7f5539") : null;
  const lightTop = !!runColor && isLight(runColor);
  const every = z >= 40 ? 1 : z >= 20 ? 3 : 6; // (hour labels: fewer zoomed out)
  const hours: { t: number; label: string }[] = [];
  for (let t = dayStart; t <= dayEnd + 1; t += HOUR) {
    const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: tz }).format(t));
    if (hour % every !== 0 || !inView(t, t)) continue;
    hours.push({ t, label: `${hour % 12 || 12}${hour < 12 ? "a" : "p"}` });
  }

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const colored = open && !!runColor;
  const go = (d: string | null) => {
    const q = new URLSearchParams(window.location.search);
    if (!d || d === today) q.delete("day");
    else q.set("day", d);
    router.push(`?${q}`);
  };

  return (
    <div
      ref={root}
      role="button"
      tabIndex={0}
      aria-expanded={open}
      aria-label={open ? "Close the day" : "Open the day"}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onOpen(!open)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      className="absolute left-3 z-40 touch-none select-none"
      style={{ ...style, width: open ? "min(65vw, 22rem)" : BAR_CLOSED, transition: "width 320ms cubic-bezier(0.22,1,0.36,1)" }}
    >
      <div className="absolute inset-0 flex flex-col overflow-hidden rounded-[18px] bg-paper/95 shadow-[0_6px_24px_rgb(62_40_27/0.18)] ring-1 ring-line backdrop-blur">
        {/* What you're doing, and where you are. Opened: in the job's color. */}
        <div
          className={`shrink-0 transition-colors duration-300 ${open ? "px-2.5 pb-2.5 pt-3" : "px-1.5 pb-1.5 pt-2.5"}`}
          style={colored ? { background: runColor! } : undefined}
        >
          {open ? (
            <div className={`min-w-0 px-1 ${colored ? (lightTop ? "text-ink" : "text-white") : "text-ink"}`}>
              <p className={`text-[11px] ${colored ? "opacity-80" : "text-muted"}`}>{live ? (running ? "Doing now" : "Nothing running") : longDay(dayKey)}</p>
              {live && running && (
                <p className="flex items-baseline gap-2">
                  <span className="min-w-0 flex-1 truncate text-[15px] font-semibold leading-tight">{runningJob?.name ?? "Something"}</span>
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
          ) : (
            // Closed: just the color of what's running, pulsing, and how long.
            <div className="flex flex-col items-center gap-1">
              <span className="relative grid size-5 place-items-center">
                {runColor && <span className="absolute inline-flex size-5 animate-ping rounded-full opacity-30" style={{ background: runColor }} />}
                <span className="relative size-3 rounded-full ring-2 ring-paper" style={{ background: runColor ?? "var(--line)" }} />
              </span>
              <span className="num text-[10px] font-semibold leading-none text-ink">{live && running ? span(now - +new Date(running.started_at)) : "–"}</span>
            </div>
          )}
          {/* The two views (as the website's two zoom icons), and opened, other days. Opened, they
              line up with the bar's edge below (past the hour labels). */}
          <div className={`mt-2 flex items-center gap-1.5 ${open ? "pl-8" : "justify-center"}`} onPointerDown={stop} onPointerUp={stop}>
            <div className={`flex rounded-full p-0.5 ${colored ? "bg-black/15" : "bg-surface"} ${open ? "flex-row" : "flex-col"}`}>
              <ZoomButton label="Zoom in on now" on={!whole} onClick={() => glideTo(zoomedIn())}>
                {ZOOM_IN}
              </ZoomButton>
              <ZoomButton label="The whole day" on={whole} onClick={() => glideTo(wholeDay())}>
                {ZOOM_OUT}
              </ZoomButton>
            </div>
            {open && (
              <span className="grid size-9 place-items-center rounded-full bg-paper text-ink shadow-sm">
                <DatePicker compact className="" value={dayKey} max={today} label="Go to a day" onChange={(d) => d && d !== dayKey && go(d)} />
              </span>
            )}
            {open && !live && (
              <button type="button" onClick={() => go(null)} className="ml-auto rounded-full bg-surface px-3 py-1.5 text-[12px] font-semibold text-ink">
                Today
              </button>
            )}
          </div>
        </div>

        {/* The day, top to bottom. Opened: the hours down its left side. */}
        <div className={`flex min-h-0 flex-1 ${open ? "px-2.5 pb-2.5 pt-2" : "px-1.5 pb-1.5 pt-1.5"}`}>
          {open && (
            <div className="relative w-8 shrink-0 overflow-hidden">
              {hours.map((m) => (
                <span key={m.t} className="num absolute right-1.5 -translate-y-1/2 text-[10px] leading-none text-muted" style={{ top: Math.min(H + 1, Math.max(8, y(m.t) + 3)) }}>
                  {m.label}
                </span>
              ))}
            </div>
          )}
          {/* (Its corners follow the entries': their 6 px, plus the 3 px they sit in from its edge.) */}
          <div className="relative min-w-0 flex-1 overflow-hidden bg-paper ring-1 ring-line" style={{ borderRadius: RADIUS + 3 }}>
            {/* (Everything 3 px in from the edges, as on the website; y is from this box's top.) */}
            <div ref={frame} className="absolute inset-[3px]">
              {gaps
                .filter((g) => inView(g.start, g.end) && tallEnough(g.start, g.end))
                .map((g) => (
                  <div
                    key={g.start}
                    aria-hidden="true"
                    className="absolute inset-x-0 bg-[repeating-linear-gradient(135deg,var(--line)_0_6px,transparent_6px_12px)]"
                    style={{ top: y(g.start) + GAP / 2, height: y(g.end) - y(g.start) - GAP, borderRadius: RADIUS }}
                  />
                ))}
              {placed
                .filter((p) => inView(p.start, p.end) && tallEnough(p.start, p.end))
                .map((p) => {
                  const a = p.block.activity_id ? byId.get(p.block.activity_id) : undefined;
                  const h = y(p.end) - y(p.start) - GAP;
                  const inner = p.lane > 0; // (inside something else: narrower, on its right side, on top)
                  const color = a?.color ?? "#a98467";
                  return (
                    <div
                      key={p.block.id}
                      className={`absolute overflow-hidden ${inner ? "left-[45%] right-0 z-10 ring-2 ring-paper" : "inset-x-0"}`}
                      style={{ top: y(p.start) + GAP / 2, height: h, background: color, borderRadius: RADIUS }}
                    >
                      {open && !inner && h >= 18 && (
                        <span
                          className={`pointer-events-none block truncate px-2 text-[11px] font-semibold leading-tight ${h >= 34 ? "pt-1" : "pt-[3px]"} ${isLight(color) ? "text-ink" : "text-white"}`}
                        >
                          {a?.name ?? "Something"}
                          {h >= 34 && (
                            <span className="block text-[10px] font-normal opacity-85">
                              {clock(new Date(p.start), tz)}–{p.block.ended_at ? clock(new Date(p.end), tz) : "now"}
                            </span>
                          )}
                        </span>
                      )}
                    </div>
                  );
                })}
              {/* Now: a thin line across. */}
              {live && inView(now, now) && <div aria-hidden="true" className="absolute inset-x-[-3px] z-20 h-px bg-ink/50" style={{ top: y(now) }} />}
              {/* The pointer, in the middle (zoomed in). */}
              {!whole && view && <div aria-hidden="true" className="absolute inset-x-[-3px] z-30 h-0.5 -translate-y-1/2 bg-ink" style={{ top: H / 2 }} />}
            </div>
          </div>
        </div>
      </div>
      {/* The pointer's time, just right of the bar, over the map. */}
      {!whole && view && (
        <span aria-hidden="true" className="pointer-events-none absolute left-full z-50 ml-1 flex -translate-y-1/2 items-center gap-1" style={{ top: frameTop + H / 2 }}>
          <svg width="8" height="10" viewBox="0 0 8 10" aria-hidden="true">
            <path d="M0 5L8 0v10z" fill="var(--ink)" />
          </svg>
          <span className="num whitespace-nowrap rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-accent-ink shadow">{clock(new Date(u), tz)}</span>
        </span>
      )}
    </div>
  );
}

function ZoomButton({ label, on, onClick, children }: { label: string; on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={on}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
        tap();
      }}
      className={`grid size-8 place-items-center rounded-full transition-colors duration-200 ${on ? "bg-paper text-ink shadow-sm" : "text-ink/60"}`}
    >
      {children}
    </button>
  );
}

// A tap you can feel: the app turns this into a haptic (MapCard.swift).
function tap() {
  (window as unknown as { webkit?: { messageHandlers?: { mbm?: { postMessage: (m: string) => void } } } }).webkit?.messageHandlers?.mbm?.postMessage("tap");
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

const longDay = (dayKey: string) => new Date(`${dayKey}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });
