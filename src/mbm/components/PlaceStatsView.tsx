"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { APIProvider, Map, useMap, useMapsLibrary } from "@vis.gl/react-google-maps";
import { readDark, readDarkServer, subscribeDark } from "@/components/ui/theme";
import { useMapLook, useRouteColor } from "@/mbm/mapLook";
import { paintOf, type Paint } from "@/mbm/mapLooks";
import type { PlaceStat, Range } from "@/mbm/stats";
import { groundFor, KEY, stylesFor } from "./mapBits";
import { VIEW_COLOR } from "./StatsNav";

// Stats → Places: the places you went to most in a day / week / month / year, as big cards with
// a little map of each (its building outlined). Top 5 first, then more on request. Sort by visits,
// time there, or most recent; search by name.

type Sort = "visits" | "time" | "recent";
const SORTS: { id: Sort; label: string }[] = [
  { id: "visits", label: "Visits" },
  { id: "time", label: "Time" },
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
const when = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const SPAN: Record<Range, string> = { day: "today", week: "this week", month: "this month", year: "this year" };

export default function PlaceStatsView({ places, range, isNow }: { places: PlaceStat[]; range: Range; isNow: boolean }) {
  const [sort, setSort] = useState<Sort>("visits");
  const [order, setOrder] = useState<"most" | "least">("most");
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(FIRST);
  const query = q.trim().toLowerCase();
  const list = useMemo(() => {
    const found = places.filter((p) => !query || p.name.toLowerCase().includes(query));
    const most = (a: PlaceStat, b: PlaceStat) =>
      sort === "time" ? b.seconds - a.seconds || b.visits - a.visits : sort === "recent" ? b.last.localeCompare(a.last) : b.visits - a.visits || b.seconds - a.seconds;
    return found.sort((a, b) => (order === "most" ? most(a, b) : most(b, a)));
  }, [places, query, sort, order]);
  const span = isNow ? SPAN[range] : `that ${range}`;

  return (
    <div className="mt-6 flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <Choice label="Sort by" options={SORTS} value={sort} onPick={setSort} />
        <Choice label="Order" options={ORDERS} value={order} onPick={setOrder} />
        <div className="relative min-w-[12rem] flex-1 sm:max-w-xs">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">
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
            className="w-full rounded-full border border-line bg-paper py-2 pl-9 pr-3 text-sm outline-none transition-colors placeholder:text-muted focus:border-ink"
          />
        </div>
      </div>

      {places.length === 0 ? (
        <p className="rounded-card bg-surface px-6 py-12 text-center text-muted">No visits to your places {span}.</p>
      ) : list.length === 0 ? (
        <p className="rounded-card bg-surface px-6 py-12 text-center text-muted">None of your places {span} is called “{q.trim()}”.</p>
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
            <button
              type="button"
              onClick={() => setShown((n) => n + MORE)}
              className="self-center rounded-full bg-surface px-5 py-2.5 text-sm font-semibold transition-colors hover:bg-line/70"
            >
              Show more ({list.length - shown} left)
            </button>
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
            <div className="flex items-baseline gap-3">
              <span className="num text-lg font-semibold text-muted">{i + 1}</span>
              <h2 className="min-w-0 flex-1 truncate font-display text-2xl font-semibold tracking-tight">{p.name}</h2>
            </div>
            <p className="mt-3 flex items-baseline gap-2">
              <span className="num font-display text-5xl font-semibold leading-none" style={{ color: VIEW_COLOR.places }}>
                {sort === "time" ? hm(p.seconds) : p.visits}
              </span>
              <span className="text-muted">{sort === "time" ? `there ${span}` : `${p.visits === 1 ? "visit" : "visits"} ${span}`}</span>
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
