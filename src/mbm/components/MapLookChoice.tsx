"use client";

import { MAP_LOOKS } from "@/mbm/mapLooks";
import { setMapLook, useMapLook } from "@/mbm/mapLook";

// The map's look: Clean / Poster / Google, side by side like Day / Night, the chosen one filled.
export default function MapLookChoice() {
  const look = useMapLook();
  return (
    <div role="radiogroup" aria-label="Map look" className="flex gap-1 rounded-control bg-surface p-1 ring-1 ring-line">
      {MAP_LOOKS.map((c) => (
        <button
          key={c.look}
          type="button"
          role="radio"
          aria-checked={look === c.look}
          title={c.title}
          onClick={() => setMapLook(c.look)}
          className={`flex-1 rounded-[8px] px-2 py-1.5 text-xs font-semibold transition-colors ${
            look === c.look ? "bg-accent text-accent-ink" : "text-muted hover:text-ink"
          }`}
        >
          {c.label}
        </button>
      ))}
    </div>
  );
}
