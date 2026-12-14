import type { PinnedStat, StatSpan } from "@/app/mbm/social/actions";

// Pinned stats on a profile (100), as cards: what it is, a big number, the time frame, and a
// picture: the place's building outline (or a pin) for a place, a little bar chart (hour by hour,
// day by day, month by month) in the job's color for time.

export const SPAN_TEXT: Record<StatSpan, string> = { day: "today", week: "this week", month: "this month", year: "this year", all: "all time" };
const PLACE_COLOR = "#4b7f76";
const SCREEN_COLOR = "#6d5f8f"; // (screen time and apps)

export const hm = (seconds: number) => {
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m && h < 100 ? `${h.toLocaleString()}h ${m}m` : `${h.toLocaleString()}h`;
};

// What a stat says: its title, the big number, and what's under it.
export function statText(s: Pick<PinnedStat, "kind" | "name" | "span" | "value" | "on">) {
  // (A pinned day being viewed (146): that day, "on Dec 13", rather than "today".)
  const span = s.on ? `on ${new Date(`${s.on}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : SPAN_TEXT[s.span];
  switch (s.kind) {
    case "place_visits":
      return { title: s.name, big: s.value.toLocaleString(), under: `${s.value === 1 ? "visit" : "visits"} ${span}` };
    case "place_time":
      return { title: s.name, big: hm(s.value), under: `there ${span}` };
    case "app_time":
      return { title: s.name, big: hm(s.value), under: `in the app ${span}` };
    case "screen":
      return { title: "Screen time", big: hm(s.value), under: span };
    default:
      return { title: s.name, big: hm(s.value), under: span };
  }
}

// stack: one under another (a profile's narrow side column).
export default function PinnedStatCards({ stats, compact = false, stack = false }: { stats: PinnedStat[]; compact?: boolean; stack?: boolean }) {
  if (!stats.length) return null;
  return (
    <ul className={`grid gap-3 ${stack ? "grid-cols-1" : compact ? "grid-cols-2" : "grid-cols-2 lg:grid-cols-3"}`}>
      {stats.map((s) => {
        const t = statText(s);
        const place = s.kind === "place_visits" || s.kind === "place_time";
        const screen = s.kind === "screen" || s.kind === "app_time";
        const color = s.color ?? (screen ? SCREEN_COLOR : PLACE_COLOR);
        return (
          <li key={s.id} className="flex flex-col overflow-hidden rounded-[18px] ring-1 ring-line" style={{ background: `${color}14` }}>
            <div className={`relative ${compact ? "h-16" : "h-24"}`} aria-hidden="true">
              {place ? <Outline outline={s.outline} color={color} /> : <Bars buckets={s.buckets} color={color} />}
            </div>
            <div className={compact ? "px-3 pb-3" : "px-4 pb-4"}>
              <p className="flex items-center gap-1.5 truncate text-sm font-semibold" style={{ color }}>
                {s.kind === "app_time" && s.app ? (
                  // (The app's own icon.)
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={`/app-icon?name=${encodeURIComponent(s.app)}`} alt="" width={16} height={16} className="size-4 shrink-0 rounded-[4px]" onError={(e) => (e.currentTarget.style.display = "none")} />
                ) : s.kind === "screen" ? (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true" className="shrink-0">
                    <rect x="6" y="2" width="12" height="20" rx="3" />
                  </svg>
                ) : place ? (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="shrink-0">
                    <path d="M12 22s-7-6.4-7-12a7 7 0 0 1 14 0c0 5.6-7 12-7 12zm0-9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" />
                  </svg>
                ) : (
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: color }} />
                )}
                <span className="truncate">{t.title}</span>
              </p>
              <p className={`num font-display font-semibold leading-none tracking-tight ${compact ? "mt-1.5 text-2xl" : "mt-2 text-4xl"}`}>{t.big}</p>
              <p className="mt-1 text-sm text-muted">{t.under}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

// Hour by hour (today), day by day (a week or month), month by month (a year, or all time).
function Bars({ buckets, color }: { buckets: number[]; color: string }) {
  const max = Math.max(1, ...buckets);
  return (
    <div className="absolute inset-x-4 bottom-2 top-4 flex items-end gap-[3px]">
      {buckets.map((b, i) => (
        <span
          key={i}
          className="min-w-0 flex-1 rounded-t-[3px]"
          style={{ height: `${Math.max(b > 0 ? 8 : 4, (b / max) * 100)}%`, background: color, opacity: b > 0 ? 0.9 : 0.18 }}
        />
      ))}
    </div>
  );
}

// The place's building, drawn from its outline (no map: just the shape), or a pin without one.
function Outline({ outline, color }: { outline: [number, number][] | null; color: string }) {
  if (!outline || outline.length < 3) {
    return (
      <svg viewBox="0 0 24 24" className="absolute inset-0 m-auto h-3/5" fill={color} opacity="0.85">
        <path d="M12 22s-7-6.4-7-12a7 7 0 0 1 14 0c0 5.6-7 12-7 12zm0-9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" />
      </svg>
    );
  }
  // (Flattened: longitude narrowed by latitude, north up.)
  const k = Math.cos((outline[0][0] * Math.PI) / 180);
  const pts = outline.map(([lat, lng]) => [lng * k, -lat] as const);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const size = Math.max(x1 - x0, y1 - y0) || 1;
  const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${(((x - x0) / size) * 100 + (100 - ((x1 - x0) / size) * 100) / 2).toFixed(2)},${(((y - y0) / size) * 100 + (100 - ((y1 - y0) / size) * 100) / 2).toFixed(2)}`).join(" ");
  return (
    <svg viewBox="-12 -12 124 124" className="absolute inset-0 m-auto h-[85%]" preserveAspectRatio="xMidYMid meet">
      <path d={`${d} Z`} fill={color} fillOpacity="0.28" stroke={color} strokeWidth="4" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
