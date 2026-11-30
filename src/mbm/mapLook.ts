"use client";

import { useSyncExternalStore } from "react";
import { myDisplayPrefs, saveMapPrefs } from "@/app/mbm/actions";
import { syncMode } from "@/components/ui/theme";
import { isMapLook, isRouteColor, type MapLook, type RouteColor } from "@/mbm/mapLooks";

// The map's look and your routes' color (Settings → Display). Saved to your profile, so every
// browser (and the phone's map) shows the same; kept in this browser too, so the map draws right
// away, then brought up to date from your profile once per visit.
const LOOK = "map:look";
const ROUTE = "map:route";
const listeners = new Set<() => void>();
let synced = false;
const sync = () => {
  if (synced) return;
  synced = true;
  myDisplayPrefs()
    .then(({ look, route, theme }) => {
      if (theme === "day" || theme === "night" || theme === "sun") syncMode("mbm", theme);
      let changed = false;
      if (isMapLook(look) && get(LOOK) !== look) changed = store(LOOK, look);
      if (isRouteColor(route) && get(ROUTE) !== route) changed = store(ROUTE, route) || changed;
      if (changed) listeners.forEach((l) => l());
    })
    .catch(() => {});
};
const store = (key: string, v: string) => {
  try {
    localStorage.setItem(key, v);
    return true;
  } catch {
    return false;
  }
};
const subscribe = (l: () => void) => {
  sync();
  listeners.add(l);
  return () => listeners.delete(l);
};
const get = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const put = (key: string, v: string) => {
  try {
    localStorage.setItem(key, v);
  } catch {}
  listeners.forEach((l) => l());
};
const readLook = (): MapLook => {
  const v = get(LOOK);
  return isMapLook(v) ? v : "clean";
};
const readRoute = (): RouteColor => {
  const v = get(ROUTE);
  return isRouteColor(v) ? v : "mocha";
};

export function setMapLook(look: MapLook) {
  put(LOOK, look);
  void saveMapPrefs({ look }); // (best effort: the phone's map follows once 093 is run)
}
export function setRouteColor(route: RouteColor) {
  put(ROUTE, route);
  void saveMapPrefs({ route });
}

// (Settings → Display: also brings Day / Night up to date when only the switch is on the page.)
export const syncDisplay = sync;

export const useMapLook = () => useSyncExternalStore(subscribe, readLook, () => "clean" as MapLook);
export const useRouteColor = () => useSyncExternalStore(subscribe, readRoute, () => "mocha" as RouteColor);
