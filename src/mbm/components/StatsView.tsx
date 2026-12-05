"use client";

import { useEffect, useLayoutEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { preload } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { orderPins, setPinned } from "@/app/mbm/actions";
import { goalNote as goalOf, type GoalNote } from "@/mbm/goals";
import { NEWS_DOT } from "@/mbm/useSocialNews";
import type { JobMeta, Range, Stats } from "@/mbm/stats";

// The numbers for a day / week / month / year: totals up top, then time per activity (with a
// search: "time spent on …") and time per app.

const hm = (seconds: number) => {
  const mins = Math.round(seconds / 60);
  if (mins < 1) return seconds > 0 ? "<1m" : "0m";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h ? `${h.toLocaleString()}h ${String(m).padStart(2, "0")}m` : `${m}m`;
};
const miles = (m: number) => {
  const mi = m / 1609.344;
  return mi >= 10 ? `${Math.round(mi).toLocaleString()} mi` : `${mi.toFixed(1)} mi`;
};
const LIST = 8; // shown before "Show all"
// Hours (a day, a week) or days (a month, a year): one decimal under 100, whole past that.
const amount = (seconds: number, range: Range) => {
  const v = seconds / (range === "day" || range === "week" ? 3600 : 86400);
  return v >= 100 ? Math.round(v).toLocaleString() : String(Math.round(v * 10) / 10);
};

export default function StatsView({
  stats,
  isNow,
  query = "",
  pins = null,
  range,
  dayKey,
  meta = { jobs: {}, categories: {} },
  icons,
  due = false,
}: {
  due?: boolean; // (today after 5 PM, this week from Thursday: unmet goals get the blue dot)
  icons?: Record<string, string | null>; // each app's icon, looked up with the page
  meta?: JobMeta; // categories, goals, hidden jobs (043)
  pins?: string[] | null; // pinned activities (null: 023_pins.sql not run yet)
  stats: Stats;
  range: Range;
  tz: string;
  dayKey: string;
  isNow: boolean;
  query?: string; // start the activity search with this (from the top bar's search)
}) {
  const elapsed = Math.max(0, (+new Date(stats.to) - +new Date(stats.from)) / 1000);
  const unmarked = Math.max(0, elapsed - stats.tracked_seconds);
  const screen = stats.apps.reduce((s, a) => s + a.seconds, 0);
  const pct = (s: number) => (elapsed > 0 ? Math.round((s / elapsed) * 100) : 0);
  const sofar = isNow ? " so far" : "";

  return (
    <div className="mt-6 flex flex-col gap-8">
      {/* ---------- Totals ---------- */}
      <section aria-label="Totals" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {/* (A day's Tracked: click for that day.) */}
        <Tile icon="tracked" label={`Tracked${sofar}`} value={hm(stats.tracked_seconds)} note={`${pct(stats.tracked_seconds)}% of the time`} href={range === "day" ? `/day?day=${dayKey}` : undefined} />
        {/* A day's Unmarked / Distance: click for that day, zoomed to them and lit up a moment. */}
        <Tile
          icon="unmarked"
          label="Unmarked"
          value={hm(unmarked)}
          note={`${stats.gaps.length} stretch${stats.gaps.length === 1 ? "" : "es"} of 10m+`}
          href={range === "day" && unmarked >= 60 ? `/day?day=${dayKey}&show=unmarked` : undefined}
        />
        <Tile icon="screen" label="Screen time" value={hm(screen)} note={`${stats.apps.length} app${stats.apps.length === 1 ? "" : "s"}`} />
        <Tile icon="distance" label="Distance" value={miles(stats.distance_m)} note="from your route dots" href={range === "day" ? `/day?day=${dayKey}&show=commutes` : undefined} />
      </section>

      <div className="flex flex-col gap-8">
        <TimeSpent activities={stats.activities} tracked={stats.tracked_seconds} elapsed={elapsed} initial={query} savedPins={pins} meta={meta} range={range} due={due} />
        <Apps apps={stats.apps} icons={icons} />
      </div>

      {/* (No list of unmarked stretches any more: the bar shows them, and the Day page fills them in.) */}
    </div>
  );
}

const stroke = { stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
const TILE_ICONS = {
  // A clock.
  tracked: (
    <>
      <circle cx="12" cy="12" r="9" {...stroke} />
      <path d="M12 7v5l3.5 2" {...stroke} />
    </>
  ),
  // A clock face left open: time nothing's on.
  unmarked: (
    <>
      <circle cx="12" cy="12" r="9" {...stroke} strokeDasharray="2.4 2.6" />
      <path d="M12 8.5v.01M12 12v3.5" {...stroke} strokeWidth={2.2} />
    </>
  ),
  // A phone.
  screen: (
    <>
      <rect x="6.5" y="2.5" width="11" height="19" rx="2.6" {...stroke} />
      <path d="M10.5 5.2h3M11 18.6h2" {...stroke} />
    </>
  ),
  // A route between two pins.
  distance: (
    <>
      <circle cx="6" cy="18" r="2.2" {...stroke} />
      <circle cx="18" cy="6" r="2.2" {...stroke} />
      <path d="M8 17c4 0 2-5 6-6s3.5-3 3.5-3" {...stroke} strokeDasharray="0.1 3" strokeWidth={2.2} />
    </>
  ),
};

function Tile({ label, value, note, href, icon }: { label: string; value: string; note: string; href?: string; icon: keyof typeof TILE_ICONS }) {
  const router = useRouter();
  const body = (
    <>
      {/* Big and cut off at the corner, under the words. */}
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="pointer-events-none absolute -bottom-5 -right-4 size-28 text-ink/[0.07] transition-colors group-hover:text-ink/10">
        {TILE_ICONS[icon]}
      </svg>
      <p className="relative flex items-center justify-between gap-2 text-sm text-muted">
        {label}
        {href && (
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="opacity-0 transition-opacity group-hover:opacity-100">
            <path d="M9 5l7 7-7 7" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </p>
      <p className="num relative mt-1 font-display text-2xl font-semibold tracking-tight sm:text-3xl">{value}</p>
      <p className="relative mt-0.5 text-xs text-muted">{note}</p>
    </>
  );
  return href ? (
    // (Each click gets its own time, so the day plays it again even if that page was open before.)
    <Link
      href={href}
      onClick={(e) => {
        e.preventDefault();
        router.push(`${href}&at=${Date.now()}`);
      }}
      className="group relative overflow-hidden rounded-card bg-surface px-5 py-4 transition-colors hover:bg-line/70"
    >
      {body}
    </Link>
  ) : (
    <div className="relative overflow-hidden rounded-card bg-surface px-5 py-4">{body}</div>
  );
}

function Card({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section aria-label={title} className="rounded-card border border-line p-5">
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h2 className="font-display text-lg font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

// A row with a bar showing its share of the biggest one. onPick: the row is a button. pin: a pin
// button beside it (always shown when pinned, on hover when not).
function Row({
  color,
  icon,
  label,
  seconds,
  max,
  note,
  onPick,
  pin,
  barColor,
}: {
  barColor?: string; // (the bar's own color, when it isn't the dot's)
  color?: string;
  icon?: ReactNode;
  label: string;
  seconds: number;
  max: number;
  note?: string | GoalNote;
  onPick?: () => void;
  pin?: { pinned: boolean; onToggle: () => void };
}) {
  const body = (
    <>
      <div className={`flex gap-2 text-sm ${icon ? "items-center" : "items-baseline"}`}>
        {icon}
        {color && <span aria-hidden="true" className="size-2.5 shrink-0 translate-y-[-1px] rounded-full" style={{ background: color }} />}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {note && <NoteText note={note} />}
        <span className="num font-semibold">{hm(seconds)}</span>
      </div>
      <div className="mt-1.5 h-3 overflow-hidden rounded-[4.5px] bg-surface">
        <div className="h-full rounded-[4.5px]" style={{ width: `${max > 0 && seconds > 0 ? Math.max(2, (seconds / max) * 100) : 0}%`, background: barColor ?? color ?? "var(--ink)", opacity: barColor || color ? 1 : 0.55 }} />
      </div>
    </>
  );
  const main = onPick ? (
    <button type="button" onClick={onPick} title={`Just ${label}`} className="-mx-2 block w-[calc(100%+1rem)] rounded-control px-2 py-1.5 text-left transition-colors hover:bg-surface/70">
      {body}
    </button>
  ) : (
    <div className="py-1.5">{body}</div>
  );
  if (!pin) return <li>{main}</li>;
  return (
    <li className="group flex items-center gap-1">
      <div className="min-w-0 flex-1">{main}</div>
      <button
        type="button"
        onClick={pin.onToggle}
        aria-label={pin.pinned ? `Unpin ${label}` : `Pin ${label} to the top`}
        title={pin.pinned ? "Unpin" : "Pin to the top"}
        className={`-mr-1.5 grid size-8 shrink-0 place-items-center rounded-full transition hover:bg-surface hover:text-ink focus-visible:opacity-100 ${
          pin.pinned ? "text-ink" : "text-muted opacity-0 group-hover:opacity-100"
        }`}
      >
        <PinIcon filled={pin.pinned} />
      </button>
    </li>
  );
}

// A row's note: plain, or a goal. A goal reached is pastel green; not yet, pastel red, with the
// blue dot when time's running short (goals.ts).
function NoteText({ note, className = "" }: { note: string | GoalNote; className?: string }) {
  if (typeof note === "string") return <span className={`text-xs text-muted ${className}`}>{note}</span>;
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${className}`}
      style={note.met ? { background: "#d7eedb", color: "#2f6b3e" } : { background: "#f7dcd9", color: "#a2443b" }}
    >
      {note.due && <span aria-label="Not reached yet" className={NEWS_DOT} />}
      {note.text}
    </span>
  );
}

function PinIcon({ filled }: { filled: boolean }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} aria-hidden="true">
      <path d="M9 3h6l-1 6 3.5 3.5v2H6.5v-2L10 9 9 3z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M12 14.5V21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

// An app's icon (from the App Store, by its name), or its first letter when there isn't one.
function AppIcon({ name, src, big = false }: { name: string; src?: string | null; big?: boolean }) {
  const [failed, setFailed] = useState(false);
  const box = big ? "size-9 rounded-[9px]" : "size-6 rounded-[7px]";
  // (The page looked it up already: src. null: no match, so the letter straight away.)
  if (src) preload(src, { as: "image" });
  if (failed || src === null) {
    return (
      <span aria-hidden="true" className={`grid ${box} shrink-0 place-items-center bg-surface text-[11px] font-semibold text-muted ring-1 ring-line`}>
        {name.trim().charAt(0).toUpperCase() || "?"}
      </span>
    );
  }
  return (
    // (A soft square behind it while the picture comes in.)
    <span className={`${box} shrink-0 overflow-hidden bg-surface ring-1 ring-ink/10`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- (a picture from the App Store, any size) */}
      <img
        src={src ?? `/app-icon?name=${encodeURIComponent(name)}`}
        alt=""
        width={big ? 36 : 24}
        height={big ? 36 : 24}
        decoding="async"
        onError={() => setFailed(true)}
        className="size-full"
      />
    </span>
  );
}

// Searching matches the start of a word ("work" finds "Working on this project", "k" finds
// nothing), not any letter inside one. Click a row to look at just that one.
const startsAWord = (name: string, q: string) => (" " + name.toLowerCase()).includes(" " + q);

type Sort = "most" | "least" | "az";
const SORTS: { id: Sort; label: string }[] = [
  { id: "most", label: "Most" },
  { id: "least", label: "Least" },
  { id: "az", label: "A–Z" },
];

// Time per activity. Pinned ones always come first (even at 0m, even if there's no activity
// called that yet), then the rest, sorted. Search to narrow it down, or to pin something new.
function TimeSpent({
  activities: everything,
  tracked,
  elapsed,
  initial,
  savedPins,
  meta,
  range,
  due,
}: {
  due: boolean;
  activities: Stats["activities"];
  tracked: number; // all tracked time (pinned ones too)
  elapsed: number;
  initial: string;
  savedPins: string[] | null;
  meta: JobMeta;
  range: Range; // (goals show on a day, a week)
}) {
  const metaOf = (name: string) => meta.jobs[name.trim().toLowerCase()];
  // Jobs set to "Hide from Stats" aren't listed (they're still on the bar).
  const hidden = everything.filter((a) => metaOf(a.name)?.hidden);
  const activities = everything.filter((a) => !metaOf(a.name)?.hidden);
  const [openCats, setOpenCats] = useState<Set<string>>(new Set());
  // A goal shows only for its own span: a per-day goal on a day, a per-week goal on a week.
  const goalNote = (seconds: number, goal: number | null | undefined, per: "day" | "week" = "week") => goalOf(seconds, goal, per, range, due);

  const [q, setQ] = useState(initial);
  const [sort, setSort] = useState<Sort>("most");
  const [listOpen, setListOpen] = useState(!!initial.trim());
  const [pins, setPins] = useState<string[]>(savedPins ?? []);
  const [problem, setProblem] = useState<string | null>(null);
  const [, start] = useTransition();
  const canPin = true; // (if 023_pins.sql isn't run yet, pinning says so)
  const key = (name: string) => name.trim().toLowerCase();
  const pinnedKeys = new Set(pins.map(key));
  const byKey = new Map(activities.map((a) => [key(a.name), a]));

  const togglePin = (name: string) => {
    const on = !pinnedKeys.has(key(name));
    setPins((list) => (on ? [...list, name.trim()] : list.filter((p) => key(p) !== key(name))));
    setProblem(null);
    start(async () => {
      const r = await setPinned(name, on, range);
      if (!r.ok) {
        setProblem(r.message);
        setPins((list) => (on ? list.filter((p) => key(p) !== key(name)) : [...list, name.trim()]));
      }
    });
  };

  const query = q.trim().toLowerCase();
  // (Close enough counts too: "devotionals" finds Devotions.)
  const matches = (name: string) => !query || startsAWord(name, query) || sharedStart(key(name), query) >= Math.min(6, query.length);
  const sorter = (a: { name: string; seconds: number }, b: { name: string; seconds: number }) =>
    sort === "az" ? a.name.localeCompare(b.name) : sort === "least" ? a.seconds - b.seconds : b.seconds - a.seconds;

  // Pinned: the activity if there is one (its time, its color), else just the name at 0m.
  // (In the order you arranged them: drag by the handle.)
  const pinned = pins.map((p) => byKey.get(key(p)) ?? { name: p, color: "#cdbca9" as string | undefined, seconds: 0 }).filter((a) => matches(a.name));
  const [dragging, setDragging] = useState<number | null>(null);
  const movePinLocal = (from: number, to: number) =>
    setPins((list) => {
      const next = [...list];
      const [it] = next.splice(from, 1);
      next.splice(to, 0, it);
      return next;
    });
  const savePinOrder = () =>
    start(async () => {
      const r = await orderPins(pins, range);
      if (!r.ok) setProblem(r.message);
    });
  const movePin = (from: number, to: number) => {
    if (from === to || to < 0 || to >= pins.length) return;
    const next = [...pins];
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it);
    setPins(next);
    setProblem(null);
    start(async () => {
      const r = await orderPins(next, range);
      if (!r.ok) setProblem(r.message);
    });
  };
  // (A function: it uses max and pinFor, worked out further down.)
  const pinnedRows = () => (
    <ul className="mb-5 grid gap-x-8 sm:grid-cols-2">
      {pinned.map((a, i) => (
        <li
          key={`pin-${a.name}`}
          draggable={!query}
          onDragStart={(e) => {
            setDragging(i);
            e.dataTransfer.effectAllowed = "move";
          }}
          onDragOver={(e) => {
            if (dragging === null) return;
            e.preventDefault();
            if (dragging !== i) {
              movePinLocal(dragging, i);
              setDragging(i);
            }
          }}
          onDragEnd={() => {
            setDragging(null);
            savePinOrder();
          }}
          className={`group/pin flex items-center gap-1 ${dragging === i ? "opacity-50" : ""}`}
        >
          {!query && pinned.length > 1 && (
            <button
              type="button"
              aria-label={`Move ${a.name} (arrow keys)`}
              title="Drag to reorder"
              onKeyDown={(e) => {
                if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                  e.preventDefault();
                  movePin(i, e.key === "ArrowUp" ? i - 1 : i + 1);
                }
              }}
              className="-ml-2 grid h-8 w-5 shrink-0 cursor-grab place-items-center rounded text-muted opacity-0 transition-opacity hover:text-ink focus-visible:opacity-100 group-hover/pin:opacity-100 active:cursor-grabbing"
            >
              <svg width="10" height="14" viewBox="0 0 10 14" aria-hidden="true" fill="currentColor">
                {[2, 7, 12].map((y) => (
                  <g key={y}>
                    <circle cx="2.5" cy={y} r="1.4" />
                    <circle cx="7.5" cy={y} r="1.4" />
                  </g>
                ))}
              </svg>
            </button>
          )}
          <ul className="min-w-0 flex-1">
            <Row color={a.color} label={a.name} seconds={a.seconds} max={max} pin={pinFor(a.name)} note={goalNote(a.seconds, metaOf(a.name)?.goal, metaOf(a.name)?.per)} />
          </ul>
        </li>
      ))}
    </ul>
  );
  // Searching: your jobs with no time here too (0m), so you can find and pin them.
  const idle = query
    ? Object.values(meta.jobs)
        .filter((j) => j.name && !j.hidden && !byKey.has(key(j.name)) && !pinnedKeys.has(key(j.name)) && matches(j.name))
        .map((j) => ({ name: j.name!, color: j.color ?? "#cdbca9", seconds: 0 }))
    : [];
  const rest = [...activities.filter((a) => !pinnedKeys.has(key(a.name)) && matches(a.name)), ...idle].sort(sorter);
  const found = [...pinned, ...rest];
  // Not searching: a category's jobs go under it (one row with their total; click for each).
  type Item = { kind: "job"; a: (typeof rest)[number] } | { kind: "cat"; id: string; name: string; color: string; seconds: number; goal: number | null; per?: "day" | "week"; jobs: typeof rest };
  const items: Item[] = [];
  if (query) rest.forEach((a) => items.push({ kind: "job", a }));
  else {
    const cats = new Map<string, Extract<Item, { kind: "cat" }>>();
    for (const a of rest) {
      const id = metaOf(a.name)?.category;
      const c = id ? meta.categories[id] : undefined;
      if (!id || !c) {
        items.push({ kind: "job", a });
        continue;
      }
      let g = cats.get(id);
      if (!g) cats.set(id, (g = { kind: "cat", id, name: c.name, color: c.color, seconds: 0, goal: c.goal, per: c.per, jobs: [] }));
      g.seconds += a.seconds;
      g.jobs.push(a);
    }
    items.push(...cats.values());
    items.sort((x, y) => sorter(x.kind === "job" ? x.a : x, y.kind === "job" ? y.a : y));
  }
  // The circle: everything (pinned too, so the shares add up), a category as one slice. Over any
  // range, a day too, the bits under 5% go together as Other (click it for what's in it).
  const slices: Slice[] = [];
  {
    const cats = new Map<string, Slice>();
    for (const a of activities) {
      if (a.seconds <= 0) continue;
      const id = metaOf(a.name)?.category;
      const c = id ? meta.categories[id] : undefined;
      if (!id || !c) {
        slices.push({ key: `job:${key(a.name)}`, name: a.name, color: a.color ?? "#cdbca9", seconds: a.seconds, kind: "job", note: goalNote(a.seconds, metaOf(a.name)?.goal, metaOf(a.name)?.per) });
        continue;
      }
      let g = cats.get(id);
      if (!g) cats.set(id, (g = { key: `cat:${id}`, name: c.name, color: c.color, seconds: 0, kind: "cat", jobs: [], goal: c.goal, per: c.per }));
      g.seconds += a.seconds;
      g.jobs!.push({ name: a.name, color: a.color ?? c.color, seconds: a.seconds });
    }
    for (const g of cats.values()) slices.push({ ...g, note: goalNote(g.seconds, g.goal, g.per) });
  }
  const pieTotal = slices.reduce((t, x) => t + x.seconds, 0);
  slices.sort((x, y) => y.seconds - x.seconds);
  {
    const folded = foldOther(slices, pieTotal);
    slices.length = 0;
    slices.push(...folded);
  }
  const shownRest = items; // (only listed like this while searching: otherwise the circle)
  const max = Math.max(0, ...pinned.map((a) => a.seconds), ...items.map((i) => (i.kind === "job" ? i.a.seconds : i.seconds)));
  const total = found.reduce((s, a) => s + a.seconds, 0);
  const share = (s: number) => (elapsed > 0 ? ` · ${Math.round((s / elapsed) * 100)}% of the time` : "");
  const one = found.length === 1 ? found[0] : undefined;
  // Searching for something that isn't pinned (and isn't exactly an activity's name... or is):
  // offer to pin it.
  const typed = q.trim();
  const offerPin = canPin && typed && !pinnedKeys.has(key(typed));
  const pinFor = (name: string) => (canPin ? { pinned: pinnedKeys.has(key(name)), onToggle: () => togglePin(name) } : undefined);

  return (
    <Card title="Time spent">
      {problem && <p className="mb-2 text-xs text-danger">{problem}</p>}
      {pinned.length > 0 && !query && (
        <>
          {pinnedRows()}
          <hr className="mb-5 border-line" />
        </>
      )}
      {slices.length > 0 ? (
        <Ring slices={slices} total={pieTotal} tracked={tracked} elapsed={elapsed} range={range} />
      ) : (
        <p className="text-sm text-muted">{pinned.length ? "Nothing else tracked yet." : "Nothing tracked yet."}</p>
      )}

      {/* Every job, folded away to start (open when you came with a search), and how it's sorted:
          a box of its own, a shade darker, inside the card. */}
      <ListBox label="All jobs" open={listOpen} setOpen={setListOpen} sort={sort} setSort={setSort} search={
      <div className="relative min-w-0 flex-1">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">
          <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2.2" />
          <path d="M20 20l-3.5-3.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && setQ("")}
          placeholder={canPin ? "Search, or pin something…" : "Search your activities…"}
          aria-label="Search your activities"
          className="w-full rounded-control border border-line bg-paper py-1.5 pl-9 pr-9 text-sm outline-none transition-colors placeholder:text-muted focus:border-ink [&::-webkit-search-cancel-button]:hidden"
        />
        {q && (
          <button
            type="button"
            onClick={() => setQ("")}
            aria-label="Clear the search"
            className="absolute right-2 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-full text-muted hover:bg-surface hover:text-ink"
          >
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
            </svg>
          </button>
        )}
      </div>
      }>
        <div className="mt-3">
      {offerPin && (
        <button
          type="button"
          onClick={() => {
            togglePin(byKey.get(key(typed))?.name ?? typed);
            setQ("");
          }}
          className="mb-2 flex w-full items-center gap-2 rounded-control px-2 py-1.5 text-left text-sm text-muted transition-colors hover:bg-surface/70 hover:text-ink"
        >
          <PinIcon filled={false} />
          <span>
            Pin “<span className="font-semibold text-ink">{typed}</span>” to the top
            {!byKey.has(key(typed)) && <span> (nothing on it yet: shows 0m)</span>}
          </span>
        </button>
      )}
      {query && (
        <p className="mb-2 text-sm">
          {one ? (
            <>
              <span className="num font-semibold">{hm(one.seconds)}</span> on {one.name}
              <span className="text-muted">{share(one.seconds)}</span>
            </>
          ) : found.length > 1 ? (
            <>
              {found.length} activities match · <span className="num font-semibold">{hm(total)}</span> together
              <span className="text-muted">{share(total)}</span>
            </>
          ) : (
            <span className="text-muted">No activity called “{q.trim()}” here.</span>
          )}
        </p>
      )}
          {query ? (
        <ul>
          {pinned.map((a) => (
            <Row key={`pin-${a.name}`} color={a.color} label={a.name} seconds={a.seconds} max={max} pin={pinFor(a.name)} note={goalNote(a.seconds, metaOf(a.name)?.goal, metaOf(a.name)?.per)} />
          ))}
          {pinned.length > 0 && shownRest.length > 0 && <li aria-hidden="true" className="my-1.5 border-t border-dashed border-line" />}
          {shownRest.map((i) =>
            i.kind === "job" ? (
              <Row key={i.a.name} color={i.a.color} label={i.a.name} seconds={i.a.seconds} max={max} pin={pinFor(i.a.name)} note={goalNote(i.a.seconds, metaOf(i.a.name)?.goal, metaOf(i.a.name)?.per)} />
            ) : (
              <li key={`cat-${i.id}`}>
                <ul>
                  <Row
                    color={i.color}
                    label={`${openCats.has(i.id) ? "▾" : "▸"} ${i.name}`}
                    seconds={i.seconds}
                    max={max}
                    note={goalNote(i.seconds, i.goal, i.per) ?? `${i.jobs.length} job${i.jobs.length === 1 ? "" : "s"}`}
                    onPick={() =>
                      setOpenCats((set) => {
                        const next = new Set(set);
                        if (next.has(i.id)) next.delete(i.id);
                        else next.add(i.id);
                        return next;
                      })
                    }
                  />
                  {openCats.has(i.id) && (
                    <li className="ml-4 border-l border-line pl-3">
                      <ul>
                        {[...i.jobs].sort(sorter).map((a) => (
                          <Row key={a.name} color={a.color} label={a.name} seconds={a.seconds} max={i.seconds} pin={pinFor(a.name)} note={goalNote(a.seconds, metaOf(a.name)?.goal, metaOf(a.name)?.per)} />
                        ))}
                      </ul>
                    </li>
                  )}
                </ul>
              </li>
            ),
          )}
        </ul>
          ) : (
            <JobList slices={slices} total={pieTotal} sort={sort} pinFor={pinFor} />
          )}
        </div>
      </ListBox>
      {hidden.length > 0 && !query && (
        <p className="mt-3 text-xs text-muted">
          Not shown: {hidden.map((a) => a.name).join(", ")} (
          <a href="/account/jobs" className="underline underline-offset-2 hover:text-ink">
            settings
          </a>
          ).
        </p>
      )}
    </Card>
  );
}

// Soft colors for apps whose icon can't be read (no icon, or the picture won't let us look).
const APP_COLORS = ["#8fb3d9", "#e0a27a", "#9cc59a", "#c9a0d6", "#e6c46b", "#86c4bf", "#e49aa6", "#a9b0c9", "#c7b08a", "#9fb8a0"];

// Each app's color, from its icon: the average of its colorful pixels (white and black edges
// left out), toned down a little so it sits with the rest of the page.
function useIconColors(names: string[], icons?: Record<string, string | null>) {
  const [colors, setColors] = useState<Record<string, string>>({});
  const key = names.join("\u0000");
  useEffect(() => {
    let live = true;
    for (const name of names) {
      const src = icons?.[name];
      if (!src) continue;
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.decoding = "async";
      img.onload = () => {
        try {
          const c = document.createElement("canvas");
          c.width = c.height = 24;
          const g = c.getContext("2d", { willReadFrequently: true });
          if (!g) return;
          g.drawImage(img, 0, 0, 24, 24);
          const d = g.getImageData(0, 0, 24, 24).data;
          let r = 0, gr = 0, b = 0, wsum = 0, ar = 0, ag = 0, ab = 0, n = 0;
          for (let p = 0; p < d.length; p += 4) {
            if (d[p + 3] < 200) continue;
            const R = d[p], G = d[p + 1], B = d[p + 2];
            ar += R; ag += G; ab += B; n++;
            const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
            const sat = mx === 0 ? 0 : (mx - mn) / mx;
            if (mx < 40 || (mx > 235 && sat < 0.1)) continue;
            const wt = sat * sat + 0.02;
            r += R * wt; gr += G * wt; b += B * wt; wsum += wt;
          }
          if (!n) return;
          const [R, G, B] = wsum > 1 ? [r / wsum, gr / wsum, b / wsum] : [ar / n, ag / n, ab / n];
          // (Dimmed: toward grey for less shout, and a little toward the page, so they sit with
          // the job colors.)
          const grey = (R + G + B) / 3;
          const mix = (v: number) => Math.round((v * 0.6 + grey * 0.4) * 0.72 + 236 * 0.28);
          if (live) setColors((m) => ({ ...m, [name]: `rgb(${mix(R)}, ${mix(G)}, ${mix(B)})` }));
        } catch {
          // (The picture's host doesn't let us read it: the soft color stays.)
        }
      };
      img.src = src;
    }
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- (the names, joined, are the key)
  }, [key, icons]);
  return colors;
}

// Screen time as a wheel, like the jobs': each app's icon and name round it, the small ones
// together as Other (which opens). The full list folds away below.
function Apps({ apps, icons }: { apps: Stats["apps"]; icons?: Record<string, string | null> }) {
  const [all, setAll] = useState(false);
  const [sort, setSort] = useState<Sort>("most");
  const total = apps.reduce((t, a) => t + a.seconds, 0);
  const colors = useIconColors(
    apps.map((a) => a.app),
    icons,
  );
  const max = Math.max(0, ...apps.map((a) => a.seconds));
  const colorOf = (app: string) => colors[app] ?? APP_COLORS[Math.max(0, apps.findIndex((a) => a.app === app)) % APP_COLORS.length];
  const slices = foldOther(
    apps.map((a) => ({
      key: `app:${a.app}`,
      name: a.app,
      color: colorOf(a.app),
      seconds: a.seconds,
      kind: "job" as const,
      icon: icons?.[a.app] ?? null,
    })),
    total,
  );
  return (
    <Card title="Screen time by app">
      {apps.length === 0 ? (
        <p className="text-sm text-muted">No app use recorded. (It comes from the Shortcuts automation on your phone.)</p>
      ) : (
        <>
          <Ring
            slices={slices}
            total={total}
            label="Share of screen time"
            middle={{ value: hm(total), caption: "screen time" }}
          />
          <ListBox label="All apps" open={all} setOpen={setAll} sort={sort} setSort={setSort}>
            <ul className="mt-2">
              {[...apps].sort((a, b) => (sort === "az" ? a.app.localeCompare(b.app) : sort === "least" ? a.seconds - b.seconds : b.seconds - a.seconds)).map((a) => (
                // Like the iPhone's Screen Time: the icon on the left; name, time and a bar (in
                // the app's color on the wheel) stacked on the right.
                <li key={a.app} className="flex items-center gap-3 py-2">
                  <AppIcon name={a.app} src={icons?.[a.app]} big />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2 text-sm">
                      <span className="min-w-0 flex-1 truncate">{a.app}</span>
                      <span className="num text-muted">{hm(a.seconds)}</span>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line/60">
                      <div className="h-full rounded-full" style={{ background: colorOf(a.app), width: `${max > 0 ? Math.max(2, (a.seconds / max) * 100) : 0}%` }} />
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </ListBox>
        </>
      )}
    </Card>
  );
}

// How many letters two names start with in common.
function sharedStart(a: string, b: string) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

// When there are more than a handful, the bits under 5% go together as Other, but Other is never more than 10% of the circle: while
// it would be, its biggest comes out on its own (a month or a year has dozens of small jobs).
// Inside an opened one, the same, as an Other that doesn't open again.
function foldOther(list: Slice[], total: number, locked = false): Slice[] {
  const sorted = [...list].sort((x, y) => y.seconds - x.seconds);
  // (A handful of slices is easy to read, slivers and all: no Other needed.)
  if (total <= 0 || sorted.length <= 8) return sorted;
  const small = sorted.filter((x) => x.seconds / total < 0.05);
  while (small.length >= 2 && small.reduce((t, x) => t + x.seconds, 0) / total > 0.1) small.shift();
  if (small.length < 2) return sorted;
  const other: Slice = {
    key: locked ? "other:in" : "other",
    name: "Other",
    color: "#b9ab9b",
    seconds: small.reduce((t, x) => t + x.seconds, 0),
    kind: "other",
    locked,
    jobs: small.flatMap((x) => (x.kind === "cat" ? x.jobs!.map((j) => ({ ...j, from: x.name })) : [{ name: x.name, color: x.color, seconds: x.seconds, ...(x.icon !== undefined ? { icon: x.icon } : {}) }])).sort((a, b) => b.seconds - a.seconds),
  };
  return [...sorted.filter((x) => !small.includes(x)), other];
}

// The fold-away list's bar: "> All jobs" (or apps) and how it's sorted.
// The fold-away list: a box of its own, a shade darker, inside the card. Shut, the whole box
// opens it; open, its row has the sort button and (for jobs) the search, faded in.
function ListBox({
  label,
  open,
  setOpen,
  sort,
  setSort,
  search,
  children,
}: {
  label: string;
  open: boolean;
  setOpen: (v: boolean) => void;
  sort: Sort;
  setSort: (s: Sort) => void;
  search?: ReactNode;
  children: ReactNode;
}) {
  const [sortMenu, setSortMenu] = useState(false);
  const sortLabel = SORTS.find((o) => o.id === sort)!.label;
  const menuBox = useRef<HTMLDivElement>(null);
  // (The sort menu shuts when you click anywhere else.)
  useEffect(() => {
    if (!sortMenu) return;
    const away = (e: PointerEvent) => {
      if (!menuBox.current?.contains(e.target as Node)) setSortMenu(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setSortMenu(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [sortMenu]);
  return (
    <div
      onClick={open ? undefined : () => setOpen(true)}
      className={`mt-5 rounded-card border border-line bg-surface/50 p-3 transition-colors sm:p-4 ${open ? "" : "cursor-pointer hover:bg-surface"}`}
    >
    <div className="flex items-center gap-1">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open);
        }}
        aria-expanded={open}
        className="flex shrink-0 items-center gap-1.5 rounded-control px-2 py-1.5 text-sm font-semibold text-muted transition-colors hover:bg-surface hover:text-ink"
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true" className={`transition-transform ${open ? "rotate-90" : ""}`}>
          <path d="M9 5l7 7-7 7" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {label}
      </button>
      <div className={`flex min-w-0 flex-1 items-center gap-2 transition-[opacity,visibility] duration-200 ${open ? "visible opacity-100" : "invisible opacity-0"}`}>
      <div className="relative" ref={menuBox}>
        <button
          type="button"
          onClick={() => setSortMenu((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={sortMenu}
          aria-label={`Sort: ${sortLabel}`}
          title={`Sort: ${sortLabel}`}
          className="grid size-8 place-items-center rounded-control text-muted transition-colors hover:bg-surface hover:text-ink"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        {sortMenu && (
          <div role="menu" className="absolute left-0 top-full z-30 mt-1 w-32 rounded-card bg-paper p-1 text-sm shadow-xl shadow-ink/15 ring-1 ring-line">
            {SORTS.map((o) => (
              <button
                key={o.id}
                type="button"
                role="menuitemradio"
                aria-checked={sort === o.id}
                onClick={() => {
                  setSort(o.id);
                  setSortMenu(false);
                  setOpen(true);
                }}
                className={`flex w-full items-center justify-between rounded-control px-2.5 py-1.5 text-left transition-colors hover:bg-surface ${sort === o.id ? "font-semibold text-ink" : "text-muted"}`}
              >
                {o.label}
                {sort === o.id && <span aria-hidden="true">✓</span>}
              </button>
            ))}
          </div>
        )}
      </div>
      {search}
      </div>
    </div>
    {open && children}
    </div>
  );
}

// ---------- The circle ----------

let measurer: CanvasRenderingContext2D | null = null;
function textWidth(text: string, px: number, family: string) {
  if (typeof document === "undefined") return text.length * px * 0.55;
  measurer ??= document.createElement("canvas").getContext("2d");
  if (!measurer) return text.length * px * 0.55;
  measurer.font = `500 ${px}px ${family}`;
  return measurer.measureText(text).width;
}
type Slice = {
  key: string;
  name: string;
  color: string;
  seconds: number;
  kind: "job" | "cat" | "other";
  locked?: boolean; // (an Other inside an opened one: shown, not opened again)
  icon?: string | null; // (an app's icon: the wheel of screen time)
  note?: GoalNote;
  jobs?: { name: string; color: string; seconds: number; from?: string; icon?: string | null }[]; // (a category's, or what's in Other)
  goal?: number | null;
  per?: "day" | "week";
};

const pctOf = (s: number, total: number) => {
  const p = total > 0 ? (s / total) * 100 : 0;
  return p > 0 && p < 1 ? "<1%" : `${Math.round(p)}%`;
};

// The circle, front and center: each slice its share of what's tracked, its name floating
// beside it (drifting a little), a faint line from the name to its slice. Pointing at a name or
// a slice stops the drift and shows its share and time; a category or Other opens into its jobs.
function Ring({
  slices,
  total,
  tracked = 0,
  elapsed = 0,
  range = "day",
  middle,
  label = "Share of tracked time",
}: {
  tracked?: number; // all of it, pinned ones too (the circle leaves those out)
  elapsed?: number; // how much of the day / week / … has gone by so far
  range?: Range;
  slices: Slice[];
  total: number;
  middle?: { value: string; caption: string }; // (in the hole, when nothing's pointed at: else tracked out of elapsed)
  label?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const [font, setFont] = useState("sans-serif");
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setW(el.clientWidth);
    setFont(getComputedStyle(el).fontFamily);
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [lit, setLit] = useState<string | null>(null);
  // A category (or Other) opened up: the circle is just its jobs, with a way back.
  const [inside, setInside] = useState<string | null>(null);
  const opened = inside ? slices.find((x) => x.key === inside) : undefined;
  const innerOf = (o: Slice): Slice[] =>
    foldOther(
      o.jobs!.map((j) => ({ key: `in:${j.from ?? ""}:${j.name}`, name: j.name, color: j.color, seconds: j.seconds, kind: "job" as const, ...(j.icon !== undefined ? { icon: j.icon } : {}) })),
      o.seconds,
      true,
    );
  const shown: Slice[] = opened ? innerOf(opened) : slices;
  const sum = opened ? opened.seconds : total;

  // Opening a slice (or going back): it grows round the whole circle as its own slices spread
  // out of it, and the rest fade away (backwards, going back). The names come back after.
  const [trans, setTrans] = useState<{ dir: "in" | "out"; key: string; kids: Slice[]; ksum: number } | null>(null);
  const [p, setP] = useState(1);
  useEffect(() => {
    if (!trans) return;
    let raf = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      const q = Math.min(1, (t - t0) / 480);
      setP(q);
      if (q < 1) raf = requestAnimationFrame(step);
      else setTrans(null);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [trans]);
  const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const open = (sl: Slice) => {
    setP(0);
    if (!calm()) setTrans({ dir: "in", key: sl.key, kids: innerOf(sl), ksum: sl.seconds });
    setInside(sl.key);
  };
  const back = () => {
    if (!opened) return;
    setP(0);
    if (!calm()) setTrans({ dir: "out", key: opened.key, kids: shown, ksum: opened.seconds });
    setInside(null);
  };

  // The ring's size: big on a wide screen, smaller on a phone (room for the names either side).
  const narrow = w < 560;
  const Ro = narrow ? Math.max(50, Math.min(w * 0.15, 100)) : 150;
  const thick = Ro * 0.34;
  const R = Ro - thick / 2;
  // (A number in the hole as big as fits across it: shorter ones bigger, never cut off.)
  const hole = (Ro - thick) * 2;
  const fit = (chars: number, withName = false) => Math.max(12, Math.min(hole * (withName ? 0.26 : 0.32), (hole * 0.84) / (Math.max(chars, 2) * 0.6)));

  const gap = shown.length > 1 ? 0.012 : 0;
  const fracs = shown.map((sl) => (sum > 0 ? sl.seconds / sum : 0));
  const starts = fracs.map((_, i) => fracs.slice(0, i).reduce((t, f) => t + f, 0));
  const mids = fracs.map((f, i) => starts[i] + f / 2);
  // Names for the biggest few only (a year can have dozens of jobs, too many to read): the rest
  // are just slices (pointing at one still says what it is, in the middle), all of them listed
  // below.
  const named = new Set(
    shown
      .map((sl, i) => ({ i, sec: sl.seconds }))
      .sort((a, b) => b.sec - a.sec)
      .filter((x) => sum > 0 && x.sec / sum >= 0.006)
      .slice(0, narrow ? 9 : 16)
      .map((x) => x.i),
  );
  // Where each name goes. Its best spot is straight out from its slice, just past the ring. It may
  // go further out along that line (much further for a slice facing left or right, where the
  // room is; less for one facing up or down), or turn a little from it up or down (a few
  // degrees), whichever strays least, until it doesn't sit on another name or the ring. (Names
  // may sit over another's line.) The ones facing most up or down go first: they've the least
  // room; then those facing sideways fill in, going out as far as they need.
  const rowH = narrow ? 26 : 28;
  // (How wide a name is, measured in the page's own font.)
  const widthOf = (sl: Slice) => {
    const textW = textWidth(sl.name, narrow ? 11 : 14, font);
    return Math.ceil(Math.min(textW, narrow ? 84 : 230) + (sl.icon !== undefined ? 24 + 4 + 8 : 8) + 6 + (narrow ? 12 : 16) + 2 + 4);
  };
  // (Where the line ends, in from the name's inner edge: under its dot or icon, so the name sits
  // on the line rather than the line stopping at it.)
  const inset = (sl: Slice) => (sl.icon !== undefined ? (narrow ? 8 : 10) + 12 + 1 : (narrow ? 6 : 8) + 4 + 1);
  type Spot = { i: number; side: 1 | -1; ax: number; ay: number; y: number; x: number; bw: number; bh: number; inn: number };
  type Box = { x: number; y: number; w: number; h: number };
  const spots: Spot[] = [];
  const taken: Box[] = [];
  const gapB = narrow ? 3 : 5;
  const near = Ro + (narrow ? 10 : 18); // (the nearest a name's line end comes to the middle)
  const byNeed = [...named].sort((a, b) => Math.abs(Math.cos(mids[b] * 2 * Math.PI)) - Math.abs(Math.cos(mids[a] * 2 * Math.PI)) || shown[b].seconds - shown[a].seconds);
  for (const i of byNeed) {
    const sl = shown[i];
    const th = mids[i] * 2 * Math.PI;
    const sideways = Math.abs(Math.sin(th)); // (1 facing left or right, 0 facing up or down)
    const bw = widthOf(sl);
    const bh = (narrow && textWidth(sl.name, 11, font) > 84 ? rowH + 12 : rowH) + (sl.icon !== undefined ? 12 : 0);
    const inn = inset(sl);
    const reach = near + (narrow ? 40 : 70) + (narrow ? 60 : 260) * sideways; // (how far out it may go)
    const turn = 8 + 10 * (1 - sideways); // (degrees it may turn up or down: more near the top and bottom)
    const cands: { cost: number; r: number; d: number }[] = [];
    const start = near + (narrow ? 6 : 34) * sideways; // (sideways ones stand further out to begin with)
    for (let r = start; r <= reach; r += 5) for (let d = -turn; d <= turn + 0.01; d += 2) cands.push({ cost: (r - start) / 5 + Math.abs(d) * 1.4, r, d });
    cands.sort((a, b) => a.cost - b.cost);
    let got: Spot | null = null;
    for (const c of cands) {
      const t = th + (c.d * Math.PI) / 180;
      const px = c.r * Math.sin(t), py = -c.r * Math.cos(t);
      const side: 1 | -1 = Math.sin(th) >= 0 ? 1 : -1;
      // (The name's inner edge sits on the spot, its dot right there; level with it.)
      const x0 = side === 1 ? px - inn : px + inn - bw;
      const b: Box = { x: x0, y: py - bh / 2, w: bw, h: bh };
      if (b.x < -w / 2 + 2 || b.x + b.w > w / 2 - 2) continue;
      const nx = Math.max(b.x, Math.min(0, b.x + b.w)), ny = Math.max(b.y, Math.min(0, b.y + b.h));
      if (Math.hypot(nx, ny) < Ro + 4) continue; // (on the ring)
      if (taken.some((o) => b.x < o.x + o.w + gapB && o.x < b.x + b.w + gapB && b.y < o.y + o.h + gapB && o.y < b.y + b.h + gapB)) continue;
      taken.push(b);
      got = { i, side, ax: (Ro - 2) * Math.sin(th), ay: -(Ro - 2) * Math.cos(th), y: py, x: side === 1 ? x0 : -(x0 + bw), bw, bh, inn };
      break;
    }
    if (got) spots.push(got); // (else no room: a slice without its name; pointing at it says what it is)
  }
  const top = Math.min(-Ro, ...spots.map((s) => s.y - s.bh / 2)) - 8;
  const bottom = Math.max(Ro, ...spots.map((s) => s.y + s.bh / 2)) + 8;
  const H = bottom - top;
  const cx = w / 2;
  const cy = -top;
  const at = (f: number, r: number) => [cx + r * Math.sin(f * 2 * Math.PI), cy - r * Math.cos(f * 2 * Math.PI)] as const;
  const arc = (a0: number, a1: number) => {
    if (a1 - a0 >= 0.999) return `M ${cx} ${cy - R} A ${R} ${R} 0 1 1 ${cx - 0.01} ${cy - R}`;
    const [x0, y0] = at(a0, R);
    const [x1, y1] = at(a1, R);
    return `M ${x0} ${y0} A ${R} ${R} 0 ${a1 - a0 > 0.5 ? 1 : 0} 1 ${x1} ${y1}`;
  };
  const labels = spots.map((sp) => {
    const ax = cx + sp.ax, ay = cy + sp.ay;
    const lx = cx + sp.side * (sp.x + sp.inn), ly = cy + sp.y;
    const len = Math.hypot(lx - ax, ly - ay) || 1;
    return {
      sl: shown[sp.i],
      side: sp.side,
      ux: (lx - ax) / len, // (the drift: along its own line)
      uy: (ly - ay) / len,
      ax,
      ay,
      lx,
      ly,
      bx: sp.side === 1 ? cx + sp.x : cx - sp.x - sp.bw,
      by: cy + sp.y - sp.bh / 2,
      bw: sp.bw,
      bh: sp.bh,
    };
  });

  // The drift: each name bobs in and out along its own line, on its own slow loop (so the line
  // only gets a little longer or shorter, never bends). Stops while anything's pointed at, and
  // for anyone who'd rather things didn't move.
  const nameEls = useRef<(HTMLElement | null)[]>([]);
  const lineEls = useRef<(SVGLineElement | null)[]>([]);
  const placed = useRef(labels);
  const still = useRef(false);
  useLayoutEffect(() => {
    placed.current = labels;
    still.current = lit !== null;
  });
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      if (still.current) return;
      placed.current.forEach((l, i) => {
        const speed = 0.7 + ((i * 37) % 10) / 30; // (radians a second: a slow loop, each its own)
        // (Smooth: fractions of a pixel. Not its own layer, so the text is drawn fresh each frame
        // rather than a blurred picture of it sliding.)
        const d = 3.5 * Math.sin((t / 1000) * speed + i * 1.7);
        const dx = d * l.ux, dy = d * l.uy;
        const el = nameEls.current[i];
        // (The tiny turn makes the browser lay the letters out freely rather than snapped to whole
        // pixels, so the words glide with their bubble instead of stepping inside it.)
        if (el) el.style.transform = `translate(${dx.toFixed(3)}px, ${dy.toFixed(3)}px) rotate(0.02deg)`;
        const ln = lineEls.current[i];
        if (ln) {
          ln.setAttribute("x2", (l.lx + dx).toFixed(2));
          ln.setAttribute("y2", (l.ly + dy).toFixed(2));
        }
      });
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const litSl = lit ? shown.find((x) => x.key === lit) : undefined;
  const pick = (sl: Slice) => {
    if (sl.kind === "job" || sl.locked) return setLit((k) => (k === sl.key ? null : sl.key)); // (a tap, on a phone)
    setLit(null);
    open(sl);
  };

  return (
    <div ref={box} className="relative w-full select-none" style={{ height: w ? H : 320 }}>
      {w > 0 && (
        <>
          <svg width={w} height={H} className="absolute inset-0 overflow-visible" role="img" aria-label={label}>
            {labels.map((l, i) => (
              <line
                key={`ln-${l.sl.key}`}
                ref={(el) => {
                  lineEls.current[i] = el;
                }}
                x1={l.ax}
                y1={l.ay}
                x2={l.lx}
                y2={l.ly}
                stroke="currentColor"
                strokeWidth={lit === l.sl.key ? 2.5 : 2}
                strokeLinecap="round"
                className={`text-muted transition-opacity ${trans ? "opacity-0 duration-0" : `duration-300 ${lit === l.sl.key ? "opacity-90" : lit ? "opacity-15" : "opacity-50"}`}`}
              />
            ))}
            <circle cx={cx} cy={cy} r={R} fill="none" stroke="var(--surface)" strokeWidth={thick} />
            {trans && (() => {
              // (The outer circle, and where the opened slice sits in it.)
              const outer = slices;
              const of = outer.map((sl) => (total > 0 ? sl.seconds / total : 0));
              const os = of.map((_, i) => of.slice(0, i).reduce((t, f) => t + f, 0));
              const k = outer.findIndex((x) => x.key === trans.key);
              const s0 = k >= 0 ? os[k] : 0, s1 = k >= 0 ? os[k] + of[k] : 1;
              const raw = trans.dir === "in" ? p : 1 - p;
              const e = raw < 0.5 ? 4 * raw ** 3 : 1 - (-2 * raw + 2) ** 3 / 2;
              const g = gap;
              const kf = trans.kids.map((x) => (trans.ksum > 0 ? x.seconds / trans.ksum : 0));
              const ks = kf.map((_, i) => kf.slice(0, i).reduce((t, f) => t + f, 0));
              return (
                <g className="pointer-events-none">
                  {outer.map((sl, i) =>
                    i === k ? null : (
                      <path key={`o-${sl.key}`} d={arc(os[i] + g / 2, Math.max(os[i] + of[i] - g / 2, os[i] + g / 2 + 0.002))} fill="none" stroke={sl.color} strokeWidth={thick} opacity={Math.max(0, 1 - e * 1.6)} />
                    ),
                  )}
                  {trans.kids.map((sl, i) => {
                    const st = s0 + ks[i] * (s1 - s0) + (ks[i] - (s0 + ks[i] * (s1 - s0))) * e;
                    const fr = kf[i] * (s1 - s0) + (kf[i] - kf[i] * (s1 - s0)) * e;
                    const gg = Math.min(g, fr * 0.4);
                    return <path key={`k-${sl.key}`} d={arc(st + gg / 2, Math.max(st + fr - gg / 2, st + gg / 2 + 0.001))} fill="none" stroke={sl.color} strokeWidth={thick} />;
                  })}
                </g>
              );
            })()}
            {!trans && shown.map((sl, i) => {
              const a0 = starts[i] + gap / 2;
              const a1 = Math.max(starts[i] + fracs[i] - gap / 2, a0 + 0.002);
              return (
                <path
                  key={sl.key}
                  d={arc(a0, a1)}
                  fill="none"
                  stroke={sl.color}
                  strokeWidth={lit === sl.key ? thick + 10 : thick}
                  opacity={lit && lit !== sl.key ? 0.3 : 1}
                  className="cursor-pointer transition-[opacity,stroke-width] duration-150"
                  onPointerEnter={() => setLit(sl.key)}
                  onPointerLeave={() => setLit(null)}
                  onClick={() => pick(sl)}
                >
                  <title>{`${sl.name}: ${hm(sl.seconds)} (${pctOf(sl.seconds, sum)})`}</title>
                </path>
              );
            })}
          </svg>

          {/* In the hole: what's pointed at, or what's opened, or tracked so far. */}
          <div
            className="pointer-events-none absolute flex flex-col items-center justify-center text-center"
            style={{ left: cx - (R - thick / 2) * 0.86, top: cy - (R - thick / 2) * 0.86, width: (R - thick / 2) * 1.72, height: (R - thick / 2) * 1.72 }}
          >
            {litSl ? (
              <>
                <span className="line-clamp-2 break-words text-xs leading-tight text-muted">{litSl.name}</span>
                <span className="num whitespace-nowrap font-display font-semibold leading-none tracking-tight" style={{ fontSize: fit(hm(litSl.seconds).length, true) }}>
                  {hm(litSl.seconds)}
                </span>
              </>
            ) : opened ? (
              <>
                <span className="line-clamp-2 break-words text-xs leading-tight text-muted">{opened.name}</span>
                <span className="num whitespace-nowrap font-display font-semibold leading-none tracking-tight" style={{ fontSize: fit(hm(opened.seconds).length, true) }}>
                  {hm(opened.seconds)}
                </span>
                <button
                  type="button"
                  onClick={back}
                  className="pointer-events-auto mt-1 rounded-full px-2 py-0.5 text-xs font-semibold text-muted transition-colors hover:bg-surface hover:text-ink"
                >
                  ← Back
                </button>
              </>
            ) : (
              (() => {
                // (Tracked out of the time gone by: hours for a day or week, days for a month or year.)
                const main = middle ? middle.value : amount(tracked, range);
                const rest = middle ? "" : `/${amount(elapsed, range)}`;
                return (
                  <>
                    <span className={`num whitespace-nowrap font-display font-semibold tracking-tight ${narrow ? "text-lg" : "text-4xl"}`}>
                      {main}
                      {rest && <span className={`font-medium text-muted ${narrow ? "text-xs" : "text-xl"}`}>{rest}</span>}
                    </span>
                    <span className={`text-muted ${narrow ? "text-[10px] leading-tight" : "text-xs"}`}>
                      {middle ? middle.caption : range === "day" || range === "week" ? "hours tracked" : "days tracked"}
                    </span>
                  </>
                );
              })()
            )}
          </div>

          {/* The names. */}
          {labels.map((l, i) => {
            const on = lit === l.sl.key;
            return (
              <div
                key={`nm-${l.sl.key}`}
                ref={(el) => {
                  nameEls.current[i] = el;
                }}
                className={`absolute flex transition-opacity duration-300 ${trans ? "pointer-events-none opacity-0" : "opacity-100"} ${on ? "z-20" : "z-10"} ${l.side === 1 ? "justify-start" : l.side === -1 ? "justify-end" : `justify-center ${l.uy < 0 ? "items-end" : "items-start"}`}`}
                style={{ left: Math.round(l.bx), top: Math.round(l.by), width: l.bw, height: l.bh }}
              >
                <button
                  type="button"
                  onPointerEnter={() => setLit(l.sl.key)}
                  onPointerLeave={() => setLit(null)}
                  onFocus={() => setLit(l.sl.key)}
                  onBlur={() => setLit(null)}
                  onClick={() => pick(l.sl)}
                  aria-label={`${l.sl.name}: ${hm(l.sl.seconds)}, ${pctOf(l.sl.seconds, sum)}`}
                  className={`flex [text-rendering:geometricPrecision] ${on ? "max-w-none" : "max-w-full"} items-center self-center rounded-full border bg-paper text-xs ${l.sl.icon !== undefined ? "gap-2 py-1.5" : "gap-1.5 py-0.5"} transition-[opacity,box-shadow,border-color] ${narrow ? `${l.sl.icon !== undefined ? "px-2" : "px-1.5"} text-[11px] leading-tight` : `whitespace-nowrap ${l.sl.icon !== undefined ? "px-2.5" : "px-2"} sm:text-sm`} ${
                    l.side === -1 ? "flex-row-reverse" : ""
                  } ${on ? "border-ink/30 shadow-md" : lit ? "border-line opacity-40" : "border-line"}`}
                >
                  {l.sl.icon !== undefined ? (
                    <AppIcon name={l.sl.name} src={l.sl.icon} />
                  ) : (
                    <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: l.sl.color }} />
                  )}
                  <span className={`min-w-0 font-medium ${narrow ? `line-clamp-2 ${l.side === -1 ? "text-right" : "text-left"}` : "truncate"}`}>{l.sl.name}</span>
                  {on && <span className="num shrink-0 text-muted">{pctOf(l.sl.seconds, sum)}</span>}
                </button>
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}

// Every job, below the circle (folded away to start): in the order picked, a category or
// Other opening to show what's in it.
function JobList({
  slices,
  total,
  sort,
  pinFor,
}: {
  slices: Slice[];
  total: number;
  sort: Sort;
  pinFor: (name: string) => { pinned: boolean; onToggle: () => void } | undefined;
}) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (k: string) =>
    setOpen((set) => {
      const next = new Set(set);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  const other = slices.find((x) => x.kind === "other");
  const listed = slices
    .filter((x) => x.kind !== "other")
    .sort((a, b) => (sort === "az" ? a.name.localeCompare(b.name) : sort === "least" ? a.seconds - b.seconds : b.seconds - a.seconds));
  if (other) listed.push(other);
  const [all, setAll] = useState(false);
  const rows = all ? listed : listed.slice(0, LIST);

  return (
      <div className="min-w-0">
        <ul className="flex flex-col">
          {rows.map((sl) => {
            const opens = sl.kind !== "job";
            const isOpen = open.has(sl.key);
            const pin = sl.kind === "job" ? pinFor(sl.name) : undefined;
            const body = (
              <span className="flex items-baseline gap-2.5 text-sm">
                <span aria-hidden="true" className="size-2.5 shrink-0 translate-y-[-1px] self-center rounded-full" style={{ background: sl.color }} />
                <span className="min-w-0 flex-1 truncate">
                  {sl.name}
                  {opens && (
                    <span className="ml-1.5 text-xs text-muted">
                      {sl.jobs!.length} {sl.jobs!.length === 1 ? "job" : "jobs"} {isOpen ? "▾" : "▸"}
                    </span>
                  )}
                </span>
                {sl.note && <NoteText note={sl.note} className="hidden sm:inline-flex" />}
                <span className="num w-10 text-right text-xs text-muted">{pctOf(sl.seconds, total)}</span>
                <span className="num w-[4.75rem] whitespace-nowrap text-right font-semibold">{hm(sl.seconds)}</span>
              </span>
            );
            return (
              <li key={sl.key} className="group">
                <div className="-mx-2 flex items-center rounded-control transition-colors hover:bg-surface/80">
                  {opens ? (
                    <button type="button" onClick={() => toggle(sl.key)} aria-expanded={isOpen} className="min-w-0 flex-1 px-2 py-2 text-left">
                      {body}
                    </button>
                  ) : (
                    <div className="min-w-0 flex-1 px-2 py-2">{body}</div>
                  )}
                  {pin ? (
                    <button
                      type="button"
                      onClick={pin.onToggle}
                      aria-label={pin.pinned ? `Unpin ${sl.name}` : `Pin ${sl.name} to the top`}
                      title={pin.pinned ? "Unpin" : "Pin to the top"}
                      className={`grid size-8 shrink-0 place-items-center rounded-full transition hover:bg-surface hover:text-ink focus-visible:opacity-100 ${
                        pin.pinned ? "text-ink" : "text-muted opacity-0 group-hover:opacity-100"
                      }`}
                    >
                      <PinIcon filled={pin.pinned} />
                    </button>
                  ) : (
                    <span className="size-8 shrink-0" />
                  )}
                </div>
                {opens && isOpen && (
                  <ul className="mb-1 ml-1 border-l border-line pl-4">
                    {sl.jobs!.map((j) => (
                      <li key={`${j.from ?? ""}${j.name}`} className="flex items-baseline gap-2.5 py-1 pr-10 text-sm">
                        <span aria-hidden="true" className="size-2 shrink-0 self-center rounded-full" style={{ background: j.color }} />
                        <span className="min-w-0 flex-1 truncate">
                          {j.name}
                          {j.from && <span className="ml-1.5 text-xs text-muted">in {j.from}</span>}
                        </span>
                        <span className="num w-10 text-right text-xs text-muted">{pctOf(j.seconds, total)}</span>
                        <span className="num w-[4.75rem] whitespace-nowrap text-right text-muted">{hm(j.seconds)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
        {listed.length > LIST && (
          <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-sm text-muted underline-offset-4 hover:text-ink hover:underline">
            {all ? "Show fewer" : `Show all ${listed.length}`}
          </button>
        )}
      </div>
  );
}
