"use client";

import { useEffect, useId, type ReactNode } from "react";
import { sunTimes } from "@/mbm/sun";
import { useNow } from "./useNow";
import { rememberWhere } from "@/components/ui/theme";

// Home, laid out like the Day page: a framed scene filling the window (there, the map; here, the
// sky outside right now), with panels floating on it. The sky's colour for the hour (dawn, day,
// dusk, night), softened, spreads out from the middle of today's sun arc, at the bottom right: sunrise on
// the left, sunset on the right, the sun (or the moon, after dark) at this minute. A soft glow
// runs along the arc from sunrise to where the sun is now, over and over. Faint stars after dark.
// On the left, a column of panels (40% wide; the full width on a phone).
type Phase = { from: string; to: string; arc: string; glow: string; stars: number };
const PHASES: Record<"night" | "dawn" | "day" | "dusk", Phase> = {
  night: { from: "#46301f", to: "#2b1d15", arc: "#f6eee355", glow: "#f6eee3", stars: 0.75 },
  dawn: { from: "#f6dcc0", to: "#eab896", arc: "#3e281b40", glow: "#fff4dd", stars: 0.12 },
  day: { from: "#f4ead9", to: "#e9d8bb", arc: "#3e281b38", glow: "#fffaf0", stars: 0 },
  dusk: { from: "#e7c2ad", to: "#9b7690", arc: "#2d1d1440", glow: "#fbe6d4", stars: 0.3 },
};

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
  void tz;
  const moonCut = useId();

  // The arc (as on the old greeting card, larger). f: how far along the day's light we are.
  const W = 320;
  const R = 120;
  const base = R + 34; // (room above the arc for the sun's glow)
  const f = sun ? Math.min(1, Math.max(0, (now - sun.rise) / (sun.set - sun.rise))) : 0.5;
  const up = sun ? now >= sun.rise && now <= sun.set : true;
  const a = Math.PI * (1 - f);
  const cx = W / 2 + R * Math.cos(a);
  const cy = base - R * Math.sin(a);
  // The stretch of the arc the sun has covered today: sunrise to now (after sunset: all of it;
  // before sunrise: none).
  const covered = sun && now < sun.rise ? 0 : f;
  const run = covered > 0.01 ? `M ${W / 2 - R} ${base} A ${R} ${R} 0 0 1 ${cx.toFixed(1)} ${cy.toFixed(1)}` : null;

  return (
    <div className="relative flex min-h-[calc(100dvh-6rem)] flex-1 overflow-hidden rounded-card border-[1.5px] border-ink bg-paper">
      {/* Where the arc sits; the colour spreads from the middle of its foot (its centre). */}
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-1 right-4 aspect-[320/162] w-[min(60%,760px)] sm:right-10">
        <div
          className="absolute bottom-[5%] left-1/2 aspect-square w-[340%] -translate-x-1/2 translate-y-1/2 rounded-full"
          style={{
            // (Toned down: the hour's colours mixed well into the page's.)
            background: `radial-gradient(closest-side, color-mix(in srgb, ${p.to} 62%, var(--paper)) 0%, color-mix(in srgb, ${p.from} 45%, var(--paper)) 32%, color-mix(in srgb, ${p.from} 18%, var(--paper)) 60%, transparent 100%)`,
          }}
        />
      </div>
      {p.stars > 0 && <Stars opacity={p.stars} />}

      <svg aria-hidden="true" viewBox={`0 0 ${W} ${base + 8}`} className="pointer-events-none absolute -bottom-1 right-4 w-[min(60%,760px)] sm:right-10">
        {/* (The moon's bite, cut out, so it's the sky behind that shows, whatever its colour.) */}
        <defs>
          <mask id={moonCut}>
            <rect x="-20" y="-20" width="40" height="40" fill="#fff" />
            <circle cx="5" cy="-4" r="11" fill="#000" />
          </mask>
        </defs>
        <path d={`M ${W / 2 - R} ${base} A ${R} ${R} 0 0 1 ${W / 2 + R} ${base}`} fill="none" stroke={p.arc} strokeWidth="1.6" strokeDasharray="2 7" strokeLinecap="round" />
        {/* The glow running sunrise → now. */}
        {run && (
          <path
            d={run}
            pathLength={100}
            fill="none"
            stroke={p.glow}
            strokeWidth="3"
            strokeLinecap="round"
            className="home-arc-ping"
            style={{ filter: `drop-shadow(0 0 3px ${p.glow})` }}
          />
        )}
        <line x1="0" x2={W} y1={base} y2={base} stroke={p.arc} strokeWidth="1.6" />
        {up ? (
          <>
            <circle cx={cx} cy={cy} r="22" fill="#f2b950" opacity="0.25" />
            <circle cx={cx} cy={cy} r="11" fill="#f2b950" />
          </>
        ) : (
          // The moon, resting low on the horizon line's far side.
          <g transform={`translate(${now < (sun?.rise ?? 0) ? W / 2 - R + 30 : W / 2 + R - 30} ${base - 40})`}>
            <circle r="12" fill="#f6eee3" mask={`url(#${moonCut})`} />
          </g>
        )}
      </svg>

      {/* The column of panels, on the left. */}
      <div className="relative z-10 flex w-full flex-col gap-3 p-3 sm:p-4 lg:w-[40%]">{children}</div>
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

// Faint stars over the top of the sky (the same ones every time), twinkling slowly.
const STARS = (() => {
  let seed = 7;
  const r = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  return Array.from({ length: 46 }, () => ({ x: r() * 100, y: r() * 62, size: r() < 0.15 ? 2.5 : 1.5, delay: r() * 6 }));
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
