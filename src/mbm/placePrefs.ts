import type { Range } from "./stats";

// Stats → Places: where you left off (its span, and Show / Sort by / Order), in a cookie so the
// page opens that way straight from the server, on this browser. (Its own file, not the Places
// component's: the server can't call into a browser-only file, which broke the page on Nov 30.)
export const PLACES_COOKIE = "mbm-places";
export type PlacePrefs = { range?: Range; show?: "named" | "unnamed" | "all"; sort?: "visits" | "time" | "recent"; order?: "most" | "least" };
export function readPlacePrefs(raw: string | undefined): PlacePrefs | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(decodeURIComponent(raw)) as Record<string, unknown>;
    const pick = <T extends string>(x: unknown, ok: readonly T[]) => (ok.includes(x as T) ? (x as T) : undefined);
    return {
      range: pick(v.range, ["day", "week", "month", "year"] as const),
      show: pick(v.show, ["named", "unnamed", "all"] as const),
      sort: pick(v.sort, ["visits", "time", "recent"] as const),
      order: pick(v.order, ["most", "least"] as const),
    };
  } catch {
    return null;
  }
}
