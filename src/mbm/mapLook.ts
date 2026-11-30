"use client";

import { useSyncExternalStore } from "react";
import { saveMapPrefs } from "@/app/mbm/actions";
import { isMapLook, isRouteColor, type MapLook, type RouteColor } from "@/mbm/mapLooks";

// The map's look and your routes' color (Settings → Display), kept in this browser like Day /
// Night. Also saved to your profile, for the phone app's map (it has no settings of its own).
const LOOK = "map:look";
const ROUTE = "map:route";
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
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

export const useMapLook = () => useSyncExternalStore(subscribe, readLook, () => "clean" as MapLook);
export const useRouteColor = () => useSyncExternalStore(subscribe, readRoute, () => "mocha" as RouteColor);
