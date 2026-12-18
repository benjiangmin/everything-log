"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { APIProvider, Map as GoogleMap, useMap, useMapsLibrary } from "@vis.gl/react-google-maps";
import { readDark, readDarkServer, subscribeDark } from "@/components/ui/theme";
import { useMapLook } from "@/mbm/mapLook";
import type { JobPlace, JobStat, JobStats, Range } from "@/mbm/stats";
import { AVERAGE_OVER } from "@/mbm/jobAverage";
import { JOBS_COOKIE, type JobPrefs } from "@/mbm/jobPrefs";
import { groundFor, HtmlMarker, KEY, stylesFor } from "./mapBits";
import { VIEW_COLOR } from "./StatsNav";
import { RANGE_COLOR } from "./RangeRail";

// Stats → Jobs: each job in a day / week / month / year, as a card like Places': a little map of
// where you did it on top (a dot at each place, as big as the time there), then how much (time,
// sessions, the usual and the longest session), how often (days done, days in a row), and against
// your average day / week / … of it. Its own span (Day / Week / Month / Year: the whole of it), all
// or just your pinned jobs, sorted by time, sessions or most recent; search by name; and a line
// saying, in words, just what you're looking at. Top 5 first, then more on request.

type Sort = "time" | "sessions" | "recent";
const SORTS: { id: Sort; label: string }[] = [
  { id: "time", label: "Time" },
  { id: "sessions", label: "Sessions" },
  { id: "recent", label: "Recent" },
];
const ORDERS = [
  { id: "most", label: "Most" },
  { id: "least", label: "Least" },
] as const;
const FIRST = 5;
const MORE = 6;

const hm = (seconds: number) => {
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${Math.max(1, mins)}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h.toLocaleString()}h ${m}m` : `${h.toLocaleString()}h`;
};
const SPAN: Record<Range, string> = { day: "today", week: "this week", month: "this month", year: "this year" };
const SHOWS = [
  { id: "all", label: "All" },
  { id: "pinned", label: "Pinned" },
] as const;
function saveJobPrefs(p: JobPrefs) {
  document.cookie = `${JOBS_COOKIE}=${encodeURIComponent(JSON.stringify(p))}; path=/; max-age=31536000; samesite=lax`;
}
const isLight = (hex: string) => {
  const n = parseInt(hex.replace("#", "").padEnd(6, "0").slice(0, 6), 16);
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255 > 0.62;
};

export default function JobStatsView({
  stats,
  range,
  isNow,
  title,
  spans,
  saved = null,
}: {
  stats: JobStats;
  range: Range;
  isNow: boolean;
  title: string; // (the period, in words: "Week of Dec 14", "December 2026"…)
  spans: Record<Range, string>; // (a link to each span, the same day in it)
  saved?: JobPrefs | null;
}) {
  const [show, setShow] = useState<"all" | "pinned">(saved?.show ?? "all");
  const [sort, setSort] = useState<Sort>(saved?.sort ?? "time");
  const [order, setOrder] = useState<"most" | "least">(saved?.order ?? "most");
  useEffect(() => saveJobPrefs({ range, show, sort, order }), [range, show, sort, order]);
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(FIRST);
  const query = q.trim().toLowerCase();
  const list = useMemo(() => {
    const found = stats.jobs.filter((j) => (show === "all" || j.pinned) && (!query || j.name.toLowerCase().includes(query)));
    const most = (a: JobStat, b: JobStat) =>
      sort === "sessions" ? b.sessions - a.sessions || b.seconds - a.seconds : sort === "recent" ? b.last.localeCompare(a.last) : b.seconds - a.seconds;
    return found.sort((a, b) => (order === "most" ? most(a, b) : most(b, a)));
  }, [stats.jobs, show, query, sort, order]);
  const span = isNow ? SPAN[range] : `that ${range}`;
  const ordered =
    sort === "time" ? (order === "most" ? "most time" : "least time") : sort === "sessions" ? (order === "most" ? "most sessions" : "fewest sessions") : order === "most" ? "most recent" : "least recent";

  return (
    <div className="mt-6 flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <Spans spans={spans} range={range} />
        <Choice label="Show" options={SHOWS} value={show} onPick={setShow} />
        <Choice label="Sort by" options={SORTS} value={sort} onPick={setSort} />
        <Choice label="Order" options={ORDERS} value={order} onPick={setOrder} />
      </div>
      <Memo
        color={VIEW_COLOR.jobs}
        what={`${list.length} ${show === "pinned" ? "pinned " : ""}${list.length === 1 ? "job" : "jobs"}`}
        query={q.trim()}
        range={range}
        isNow={isNow}
        title={title}
        order={ordered}
      />
      <div className="relative">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted">
          <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2.2" />
          <path d="M20 20l-3.5-3.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && setQ("")}
          placeholder="Find a job"
          aria-label="Find a job"
          className="w-full rounded-full border border-line bg-paper py-3 pl-11 pr-4 outline-none transition-colors placeholder:text-muted focus:border-ink"
        />
      </div>

      {list.length === 0 ? (
        <p className="rounded-card bg-surface px-6 py-12 text-center text-muted">
          {query ? `Nothing ${span} is called “${q.trim()}”.` : show === "pinned" ? `None of your pinned jobs ${span}.` : `No jobs ${span}.`}
        </p>
      ) : (
        <>
          {KEY ? (
            <APIProvider apiKey={KEY}>
              <Grid list={list.slice(0, query ? list.length : shown)} span={span} sort={sort} range={range} daysSoFar={stats.daysSoFar} />
            </APIProvider>
          ) : (
            <Grid list={list.slice(0, query ? list.length : shown)} span={span} sort={sort} range={range} daysSoFar={stats.daysSoFar} />
          )}
          {!query && list.length > shown && (
            <div className="flex items-center justify-center gap-2">
              <button type="button" onClick={() => setShown((n) => n + MORE)} className="rounded-full bg-surface px-5 py-2.5 text-sm font-semibold transition-colors hover:bg-line/70">
                Show more
              </button>
              <button type="button" onClick={() => setShown(list.length)} className="rounded-full px-5 py-2.5 text-sm font-semibold text-muted transition-colors hover:bg-surface hover:text-ink">
                Show all {list.length}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// The span: Day / Week / Month / Year, each the whole of it (links: the page is worked out for it).
// In the side menu's colors: each tinted its own, the picked one solid.
export function Spans({ spans, range }: { spans: Record<Range, string>; range: Range }) {
  return (
    <div role="radiogroup" aria-label="Span" className="flex items-center gap-2 text-sm">
      <span className="text-muted">Span</span>
      <div className="flex gap-1">
        {(["day", "week", "month", "year"] as const).map((r) => {
          const on = r === range;
          const c = RANGE_COLOR[r];
          return (
            <Link
              key={r}
              href={spans[r]}
              role="radio"
              aria-checked={on}
              className={`rounded-[10px] px-3 py-1.5 font-semibold capitalize transition-[transform,background-color] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${on ? "text-[#fbf6ef]" : "hover:-translate-y-px"}`}
              style={on ? { background: c, boxShadow: `0 6px 16px -8px ${c}`, outlineColor: c } : { background: `${c}1a`, color: c, outlineColor: c }}
            >
              {r}
            </Link>
          );
        })}
      </div>
    </div>
  );
}

// What you're looking at, in words: how many, of what, when (in that span's color), and in what
// order. Its own box, in the page's color, just over the search.
export function Memo({
  color,
  what,
  query,
  range,
  isNow,
  title,
  order,
}: {
  color: string; // (the page's)
  what: string; // ("3 pinned jobs")
  query: string;
  range: Range;
  isNow: boolean;
  title: string;
  order: string; // ("most time")
}) {
  const when = isNow ? SPAN[range] : title;
  return (
    <div aria-live="polite" className="flex items-center gap-3 rounded-[14px] px-4 py-3" style={{ background: `${color}14` }}>
      <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-[10px] text-[#fbf6ef]" style={{ background: color }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      </span>
      <p className="text-[15px] leading-snug text-ink">
        You&rsquo;re looking at <b style={{ color }}>{what}</b>
        {query && (
          <>
            {" "}
            named like <b>&ldquo;{query}&rdquo;</b>
          </>
        )}{" "}
        {isNow ? "" : range === "day" ? "on " : "in "}
        <b style={{ color: RANGE_COLOR[range] }}>{when}</b>
        {isNow && range !== "day" && <span className="text-muted"> ({title})</span>}, with the <b>{order}</b> first.
      </p>
    </div>
  );
}

// A row of buttons, one chosen (a category's with its color dot).
function Choice<T extends string>({ label, options, value, onPick }: { label: string; options: readonly { id: T; label: string; color?: string }[]; value: T; onPick: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex min-w-0 items-center gap-2 text-sm">
      <span className="shrink-0 text-muted">{label}</span>
      <div className="flex flex-wrap rounded-control bg-surface p-1">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={value === o.id}
            onClick={() => onPick(o.id)}
            className={`flex items-center gap-1.5 rounded-[9px] px-3 py-1.5 font-semibold transition-colors ${value === o.id ? "bg-paper text-ink shadow-sm" : "text-muted hover:text-ink"}`}
          >
            {o.color && <span aria-hidden="true" className="size-2 rounded-full" style={{ background: o.color }} />}
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Grid({ list, span, sort, range, daysSoFar }: { list: JobStat[]; span: string; sort: Sort; range: Range; daysSoFar: number }) {
  return (
    <ol className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {list.map((j, i) => {
        const avg = j.seconds / Math.max(1, j.sessions);
        return (
          <li key={j.id} className="overflow-hidden rounded-card border border-line bg-paper">
            {KEY && j.places.length > 0 ? <WhereMap job={j} /> : <NoMap job={j} />}
            <div className="p-5">
              <div className="flex items-center gap-3">
                <span className="num text-lg font-semibold text-muted">{i + 1}</span>
                <span aria-hidden="true" className="size-3 shrink-0 rounded-full" style={{ background: j.color }} />
                <h2 className="min-w-0 flex-1 truncate font-display text-2xl font-semibold tracking-tight">{j.name}</h2>
                {j.pinned && (
                  <span title="Pinned" className="shrink-0 text-muted">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 17v5M8 3h8l-1 6 3 3v2H6v-2l3-3z" />
                    </svg>
                  </span>
                )}
              </div>
              {/* The big number: what it's sorted by (time, unless sessions). */}
              <p className="mt-3 flex items-baseline gap-2">
                <span className="num font-display text-5xl font-semibold leading-none" style={{ color: VIEW_COLOR.jobs }}>
                  {sort === "sessions" ? j.sessions : hm(j.seconds)}
                </span>
                <span className="text-muted">{sort === "sessions" ? `${j.sessions === 1 ? "session" : "sessions"} ${span}` : span}</span>
              </p>
              {/* Against your average day / week / … of it (over the ones you did it in, recently). */}
              <Against job={j} range={range} />
              {/* How it went: sessions, the usual and the longest; days done, days in a row. */}
              <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line pt-4 text-sm">
                <Fact label={sort === "sessions" ? "Time" : "Sessions"} value={sort === "sessions" ? hm(j.seconds) : String(j.sessions)} />
                <Fact label="Usual session" value={hm(avg)} />
                <Fact label="Longest" value={hm(j.longest)} />
                {range === "day" ? (
                  <Fact label="Places" value={String(j.places.length || "None")} />
                ) : (
                  <Fact label="Days done" value={`${j.days} of ${daysSoFar}`} />
                )}
                {range !== "day" && <Fact label="Days in a row" value={j.streak > 1 ? `${j.streak} days` : "None yet"} />}
                {range !== "day" && <Fact label="Places" value={String(j.places.length || "None")} />}
              </dl>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

const UNIT: Record<Range, [string, string]> = { day: ["day", "days"], week: ["week", "weeks"], month: ["month", "months"], year: ["year", "years"] };
function Against({ job, range }: { job: JobStat; range: Range }) {
  const [one, many] = UNIT[range];
  const over = AVERAGE_OVER[range];
  if (job.average === null)
    // (Too few to say: how many it was done in, and over what.)
    return (
      <p className="mt-2 text-sm text-muted">
        Not enough for an average yet: {job.doneIn} {job.doneIn === 1 ? one : many} {over.count === null ? "before this one" : `in ${over.label}`}
      </p>
    );
  const change = job.seconds - job.average;
  return (
    <div className="mt-2 text-sm">
      <p className="flex items-center gap-1.5">
        {Math.abs(change) < 60 ? (
          <span className="text-muted">Right on your average {one}</span>
        ) : (
          <>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={change > 0 ? "text-[#3f7d4e]" : "text-[#a3473a]"}>
              {change > 0 ? <path d="M12 19V5M6 11l6-6 6 6" /> : <path d="M12 5v14M6 13l6 6 6-6" />}
            </svg>
            <span className="num font-semibold">{hm(Math.abs(change))}</span>
            <span className="text-muted">
              {change > 0 ? "more" : "less"} than your average {one}
            </span>
          </>
        )}
      </p>
      <p className="mt-0.5 text-xs text-muted">
        Average {hm(job.average)} a {one}, over the {job.doneIn} {many} you did it in {over.label}
      </p>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="num truncate font-semibold">{value}</dd>
    </div>
  );
}

// No places for it (all on the move, or no location then): its color and its letter instead.
function NoMap({ job }: { job: JobStat }) {
  const light = isLight(job.color);
  return (
    <div className="relative grid h-44 place-items-center border-b border-line" style={{ background: job.color, color: light ? "#2b1c14" : "#fff" }}>
      <span className="font-display text-6xl font-bold opacity-90">{(job.name.trim()[0] ?? "?").toUpperCase()}</span>
      <span className="absolute bottom-3 left-4 text-xs font-semibold opacity-80">No places recorded</span>
    </div>
  );
}

// Where: a still map, fit to the places it was done at, each a dot in the job's color, as big as
// its share of the time (the biggest named).
function WhereMap({ job }: { job: JobStat }) {
  const look = useMapLook();
  const dark = useSyncExternalStore(subscribeDark, readDark, readDarkServer);
  const ground = groundFor(look, dark);
  const top = job.places[0];
  return (
    <div className="h-44 border-b border-line" style={{ background: ground }} aria-hidden="true">
      <GoogleMap
        key={`${look}-${dark}`}
        styles={stylesFor(16, dark, look)}
        backgroundColor={ground}
        defaultCenter={{ lat: top.lat, lng: top.lng }}
        defaultZoom={16}
        gestureHandling="none"
        keyboardShortcuts={false}
        disableDefaultUI
        clickableIcons={false}
      >
        <FitTo places={job.places} />
        {job.places.map((p, i) => (
          <Dot key={p.id} place={p} share={p.seconds / Math.max(1, top.seconds)} color={job.color} named={i === 0} />
        ))}
      </GoogleMap>
    </div>
  );
}

function FitTo({ places }: { places: JobPlace[] }) {
  const map = useMap();
  const core = useMapsLibrary("core");
  useEffect(() => {
    if (!map || !core) return;
    if (places.length === 1) {
      map.setCenter(places[0]);
      map.setZoom(16);
      return;
    }
    const b = new core.LatLngBounds();
    for (const p of places) b.extend(p);
    map.fitBounds(b, 36);
    // (Not too close in, even when they're all on one block.)
    const once = map.addListener("idle", () => {
      if ((map.getZoom() ?? 16) > 17) map.setZoom(17);
      once.remove();
    });
    return () => once.remove();
  }, [map, core, places]);
  return null;
}

function Dot({ place, share, color, named }: { place: JobPlace; share: number; color: string; named: boolean }) {
  const size = Math.round(10 + 22 * Math.sqrt(share));
  return (
    <HtmlMarker position={place} zIndex={named ? 3 : 2} passive>
      <span className="flex flex-col items-center" style={{ transform: `translateY(${size / 2}px)` }}>
        {named && place.name && (
          <span className="mb-1 max-w-[10rem] truncate whitespace-nowrap rounded-full bg-[#3e281b] px-2 py-0.5 text-[11px] font-semibold text-[#faf6f0] shadow-sm">{place.name}</span>
        )}
        <span className="block rounded-full border-2 border-white shadow" style={{ width: size, height: size, background: color, opacity: 0.9 }} />
      </span>
    </HtmlMarker>
  );
}
