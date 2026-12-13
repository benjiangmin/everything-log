"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { clock } from "@/mbm/time";
import { sunTimes } from "@/mbm/sun";
import { useNow } from "./useNow";
import { rememberWhere } from "@/components/ui/theme";

// Home, laid out like the Day page: a framed scene filling the window (there, the map; here, the
// sky outside right now), with panels floating on it. The sky's colour for the hour (dawn, day,
// dusk, night), softened, spreads out from the middle of a dotted arc at the bottom right: the
// whole day, midnight on the left to midnight on the right, one dash per half hour. The dash for
// right now pings; the sun (or the moon, after dark) sits just inside it. Faint stars after dark.
// On the left, a column of panels (60% wide; the full width on a phone). On the right, the
// greeting, straight on the sky, its top and bottom lined up with the first card in the column
// (what's running, or Start something: marked data-home-top).
type Phase = { center: string; mid: string; arc: string; ping: string; stars: number };
const PHASES: Record<"night" | "dawn" | "day" | "dusk", Phase> = {
  // (The old greeting card's colours, softened: a warm brown at night, not near-black.)
  night: { center: "#4e3321", mid: "#8a6648", arc: "#f6eee366", ping: "#fff6e8", stars: 0.7 },
  dawn: { center: "#df9468", mid: "#ecbd98", arc: "#3e281b4d", ping: "#7a4a2a", stars: 0.12 },
  day: { center: "#d8b98a", mid: "#e8d2ad", arc: "#3e281b45", ping: "#7a5a3a", stars: 0 },
  dusk: { center: "#966a80", mid: "#cf9f8e", arc: "#2d1d144d", ping: "#fff1e6", stars: 0.3 },
};

const DASHES = 48; // (one per half hour)

export default function HomeStage({
  tz,
  lat,
  lng,
  renderedAt,
  greeting,
  notifications,
  children,
}: {
  tz: string;
  lat: number;
  lng: number;
  renderedAt: number;
  greeting?: ReactNode;
  notifications?: ReactNode;
  children: ReactNode;
}) {
  const now = useNow(renderedAt);
  // (Day / night set to follow the sun: it follows it here.)
  useEffect(() => rememberWhere(lat, lng), [lat, lng]);
  const sun = sunTimes(now, lat, lng);
  const H = 3600_000;
  const phase = !sun
    ? "day"
    : now < sun.rise - H || now > sun.set + H
      ? "night"
      : now < sun.rise + H
        ? "dawn"
        : now > sun.set - H
          ? "dusk"
          : "day";
  const p = PHASES[phase];
  const up = sun ? now >= sun.rise && now <= sun.set : true;
  const moonCut = useId();

  // How far through the day it is where you are (0 at midnight, 1 at the next).
  const parts = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "numeric", hourCycle: "h23", timeZone: tz }).formatToParts(now);
  const num = (t: string) => Number(parts.find((x) => x.type === t)?.value ?? 0);
  const f = Math.min(0.9999, (num("hour") * 60 + num("minute")) / 1440);
  const nowDash = Math.floor(f * DASHES);

  // The arc: midnight on the left, midnight on the right, the top at noon.
  const W = 320;
  const R = 120;
  const base = R + 20;
  const at = (t: number, r = R) => {
    const a = Math.PI * (1 - t);
    return { x: W / 2 + r * Math.cos(a), y: base - r * Math.sin(a) };
  };
  const body = at((nowDash + 0.5) / DASHES, R - 26); // (the sun or moon: just inside the dash for now)
  const ping = at((nowDash + 0.5) / DASHES);

  // Where the column's first card is, so the greeting can line up with it (wide screens only;
  // on a phone the greeting just sits over the column).
  const stage = useRef<HTMLDivElement>(null);
  const [beside, setBeside] = useState<{ top: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const wide = window.matchMedia("(min-width: 1024px)");
    const measure = () => {
      const top = el.querySelector<HTMLElement>("[data-home-top]");
      if (!wide.matches || !top) return setBeside(null);
      const a = el.getBoundingClientRect();
      const b = top.getBoundingClientRect();
      const next = { top: Math.round(b.top - a.top), height: Math.round(b.height) };
      setBeside((o) => (o && o.top === next.top && o.height === next.height ? o : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    // (The first card changes, starting or stopping something: measured again.)
    const mo = new MutationObserver(measure);
    mo.observe(el, { childList: true, subtree: true });
    wide.addEventListener("change", measure);
    return () => {
      ro.disconnect();
      mo.disconnect();
      wide.removeEventListener("change", measure);
    };
  }, []);

  return (
    <div ref={stage} className="relative flex min-h-[calc(100dvh-6rem)] flex-1 flex-col overflow-hidden rounded-card border-[1.5px] border-ink bg-paper lg:flex-row">
      {/* Where the arc sits; the colour spreads from the middle of its foot (its centre). */}
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-1 right-3 aspect-[320/148] w-[min(37%,560px)] sm:right-6">
        <div
          className="absolute bottom-[5%] left-1/2 aspect-square w-[420%] -translate-x-1/2 translate-y-1/2 rounded-full"
          style={{
            background: `radial-gradient(closest-side, ${p.center} 0%, color-mix(in srgb, ${p.center} 55%, ${p.mid}) 18%, ${p.mid} 38%, color-mix(in srgb, ${p.mid} 55%, var(--paper)) 64%, transparent 100%)`,
          }}
        />
      </div>
      {p.stars > 0 && <Stars opacity={p.stars} />}

      <svg aria-hidden="true" viewBox={`0 0 ${W} ${base + 8}`} className="pointer-events-none absolute -bottom-1 right-3 w-[min(37%,560px)] overflow-visible sm:right-6">
        {/* (The moon's bite, cut out, so it's the sky behind that shows, whatever its colour.) */}
        <defs>
          <mask id={moonCut}>
            <rect x="-20" y="-20" width="40" height="40" fill="#fff" />
            <circle cx="5" cy="-4" r="11" fill="#000" />
          </mask>
        </defs>
        {/* One dash per half hour, midnight to midnight. */}
        {Array.from({ length: DASHES }, (_, i) => {
          const a = at((i + 0.25) / DASHES);
          const b = at((i + 0.75) / DASHES);
          const here = i === nowDash;
          return (
            <line
              key={i}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke={here ? p.ping : p.arc}
              strokeWidth={here ? 3.2 : 2}
              strokeLinecap="round"
              className={here ? "home-dash-now" : undefined}
            />
          );
        })}
        {/* The dash for right now, pinging. */}
        <circle cx={ping.x} cy={ping.y} r="5" fill="none" stroke={p.ping} strokeWidth="1.5" className="home-ping" style={{ transformOrigin: `${ping.x}px ${ping.y}px` }} />
        <line x1="0" x2={W} y1={base} y2={base} stroke={p.arc} strokeWidth="1.6" />
        {up ? (
          <>
            <circle cx={body.x} cy={body.y} r="16" fill="#f2b950" opacity="0.25" />
            <circle cx={body.x} cy={body.y} r="8" fill="#f2b950" />
          </>
        ) : (
          <g transform={`translate(${body.x} ${body.y}) scale(0.75)`}>
            <circle r="12" fill="#f6eee3" mask={`url(#${moonCut})`} />
          </g>
        )}
      </svg>

      {/* The greeting: to the right of the column, lined up with its first card, and any
          notifications under it. (Where the card first is, before it's measured: 2rem down (the
          column's and the panel's room) and 12.5rem tall (the card's least), so nothing jumps.) */}
      <div
        className="relative z-10 flex flex-col gap-3 px-3 pt-3 sm:px-4 sm:pt-4 lg:absolute lg:left-[60%] lg:right-0 lg:top-8 lg:px-0 lg:pl-1 lg:pr-4 lg:pt-0"
        style={beside ? { top: beside.top } : undefined}
      >
        {greeting && (
          <div className="lg:h-[12.5rem]" style={beside ? { height: beside.height } : undefined}>
            {greeting}
          </div>
        )}
        {/* (On the page's own background, not the sky's colour.) */}
        <div className="flex flex-col gap-3 empty:hidden [&>*]:!mt-0 [&>*]:rounded-card [&>*]:bg-paper">{notifications}</div>
      </div>
      {/* The column of panels, on the left. */}
      <div className="relative z-10 flex w-full flex-col gap-3 p-3 sm:p-4 lg:w-[60%]">{children}</div>
    </div>
  );
}

// A panel floating on the scene, solid (the Day page's bubble, not see-through). The same room
// on every side, and its corners rounded to match the cards inside (theirs, 28 px, plus that room).
export function HomePanel({ label, className = "", children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <section aria-label={label} className={`rounded-[44px] bg-paper p-4 shadow-xl shadow-ink/15 ring-1 ring-ink/10 ${className}`}>
      {children}
    </section>
  );
}

// Faint stars over the sky beside the panels (the same ones every time), twinkling slowly.
const STARS = (() => {
  let seed = 7;
  const r = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  return Array.from({ length: 46 }, () => ({ x: 40 + r() * 60, y: r() * 62, size: r() < 0.15 ? 2.5 : 1.5, delay: r() * 6 }));
})();
function Stars({ opacity }: { opacity: number }) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ opacity }}>
      {STARS.map((st, i) => (
        <span
          key={i}
          className="home-twinkle absolute rounded-full bg-[#f6eee3]"
          style={{ left: `${st.x}%`, top: `${st.y}%`, width: st.size, height: st.size, animationDelay: `${st.delay}s` }}
        />
      ))}
    </div>
  );
}

// The greeting, straight on the sky (no panel): the date, hello, and the sun's next rise or set.
// Outlined, its corners like the cards'. Fills the height it's given (see HomeStage).
export function HomeGreeting({ name, tz, lat, lng, renderedAt, dateLabel }: { name: string | null; tz: string; lat: number; lng: number; renderedAt: number; dateLabel: string }) {
  const now = useNow(renderedAt);
  const sun = sunTimes(now, lat, lng);
  const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: tz }).format(now));
  const greeting = hour < 5 ? "Up late" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : hour < 22 ? "Good evening" : "Good night";
  const up = sun ? now >= sun.rise && now <= sun.set : true;
  return (
    <section aria-label="Greeting" className="flex h-full flex-col justify-center rounded-[28px] border-[1.5px] border-ink px-6 py-5">
      <p className="text-sm font-semibold text-muted">{dateLabel}</p>
      <h1 className="mt-1 font-display text-3xl font-semibold leading-[1.05] tracking-tight xl:text-4xl">
        {greeting}
        {name ? `, ${name}` : ""}
      </h1>
      {sun && (
        <p className="mt-2 text-sm text-muted">
          {up
            ? `Sun's up until ${clock(new Date(sun.set), tz)}`
            : now < sun.rise
              ? `Sunrise at ${clock(new Date(sun.rise), tz)}`
              : `The sun set at ${clock(new Date(sun.set), tz)}`}
        </p>
      )}
    </section>
  );
}
