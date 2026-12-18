"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { APIProvider, Map, useMap, useMapsLibrary } from "@vis.gl/react-google-maps";
import { readDark, readDarkServer, subscribeDark } from "@/components/ui/theme";
import { useMapLook, useRouteColor } from "@/mbm/mapLook";
import { paintOf, type Paint } from "@/mbm/mapLooks";
import type { PlaceStat, Range } from "@/mbm/stats";
import { PLACES_COOKIE, type PlacePrefs } from "@/mbm/placePrefs";
import { groundFor, KEY, stylesFor } from "./mapBits";
import { VIEW_COLOR } from "./StatsNav";
import { Spans } from "./JobStatsView";

// Stats → Places: the places you went to most in a day / week / month / year, as big cards with
// a little map of each (its building outlined). Top 5 first, then more on request. Sort by visits,
// time there, or most recent; search by name.

type Sort = "visits" | "time" | "recent";
const SORTS: { id: Sort; label: string }[] = [
  { id: "visits", label: "Visits" },
  { id: "time", label: "Time" },
  { id: "recent", label: "Recent" },
];
const SHOWS = [
  { id: "named", label: "Named" },
  { id: "unnamed", label: "Unnamed" },
  { id: "all", label: "All" },
] as const;
const ORDERS = [
  { id: "most", label: "Most" },
  { id: "least", label: "Least" },
] as const;
function savePlacePrefs(p: PlacePrefs) {
  document.cookie = `${PLACES_COOKIE}=${encodeURIComponent(JSON.stringify(p))}; path=/; max-age=31536000; samesite=lax`;
}

const FIRST = 5;
const MORE = 6;

const hm = (seconds: number) => {
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${Math.max(1, mins)}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h.toLocaleString()}h ${m}m` : `${h.toLocaleString()}h`;
};
const when = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const SPAN: Record<Range, string> = { day: "today", week: "this week", month: "this month", year: "this year" };

export default function PlaceStatsView({
  places,
  range,
  isNow,
  saved = null,
  title,
  spans,
}: {
  places: PlaceStat[];
  range: Range;
  isNow: boolean;
  saved?: PlacePrefs | null;
  title: string; // (the period, in words)
  spans: Record<Range, string>; // (a link to each span, the same day in it)
}) {
  const [sort, setSort] = useState<Sort>(saved?.sort ?? "visits");
  const [order, setOrder] = useState<"most" | "least">(saved?.order ?? "most");
  const [show, setShow] = useState<"named" | "unnamed" | "all">(saved?.show ?? "named");
  useEffect(() => savePlacePrefs({ range, show, sort, order }), [range, show, sort, order]);
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(FIRST);
  const query = q.trim().toLowerCase();
  const list = useMemo(() => {
    const found = places.filter((p) => (show === "all" || p.named === (show === "named")) && (!query || p.name.toLowerCase().includes(query)));
    const most = (a: PlaceStat, b: PlaceStat) =>
      sort === "time" ? b.seconds - a.seconds || b.visits - a.visits : sort === "recent" ? b.last.localeCompare(a.last) : b.visits - a.visits || b.seconds - a.seconds;
    return found.sort((a, b) => (order === "most" ? most(a, b) : most(b, a)));
  }, [places, query, sort, order, show]);
  const span = isNow ? SPAN[range] : `that ${range}`;
  // What you're looking at, in words.
  const memo = [
    `${list.length} ${show === "named" ? "of your places" : show === "unnamed" ? (list.length === 1 ? "unnamed stop" : "unnamed stops") : list.length === 1 ? "place" : "places"}`,
    query ? `called “${q.trim()}”` : "",
    `${isNow ? SPAN[range] : `${range === "day" ? "on" : "in"} ${title}`}${isNow && range !== "day" ? ` (${title})` : ""},`,
    sort === "time" ? (order === "most" ? "most time first" : "least time first") : sort === "visits" ? (order === "most" ? "most visits first" : "fewest visits first") : order === "most" ? "most recent first" : "least recent first",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="mt-6 flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <Spans spans={spans} range={range} color={VIEW_COLOR.places} />
        <Choice label="Show" options={SHOWS} value={show} onPick={setShow} />
        <Choice label="Sort by" options={SORTS} value={sort} onPick={setSort} />
        <Choice label="Order" options={ORDERS} value={order} onPick={setOrder} />
      </div>
      <p className="-mb-2 px-1 text-sm text-muted" aria-live="polite">
        Showing {memo}.
      </p>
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
          placeholder="Find a place"
          aria-label="Find a place"
          className="w-full rounded-full border border-line bg-paper py-3 pl-11 pr-4 outline-none transition-colors placeholder:text-muted focus:border-ink"
        />
      </div>

      {list.length === 0 ? (
        <p className="rounded-card bg-surface px-6 py-12 text-center text-muted">
          {query ? `Nothing ${span} is called “${q.trim()}”.` : show === "unnamed" ? `No unnamed stops ${span}.` : show === "named" ? `No visits to your places ${span}.` : `No stops ${span}.`}
        </p>
      ) : (
        <>
          {KEY ? (
            <APIProvider apiKey={KEY}>
              <Grid list={list.slice(0, query ? list.length : shown)} span={span} sort={sort} />
            </APIProvider>
          ) : (
            <Grid list={list.slice(0, query ? list.length : shown)} span={span} sort={sort} />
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

// A row of buttons, one chosen.
function Choice<T extends string>({ label, options, value, onPick }: { label: string; options: readonly { id: T; label: string }[]; value: T; onPick: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex items-center gap-2 text-sm">
      <span className="text-muted">{label}</span>
      <div className="flex rounded-control bg-surface p-1">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={value === o.id}
            onClick={() => onPick(o.id)}
            className={`rounded-[9px] px-3 py-1.5 font-semibold transition-colors ${value === o.id ? "bg-paper text-ink shadow-sm" : "text-muted hover:text-ink"}`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Grid({ list, span, sort }: { list: PlaceStat[]; span: string; sort: Sort }) {
  return (
    <ol className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {list.map((p, i) => (
        <li key={p.id} className="overflow-hidden rounded-card border border-line bg-paper">
          {KEY && <PlaceMap place={p} />}
          <div className="p-5">
            <div className="flex items-center gap-3">
              <span className="num text-lg font-semibold text-muted">{i + 1}</span>
              <h2 className={`min-w-0 flex-1 truncate font-display text-2xl font-semibold tracking-tight ${p.named ? "" : "text-muted"}`}>{p.name}</h2>
              <Link
                href={`/account/places?open=${p.open}`}
                aria-label={`${p.name} in Settings`}
                title={p.named ? "Settings for this place" : "Name it in Settings"}
                className="-mr-2 grid size-9 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-surface hover:text-ink"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
                </svg>
              </Link>
            </div>
            <p className="mt-3 flex items-baseline gap-2">
              <span className="num font-display text-5xl font-semibold leading-none" style={{ color: VIEW_COLOR.places }}>
                {sort === "time" ? hm(p.seconds) : p.visits}
              </span>
              <span className="text-muted">{sort === "time" ? span : `${p.visits === 1 ? "visit" : "visits"} ${span}`}</span>
            </p>
            <p className="mt-3 text-sm text-muted">
              {sort === "time" ? `${p.visits} ${p.visits === 1 ? "visit" : "visits"}` : `${hm(p.seconds)} there`}, last on {when(p.last)}
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}

// The place on the map, close in, its building outlined (or a dot where it has none). Just a
// picture: no dragging or zooming.
function PlaceMap({ place }: { place: PlaceStat }) {
  const look = useMapLook();
  const paint = paintOf(useRouteColor());
  const dark = useSyncExternalStore(subscribeDark, readDark, readDarkServer);
  const ground = groundFor(look, dark);
  const center = useMemo(() => {
    const o = place.outline;
    if (o?.length) return { lat: o.reduce((s, p) => s + p[0], 0) / o.length, lng: o.reduce((s, p) => s + p[1], 0) / o.length };
    return { lat: place.lat, lng: place.lng };
  }, [place]);
  return (
    <div className="h-44 border-b border-line" style={{ background: ground }} aria-hidden="true">
      <Map
        key={`${look}-${dark}`}
        styles={stylesFor(17, dark, look)}
        backgroundColor={ground}
        defaultCenter={center}
        defaultZoom={17}
        gestureHandling="none"
        keyboardShortcuts={false}
        disableDefaultUI
        clickableIcons={false}
      >
        {place.outline ? <Outline outline={place.outline} paint={paint} /> : <Dot at={center} paint={paint} />}
      </Map>
    </div>
  );
}

function Outline({ outline, paint }: { outline: [number, number][]; paint: Paint }) {
  const map = useMap();
  const maps = useMapsLibrary("maps");
  useEffect(() => {
    if (!map || !maps) return;
    const shape = new maps.Polygon({
      map,
      paths: outline.map(([lat, lng]) => ({ lat, lng })),
      strokeColor: paint.edge,
      strokeOpacity: 0.95,
      strokeWeight: 2.5,
      fillColor: paint.fill,
      fillOpacity: 0.5,
      clickable: false,
    });
    return () => shape.setMap(null);
  }, [map, maps, outline, paint]);
  return null;
}

function Dot({ at, paint }: { at: { lat: number; lng: number }; paint: Paint }) {
  const map = useMap();
  const maps = useMapsLibrary("maps");
  useEffect(() => {
    if (!map || !maps) return;
    const c = new maps.Circle({ map, center: at, radius: 12, strokeColor: paint.edge, strokeWeight: 2.5, fillColor: paint.fill, fillOpacity: 0.6, clickable: false });
    return () => c.setMap(null);
  }, [map, maps, at, paint]);
  return null;
}
