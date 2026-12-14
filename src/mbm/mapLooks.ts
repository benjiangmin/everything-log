// The map's looks and route colors (Settings → Display; the styles are in components/mapBits).
// Plain, so the server can check a saved one too.
export type MapLook = "clean" | "poster" | "pedromap" | "benjamin" | "outlined" | "lightblue" | "google";
export const MAP_LOOKS: { look: MapLook; label: string; title: string }[] = [
  { look: "clean", label: "Clean", title: "Flat and quiet, like a ride app" },
  { look: "poster", label: "Poster", title: "Shapes only, in the site's colors" },
  { look: "pedromap", label: "Pedromap", title: "Grey, black roads, deep blue water" },
  { look: "benjamin", label: "The Benjamin Special", title: "Pedromap, softer: grey roads; in close, buildings outlined and streets in your route's color" },
  { look: "outlined", label: "Outlined", title: "White, every building drawn in black" },
  { look: "lightblue", label: "Light blue water", title: "Grey land, white streets, bright water" },
  { look: "google", label: "Google", title: "Google's own colors" },
];
export const isMapLook = (v: unknown): v is MapLook => MAP_LOOKS.some((l) => l.look === v);

// Your routes and your places' buildings: the line, the line you're pointing at, a building's
// edge and its fill.
export type RouteColor = "mocha" | "black" | "white" | "red" | "orange" | "blue" | "green" | "purple" | "pink";
export type Paint = { route: string; lit: string; edge: string; fill: string };
export const ROUTE_COLORS: { id: RouteColor; label: string; paint: Paint }[] = [
  { id: "mocha", label: "Mocha", paint: { route: "#7f5539", lit: "#d4a373", edge: "#3e281b", fill: "#d4a373" } },
  { id: "black", label: "Black", paint: { route: "#1c1c1c", lit: "#5a5a5a", edge: "#000000", fill: "#6b6b6b" } },
  { id: "white", label: "White", paint: { route: "#ffffff", lit: "#f3e3c8", edge: "#ffffff", fill: "#ffffff" } },
  { id: "red", label: "Red", paint: { route: "#c0392b", lit: "#e8735f", edge: "#8e1e14", fill: "#e8735f" } },
  { id: "orange", label: "Orange", paint: { route: "#e07b22", lit: "#f2a65a", edge: "#9a4d0c", fill: "#f2a65a" } },
  { id: "blue", label: "Blue", paint: { route: "#2f6fb3", lit: "#6aa6e0", edge: "#1b4677", fill: "#6aa6e0" } },
  { id: "green", label: "Green", paint: { route: "#2f8a4c", lit: "#6cc08a", edge: "#1b5a2f", fill: "#6cc08a" } },
  { id: "purple", label: "Purple", paint: { route: "#7a4fb3", lit: "#ab88dd", edge: "#4b2d75", fill: "#ab88dd" } },
  { id: "pink", label: "Pink", paint: { route: "#d6457f", lit: "#f08cb4", edge: "#8f1f4d", fill: "#f08cb4" } }, // (145)
];
export const isRouteColor = (v: unknown): v is RouteColor => ROUTE_COLORS.some((c) => c.id === v);
export const paintOf = (id: RouteColor | null | undefined): Paint => (ROUTE_COLORS.find((c) => c.id === id) ?? ROUTE_COLORS[0]).paint;
