"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Day, RoutePoint } from "./data";
import { useMbmDb } from "./components/MbmDb";
import { dayPoints } from "@/app/mbm/actions";

// A day's dots, fetched by your browser straight from the database (the page comes without them:
// getDay(…, { points: false })). Then, each time the page refreshes (something new came in), only
// the last hour again: the phone may have redone its latest dots, and anything newer.
// (Not set up for this (no database here): the page's own dots, as before.)
const COLS = "at, lat, lng, accuracy_m, speed_mps, motion";

export function useDayPoints(day: Day): Day {
  const db = useMbmDb();
  const [got, setGot] = useState<{ key: string; points: RoutePoint[] } | null>(null);
  const latest = useRef<{ key: string; points: RoutePoint[] } | null>(null);
  const want = day.pointsLater && db;
  useEffect(() => {
    if (!want) return;
    let live = true;
    const have = latest.current?.key === day.dayKey ? latest.current.points : null;
    // (Fresh: the whole day. Already have it: from an hour before the last dot.)
    const from = have?.length ? new Date(Math.max(+new Date(day.start), +new Date(have[have.length - 1].at) - 3600_000)).toISOString() : day.start;
    (async () => {
      let rows: RoutePoint[] = [];
      // (Not signed in as far as the browser can tell: through the server instead, the old way,
      // rather than getting no dots and drawing an empty day.)
      const { data: auth } = await db!.auth.getSession();
      if (!auth.session) {
        const r = await dayPoints(day.dayKey, from).catch(() => null);
        if (!r) return;
        rows = r;
      } else {
        for (let skip = 0; skip < 20000; skip += 1000) {
          const { data, error } = await db!.from("points").select(COLS).gte("at", from).lt("at", day.end).order("at").range(skip, skip + 999);
          if (error || !data) return; // (offline: next refresh)
          rows.push(...(data as RoutePoint[]));
          if (data.length < 1000) break;
        }
      }
      if (!live) return;
      const kept = have ? have.filter((p) => p.at < from) : [];
      const next = { key: day.dayKey, points: [...kept, ...rows] };
      latest.current = next;
      setGot(next);
    })();
    return () => {
      live = false;
    };
    // (Again on every refresh of the page: loadedAt is when the server read it.)
  }, [want, db, day.dayKey, day.start, day.end, day.loadedAt]);
  // (Until they're here: pointsLoading, so the map waits rather than drawing a day with no route,
  // and maybe saving it that way.)
  return useMemo(() => (!want ? day : got?.key === day.dayKey ? { ...day, points: got.points } : { ...day, pointsLoading: true }), [want, got, day]);
}
