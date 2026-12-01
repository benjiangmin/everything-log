"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { APIProvider, Map, useMap, useMapsLibrary } from "@vis.gl/react-google-maps";
import { readDark, readDarkServer, subscribeDark } from "@/components/ui/theme";
import { useMapLook, useRouteColor } from "@/mbm/mapLook";
import { paintOf, type Paint } from "@/mbm/mapLooks";
import { groundFor, KEY, stylesFor } from "./mapBits";

type Spot = { lat: number; lng: number };

// Settings → Display: your last route and the buildings at its stops, in the look and route color
// you've picked (changes as you pick). Two zooms side by side: around town, and in close.
export default function MapPreview({ route, buildings }: { route: Spot[]; buildings: [number, number][][] }) {
  const look = useMapLook();
  const paint = paintOf(useRouteColor());
  const dark = useSyncExternalStore(subscribeDark, readDark, readDarkServer);
  const ground = groundFor(look, dark);
  const center = useMemo(() => {
    const b = buildings[0];
    if (b?.length) return { lat: b.reduce((s, p) => s + p[0], 0) / b.length, lng: b.reduce((s, p) => s + p[1], 0) / b.length };
    return route[route.length - 1] ?? { lat: 43.0731, lng: -89.4012 }; // (nothing yet: Madison)
  }, [route, buildings]);
  if (!KEY) return null;
  return (
    <APIProvider apiKey={KEY}>
      <div className="grid gap-3 sm:grid-cols-2">
        {[
          { zoom: 14, label: "Around town" },
          { zoom: 18, label: "In close" },
        ].map((v) => (
          <figure key={v.zoom}>
            <div className="h-56 overflow-hidden rounded-card ring-1 ring-line" style={{ background: ground }}>
              <Map
                key={`${look}-${dark}`}
                styles={stylesFor(v.zoom, dark, look, paint.route)}
                backgroundColor={ground}
                defaultCenter={center}
                defaultZoom={v.zoom}
                gestureHandling="cooperative"
                disableDefaultUI
                clickableIcons={false}
              >
                <Line path={route} paint={paint} />
                {buildings.map((b, i) => (
                  <Outline key={i} outline={b} paint={paint} />
                ))}
              </Map>
            </div>
            <figcaption className="mt-1.5 text-xs text-muted">{v.label}</figcaption>
          </figure>
        ))}
      </div>
    </APIProvider>
  );
}

function Line({ path, paint }: { path: Spot[]; paint: Paint }) {
  const map = useMap();
  const maps = useMapsLibrary("maps");
  useEffect(() => {
    if (!map || !maps || path.length < 2) return;
    const line = new maps.Polyline({ map, path, clickable: false, strokeColor: paint.route, strokeOpacity: 0.85, strokeWeight: 4 });
    return () => line.setMap(null);
  }, [map, maps, path, paint]);
  return null;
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
      strokeOpacity: 0.9,
      strokeWeight: 2,
      fillColor: paint.fill,
      fillOpacity: 0.45,
      clickable: false,
    });
    return () => shape.setMap(null);
  }, [map, maps, outline, paint]);
  return null;
}
