"use client";

import { useSyncExternalStore } from "react";
import { saveMapLook } from "@/app/mbm/actions";
import { isMapLook, type MapLook } from "@/mbm/mapLooks";

// The map's look (profile menu → Map), kept in this browser like Day / Night. It's also saved to
// your profile, for the phone app's map (it has no menu of its own).
const KEY = "map:look";
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const read = (): MapLook => {
  try {
    const v = localStorage.getItem(KEY);
    return isMapLook(v) ? v : "clean";
  } catch {
    return "clean";
  }
};

export function setMapLook(look: MapLook) {
  try {
    localStorage.setItem(KEY, look);
  } catch {}
  listeners.forEach((l) => l());
  void saveMapLook(look); // (best effort: the phone's map follows once 091 is run)
}

export const useMapLook = () => useSyncExternalStore(subscribe, read, () => "clean" as MapLook);
