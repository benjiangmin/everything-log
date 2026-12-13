"use client";

import { useEffect, useState, type CSSProperties } from "react";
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

export default function HomeWeather({ sky, dark, night = false, width, height }: { sky: Sky; dark: boolean; night?: boolean; width: number; height: number }) {
  if (width < 160 || height < 90) return null;
  return <Scene sky={sky} dark={dark} night={night} height={height} />;
}

function Scene({ sky, dark, night, height }: { sky: Sky; dark: boolean; night: boolean; height: number }) {
  const r = rand(11);
  const cloudFill = dark ? mix("#a8968a", "#5c4c42", sky.grey) : mix("#ffffff", "#9d958e", sky.grey);
  const clouds = Array.from({ length: sky.clouds }, (_, i) => ({
    top: 4 + r() * 30,
    scale: 0.55 + r() * 0.55,
    dur: (140 + r() * 90) * (sky.windy ? 0.4 : 1), // (hurrying in the wind)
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
            className={`wx-anim absolute rounded-full ${d.kind === "snow" ? "wx-snow" : sky.windy ? "wx-fall-wind" : "wx-fall"}`}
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
      {/* Wind: now and then a gust streaks across, a line that curls at its end. */}
      {sky.windy &&
        [
          { top: 22, dur: 7, delay: -1 },
          { top: 48, dur: 9, delay: -5 },
          { top: 70, dur: 8, delay: -3 },
        ].map((g, i) => (
          <svg key={`g${i}`} viewBox="0 0 120 20" className="wx-anim wx-gust absolute w-[120px]" style={{ top: `${g.top}%`, animationDuration: `${g.dur}s`, animationDelay: `${g.delay}s` }}>
            <path d="M2 12 C30 12 60 12 88 10 C100 9 106 3 100 1 C95 0 93 6 98 7" fill="none" stroke={dark ? "rgb(246 238 227 / 0.55)" : "rgb(62 40 27 / 0.35)"} strokeWidth="1.6" strokeLinecap="round" pathLength={100} strokeDasharray="100" />
          </svg>
        ))}
      <Visitors sky={sky} dark={dark} night={night} height={height} />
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

// Now and then something crosses the sky: a plane, a few birds, a hot air balloon. Only what
// makes sense for the weather: at night just a plane (its light blinking); in rain or snow just a
// plane; in fog nothing; birds only by day; a balloon only on a calm day. In a storm, a balloon
// that drifts in gets struck by lightning and falls. The first comes after a few seconds, then
// one every minute or so.
type Visitor = "plane" | "birds" | "balloon" | "struck";
const LAST: Record<Visitor, number> = { plane: 30, birds: 36, balloon: 62, struck: 24 }; // seconds across

function allowed(sky: Sky, night: boolean): Visitor[] {
  if (sky.fog) return [];
  if (sky.thunder) return night ? [] : ["struck"];
  if (sky.precip.length) return ["plane"];
  if (night) return ["plane"];
  if (sky.clouds >= 6 || sky.windy) return ["plane", "birds"]; // (no balloons in wind)
  return ["plane", "birds", "balloon"];
}

function Visitors({ sky, dark, night, height }: { sky: Sky; dark: boolean; night: boolean; height: number }) {
  const kinds = allowed(sky, night);
  const key = kinds.join();
  const [now, setNow] = useState<{ id: number; kind: Visitor; y: number; flip: boolean } | null>(null);
  useEffect(() => {
    if (!key || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const list = key.split(",") as Visitor[];
    let id = 0;
    let timer: ReturnType<typeof setTimeout>;
    const next = (wait: number) => {
      timer = setTimeout(() => {
        const kind = list[Math.floor(Math.random() * list.length)];
        setNow({ id: ++id, kind, y: 10 + Math.random() * 40, flip: kind === "birds" && Math.random() < 0.5 });
        // (Gone once across, then a while before the next.)
        timer = setTimeout(() => {
          setNow(null);
          next(30_000 + Math.random() * 45_000);
        }, LAST[kind] * 1000);
      }, wait);
    };
    next(6_000 + Math.random() * 6_000);
    return () => clearTimeout(timer);
  }, [key]);
  if (!now) return null;
  const ink = dark ? "#f6eee3" : "#3e281b";
  const base = { animationDuration: `${LAST[now.kind]}s` } as CSSProperties;
  if (now.kind === "plane")
    return (
      <svg key={now.id} viewBox="0 0 40 16" className="wx-fly absolute w-9" style={{ ...base, top: `${now.y}%`, opacity: 0.55 }}>
        {/* (Drawn nose-left, so turned round: it flies left to right.) */}
        <g transform="translate(40 0) scale(-1 1)">
          <path d="M2 9.5h24l9-4.5h3l-5 5.5 5 4h-3l-6-2.5H2.5a1.6 1.6 0 0 1 0-2.5z" fill={ink} />
          <path d="M14 9.5l7-7h3l-4 7zM15 12l5 3.5h2.5l-2.5-3.5z" fill={ink} />
          {night && <circle cx="33" cy="9" r="1.3" fill="#ff6b5b" className="wx-blink" />}
        </g>
      </svg>
    );
  if (now.kind === "birds")
    return (
      <div key={now.id} className={`wx-fly absolute ${now.flip ? "wx-fly-back" : ""}`} style={{ ...base, top: `${now.y}%`, opacity: 0.6 }}>
        {/* (Flying the other way: turned round.) */}
        <div className="relative" style={{ transform: now.flip ? "scaleX(-1)" : undefined }}>
        {[
          [0, 6],
          [14, 0],
          [26, 8],
        ].map(([x, y], i) => (
          <svg key={i} viewBox="0 0 20 8" className="wx-flap absolute w-4" style={{ left: x, top: y, animationDelay: `${i * 0.15}s` }}>
            <path d="M1 6q4.5-5 9 0q4.5-5 9 0" fill="none" stroke={ink} strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        ))}
        </div>
      </div>
    );
  const balloon = (
    <svg viewBox="0 0 30 44" className="w-8">
      <path d="M15 1C7 1 2 7 2 14c0 8 8 14 10 19h6c2-5 10-11 10-19C28 7 23 1 15 1z" fill="#d9825b" />
      <path d="M15 1c-3.5 0-6 6-6 13 0 8 3 14 3 19h6c0-5 3-11 3-19 0-7-2.5-13-6-13z" fill="#f2d0a4" />
      <path d="M15 1c-1.2 0-2 6-2 13 0 8 .6 14 .6 19h2.8c0-5 .6-11 .6-19 0-7-.8-13-2-13z" fill="#d9825b" />
      <path d="M12 33l1 4h4l1-4M13 37h4v5h-4z" fill="none" stroke="#7a5236" strokeWidth="1" />
      <rect x="12.5" y="37.5" width="5" height="4.5" rx="0.6" fill="#a9744e" />
    </svg>
  );
  if (now.kind === "balloon")
    return (
      <div key={now.id} className="wx-balloon absolute" style={{ ...base, opacity: 0.85 }}>
        <div className="wx-bob">{balloon}</div>
      </div>
    );
  // A storm: in it drifts, the bolt finds it, down it goes.
  return (
    <>
      <div key={`f${now.id}`} className="wx-strike absolute inset-0" style={{ ...base, background: dark ? "rgb(255 248 225 / 0.14)" : "rgb(255 255 255 / 0.3)" }} />
      <div key={now.id} className="wx-struck absolute" style={{ ...base, opacity: 0.9 }}>
        <svg viewBox="0 0 20 100" preserveAspectRatio="none" className="wx-strike absolute bottom-[85%] left-1/2 w-4 -translate-x-1/2" style={{ ...base, height: height * 0.42 }}>
          <path d="M12 0 L4 46 H10 L3 100 L16 40 H10 L16 0 Z" fill="#fff3c4" stroke="#f2b950" strokeWidth="1.2" />
        </svg>
        <div className="relative">
          {balloon}
          {/* (Scorched once it's hit.) */}
          <div className="wx-scorch absolute inset-x-0 top-0 h-[75%] rounded-t-full bg-[#2b1d15]" style={base} />
        </div>
      </div>
    </>
  );
}
