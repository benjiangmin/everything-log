"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { APIProvider, Map as GoogleMap, useMap, useMapsLibrary } from "@vis.gl/react-google-maps";
import { HtmlMarker, KEY } from "./mapBits";

// The building outline test (/outline-test): each place, its building as OpenStreetMap has it
// (blue, what the app uses now) and as Google gives it (red), on Google's own map, so you can see
// which matches the buildings drawn on it. Google's entrances as dots (filled: the place's own).

export type Compared = {
  key: string;
  name: string;
  real: string | null;
  googleId: string;
  pin: { lat: number; lng: number } | null;
  osm: [number, number][] | null;
  status: string;
  shape: string; // (what Google's answer had in it, for when there's no outline)
  google: [number, number][][];
  entrances: { lat: number; lng: number; preferred: boolean }[];
  osmArea: number | null;
  googleArea: number | null;
  overlap: number | null;
};

const OSM = "#2563eb";
const GOOGLE = "#dc2626";

export default function OutlineTest({ compared, page, pages, total, ids }: { compared: Compared[]; page: number; pages: number; total: number; ids: string }) {
  const [on, setOn] = useState(0);
  const c = compared[on];
  const withBoth = compared.filter((x) => x.overlap !== null);
  const mean = withBoth.length ? Math.round(withBoth.reduce((n, x) => n + x.overlap!, 0) / withBoth.length) : null;
  if (!KEY) return <p className="rounded-card bg-surface px-5 py-4 text-sm">The map needs NEXT_PUBLIC_GOOGLE_MAPS_KEY.</p>;
  return (
    <div>
      <h1 className="font-display text-2xl font-semibold text-ink">Building outlines: OpenStreetMap or Google</h1>
      <p className="mt-1 text-sm text-muted">
        <span className="font-semibold" style={{ color: OSM }}>Blue</span>: OpenStreetMap&apos;s, what the app uses now.{" "}
        <span className="font-semibold" style={{ color: GOOGLE }}>Red</span>: Google&apos;s for the same place. Dots: Google&apos;s entrances (filled: the place&apos;s own).
        {mean !== null && ` Overlap on average: ${mean}% over ${withBoth.length} places.`}
      </p>
      {/* (Fifteen at a time: each is a lookup.) */}
      <nav className="mt-3 flex flex-wrap items-center gap-1.5 text-sm">
        <span className="mr-1 text-muted">{total} linked places · page</span>
        {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
          <Link
            key={n}
            href={`/outline-test?page=${n}${ids ? `&ids=${ids}` : ""}`}
            className={`num rounded-full px-3 py-1 font-semibold ${n === page ? "bg-[#3e281b] text-[#faf6f0]" : "bg-surface hover:bg-line"}`}
          >
            {n}
          </Link>
        ))}
      </nav>
      <div className="mt-5 grid gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <ol className="max-h-[70vh] space-y-1 overflow-y-auto rounded-card bg-surface p-2">
          {compared.map((x, i) => (
            <li key={x.key}>
              <button
                type="button"
                onClick={() => setOn(i)}
                className={`w-full rounded-[12px] px-3 py-2 text-left transition-colors ${i === on ? "bg-[#3e281b] text-[#faf6f0]" : "hover:bg-paper"}`}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-sm font-semibold">{x.name}</span>
                  <span className="num shrink-0 text-sm font-bold">{x.overlap !== null ? `${x.overlap}%` : "—"}</span>
                </span>
                <span className={`block truncate text-xs ${i === on ? "text-[#faf6f0]/70" : "text-muted"}`}>
                  {x.status !== "ok"
                    ? x.status
                    : !x.google.length
                      ? `Google: no outline (${x.shape})`
                      : `Google ${x.googleArea} m²${x.google.length > 1 ? ` (${x.google.length} pieces)` : ""} · OSM ${x.osmArea ?? "none"}${x.osmArea ? " m²" : ""} · ${x.entrances.length} entrances`}
                </span>
                {x.google.length > 0 && <span className={`block truncate text-[11px] ${i === on ? "text-[#faf6f0]/60" : "text-muted/80"}`}>{x.shape}</span>}
                {x.real && <span className={`block truncate text-xs ${i === on ? "text-[#faf6f0]/70" : "text-muted"}`}>{x.real}</span>}
              </button>
            </li>
          ))}
          {!compared.length && <li className="px-3 py-2 text-sm text-muted">None of your places are linked to a Google place.</li>}
        </ol>
        <div className="h-[70vh] overflow-hidden rounded-card ring-1 ring-line">
          <APIProvider apiKey={KEY}>
            <GoogleMap defaultCenter={c?.pin ?? { lat: 43.0731, lng: -89.4012 }} defaultZoom={18} gestureHandling="greedy" clickableIcons={false} className="size-full">
              {c && <Shapes c={c} />}
            </GoogleMap>
          </APIProvider>
        </div>
      </div>
    </div>
  );
}

function Shapes({ c }: { c: Compared }) {
  const map = useMap();
  const maps = useMapsLibrary("maps");
  const core = useMapsLibrary("core");
  useEffect(() => {
    if (!map || !maps || !core) return;
    const ring = (o: [number, number][]) => o.map(([lat, lng]) => ({ lat, lng }));
    const shapes = [
      ...(c.osm ? [new maps.Polygon({ map, paths: ring(c.osm), strokeColor: OSM, strokeWeight: 3, fillColor: OSM, fillOpacity: 0.12, zIndex: 1 })] : []),
      ...c.google.map((g) => new maps.Polygon({ map, paths: ring(g), strokeColor: GOOGLE, strokeWeight: 2, strokeOpacity: 0.9, fillColor: GOOGLE, fillOpacity: 0.08, zIndex: 2 })),
    ];
    const b = new core.LatLngBounds();
    for (const o of [c.osm ?? [], ...c.google]) for (const [lat, lng] of o) b.extend({ lat, lng });
    if (c.pin) b.extend(c.pin);
    if (!b.isEmpty()) map.fitBounds(b, 60);
    return () => shapes.forEach((s) => s.setMap(null));
  }, [map, maps, core, c]);
  return (
    <>
      {c.entrances.map((e, i) => (
        <HtmlMarker key={i} position={e} zIndex={3} passive above>
          <span className="block size-3 translate-y-1.5 rounded-full border-2" style={{ borderColor: GOOGLE, background: e.preferred ? GOOGLE : "#fff" }} />
        </HtmlMarker>
      ))}
    </>
  );
}
