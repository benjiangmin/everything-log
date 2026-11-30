// The map's looks (profile menu → Map; the styles are in components/mapBits). Plain, so the
// server can check a saved one too.
export type MapLook = "clean" | "poster" | "google";
export const MAP_LOOKS: { look: MapLook; label: string; title: string }[] = [
  { look: "clean", label: "Clean", title: "Flat and quiet, like a ride app" },
  { look: "poster", label: "Poster", title: "Shapes only; street names when you're in close" },
  { look: "google", label: "Google", title: "Google's own colors" },
];
export const isMapLook = (v: unknown): v is MapLook => v === "clean" || v === "poster" || v === "google";
