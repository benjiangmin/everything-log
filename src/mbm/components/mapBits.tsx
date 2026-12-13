"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useMap, useMapsLibrary } from "@vis.gl/react-google-maps";
import type { Spot } from "@/mbm/trips";
import type { MapLook } from "@/mbm/mapLooks";
export type { MapLook };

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
// (In between: only the bigger streets' names; every little street only once you're right in.)
const MID = [
  ...CALM,
  { featureType: "poi", elementType: "labels", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "road.local", elementType: "labels", stylers: [{ visibility: "off" }] },
];
const FAR = [...QUIET, { featureType: "road.arterial", elementType: "labels", stylers: [{ visibility: "off" }] }];
// Three looks for the map (profile menu → Map), each by day and by night:
//   clean   like a ride app's (Lyft): one flat ground, roads as clean bands, quiet labels, in the
//           site's colors
//   poster  Pedromap for Posters (Snazzy Maps): black, roads darker than the ground, no names until
//           you're in close (street names only); by day the same idea in milk and oat
//   pedromap  Pedromap's own colors (light grey, near-black roads), whatever the time of day
//   outlined  Outlined Buildings: white, grey streets, buildings drawn in black
//   lightblue  Light Blue Water: grey land, white streets, bright blue water
//   google  Google's own colors (night: the site's warm greys), just less text

// The map's own color before its pictures load (and the cover over it until they have), so
// switching days never flashes white.
const GROUNDS: Record<MapLook, { day: string; night: string }> = {
  clean: { day: "#f3ede4", night: "#221f1d" },
  poster: { day: "#f3ede4", night: "#333333" },
  // (Pedromap hides the land itself, so what's behind the map shows through: on Snazzy Maps,
  // Google's own light grey. Dark here, the whole map was dark.)
  pedromap: { day: "#e5e3df", night: "#e5e3df" },
  benjamin: { day: "#e5e3df", night: "#262524" },
  outlined: { day: "#fbfbfb", night: "#fbfbfb" },
  lightblue: { day: "#ececec", night: "#ececec" },
  google: { day: "#f3efe8", night: "#24211f" },
};
export const groundFor = (look: MapLook, dark: boolean) => GROUNDS[look][dark ? "night" : "day"];
export const MAP_GROUND = GROUNDS.clean;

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
const CLEAN_DAY = look({
  ground: GROUNDS.clean.day, built: "#e8dfd2", road: "#fffcf8", big: "#fffcf8", fast: "#ead8c3",
  park: "#e3e5d2", water: "#d5dfe2", text: "#8a7565", halo: GROUNDS.clean.day, waterText: "#7d9198", border: "#d8c9b6",
});
const CLEAN_NIGHT = look({
  ground: GROUNDS.clean.night, built: "#2a2623", road: "#36312d", big: "#3d3733", fast: "#4f4339",
  park: "#252a22", water: "#1a2124", text: "#9a8b7d", halo: GROUNDS.clean.night, waterText: "#5f7178", border: "#3b3531",
});
const GOOGLE_NIGHT: google.maps.MapTypeStyle[] = [
  { elementType: "geometry", stylers: [{ color: "#24211f" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#a8998a" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#1f1c1a" }] },
  { featureType: "landscape.man_made", elementType: "geometry", stylers: [{ color: "#2e2a27" }] },
  { featureType: "poi", elementType: "geometry", stylers: [{ color: "#2a2623" }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ color: "#263127" }] },
  { featureType: "road", elementType: "geometry.fill", stylers: [{ color: "#3a3531" }] },
  { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#2b2724" }] },
  { featureType: "road.highway", elementType: "geometry.fill", stylers: [{ color: "#46403a" }] },
  { featureType: "road", elementType: "labels.text.fill", stylers: [{ color: "#bfb0a0" }] },
  { featureType: "transit", elementType: "geometry", stylers: [{ color: "#2b2724" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#172024" }] },
  { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: "#6f7f86" }] },
  { featureType: "administrative", elementType: "geometry.stroke", stylers: [{ color: "#3b3531" }] },
];

// Poster: Pedromap's colors as it has them (Google's color + lightness), and its "nothing but
// shapes": no places, borders, transit or parks. Names: none zoomed out; street names in close.
const posterLook = (c: { ground: Styler[]; local: Styler[]; arterial: Styler[]; highway: Styler[]; edge: Styler[]; water: Styler[]; text: Styler[]; halo: Styler[] }): google.maps.MapTypeStyle[] => [
  { elementType: "labels", stylers: [{ visibility: "off" }] },
  { featureType: "administrative", stylers: [{ visibility: "off" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "landscape", elementType: "geometry", stylers: c.ground },
  { featureType: "road", elementType: "geometry.stroke", stylers: [{ visibility: "off" }] },
  { featureType: "road.local", elementType: "geometry", stylers: c.local },
  { featureType: "road.arterial", elementType: "geometry", stylers: c.arterial },
  { featureType: "road.highway", elementType: "geometry.fill", stylers: c.highway },
  { featureType: "road.highway", elementType: "geometry.stroke", stylers: [{ visibility: "on" }, ...c.edge, { weight: 0.2 }] },
  { featureType: "water", elementType: "geometry", stylers: c.water },
  { featureType: "road", elementType: "labels.text.fill", stylers: c.text },
  { featureType: "road", elementType: "labels.text.stroke", stylers: c.halo },
];
type Styler = google.maps.MapTypeStyle["stylers"][number];
const black = (lightness: number): Styler[] => [{ color: "#000000" }, { lightness }];
const POSTER_NIGHT = posterLook({
  ground: black(20), local: black(16), arterial: black(18), highway: black(17), edge: black(29),
  water: [{ color: "#0f252e" }, { lightness: 17 }], text: [{ saturation: 36 }, ...black(40)], halo: [{ visibility: "on" }, ...black(16)],
});
const POSTER_DAY = posterLook({
  ground: [{ color: GROUNDS.poster.day }], local: [{ color: "#e7ddcf" }], arterial: [{ color: "#e2d6c6" }], highway: [{ color: "#dccdba" }],
  edge: [{ color: "#cdbca7" }], water: [{ color: "#cfdadc" }], text: [{ color: "#8a7565" }], halo: [{ visibility: "on" }, { color: GROUNDS.poster.day }],
});
// (Street names back on as you come in: the big streets first, every street right in close.)
const NAMES_BIG: google.maps.MapTypeStyle[] = [
  { featureType: "road.highway", elementType: "labels.text", stylers: [{ visibility: "on" }] },
  { featureType: "road.arterial", elementType: "labels.text", stylers: [{ visibility: "on" }] },
];
const NAMES_ALL: google.maps.MapTypeStyle[] = [...NAMES_BIG, { featureType: "road.local", elementType: "labels.text", stylers: [{ visibility: "on" }] }];
// Pedromap for Posters, exactly as Snazzy Maps has it (the same day and night), plus the same street
// names coming back in close, in its own label colors.
// (Its own rules, folded down to what they do: Google drops a style that long when you zoom right
// in, and the map turned plain Google.)
const PEDROMAP: google.maps.MapTypeStyle[] = [
  { elementType: "labels", stylers: [{ visibility: "off" }] },
  { featureType: "administrative", stylers: [{ visibility: "off" }] },
  { featureType: "landscape", stylers: [{ visibility: "off" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "road.local", elementType: "geometry", stylers: black(16) },
  { featureType: "road.arterial", elementType: "geometry", stylers: black(18) },
  { featureType: "road.highway", elementType: "geometry.fill", stylers: black(17) },
  { featureType: "road.highway", elementType: "geometry.stroke", stylers: [...black(29), { weight: 0.2 }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#0f252e" }, { lightness: 17 }] },
];
// Outlined Buildings (Snazzy Maps): white, grey streets, every building drawn in black. Folded down
// like Pedromap's. Its names: towns and water only; streets come back in close (below).
const OUTLINED: google.maps.MapTypeStyle[] = [
  { featureType: "administrative", stylers: [{ saturation: -100 }] },
  { featureType: "administrative.province", stylers: [{ visibility: "off" }] },
  { featureType: "landscape", stylers: [{ color: "#fbfbfb" }] },
  { featureType: "landscape.man_made", elementType: "geometry.fill", stylers: [{ color: "#f6f6f6" }] },
  { featureType: "landscape.man_made", elementType: "geometry.stroke", stylers: [{ visibility: "on" }, { color: "#000000" }] },
  { featureType: "landscape.man_made", elementType: "labels", stylers: [{ visibility: "off" }] },
  { featureType: "poi", stylers: [{ saturation: -100 }, { lightness: 50 }, { visibility: "simplified" }] },
  { featureType: "poi", elementType: "labels", stylers: [{ visibility: "off" }] },
  { featureType: "road", stylers: [{ saturation: -100 }] },
  { featureType: "road", elementType: "geometry.fill", stylers: [{ color: "#c3c3c3" }] },
  { featureType: "road", elementType: "labels", stylers: [{ visibility: "off" }] },
  { featureType: "road.highway", stylers: [{ visibility: "off" }] },
  { featureType: "road.arterial", stylers: [{ lightness: 30 }] },
  { featureType: "road.local", stylers: [{ lightness: 40 }, { visibility: "simplified" }] },
  { featureType: "transit", stylers: [{ saturation: -100 }, { visibility: "simplified" }] },
  { featureType: "transit", elementType: "labels.icon", stylers: [{ visibility: "off" }] },
  { featureType: "transit.line", elementType: "geometry.fill", stylers: [{ visibility: "off" }] },
  { featureType: "water", elementType: "geometry.fill", stylers: [{ color: "#e2e2e2" }] },
  { featureType: "water", elementType: "labels", stylers: [{ lightness: -25 }, { saturation: -100 }] },
];
// Light Blue Water (Snazzy Maps), as it has it: grey land, white streets, bright blue water.
const LIGHT_BLUE: google.maps.MapTypeStyle[] = [
  { featureType: "water", stylers: [{ hue: "#71d6ff" }, { saturation: 100 }, { lightness: -5 }, { visibility: "on" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ hue: "#deecec" }, { saturation: -73 }, { lightness: 72 }, { visibility: "on" }] },
  { featureType: "road.highway", elementType: "labels", stylers: [{ hue: "#bababa" }, { saturation: -100 }, { lightness: 25 }, { visibility: "on" }] },
  { featureType: "landscape", elementType: "geometry", stylers: [{ hue: "#e3e3e3" }, { saturation: -100 }, { lightness: 0 }, { visibility: "on" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ hue: "#ffffff" }, { saturation: -100 }, { lightness: 100 }, { visibility: "simplified" }] },
  { featureType: "administrative", elementType: "labels", stylers: [{ hue: "#59cfff" }, { saturation: 100 }, { lightness: 34 }, { visibility: "on" }] },
];
const PEDRO_NAMES = (names: google.maps.MapTypeStyle[]): google.maps.MapTypeStyle[] => [
  ...PEDROMAP,
  ...names,
  { featureType: "road", elementType: "labels.text.fill", stylers: [{ saturation: 36 }, { color: "#000000" }, { lightness: 40 }] },
  // (A halo in the ground's grey: Pedromap's own near-black one smudged the names on light grey.)
  { featureType: "road", elementType: "labels.text.stroke", stylers: [{ visibility: "on" }, { color: "#e5e3df" }, { weight: 3 }] },
];

// The Benjamin Special: Pedromap, softer. Zoomed out, grey roads (not near-black) on its light
// grey. In close (street level), buildings as Google Maps draws them and the streets washed in
// your route's color: blue routes, bluish streets; orange, orangey. By night the same, dark.
const mix = (a: string, b: string, t: number) => {
  const n = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [n(a), n(b)];
  return "#" + x.map((v, i) => Math.round(v * (1 - t) + y[i] * t).toString(16).padStart(2, "0")).join("");
};
const benjaminLook = (tint: string, dark: boolean, tier: 0 | 1 | 2): google.maps.MapTypeStyle[] => {
  const ground = GROUNDS.benjamin[dark ? "night" : "day"];
  const near = tier === 2;
  const grey = dark ? ["#454240", "#4d4a47", "#56524e"] : ["#4a4e57", "#40444d", "#383b43"];
  // (In close: the route color, mostly washed out into the ground, a little stronger for bigger streets.)
  const tinted = dark ? [mix(tint, ground, 0.62), mix(tint, ground, 0.55), mix(tint, ground, 0.48)] : [mix(tint, "#ffffff", 0.72), mix(tint, "#ffffff", 0.64), mix(tint, "#ffffff", 0.56)];
  const [local, arterial, highway] = near ? tinted : grey;
  const text = dark ? "#a39e97" : "#6b6863";
  return [
    { elementType: "labels", stylers: [{ visibility: "off" }] },
    { featureType: "administrative", stylers: [{ visibility: "off" }] },
    { featureType: "poi", stylers: [{ visibility: "off" }] },
    { featureType: "transit", stylers: [{ visibility: "off" }] },
    { featureType: "landscape", elementType: "geometry", stylers: [{ color: ground }] },
    // (Buildings in close as Google Maps draws them: a pale fill and a soft grey edge.)
    { featureType: "landscape.man_made", elementType: "geometry.fill", stylers: [{ color: near ? (dark ? "#353331" : "#f1f1f2") : ground }] },
    {
      featureType: "landscape.man_made",
      elementType: "geometry.stroke",
      stylers: near ? [{ visibility: "on" }, { color: dark ? "#4a4744" : "#d3d4d8" }, { weight: 1 }] : [{ visibility: "off" }],
    },
    { featureType: "road", elementType: "geometry.stroke", stylers: [{ visibility: "off" }] },
    { featureType: "road.local", elementType: "geometry.fill", stylers: [{ color: local }] },
    { featureType: "road.arterial", elementType: "geometry.fill", stylers: [{ color: arterial }] },
    { featureType: "road.highway", elementType: "geometry.fill", stylers: [{ color: highway }] },
    { featureType: "water", elementType: "geometry", stylers: dark ? [{ color: "#0c1a20" }] : [{ color: "#0f252e" }, { lightness: 17 }] },
    ...(tier >= 1 ? NAMES_BIG : []),
    ...(near ? NAMES_ALL : []),
    { featureType: "road", elementType: "labels.text.fill", stylers: [{ color: text }] },
    { featureType: "road", elementType: "labels.text.stroke", stylers: [{ visibility: "on" }, { color: ground }, { weight: 3 }] },
  ];
};
const BENJAMIN = new globalThis.Map<string, google.maps.MapTypeStyle[]>();
const benjaminFor = (tint: string, dark: boolean, tier: 0 | 1 | 2) => {
  const key = `${tint}|${dark}|${tier}`;
  if (!BENJAMIN.has(key)) BENJAMIN.set(key, benjaminLook(/^#[0-9a-f]{6}$/i.test(tint) ? tint : "#7f5539", dark, tier));
  return BENJAMIN.get(key)!;
};

// (Built once: the same arrays each time, so the map isn't restyled on every render.)
const BY_ZOOM: Record<Exclude<MapLook, "benjamin">, { day: google.maps.MapTypeStyle[][]; night: google.maps.MapTypeStyle[][] }> = {
  clean: { day: [FAR, MID, NEAR].map((s) => [...CLEAN_DAY, ...s]), night: [FAR, MID, NEAR].map((s) => [...CLEAN_NIGHT, ...s]) },
  google: { day: [FAR, MID, NEAR], night: [FAR, MID, NEAR].map((s) => [...GOOGLE_NIGHT, ...s]) },
  poster: {
    day: [POSTER_DAY, [...POSTER_DAY, ...NAMES_BIG], [...POSTER_DAY, ...NAMES_ALL]],
    night: [POSTER_NIGHT, [...POSTER_NIGHT, ...NAMES_BIG], [...POSTER_NIGHT, ...NAMES_ALL]],
  },
  pedromap: (() => {
    const z = [PEDROMAP, PEDRO_NAMES(NAMES_BIG), PEDRO_NAMES(NAMES_ALL)];
    return { day: z, night: z };
  })(),
  outlined: (() => {
    const z = [OUTLINED, [...OUTLINED, ...NAMES_BIG], [...OUTLINED, ...NAMES_ALL]];
    return { day: z, night: z };
  })(),
  lightblue: (() => {
    const z = [FAR, MID, NEAR].map((s) => [...LIGHT_BLUE, ...s]);
    return { day: z, night: z };
  })(),
};
// (tint: your route color, for The Benjamin Special's streets in close. It switches at street
// level, 17, a step before the others' names do.)
export const stylesFor = (zoom: number, dark = false, look: MapLook = "clean", tint = "#7f5539") =>
  look === "benjamin"
    ? benjaminFor(tint, dark, zoom < 16 ? 0 : zoom < 17 ? 1 : 2)
    : BY_ZOOM[look][dark ? "night" : "day"][zoom < 16 ? 0 : zoom < 18 ? 1 : 2];

// A bit of the page pinned to a spot on the map (its bottom-middle sits on the spot). `passive`:
// just a picture (like the you-are-here dot): the pointer goes straight through to the map, so
// it never gets in the way of hovering, clicking, dragging or scrolling.
// above: in the markers' own layer (over every one of them by zIndex), though passive.
export function HtmlMarker({ position, zIndex, children, passive = false, above = false }: { position: Spot; zIndex: number; children: ReactNode; passive?: boolean; above?: boolean }) {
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
    o.onAdd = () => (passive && !above ? o.getPanes()?.overlayLayer : o.getPanes()?.overlayMouseTarget)?.appendChild(el);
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
  }, [map, maps, el, lat, lng, passive, above]);
  // (el has no z-index of its own, so this one stacks the markers against each other.)
  return createPortal(<div style={{ position: "relative", zIndex, transform: "translate(-50%, -100%)" }}>{children}</div>, el);
}
