"use client";

import { useEffect, useId, type ReactNode } from "react";
import { sunTimes } from "@/mbm/sun";
import { useNow } from "./useNow";
import { rememberWhere } from "@/components/ui/theme";

// Home, laid out like the Day page: a framed scene filling the window (there, the map; here, the
// sky outside right now), with panels floating on it. The sky's colour for the hour (dawn, day,
// dusk, night), softened, spreads out from the middle of a dotted arc at the bottom right: the
// whole day, midnight on the left to midnight on the right, one dash per half hour. The dash for
// right now pings; the sun (or the moon, after dark) sits just inside it. Faint stars after dark.
// On the left, a column of panels (60% wide; the full width on a phone).
type Phase = { center: string; mid: string; arc: string; ping: string; stars: number };
const PHASES: Record<"night" | "dawn" | "day" | "dusk", Phase> = {
  // (The old greeting card's colours, softened: a warm brown at night, not near-black.)
  night: { center: "#6a4a33", mid: "#a4876d", arc: "#f6eee366", ping: "#fff6e8", stars: 0.7 },
  dawn: { center: "#e8b08b", mid: "#f2d3b8", arc: "#3e281b4d", ping: "#7a4a2a", stars: 0.12 },
  day: { center: "#e2cca8", mid: "#eee0c8", arc: "#3e281b45", ping: "#7a5a3a", stars: 0 },
  dusk: { center: "#ae8698", mid: "#ddb9a8", arc: "#2d1d144d", ping: "#fff1e6", stars: 0.3 },
};

const DASHES = 48; // (one per half hour)

export default function HomeStage({ tz, lat, lng, renderedAt, children }: { tz: string; lat: number; lng: number; renderedAt: number; children: ReactNode }) {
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

  return (
    <div className="relative flex min-h-[calc(100dvh-6rem)] flex-1 overflow-hidden rounded-card border-[1.5px] border-ink bg-paper">
      {/* Where the arc sits; the colour spreads from the middle of its foot (its centre). */}
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-1 right-3 aspect-[320/148] w-[min(37%,560px)] sm:right-6">
        <div
          className="absolute bottom-[5%] left-1/2 aspect-square w-[420%] -translate-x-1/2 translate-y-1/2 rounded-full"
          style={{
            background: `radial-gradient(closest-side, ${p.center} 0%, color-mix(in srgb, ${p.center} 55%, ${p.mid}) 18%, ${p.mid} 36%, color-mix(in srgb, ${p.mid} 40%, var(--paper)) 62%, transparent 100%)`,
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

      {/* The column of panels, on the left. */}
      <div className="relative z-10 flex w-full flex-col gap-3 p-3 sm:p-4 lg:w-[60%]">{children}</div>
    </div>
  );
}

// A panel floating on the scene: the Day page's bubble, a little more see-through.
export function HomePanel({ label, className = "", children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <section aria-label={label} className={`rounded-card bg-paper/70 px-5 py-4 shadow-xl shadow-ink/15 ring-1 ring-ink/10 backdrop-blur-md ${className}`}>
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
