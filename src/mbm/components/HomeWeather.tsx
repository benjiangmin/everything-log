"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { CONDITIONS, skyFor, type Sky } from "@/mbm/weather";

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

// (Everything that crosses moves by transform, measured in pixels (--wx-w, --wx-h), so it glides
// instead of stepping a pixel at a time.)
export type Fly = { kind: Visitor; n: number }; // (the trial panel's "send one now")
export default function HomeWeather({ sky, dark, night = false, width, height, fly = null }: { sky: Sky; dark: boolean; night?: boolean; width: number; height: number; fly?: Fly | null }) {
  if (width < 160 || height < 90) return null;
  return <Scene sky={sky} dark={dark} night={night} width={width} height={height} fly={fly} />;
}

function Scene({ sky, dark, night, width, height, fly }: { sky: Sky; dark: boolean; night: boolean; width: number; height: number; fly: Fly | null }) {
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
      style={{ maskImage: FADE, WebkitMaskImage: FADE, maskComposite: "intersect", WebkitMaskComposite: "source-in", "--wx-w": `${width}px`, "--wx-h": `${height}px` } as CSSProperties}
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
          <svg key={`g${i}`} viewBox="0 0 120 20" className="wx-anim wx-gust absolute left-0 w-[120px]" style={{ top: `${g.top}%`, animationDuration: `${g.dur}s`, animationDelay: `${g.delay}s` }}>
            <path d="M2 12 C30 12 60 12 88 10 C100 9 106 3 100 1 C95 0 93 6 98 7" fill="none" stroke={dark ? "rgb(246 238 227 / 0.55)" : "rgb(62 40 27 / 0.35)"} strokeWidth="1.6" strokeLinecap="round" pathLength={100} strokeDasharray="100" />
          </svg>
        ))}
      <Visitors sky={sky} dark={dark} night={night} fly={fly} />
      {clouds.map((c, i) => (
        <div key={`c${i}`} className="wx-anim wx-drift absolute left-0" style={{ top: `${c.top}%`, animationDuration: `${c.dur}s`, animationDelay: `${c.delay}s` }}>
          <svg viewBox="0 0 150 56" className="w-[150px] origin-top-left" style={{ opacity: c.alpha, transform: `scale(${c.scale})` }}>
            <path d={CLOUD} fill={cloudFill} />
          </svg>
        </div>
      ))}
    </div>
  );
}


// Things crossing the sky: planes, birds, hot air balloons, often (one every 6 to 16 seconds, up
// to three at once). Only what makes sense for the weather: at night just planes (their light
// blinking); in rain or snow just planes; in fog nothing; birds only by day; balloons only on a
// calm, not-too-cloudy day. In a storm, a balloon that drifts in gets struck by lightning and falls.
export type Visitor = "plane" | "birds" | "balloon" | "struck";
const LAST: Record<Visitor, number> = { plane: 22, birds: 26, balloon: 48, struck: 20 }; // seconds across

function allowed(sky: Sky, night: boolean): Visitor[] {
  if (sky.fog) return [];
  if (sky.thunder) return night ? ["plane"] : ["struck", "plane"];
  if (sky.precip.length) return ["plane"];
  if (night) return ["plane"];
  if (sky.clouds >= 6 || sky.windy) return ["plane", "birds"]; // (no balloons in wind)
  return ["plane", "birds", "birds", "balloon"];
}

type Flying = { id: number; kind: Visitor; y: number; back: boolean };

function Visitors({ sky, dark, night, fly }: { sky: Sky; dark: boolean; night: boolean; fly: Fly | null }) {
  const key = allowed(sky, night).join();
  const [up, setUp] = useState<Flying[]>([]);
  const ids = useRef(0);
  const count = useRef(0); // (how many are up now)
  const send = useRef((kind: Visitor) => {
    const id = ++ids.current;
    const v = { id, kind, y: 8 + Math.random() * 42, back: kind === "birds" && Math.random() < 0.4 };
    count.current++;
    setUp((list) => [...list, v]);
    setTimeout(() => {
      count.current--;
      setUp((list) => list.filter((x) => x.id !== id));
    }, LAST[kind] * 1000 + 200);
  });
  // On their own, now and then (not when motion's turned off).
  useEffect(() => {
    if (!key || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const list = key.split(",") as Visitor[];
    let timer: ReturnType<typeof setTimeout>;
    const next = (wait: number) => {
      timer = setTimeout(() => {
        if (count.current < 3) send.current(list[Math.floor(Math.random() * list.length)]);
        next(6_000 + Math.random() * 10_000);
      }, wait);
    };
    next(1_500 + Math.random() * 2_500);
    return () => clearTimeout(timer);
  }, [key]);
  // Sent from the trial panel.
  useEffect(() => {
    if (fly) send.current(fly.kind);
  }, [fly]);
  const ink = dark ? "#f6eee3" : "#3e281b";
  return (
    <>
      {up.map((v) => {
        const style = { animationDuration: `${LAST[v.kind]}s` } as CSSProperties;
        if (v.kind === "plane")
          return (
            <div key={v.id} className="wx-fly absolute left-0" style={{ ...style, top: `${v.y}%`, opacity: 0.6 }}>
              <svg viewBox="0 0 60 26" className="w-14">
                {/* A plane from the side, nose to the right. */}
                <path d="M4 12h42c4 0 8 1.5 8 3s-4 3-8 3H8z" fill={ink} />
                <path d="M4 12 1 3h6l7 9z" fill={ink} />
                <path d="M22 15h12l-8 10h-6z" fill={ink} />
                {night && <circle cx="3" cy="4" r="1.6" fill="#ff6b5b" className="wx-blink" />}
              </svg>
            </div>
          );
        if (v.kind === "birds")
          return (
            <div key={v.id} className={`wx-fly absolute left-0 ${v.back ? "wx-fly-back" : ""}`} style={{ ...style, top: `${v.y}%`, opacity: 0.65 }}>
              <div className="relative h-10 w-20">
                {[
                  [0, 14],
                  [22, 2],
                  [40, 18],
                  [56, 8],
                ].map(([x, y], i) => (
                  <svg key={i} viewBox="0 0 24 10" className="wx-flap absolute w-7" style={{ left: x, top: y, animationDelay: `${i * 0.18}s` }}>
                    <path d="M1 8Q6.5 1 12 7Q17.5 1 23 8" fill="none" stroke={ink} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                ))}
              </div>
            </div>
          );
        if (v.kind === "balloon")
          return (
            <div key={v.id} className="wx-balloon absolute left-0 top-0" style={{ ...style, opacity: 0.9 }}>
              <div className="wx-bob">
                <Balloon />
              </div>
            </div>
          );
        // A storm: in it drifts, the bolt finds it, down it goes.
        return (
          <div key={v.id} className="absolute inset-0">
            <div className="wx-strike absolute inset-0" style={{ ...style, background: dark ? "rgb(255 248 225 / 0.14)" : "rgb(255 255 255 / 0.3)" }} />
            <div className="wx-struck absolute left-0 top-0" style={style}>
              <svg viewBox="0 0 20 100" preserveAspectRatio="none" className="wx-strike absolute bottom-[80%] left-1/2 w-5 -translate-x-1/2" style={{ ...style, height: "calc(var(--wx-h) * 0.4)" }}>
                <path d="M12 0 L4 46 H10 L3 100 L16 40 H10 L16 0 Z" fill="#fff3c4" stroke="#f2b950" strokeWidth="1.2" />
              </svg>
              <div className="relative">
                <Balloon />
                {/* (Scorched once it's hit.) */}
                <div className="wx-scorch absolute inset-x-0 top-0 h-[72%] rounded-full bg-[#2b1d15]" style={style} />
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
}

// A hot air balloon, simply: a round envelope with a stripe down it, ropes, a basket.
function Balloon() {
  return (
    <svg viewBox="0 0 40 56" className="w-12">
      <path d="M20 2C10 2 3 9.5 3 19c0 10 10 17 13 23h8c3-6 13-13 13-23C37 9.5 30 2 20 2z" fill="#d9825b" />
      <path d="M20 2c-4.5 0-7 8.5-7 17 0 10 3 17 4 23h6c1-6 4-13 4-23 0-8.5-2.5-17-7-17z" fill="#f2d0a4" />
      <path d="M16.5 42 17.5 47M23.5 42 22.5 47" stroke="#7a5236" strokeWidth="1.2" />
      <rect x="16.5" y="47" width="7" height="6.5" rx="1" fill="#a9744e" />
    </svg>
  );
}

// For now: a panel to try every kind of weather, by night or day, windy or not, and to send
// anything across the sky straight away (only for the site's owner: HomeStage).
export type Trial = { code: number; windy: boolean; night: boolean } | null;
export function WeatherTrial({ trial, onTrial, onFly }: { trial: Trial; onTrial: (t: Trial) => void; onFly: (k: Visitor) => void }) {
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
          <p className="font-semibold">Send one across</p>
          <div className="grid grid-cols-2 gap-1.5">
            {(
              [
                ["plane", "Plane"],
                ["birds", "Birds"],
                ["balloon", "Balloon"],
                ["struck", "Struck balloon"],
              ] as const
            ).map(([k, label]) => (
              <button key={k} type="button" onClick={() => onFly(k)} className="rounded-control bg-surface px-2 py-1.5 hover:bg-line/60">
                {label}
              </button>
            ))}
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

function mix(a: string, b: string, t: number) {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `rgb(${pa.map((v, i) => Math.round(v + (pb[i] - v) * t)).join(" ")})`;
}
