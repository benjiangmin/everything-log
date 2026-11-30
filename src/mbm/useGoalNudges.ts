"use client";

import { useEffect, useState } from "react";
import { goalNudges } from "@/app/mbm/actions";

// Goals running short (goals.ts): which ones, today's and this week's. Checked when the page
// loads and every 5 minutes while it's on screen; shared by everything that shows the dot.
type Nudges = { day: string[]; week: string[] };
let last: Nudges = { day: [], week: [] };
const listeners = new Set<(n: Nudges) => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function load() {
  if (document.visibilityState !== "visible") return;
  goalNudges()
    .then((n) => {
      last = n;
      listeners.forEach((l) => l(n));
    })
    .catch(() => undefined);
}

// (Stats calls this after you change something, so the dots catch up straight away.)
export const refreshGoalNudges = () => load();

export function useGoalNudges(on = true): Nudges {
  const [n, setN] = useState<Nudges>(last);
  useEffect(() => {
    if (!on) return;
    listeners.add(setN);
    if (listeners.size === 1) {
      load();
      timer = setInterval(load, 5 * 60_000);
    }
    return () => {
      listeners.delete(setN);
      if (!listeners.size && timer) {
        clearInterval(timer);
        timer = null;
      }
    };
  }, [on]);
  return n;
}
