// The map's looks (profile menu → Map; the styles are in components/mapBits). Plain, so the
// server can check a saved one too.
export type MapLook = "clean" | "poster" | "pedromap" | "google";
export const MAP_LOOKS: { look: MapLook; label: string; title: string }[] = [
  { look: "clean", label: "Clean", title: "Flat and quiet, like a ride app" },
  { look: "poster", label: "Poster", title: "Shapes only, in the site's colors; street names when you're in close" },
  { look: "pedromap", label: "Pedromap", title: "Pedromap for Posters in its own colors: grey, black roads, deep blue water" },
  { look: "google", label: "Google", title: "Google's own colors" },
];
export const isMapLook = (v: unknown): v is MapLook => v === "clean" || v === "poster" || v === "pedromap" || v === "google";
