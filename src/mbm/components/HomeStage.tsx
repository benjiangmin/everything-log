"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { clock } from "@/mbm/time";
import { sunTimes } from "@/mbm/sun";
import { useNow } from "./useNow";
import { rememberWhere } from "@/components/ui/theme";
import type { Weather } from "@/mbm/weather";
import HomeWeather from "./HomeWeather";

// Home, laid out like the Day page: a framed scene filling the window (there, the map; here, the
// sky outside right now), with panels floating on it. The sky's colour for the hour (dawn, day,
// dusk, night), softened, spreads out from the middle of a dotted arc at the bottom right: the
// whole day, midnight on the left to midnight on the right, one dash per half hour. The dash for
// right now in its own colour; the sun (or the moon, after dark) sits just inside it. Faint stars after dark.
// On the left, a column of panels (60% wide; the full width on a phone). On the right, the
// greeting, straight on the sky, its top and bottom lined up with the first card in the column
// (what's running, or Start something: marked data-home-top).
type Phase = { center: string; mid: string; arc: string; ping: string; stars: number };
const PHASES: Record<"night" | "dawn" | "day" | "dusk", Phase> = {
  // (The old greeting card's colours, as they were.)
  night: { center: "#101219", mid: "#22252e", arc: "#f6eee366", ping: "#fff6e8", stars: 0.7 },
  dawn: { center: "#eab896", mid: "#f6dcc0", arc: "#3e281b4d", ping: "#7a4a2a", stars: 0.12 },
  day: { center: "#e9d8bb", mid: "#f4ead9", arc: "#3e281b45", ping: "#7a5a3a", stars: 0 },
  dusk: { center: "#9b7690", mid: "#e7c2ad", arc: "#2d1d144d", ping: "#fff1e6", stars: 0.3 },
};
// The glow's stops: its centre colour, then the mid one, then mixed into the page, then the page.
// (Kept here so the greeting can work out what colour is behind it: see inkFor.)
const STOPS = [0, 0.22, 0.55, 0.97] as const;
// Where along the glow (0 its centre, 1 its edge) it's at 60% strength: between the second stop
// (the mid colour, taken as 75%) and the third (35% of the mid colour mixed with the page, ~26%).
const AT_60 = STOPS[1] + ((0.75 - 0.6) / (0.75 - 0.26)) * (STOPS[2] - STOPS[1]);

const DASHES = 48; // (one per half hour)

export default function HomeStage({
  tz,
  lat,
  lng,
  renderedAt,
  greeting,
  notifications,
  weather = null,
  children,
}: {
  weather?: Weather | null; // (the weather now, drawn into the open sky: HomeWeather)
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
  // The sun's next rise or set (in the arc), and whether the sky there is dark (its words light).
  const sunLine = !sun
    ? null
    : up
      ? `Sun's up until ${clock(new Date(sun.set), tz)}`
      : now < sun.rise
        ? `Sunrise at ${clock(new Date(sun.rise), tz)}`
        : `The sun set at ${clock(new Date(sun.set), tz)}`;
  const dark = luminance(rgb(p.center)) < 0.55;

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
  // The sun line sits at the arc's bottom left, unless the sun or moon is getting close to it (with
  // room to spare): then it moves to the bottom right. (Its width is estimated from its length.)
  const lineLeft = W / 2 - R + 18;
  const lineW = (sunLine?.length ?? 0) * 7 * 0.56;
  const near = 16 + 12; // the body's glow, plus a gap
  const lineRight = !!sunLine && body.x - near < lineLeft + lineW && body.y + near > base - 18;

  // What colour the sky is behind the greeting, so its words are dark on a light sky and light on
  // a dark one (the glow's centre, the arc's foot, is at the bottom right; the greeting is up top).
  const glow = useRef<HTMLDivElement>(null);
  const greet = useRef<HTMLDivElement>(null);
  const [lightInk, setLightInk] = useState(false);
  // How far the glow reaches, sized to the screen: at the greeting box's bottom edge it's at about
  // 60% strength, however big or small the window (null: not measured yet, the default size).
  const [reach, setReach] = useState<number | null>(null);
  useLayoutEffect(() => {
    const size = () => {
      const box = glow.current?.parentElement?.getBoundingClientRect();
      const g = greet.current?.getBoundingClientRect();
      if (!box || !g) return;
      const cx = box.left + box.width / 2;
      const cy = box.bottom - box.height * 0.05;
      // (The middle of the box's bottom edge, how far from the glow's centre.)
      const d = Math.hypot(g.left + g.width / 2 - cx, g.bottom - cy);
      setReach(d / AT_60);
    };
    size();
    const ro = new ResizeObserver(size);
    if (glow.current?.parentElement) ro.observe(glow.current.parentElement);
    if (greet.current) ro.observe(greet.current);
    window.addEventListener("resize", size);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", size);
    };
  }, []);
  useLayoutEffect(() => {
    const measure = () => {
      if (!glow.current || !greet.current) return;
      const g = glow.current.getBoundingClientRect();
      const t = greet.current.getBoundingClientRect();
      const paper = getComputedStyle(document.documentElement).getPropertyValue("--paper").trim() || "#faf6f0";
      // The sky behind where its words are (the left two-thirds of the box, top to bottom of its
      // middle), sampled, averaged: light words if that's dark, dark words if it's light. (So
      // they're always against the sky they're on, wherever the glow's edge falls across the box.)
      const at = (fx: number, fy: number) => {
        const d = Math.hypot(t.left + t.width * fx - (g.left + g.width / 2), t.top + t.height * fy - (g.top + g.height / 2)) / (g.width / 2);
        return luminance(colorAt(d, p.center, p.mid, paper));
      };
      const points = [0.1, 0.35, 0.6].flatMap((fx) => [0.3, 0.5, 0.7].map((fy) => at(fx, fy)));
      setLightInk(points.reduce((a, b) => a + b, 0) / points.length < 0.5);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (glow.current) ro.observe(glow.current);
    return () => ro.disconnect();
  }, [p.center, p.mid, reach]);

  // The open sky for the weather (computer screens): under the greeting and notes, as wide as the
  // greeting, down to a little above the arc. Measured, since the notes come and go.
  const sky = weather?.sky ?? null;
  const stage = useRef<HTMLDivElement>(null);
  const stack = useRef<HTMLDivElement>(null);
  const arcSvg = useRef<SVGSVGElement>(null);
  const [room, setRoom] = useState<{ left: number; top: number; width: number; height: number; clouds: number } | null>(null);
  useLayoutEffect(() => {
    if (!sky) return;
    const measure = () => {
      if (!stage.current || !stack.current || !arcSvg.current || !greet.current) return setRoom(null);
      if (!window.matchMedia("(min-width: 1024px)").matches) return setRoom(null);
      const s = stage.current.getBoundingClientRect();
      const g = greet.current.getBoundingClientRect();
      const top = stack.current.getBoundingClientRect().bottom - s.top + 20;
      const bottom = arcSvg.current.getBoundingClientRect().top - s.top - 24; // (room for the arc)
      // (Side to side: from just under the panels' edge, so clouds slide out from behind them,
      // to the frame's own edge, where they leave.)
      const left = g.left - s.left - 48;
      // (Clouds keep above the arc; rain, snow and lightning come down to the frame's bottom.)
      setRoom({ left, top, width: s.width - left, height: Math.max(s.height - top, 0), clouds: Math.max(bottom - top, 0) });
    };
    measure();
    const ro = new ResizeObserver(measure);
    for (const el of [stage.current, stack.current]) if (el) ro.observe(el);
    return () => ro.disconnect();
  }, [!sky]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
    <div ref={stage} className="relative flex min-h-[calc(100dvh-6rem)] flex-1 flex-col overflow-hidden rounded-card border-[1.5px] border-ink bg-paper lg:flex-row">
      {/* Where the arc sits; the colour spreads from the middle of its foot (its centre). */}
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-1 right-3 aspect-[320/148] w-[min(37%,560px)] sm:right-6">
        <div
          ref={glow}
          className={`absolute bottom-[5%] left-1/2 aspect-square -translate-x-1/2 translate-y-1/2 rounded-full ${reach ? "" : "w-[620%]"}`}
          style={{
            width: reach ? reach * 2 : undefined,
            background: `radial-gradient(closest-side, ${p.center} ${STOPS[0] * 100}%, ${p.mid} ${STOPS[1] * 100}%, color-mix(in srgb, ${p.mid} 35%, var(--paper)) ${STOPS[2] * 100}%, var(--paper) ${STOPS[3] * 100}%)`,
          }}
        />
      </div>
      {p.stars > 0 && <Stars opacity={p.stars} />}
      {sky && room && (
        <div className="pointer-events-none absolute hidden lg:block" style={{ left: room.left, top: room.top, width: room.width, height: room.height }}>
          <HomeWeather sky={sky} dark={dark} width={room.width} height={room.height} cloudHeight={room.clouds} />
        </div>
      )}

      <svg ref={arcSvg} aria-hidden="true" viewBox={`0 0 ${W} ${base + 8}`} className="pointer-events-none absolute -bottom-1 right-3 w-[min(37%,560px)] overflow-visible sm:right-6">
        {/* (The moon's bite, cut out, so it's the sky behind that shows, whatever its colour.) */}
        <defs>
          {/* (The sun or moon is cut off at the horizon, rising or setting behind it.) */}
          <clipPath id={`${moonCut}-sky`}>
            <rect x="0" y="0" width={W} height={base} />
          </clipPath>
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
        <line x1="0" x2={W} y1={base} y2={base} stroke={p.arc} strokeWidth="1.6" />
        {/* The sun's next rise or set, small, inside the arc at its bottom left: one colour, light on
            a dark sky and dark on a light one. */}
        {sunLine && (
          <text
            x={lineRight ? W / 2 + R - 18 : lineLeft}
            y={base - 9}
            textAnchor={lineRight ? "end" : "start"}
            fontSize="7"
            fontWeight="600"
            fill={dark ? "#f6eee3" : "#3e281b"}
            style={{ fontFamily: "var(--font-sans, inherit)" }}
          >
            {sunLine}
          </text>
        )}
        <g clipPath={`url(#${moonCut}-sky)`}>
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
        </g>
      </svg>

      {/* The greeting: to the right of the column, lined up with its first card, and any
          notifications under it. Set, not measured: the card is 2rem down (the column's room and
          the panel's) and 12.5rem tall on a wide screen (MbmHome), so nothing moves as it loads.
          Its words take a colour that reads on the sky behind them (--home-ink, --home-muted). */}
      <div
        ref={stack}
        className="relative z-10 flex flex-col gap-3 px-3 pt-3 sm:px-4 sm:pt-4 lg:absolute lg:left-[60%] lg:right-0 lg:top-8 lg:px-0 lg:pl-4 lg:pr-8 lg:pt-0"
        style={
          {
            "--home-ink": lightInk ? "#f6eee3" : "var(--ink)",
            "--home-muted": lightInk ? "#e3d3c1" : "var(--muted)",
            "--home-line": lightInk ? "#f6eee3" : "var(--ink)",
          } as CSSProperties
        }
      >
        {greeting && (
          <div ref={greet} className="lg:h-[12.5rem]">
            {greeting}
          </div>
        )}
        {/* (On the page's own background, not the sky's colour.) */}
        <div className="flex flex-col gap-3 empty:hidden [&>*]:!mt-0 [&>*]:rounded-card [&>*]:bg-paper">{notifications}</div>
      </div>
      {/* The column of panels, on the left. */}
      <div className="relative z-10 flex w-full flex-col gap-3 p-3 sm:p-4 lg:w-[60%]">{children}</div>
    </div>
    </>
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

// The greeting, straight on the sky (no panel): the date and hello (the sun's next rise or set is
// in the arc: HomeStage). Outlined, its corners like the cards'. Fills the height it's given.
export function HomeGreeting({
  name,
  tz,
  lat,
  lng,
  renderedAt,
  dateLabel,
  weather = null,
}: {
  name: string | null;
  tz: string;
  lat?: number;
  lng?: number;
  renderedAt: number;
  dateLabel: string;
  weather?: Weather | null; // (beside the greeting: its picture, the temperature, what it's doing)
}) {
  const now = useNow(renderedAt);
  const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: tz }).format(now));
  const greeting = hour < 5 ? "Up late" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : hour < 22 ? "Good evening" : "Good night";
  const sun = lat != null && lng != null ? sunTimes(now, lat, lng) : null;
  const night = sun ? now < sun.rise || now > sun.set : hour < 7 || hour >= 17;
  return (
    <section
      aria-label="Greeting"
      // (See-through, straight on the sky: its words and outline take a colour that reads on the sky
      // behind them, HomeStage's --home-ink, --home-muted, --home-line.) A container, so the greeting
      // can size itself to the box: smaller, and the name on its own line, in a narrow one.
      className="@container flex h-full flex-col justify-center rounded-[28px] border-[1.5px] px-6 py-5"
      style={{ borderColor: "var(--home-line, var(--ink))", color: "var(--home-ink, var(--ink))" }}
    >
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-semibold" style={{ color: "var(--home-muted, var(--muted))" }}>
            {dateLabel}
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold leading-[1.05] tracking-tight @[30rem]:text-3xl @[44rem]:text-4xl">
            {greeting}
            {name ? "," : ""}
            {name && <span className="block @[34rem]:inline"> {name}</span>}
          </h1>
        </div>
        {/* The weather now, beside it. */}
        {weather && (
          <div className="flex shrink-0 items-center gap-2.5 @[30rem]:gap-3">
            <WeatherIcon icon={iconFor(weather.sky, night)} />
            <div className="flex flex-col items-start">
              <span className="font-display text-2xl font-semibold leading-none tabular-nums @[30rem]:text-3xl">{weather.temp}°</span>
              <span className="mt-1 max-w-[9rem] text-xs font-medium leading-tight @[30rem]:text-sm" style={{ color: "var(--home-muted, var(--muted))" }}>
                {weather.label}
              </span>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

type Icon = "sun" | "moon" | "sun-cloud" | "moon-cloud" | "cloud" | "fog" | "drizzle" | "rain" | "sleet" | "snow" | "hail" | "storm";
// Which picture, from what the sky's doing (and the sun or the moon, by day or night).
function iconFor(sky: Weather["sky"], night: boolean): Icon {
  const falling = new Set(sky.precip.map((p) => p.type));
  if (sky.thunder) return "storm";
  if (falling.has("hail")) return "hail";
  if (falling.has("sleet")) return "sleet";
  if (falling.has("snow") || falling.has("grains")) return "snow";
  if (falling.has("rain")) return "rain";
  if (falling.has("drizzle")) return "drizzle";
  if (sky.fog) return "fog";
  if (sky.clouds >= 5) return "cloud";
  if (sky.clouds >= 2) return night ? "moon-cloud" : "sun-cloud";
  return night ? "moon" : "sun";
}

// The weather's little picture: a sun, moon, clouds, and what's falling (colour for the sun, moon
// and bolt; the rest in the greeting's own ink, so it reads on any sky).
function WeatherIcon({ icon }: { icon: Icon }) {
  const sun = <circle cx="9" cy="9" r="4.2" fill="#f2b950" />;
  const rays = (
    <g stroke="#f2b950" strokeWidth="1.6" strokeLinecap="round">
      {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
        <line key={a} x1={9 + Math.cos((a * Math.PI) / 180) * 6.2} y1={9 + Math.sin((a * Math.PI) / 180) * 6.2} x2={9 + Math.cos((a * Math.PI) / 180) * 7.8} y2={9 + Math.sin((a * Math.PI) / 180) * 7.8} />
      ))}
    </g>
  );
  const moon = <path d="M12.5 3.2a6.2 6.2 0 1 0 4.3 9.8 5 5 0 0 1-4.3-9.8z" fill="#e9c46a" />;
  const cloud = <path d="M8.5 21h11a4 4 0 0 0 .4-8 6 6 0 0 0-11.4-1.4A4.6 4.6 0 0 0 8.5 21z" fill="currentColor" />;
  const drops = (n: number, len: number) => (
    <g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
      {Array.from({ length: n }, (_, i) => (
        <line key={i} x1={10 + i * 4} y1={23.5} x2={9 + i * 4} y2={23.5 + len} />
      ))}
    </g>
  );
  const dots = (n: number, r: number) => (
    <g fill="currentColor">
      {Array.from({ length: n }, (_, i) => (
        <circle key={i} cx={10 + i * 4} cy={25.5 + (i % 2) * 1.6} r={r} />
      ))}
    </g>
  );
  const parts: Record<Icon, ReactNode> = {
    sun: (
      <g transform="translate(5 5)">
        {sun}
        {rays}
      </g>
    ),
    moon: <g transform="translate(5 5)">{moon}</g>,
    "sun-cloud": (
      <>
        <g transform="translate(0 -1)">
          {sun}
          {rays}
        </g>
        <g transform="translate(3 2)">{cloud}</g>
      </>
    ),
    "moon-cloud": (
      <>
        <g transform="translate(0 -1)">{moon}</g>
        <g transform="translate(3 2)">{cloud}</g>
      </>
    ),
    cloud: <g transform="translate(1 -3)">{cloud}</g>,
    fog: (
      <g stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <line x1="5" y1="11" x2="23" y2="11" />
        <line x1="8" y1="16" x2="26" y2="16" />
        <line x1="5" y1="21" x2="21" y2="21" />
      </g>
    ),
    drizzle: (
      <g transform="translate(1 -6)">
        {cloud}
        {drops(3, 2)}
      </g>
    ),
    rain: (
      <g transform="translate(1 -6)">
        {cloud}
        {drops(3, 4)}
      </g>
    ),
    sleet: (
      <g transform="translate(1 -6)">
        {cloud}
        {drops(2, 3.5)}
        <circle cx="18" cy="26" r="1.3" fill="currentColor" />
      </g>
    ),
    snow: (
      <g transform="translate(1 -6)">
        {cloud}
        {dots(3, 1.4)}
      </g>
    ),
    hail: (
      <g transform="translate(1 -6)">
        {cloud}
        {dots(3, 1.8)}
      </g>
    ),
    storm: (
      <g transform="translate(1 -6)">
        {cloud}
        <path d="M15.5 21.5 12.5 26.5h3l-2 4.5 5-6h-3l2-3.5z" fill="#f2b950" />
      </g>
    ),
  };
  return (
    <svg viewBox="0 0 28 28" aria-hidden="true" className="size-10 shrink-0 @[30rem]:size-12">
      {parts[icon]}
    </svg>
  );
}

// The sky's colour a given way out from the glow's centre (0 there, 1 at its edge): the stops
// above, mixed straight between (as the browser draws them).
function colorAt(d: number, center: string, mid: string, paper: string) {
  const [c, m, pa] = [center, mid, paper].map(rgb);
  const soft = mix(m, pa, 0.35);
  const at: [number, number[]][] = [
    [STOPS[0], c],
    [STOPS[1], m],
    [STOPS[2], soft],
    [STOPS[3], pa],
  ];
  if (d <= 0) return c;
  for (let i = 1; i < at.length; i++) {
    if (d <= at[i][0]) return mix(at[i - 1][1], at[i][1], 1 - (d - at[i - 1][0]) / (at[i][0] - at[i - 1][0]));
  }
  return pa;
}
// (w of a, the rest b.)
const mix = (a: number[], b: number[], w: number) => a.map((v, i) => v * w + b[i] * (1 - w));
function rgb(hex: string) {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.replace(/./g, (x) => x + x) : h.slice(0, 6);
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) || 0);
}
const luminance = ([r, g, b]: number[]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
