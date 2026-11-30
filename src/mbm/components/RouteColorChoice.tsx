"use client";

import { ROUTE_COLORS } from "@/mbm/mapLooks";
import { setRouteColor, useRouteColor } from "@/mbm/mapLook";

// Your routes' color (and your places' buildings): a row of swatches, the chosen one ringed.
export default function RouteColorChoice() {
  const on = useRouteColor();
  return (
    <div role="radiogroup" aria-label="Route color" className="flex flex-wrap gap-2">
      {ROUTE_COLORS.map((c) => (
        <button
          key={c.id}
          type="button"
          role="radio"
          aria-checked={on === c.id}
          aria-label={c.label}
          title={c.label}
          onClick={() => setRouteColor(c.id)}
          className={`grid size-10 place-items-center rounded-full ring-offset-2 ring-offset-paper transition ${on === c.id ? "ring-2 ring-ink" : "ring-1 ring-line hover:ring-muted"}`}
        >
          <span className="block h-1.5 w-6 rounded-full" style={{ background: c.paint.route, boxShadow: c.id === "white" ? "0 0 0 1px #86705f" : undefined }} />
        </button>
      ))}
    </div>
  );
}
