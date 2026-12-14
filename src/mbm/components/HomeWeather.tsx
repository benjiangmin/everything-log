"use client";

import { useState, type CSSProperties } from "react";
import { CONDITIONS, skyFor, type Sky } from "@/mbm/weather";

// The weather, drawn quietly into home's open sky (computer screens only): white clouds drifting
// slowly across, rain, drizzle, sleet, hail or snow falling from under them, fog drifting, wind
// gusts, and in a storm the odd lightning bolt. It fills the room it's given (HomeStage keeps it
// clear of the greeting and the arc, and runs from behind the panels to the frame's edge, so
// clouds come straight in and out). Everything moves by transform, in pixels of that room
// (--wx-w, --wx-h), so it glides. Nothing moves for people who turn motion off.
// dark: the sky's dark here (night, dusk): clouds and snow need no outline, rain is light.

// The same scene every time (seeded): positions, sizes, timings.
function rand(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

// A cloud's box (each is drawn in it, its flat bottom at y = 78; see cloudShape). Room all round,
// so nothing of it is ever clipped.
const CLOUD_W = 200;
const CLOUD_H = 90;

export default function HomeWeather({ sky, dark, width, height }: { sky: Sky; dark: boolean; width: number; height: number }) {
  if (width < 200 || height < 110) return null;
  return <Scene sky={sky} dark={dark} width={width} height={height} />;
}

function Scene({ sky, dark, width, height }: { sky: Sky; dark: boolean; width: number; height: number }) {
  const r = rand(11);
  const line = dark ? "transparent" : "rgb(62 40 27 / 0.22)"; // (white on a light sky: a soft outline)
  // Clouds: solid (nothing shows through them), all sizes, anywhere from the top of the sky down
  // to just above the arc, spread out across it to start with, each crossing in four to six minutes.
  const n = sky.clouds;
  // (Which height each one takes, shuffled, so they don't line up corner to corner.)
  const lanes = Array.from({ length: n }, (_, i) => ({ i, k: r() }))
    .sort((x, y) => x.k - y.k)
    .map((x) => x.i);
  // Sized to the sky there is: on a short screen, smaller clouds (and shorter bolts).
  const scale = Math.min(1, Math.max(0.45, height / 440));
  const clouds = Array.from({ length: n }, (_, i) => {
    const dur = (240 + r() * 120) * (sky.windy ? 0.45 : 1);
    const size = ((n >= 6 ? 0.6 : 0.4) + r() * 0.85) * scale; // (of 200 px: 80 px to 290 px wide on a tall screen)
    const lane = (lanes[i] + r() * 0.8) / n; // (spread down the sky, a little jumbled)
    const top = lane * Math.max(height - CLOUD_H * size, 0);
    const shape = cloudShape(r);
    // In a storm, now and then a bolt from one end of it (its own rhythm, 11 to 21 s), as long as
    // there's sky under it for one: it reaches no lower than the bottom of the room.
    const room = height - (top + CLOUD_H * size * 0.8) - 6;
    const long = Math.min(120 * scale, room);
    const strikes = sky.thunder && long >= 36;
    const bolt = strikes ? { every: 11 + r() * 10, delay: -r() * 20, right: r() < 0.5, path: lightning(r), long } : null;
    return { top, size, dur, delay: -((i + r() * 0.5) / n) * dur, shape, bolt };
  });
  // What falls: from the top of the sky to the bottom (behind the clouds, which are solid).
  const from = 0.02;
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
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
      style={{ "--wx-w": `${width}px`, "--wx-h": `${height}px` } as CSSProperties}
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
      {/* A storm: the sky lights up a touch with each bolt (the bolts are with their clouds). The
          glow fades out before the edges of the room, so it's never cut off there. */}
      {clouds.map((c, i) =>
        c.bolt ? <div key={`l${i}`} className="wx-anim wx-flash absolute inset-0" style={{ animationDuration: `${c.bolt.every}s`, animationDelay: `${c.bolt.delay}s`, background: `radial-gradient(closest-side, ${dark ? "rgb(255 248 225 / 0.16)" : "rgb(255 255 255 / 0.45)"}, transparent)` }} /> : null,
      )}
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
        <div key={`c${i}`} className="wx-anim wx-drift absolute left-0" style={{ top: c.top, animationDuration: `${c.dur}s`, animationDelay: `${c.delay}s` }}>
          {c.bolt && (
            // (From under one end of the cloud: a jagged white line that forks, there for a blink.)
            <svg
              viewBox="0 0 60 120"
              width={c.bolt.long / 2}
              height={c.bolt.long}
              className="wx-anim wx-bolt absolute overflow-visible"
              style={{
                left: CLOUD_W * c.size * (c.bolt.right ? 0.74 : 0.26) - c.bolt.long / 4,
                top: CLOUD_H * c.size * 0.8,
                animationDuration: `${c.bolt.every}s`,
                animationDelay: `${c.bolt.delay}s`,
                // (On a light sky, a soft dark edge so the white shows.)
                filter: dark ? undefined : "drop-shadow(0 0 1.5px rgb(62 40 27 / 0.55)) drop-shadow(0 0 6px rgb(255 255 255 / 0.9))",
              }}
            >
              <path d={c.bolt.path} fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
          <svg viewBox={`0 0 ${CLOUD_W} ${CLOUD_H}`} width={CLOUD_W * c.size} height={CLOUD_H * c.size} className="relative block overflow-visible">
            {/* (Its outline first, a little wider, then the cloud over it: only the outside edge shows.) */}
            {!dark && <Puffs shape={c.shape} fill={line} stroke={line} />}
            <Puffs shape={c.shape} fill={dark ? "#ece5dd" : "#fff"} />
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

// A lightning bolt: a jagged line down from (30, 0), with a fork or two off it. (Seeded, so the
// same each time; each cloud has its own.)
function lightning(r: () => number) {
  const trunk: [number, number][] = [[30, 0]];
  let x = 30;
  for (let y = 0; y < 110; ) {
    y += 9 + r() * 12;
    x += (r() - 0.5) * 18;
    trunk.push([Math.round(x), Math.round(Math.min(y, 115))]);
  }
  const line = (pts: [number, number][]) => "M" + pts.map((p) => p.join(" ")).join("L");
  const forks = [1, 2].map(() => {
    const at = trunk[1 + Math.floor(r() * (trunk.length - 3))];
    const dir = r() < 0.5 ? -1 : 1;
    const pts: [number, number][] = [at];
    let [fx, fy] = at;
    for (let k = 0; k < 2 + Math.floor(r() * 2); k++) {
      fx += dir * (6 + r() * 10);
      fy += 8 + r() * 10;
      pts.push([Math.round(fx), Math.round(fy)]);
    }
    return line(pts);
  });
  return [line(trunk), ...forks].join(" ");
}

// A cloud's shape: two to five round bumps of different sizes, overlapping in a row (the middle
// ones bigger), on a flat-bottomed base that runs under them. Fitted into the box, whatever it
// came to. (Seeded, so each cloud keeps its own shape.)
type Shape = { base: { x: number; w: number; h: number }; bumps: { x: number; y: number; r: number }[] };
function cloudShape(r: () => number): Shape {
  const k = 2 + Math.floor(r() * 4);
  const middles = Array.from({ length: k }, (_, i) => (k === 1 ? 1 : 1 - Math.abs(i / (k - 1) - 0.5) * 2)); // (1 in the middle, 0 at the ends)
  const radii = middles.map((m) => 13 + m * 15 + r() * 9);
  // (The middle ones sit a little higher, so it rounds up into a hump rather than a row of beads.)
  const lifts = middles.map((m) => m * (4 + r() * 8));
  // In a row, each overlapping the last (centres 0.75 of their radii apart).
  const xs = [0];
  for (let i = 1; i < k; i++) xs.push(xs[i - 1] + (radii[i - 1] + radii[i]) * (0.72 + r() * 0.12));
  const left = xs[0] - radii[0] * 0.9;
  const right = xs[k - 1] + radii[k - 1] * 0.9;
  // (Too wide or too tall for the box: all of it smaller.)
  const tallest = Math.max(...radii.map((rad, i) => 2 * rad + lifts[i]));
  const fit = Math.min(1, 184 / (right - left), 74 / tallest);
  const off = (CLOUD_W - (right - left) * fit) / 2 - left * fit;
  const bumps = xs.map((x, i) => ({ x: off + x * fit, y: 78 - (radii[i] + lifts[i]) * fit, r: radii[i] * fit }));
  const h = Math.max(...radii) * fit * 0.75; // (the base, filling in under the bumps)
  return { base: { x: off + left * fit, w: (right - left) * fit, h }, bumps };
}

function Puffs({ shape, fill, stroke }: { shape: Shape; fill: string; stroke?: string }) {
  const outline = stroke ? { stroke, strokeWidth: 3, vectorEffect: "non-scaling-stroke" as const } : {};
  return (
    <g fill={fill} {...outline}>
      <rect x={shape.base.x} y={78 - shape.base.h} width={shape.base.w} height={shape.base.h} rx={shape.base.h / 2} />
      {shape.bumps.map((b, i) => (
        <circle key={i} cx={b.x} cy={b.y} r={b.r} />
      ))}
    </g>
  );
}
