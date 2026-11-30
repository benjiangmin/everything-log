"use client";

import { MAP_LOOKS } from "@/mbm/mapLooks";
import { setMapLook, useMapLook } from "@/mbm/mapLook";

// The map's look, side by side, the chosen one filled. `detailed`: each with a line on what it is
// (Settings → Display).
export default function MapLookChoice({ detailed = false }: { detailed?: boolean }) {
  const look = useMapLook();
  return (
    <div role="radiogroup" aria-label="Map look" className={detailed ? "grid gap-2 sm:grid-cols-3" : "flex gap-1 rounded-control bg-surface p-1 ring-1 ring-line"}>
      {MAP_LOOKS.map((c) => {
        const on = look === c.look;
        return (
          <button
            key={c.look}
            type="button"
            role="radio"
            aria-checked={on}
            title={detailed ? undefined : c.title}
            onClick={() => setMapLook(c.look)}
            className={
              detailed
                ? `rounded-control px-4 py-3 text-left ring-1 transition-colors ${on ? "bg-accent text-accent-ink ring-accent" : "ring-line hover:bg-surface"}`
                : `flex-1 rounded-[8px] px-2 py-1.5 text-xs font-semibold transition-colors ${on ? "bg-accent text-accent-ink" : "text-muted hover:text-ink"}`
            }
          >
            {detailed ? (
              <>
                <span className="block text-sm font-semibold">{c.label}</span>
                <span className={`block text-sm ${on ? "opacity-80" : "text-muted"}`}>{c.title}</span>
              </>
            ) : (
              c.label
            )}
          </button>
        );
      })}
    </div>
  );
}
