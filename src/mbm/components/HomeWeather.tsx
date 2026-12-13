"use client";

import type { CSSProperties } from "react";
import type { Sky } from "@/mbm/weather";

// The weather, drawn quietly into home's open sky (computer screens only): clouds drifting
// slowly across, rain, drizzle, sleet, hail or snow falling from them, fog drifting, and in a
// storm the odd lightning bolt. It fills the room it's given (HomeStage keeps it clear of the
// greeting, the cards and the arc), its edges fading out. Nothing moves for people who turn
// motion off. dark: the sky's dark here (night, dusk), so clouds are dimmer and rain lighter.

// The same scene every time (seeded): positions, sizes, timings.
function rand(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

const FADE = "linear-gradient(to bottom, transparent, #000 10%, #000 82%, transparent), linear-gradient(to right, transparent, #000 8%, #000 92%, transparent)";
const CLOUD = "M26 52h92a24 24 0 0 0 2-48 32 32 0 0 0-60-6 22 22 0 0 0-34 20 16 16 0 0 0 0 34z";

export default function HomeWeather({ sky, dark, width, height }: { sky: Sky; dark: boolean; width: number; height: number }) {
  if (width < 160 || height < 90) return null;
  const r = rand(11);
  const cloudFill = dark ? mix("#a8968a", "#5c4c42", sky.grey) : mix("#ffffff", "#9d958e", sky.grey);
  const clouds = Array.from({ length: sky.clouds }, (_, i) => ({
    top: 4 + r() * 30,
    scale: 0.55 + r() * 0.55,
    dur: 140 + r() * 90,
    delay: -((i / Math.max(sky.clouds, 1)) * 200 + r() * 30),
    alpha: (dark ? 0.45 : 0.7) + r() * 0.2,
  }));
  const fallFrom = sky.clouds ? 0.22 : 0; // (precipitation starts under the clouds)
  const drops = sky.precip.flatMap((p, k) => {
    const n = { drizzle: [14, 22, 32], rain: [18, 30, 46], sleet: [16, 26, 38], snow: [14, 24, 38], grains: [26, 36, 46], hail: [10, 16, 22] }[p.type][p.amount - 1];
    return Array.from({ length: n }, (_, i) => {
      const x = r() * 100;
      const y = fallFrom * 100 + r() * 10;
      const ice = p.type === "sleet" && i % 3 === 0; // (freezing rain: some of it ice)
      const kind = ice ? "ice" : p.type;
      const dur = { drizzle: 1.9, rain: 1.05, sleet: 1.2, ice: 1.3, snow: 10, grains: 4.5, hail: 0.85 }[kind] * (0.85 + r() * 0.3);
      return { key: `${k}-${i}`, kind, x, y, dur, delay: -r() * dur * 1.2, sway: (r() - 0.5) * 30 };
    });
  });
  const fall = height * (1 - fallFrom);
  const rain = dark ? "rgb(240 232 222 / 0.55)" : "rgb(92 104 122 / 0.45)";
  const flake = dark ? "rgb(250 246 240 / 0.85)" : "rgb(255 255 255 / 0.95)";
  // Two bolts, each its own rhythm (one every 17 s, one every 23 s), under the clouds.
  const bolts = sky.thunder
    ? [
        { x: 24, every: 17, delay: -4 },
        { x: 68, every: 23, delay: -15 },
      ]
    : [];
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
      // (Its edges fade out, top and bottom and both sides.)
      style={{ maskImage: FADE, WebkitMaskImage: FADE, maskComposite: "intersect", WebkitMaskComposite: "source-in" } as CSSProperties}
    >
      {sky.fog &&
        [0, 1, 2].map((i) => (
          <div
            key={`f${i}`}
            className="wx-anim wx-haze absolute left-[-30%] h-[28%] w-[160%] rounded-[50%]"
            style={{
              top: `${18 + i * 24}%`,
              background: `radial-gradient(closest-side, ${dark ? "rgb(220 210 200 / 0.28)" : "rgb(255 255 255 / 0.55)"}, transparent)`,
              animationDuration: `${70 + i * 25}s`,
              animationDelay: `${-i * 20}s`,
            }}
          />
        ))}
      {bolts.map((b) => (
        <div key={`l${b.x}`} className="wx-anim wx-flash absolute inset-0" style={{ animationDuration: `${b.every}s`, animationDelay: `${b.delay}s`, background: dark ? "rgb(255 248 225 / 0.1)" : "rgb(255 255 255 / 0.22)" }} />
      ))}
      {bolts.map((b) => (
        <svg
          key={`b${b.x}`}
          viewBox="0 0 40 90"
          className="wx-anim wx-bolt absolute w-7"
          style={{ left: `${b.x}%`, top: `${fallFrom * 100 - 4}%`, animationDuration: `${b.every}s`, animationDelay: `${b.delay}s` }}
        >
          <path d="M24 0 L10 40 H21 L8 90 L34 32 H22 L32 0 Z" fill="#fff3c4" stroke="#f2b950" strokeWidth="1.5" strokeLinejoin="round" />
        </svg>
      ))}
      {drops.map((d) => {
        const round = d.kind === "snow" || d.kind === "grains" || d.kind === "hail" || d.kind === "ice";
        const size = d.kind === "snow" ? 3 + (d.sway > 0 ? 1 : 0) : d.kind === "hail" ? 3 : 1.8;
        return (
          <span
            key={d.key}
            className={`wx-anim absolute rounded-full ${d.kind === "snow" ? "wx-snow" : "wx-fall"}`}
            style={
              {
                left: `${d.x}%`,
                top: `${d.y}%`,
                width: round ? size : d.kind === "drizzle" ? 1 : 1.2,
                height: round ? size : d.kind === "drizzle" ? 6 : 12,
                background: round ? flake : rain,
                animationDuration: `${d.dur}s`,
                animationDelay: `${d.delay}s`,
                "--wx-fall": `${fall}px`,
                "--wx-sway": `${d.sway}px`,
              } as CSSProperties
            }
          />
        );
      })}
      {clouds.map((c, i) => (
        <svg
          key={`c${i}`}
          viewBox="0 0 150 56"
          className="wx-anim wx-drift absolute w-[150px]"
          style={{ top: `${c.top}%`, opacity: c.alpha, transform: `scale(${c.scale})`, animationDuration: `${c.dur}s`, animationDelay: `${c.delay}s` }}
        >
          <path d={CLOUD} fill={cloudFill} />
        </svg>
      ))}
    </div>
  );
}

function mix(a: string, b: string, t: number) {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `rgb(${pa.map((v, i) => Math.round(v + (pb[i] - v) * t)).join(" ")})`;
}
