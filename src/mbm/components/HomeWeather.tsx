"use client";

import { useState, type CSSProperties } from "react";
import { CONDITIONS, skyFor, type Sky } from "@/mbm/weather";

// The weather, drawn quietly into home's open sky (computer screens only): white clouds drifting
// slowly across, rain, drizzle, sleet, hail or snow falling from under them, fog drifting, wind
// gusts, and in a storm the odd lightning bolt. It fills the room it's given (HomeStage keeps it
// clear of the greeting, the cards and the arc); things fade in and out at its edges rather than
// being cut off. Everything moves by transform, in pixels of that room (--wx-w, --wx-h), so it
// glides. Nothing moves for people who turn motion off.
// dark: the sky's dark here (night, dusk): clouds and snow need no outline, rain is light.

// The same scene every time (seeded): positions, sizes, timings.
function rand(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

const FADE = "linear-gradient(to bottom, transparent, #000 8%, #000 88%, transparent), linear-gradient(to right, transparent, #000 10%, #000 90%, transparent)";
// A cloud: a flat bottom, three soft bumps (the middle one tallest). Its box has room all round,
// so nothing of it is ever clipped.
const CLOUD = "M44 78h112a22 22 0 0 0 4-43.6 34 34 0 0 0-64.6-9.8A26 26 0 0 0 50 42.4 18 18 0 0 0 44 78z";
const CLOUD_W = 200;
const CLOUD_H = 90;

export default function HomeWeather({ sky, dark, width, height }: { sky: Sky; dark: boolean; width: number; height: number }) {
  if (width < 200 || height < 110) return null;
  return <Scene sky={sky} dark={dark} width={width} height={height} />;
}

function Scene({ sky, dark, width, height }: { sky: Sky; dark: boolean; width: number; height: number }) {
  const r = rand(11);
  const line = dark ? "transparent" : "rgb(62 40 27 / 0.22)"; // (white on a light sky: a soft outline)
  // Clouds: spread out across the sky to start with, each crossing in four to six minutes.
  const n = sky.clouds;
  const clouds = Array.from({ length: n }, (_, i) => {
    const dur = (240 + r() * 120) * (sky.windy ? 0.45 : 1);
    return {
      top: 5 + ((i * 41) % 34) + r() * 4, // (percent; never so high their tops are cut)
      size: (n >= 6 ? 0.8 : 0.62) + r() * 0.38, // (of 200 px; bigger when it's overcast)
      dur,
      delay: -((i + r() * 0.5) / Math.max(n, 1)) * dur,
    };
  });
  // What falls: from under the clouds (or the top, with none) to the bottom.
  const from = n ? 0.32 : 0.05;
  const drops = sky.precip.flatMap((p, k) => {
    const count = { drizzle: [14, 22, 30], rain: [16, 26, 38], sleet: [14, 22, 30], snow: [14, 24, 36], grains: [18, 26, 34], hail: [10, 14, 18] }[p.type][p.amount - 1];
    return Array.from({ length: count }, (_, i) => {
      const kind = p.type === "sleet" && i % 3 === 0 ? "ice" : p.type; // (freezing rain: some of it ice)
      const dur = { drizzle: 2.6, rain: 1.5, sleet: 1.7, ice: 1.9, snow: 14, grains: 6, hail: 1.2 }[kind] * (0.85 + r() * 0.3);
      return { key: `${k}-${i}`, kind, x: 4 + r() * 92, dur, delay: -r() * dur, sway: (r() - 0.5) * 36 };
    });
  });
  const fall = height * (1 - from) - 8;
  const streak = dark ? "rgb(240 232 222 / 0.6)" : "rgb(84 104 134 / 0.6)";
  const bolts = sky.thunder
    ? [
        { x: 0.28, every: 17, delay: -6 },
        { x: 0.66, every: 23, delay: -15 },
      ]
    : [];
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
      style={{ maskImage: FADE, WebkitMaskImage: FADE, maskComposite: "intersect", WebkitMaskComposite: "source-in", "--wx-w": `${width}px`, "--wx-h": `${height}px` } as CSSProperties}
    >
      {sky.fog &&
        [0, 1, 2].map((i) => (
          <div
            key={`f${i}`}
            className="wx-anim wx-haze absolute left-[-25%] h-[30%] w-[150%] rounded-[50%]"
            style={{
              top: `${14 + i * 26}%`,
              background: `radial-gradient(closest-side, ${dark ? "rgb(235 228 220 / 0.3)" : "rgb(255 255 255 / 0.7)"}, transparent)`,
              animationDuration: `${50 + i * 14}s`,
              animationDelay: `${-i * 17}s`,
            }}
          />
        ))}
      {/* A storm: now and then the sky lights up and a bolt comes down from the clouds. */}
      {bolts.map((b) => (
        <div key={`l${b.x}`} className="wx-anim wx-flash absolute inset-0" style={{ animationDuration: `${b.every}s`, animationDelay: `${b.delay}s`, background: dark ? "rgb(255 248 225 / 0.12)" : "rgb(255 255 255 / 0.35)" }} />
      ))}
      {bolts.map((b) => (
        <svg
          key={`b${b.x}`}
          viewBox="0 0 24 60"
          className="wx-anim wx-bolt absolute w-7"
          style={{ left: b.x * width, top: height * 0.24, height: height * 0.36, animationDuration: `${b.every}s`, animationDelay: `${b.delay}s` }}
          preserveAspectRatio="none"
        >
          <path d="M14 0 6 27h7L5 60l14-36h-7l6-24z" fill="#fff6d6" />
        </svg>
      ))}
      {drops.map((d) => {
        const dot = d.kind === "snow" || d.kind === "grains" || d.kind === "hail" || d.kind === "ice";
        const size = d.kind === "snow" ? 7 : d.kind === "hail" ? 5 : 4;
        return (
          <span
            key={d.key}
            className={`wx-anim absolute top-0 rounded-full ${d.kind === "snow" ? "wx-snow" : dot ? "wx-fall" : sky.windy ? "wx-fall-wind" : "wx-fall"}`}
            style={
              {
                left: `${d.x}%`,
                width: dot ? size : d.kind === "drizzle" ? 1.2 : 1.5,
                height: dot ? size : d.kind === "drizzle" ? 9 : 18,
                background: dot ? "#fff" : streak,
                boxShadow: dot && !dark ? "0 0 0 1px rgb(62 40 27 / 0.28)" : undefined,
                animationDuration: `${d.dur}s`,
                animationDelay: `${d.delay}s`,
                "--wx-from": `${height * from}px`,
                "--wx-fall": `${fall}px`,
                "--wx-sway": `${d.sway}px`,
              } as CSSProperties
            }
          />
        );
      })}
      {/* Wind: now and then a gust streaks across, a line that curls at its end. */}
      {sky.windy &&
        [
          { top: 0.3, dur: 9, delay: -2 },
          { top: 0.55, dur: 11, delay: -7 },
          { top: 0.78, dur: 10, delay: -4 },
        ].map((g, i) => (
          <svg key={`g${i}`} viewBox="0 0 120 20" className="wx-anim wx-gust absolute left-0 w-[130px]" style={{ top: g.top * height, animationDuration: `${g.dur}s`, animationDelay: `${g.delay}s` }}>
            <path d="M2 12C30 12 60 12 88 10c12-1 18-7 12-9-5-1-7 5-2 6" fill="none" stroke={dark ? "rgb(246 238 227 / 0.6)" : "rgb(62 40 27 / 0.3)"} strokeWidth="1.8" strokeLinecap="round" pathLength={100} strokeDasharray="100" />
          </svg>
        ))}
      {clouds.map((c, i) => (
        <div key={`c${i}`} className="wx-anim wx-drift absolute left-0" style={{ top: `${c.top}%`, animationDuration: `${c.dur}s`, animationDelay: `${c.delay}s` }}>
          <svg viewBox={`0 0 ${CLOUD_W} ${CLOUD_H}`} width={CLOUD_W * c.size} height={CLOUD_H * c.size} className="block overflow-visible">
            <path d={CLOUD} fill="#fff" fillOpacity={dark ? 0.82 : 0.96} stroke={line} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
          </svg>
        </div>
      ))}
    </div>
  );
}

// For now: a panel to try every kind of weather, by night or day, windy or not (only for the
// site's owner: HomeStage).
export type Trial = { code: number; windy: boolean; night: boolean } | null;
export function WeatherTrial({ trial, onTrial }: { trial: Trial; onTrial: (t: Trial) => void }) {
  const [open, setOpen] = useState(false);
  const t = trial ?? { code: 0, windy: false, night: false };
  return (
    <div className="absolute bottom-3 left-[calc(60%+1rem)] z-30 hidden text-xs lg:block">
      {open && (
        <div className="mb-2 flex w-64 flex-col gap-2 rounded-card bg-paper p-3 text-ink shadow-xl ring-1 ring-ink/10">
          <label className="flex flex-col gap-1 font-semibold">
            Weather
            <select
              value={trial ? t.code : "real"}
              onChange={(e) => onTrial(e.target.value === "real" ? null : { ...t, code: Number(e.target.value) })}
              className="rounded-control border border-line bg-surface px-2 py-1.5 font-normal"
            >
              <option value="real">The real weather</option>
              {CONDITIONS.map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <div className="flex gap-4">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={t.windy} disabled={!trial} onChange={(e) => onTrial({ ...t, windy: e.target.checked })} />
              Windy
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={t.night} disabled={!trial} onChange={(e) => onTrial({ ...t, night: e.target.checked })} />
              Night
            </label>
          </div>
        </div>
      )}
      <button type="button" onClick={() => setOpen((o) => !o)} className="rounded-full bg-paper/90 px-3 py-1.5 font-semibold text-ink shadow ring-1 ring-ink/10 hover:bg-paper">
        {open ? "Close" : "Try weather"}
      </button>
    </div>
  );
}

export const trialSky = (t: NonNullable<Trial>) => skyFor(t.code, t.windy);
