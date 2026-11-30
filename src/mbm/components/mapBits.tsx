"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useMap, useMapsLibrary } from "@vis.gl/react-google-maps";
import type { Spot } from "@/mbm/trips";

// Shared by the day map and the place picker.

// Google Maps. The key is meant to be in the page (the browser loads the map with it), so it's a
// NEXT_PUBLIC_ variable, unlike the site's secret keys. Lock it to your site in Google Cloud.
export const KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_KEY;

// Fewer labels when zoomed out; more come back as you zoom in. (Styled here in code, so no Map ID
// is needed: NEXT_PUBLIC_GOOGLE_MAP_ID isn't used any more.)
const QUIET: google.maps.MapTypeStyle[] = [
  { featureType: "poi", elementType: "labels", stylers: [{ visibility: "off" }] },
  { featureType: "poi.business", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "road", elementType: "labels.icon", stylers: [{ visibility: "off" }] },
  { featureType: "road.local", elementType: "labels", stylers: [{ visibility: "off" }] },
  { featureType: "administrative.neighborhood", elementType: "labels", stylers: [{ visibility: "off" }] },
];
const CALM: google.maps.MapTypeStyle[] = [
  { featureType: "poi.business", stylers: [{ visibility: "off" }] },
  { featureType: "poi", elementType: "labels.icon", stylers: [{ visibility: "off" }] },
  { featureType: "transit", elementType: "labels", stylers: [{ visibility: "off" }] },
  { featureType: "road", elementType: "labels.icon", stylers: [{ visibility: "off" }] },
];
// Just less text (the colors are below). Zoomed out: streets only (no places, no small streets);
// in closer: street names, but places stay unlabelled until you're right in.
const NEAR: google.maps.MapTypeStyle[] = [
  { featureType: "poi.business", stylers: [{ visibility: "off" }] },
  { featureType: "poi", elementType: "labels.icon", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "road", elementType: "labels.icon", stylers: [{ visibility: "off" }] },
];
const MID = [...CALM, { featureType: "poi", elementType: "labels", stylers: [{ visibility: "off" }] }, { featureType: "transit", stylers: [{ visibility: "off" }] }];
const FAR = [...QUIET, { featureType: "road.arterial", elementType: "labels", stylers: [{ visibility: "off" }] }];
// The map's own look, like a ride app's (Lyft): one flat ground, roads as clean bands with no
// outlines, parks and water barely tinted, quiet labels. In the site's colors: milk and oat by day,
// the warm dark greys at night.
// The map's own color before its pictures load (and the cover over it until they have): the
// night map's ground, or the day map's, so switching days never flashes white.
export const MAP_GROUND = { day: "#f3ede4", night: "#221f1d" };

const look = (c: { ground: string; built: string; road: string; big: string; fast: string; park: string; water: string; text: string; halo: string; waterText: string; border: string }): google.maps.MapTypeStyle[] => [
  { elementType: "geometry", stylers: [{ color: c.ground }] },
  { elementType: "labels.text.fill", stylers: [{ color: c.text }] },
  { elementType: "labels.text.stroke", stylers: [{ color: c.halo }, { weight: 3 }] },
  { featureType: "landscape.man_made", elementType: "geometry", stylers: [{ color: c.built }] },
  { featureType: "landscape.natural", elementType: "geometry", stylers: [{ color: c.ground }] },
  { featureType: "poi", elementType: "geometry", stylers: [{ color: c.ground }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ color: c.park }] },
  { featureType: "road", elementType: "geometry.stroke", stylers: [{ visibility: "off" }] },
  { featureType: "road.local", elementType: "geometry.fill", stylers: [{ color: c.road }] },
  { featureType: "road.arterial", elementType: "geometry.fill", stylers: [{ color: c.big }] },
  { featureType: "road.highway", elementType: "geometry.fill", stylers: [{ color: c.fast }] },
  { featureType: "road", elementType: "labels.text.fill", stylers: [{ color: c.text }] },
  { featureType: "transit", elementType: "geometry", stylers: [{ visibility: "off" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: c.water }] },
  { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: c.waterText }] },
  { featureType: "administrative", elementType: "geometry.stroke", stylers: [{ color: c.border }] },
  { featureType: "administrative.land_parcel", stylers: [{ visibility: "off" }] },
];
const DAY = look({
  ground: MAP_GROUND.day, built: "#e8dfd2", road: "#fffcf8", big: "#fffcf8", fast: "#ead8c3",
  park: "#e3e5d2", water: "#d5dfe2", text: "#8a7565", halo: MAP_GROUND.day, waterText: "#7d9198", border: "#d8c9b6",
});
const NIGHT = look({
  ground: MAP_GROUND.night, built: "#2a2623", road: "#36312d", big: "#3d3733", fast: "#4f4339",
  park: "#252a22", water: "#1a2124", text: "#9a8b7d", halo: MAP_GROUND.night, waterText: "#5f7178", border: "#3b3531",
});
const [FAR_D, MID_D, NEAR_D] = [FAR, MID, NEAR].map((s) => [...DAY, ...s]);
const [FAR_N, MID_N, NEAR_N] = [FAR, MID, NEAR].map((s) => [...NIGHT, ...s]);
export const stylesFor = (zoom: number, dark = false) =>
  dark ? (zoom < 16 ? FAR_N : zoom < 18 ? MID_N : NEAR_N) : zoom < 16 ? FAR_D : zoom < 18 ? MID_D : NEAR_D; // (the same arrays each time, so the map isn't restyled on every render)

// A bit of the page pinned to a spot on the map (its bottom-middle sits on the spot). `passive`:
// just a picture (like the you-are-here dot): the pointer goes straight through to the map, so
// it never gets in the way of hovering, clicking, dragging or scrolling.
export function HtmlMarker({ position, zIndex, children, passive = false }: { position: Spot; zIndex: number; children: ReactNode; passive?: boolean }) {
  const map = useMap();
  const maps = useMapsLibrary("maps");
  const [el] = useState(() => {
    const d = document.createElement("div");
    d.style.position = "absolute";
    if (passive) d.style.pointerEvents = "none";
    return d;
  });
  const { lat, lng } = position;
  useEffect(() => {
    if (!map || !maps) return;
    const o = new maps.OverlayView();
    o.onAdd = () => (passive ? o.getPanes()?.overlayLayer : o.getPanes()?.overlayMouseTarget)?.appendChild(el);
    o.draw = () => {
      const p = o.getProjection()?.fromLatLngToDivPixel({ lat, lng });
      if (!p) return;
      el.style.left = `${p.x}px`;
      el.style.top = `${p.y}px`;
    };
    o.onRemove = () => el.remove();
    if (!passive) maps.OverlayView.preventMapHitsAndGesturesFrom(el);
    o.setMap(map);
    return () => o.setMap(null);
  }, [map, maps, el, lat, lng, passive]);
  // (el has no z-index of its own, so this one stacks the markers against each other.)
  return createPortal(<div style={{ position: "relative", zIndex, transform: "translate(-50%, -100%)" }}>{children}</div>, el);
}
