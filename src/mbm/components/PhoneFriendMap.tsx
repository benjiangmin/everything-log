"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import type { Focus } from "./DayMapInner";
import type { MapLook } from "./mapBits";
import type { RouteColor } from "@/mbm/mapLooks";
import type { Activity, Block, LockedTrip, RoutePoint, Visit } from "@/mbm/data";
import type { Profile } from "@/app/mbm/social/actions";

const Inner = dynamic(() => import("./DayMapInner"), { ssr: false, loading: () => <div className="size-full animate-pulse bg-surface" /> });

declare global {
  interface Window {
    mbmFocus?: (start: number | null, end?: number, kind?: Focus["kind"]) => void;
    webkit?: { messageHandlers?: { mbm?: { postMessage: (m: unknown) => void } } };
  }
}

// Someone's day map inside the phone app (/embed/friend). The app's bar lights it up (it calls
// window.mbmFocus with the times under your finger), and what you touch on the map is sent back
// ("pointer:start-end,…") so the bar can outline it.
export default function PhoneFriendMap({ profile: p, tz, look, route, cover = 0, zoom = false }: { profile: Profile; tz: string; look: MapLook | null; route: RouteColor | null; cover?: number; zoom?: boolean }) {
  const [focus, setFocus] = useState<Focus | null>(null);
  useEffect(() => {
    window.mbmFocus = (start, end, kind = "any") => setFocus(start == null || end == null ? null : { start, end, kind });
    return () => {
      delete window.mbmFocus;
    };
  }, []);
  const { visits, points, blocks, activities, locked } = useMemo(() => {
    const visits: Visit[] = (p.stops ?? []).map((s, i) => ({ id: s.id ?? `stop-${i}`, arrived_at: s.arrived, departed_at: s.departed, lat: s.lat, lng: s.lng, place: s.name, auto_name: null, outline: s.outline && s.outline.length >= 3 ? s.outline : null }));
    const points: RoutePoint[] = (p.route ?? []).map(([lat, lng, at, accuracy_m, speed_mps, motion]) => ({ lat, lng, at, accuracy_m: accuracy_m ?? null, speed_mps: speed_mps ?? null, motion: motion ?? null }));
    const acts = new Map<string, Activity>();
    const blocks: Block[] = (p.bar ?? []).map((s, i) => {
      const id = `${s.name}|${s.color}`;
      if (!acts.has(id)) acts.set(id, { id, name: s.name, color: s.color, last_used_at: "" });
      return { id: `slice-${i}`, started_at: s.start, ended_at: s.end, activity_id: id, note: null, source: "manual" as const, confirmed: true };
    });
    const locked = Array.isArray(p.locked) && p.locked.length ? (p.locked as LockedTrip[]) : null;
    return { visits, points, blocks, activities: [...acts.values()], locked };
  }, [p]);
  return (
    <div className="absolute inset-0">
      <Inner
        look={look}
        route={route}
        visits={visits}
        points={points}
        blocks={blocks}
        activities={activities}
        tz={tz}
        focus={focus}
        dayKey={p.day}
        locked={locked}
        gestures="greedy"
        bottomCover={cover}
        // (zoom: the app's bar under the map zooms with these, "zoom:in" / "zoom:out" to the app.)
        beside={
          zoom ? (
            <div className="flex rounded-full bg-paper/95 p-0.5 shadow-lg shadow-ink/15 ring-1 ring-line backdrop-blur">
              {(["in", "out"] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-label={d === "in" ? "Zoom the bar in" : "Zoom the bar out"}
                  onClick={() => {
                    window.webkit?.messageHandlers?.mbm?.postMessage(`zoom:${d}`);
                    window.webkit?.messageHandlers?.mbm?.postMessage("tap");
                  }}
                  className="grid size-8 place-items-center rounded-full text-ink active:bg-surface"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                    <circle cx="10.5" cy="10.5" r="6.5" />
                    <path d="M20 20l-4.5-4.5M7.5 10.5h6" />
                    {d === "in" && <path d="M10.5 7.5v6" />}
                  </svg>
                </button>
              ))}
            </div>
          ) : null
        }
        viewOnly
        onPointer={(spans) => window.webkit?.messageHandlers?.mbm?.postMessage(`pointer:${(spans ?? []).map((s) => `${s.start}-${s.end}`).join(",")}`)}
      />
    </div>
  );
}
