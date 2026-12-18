import type { Range } from "./stats";

// Stats → Jobs: where you left off (its span, and Show / Sort by / Order), in a cookie so the page
// opens that way straight from the server, on this browser. (As Places': placePrefs.ts.)
export const JOBS_COOKIE = "mbm-jobs";
export type JobPrefs = { range?: Range; show?: "all" | "pinned"; sort?: "time" | "sessions" | "recent"; order?: "most" | "least" };
export function readJobPrefs(raw: string | undefined): JobPrefs | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(decodeURIComponent(raw)) as Record<string, unknown>;
    const pick = <T extends string>(x: unknown, ok: readonly T[]) => (ok.includes(x as T) ? (x as T) : undefined);
    return {
      range: pick(v.range, ["day", "week", "month", "year"] as const),
      show: pick(v.show, ["all", "pinned"] as const),
      sort: pick(v.sort, ["time", "sessions", "recent"] as const),
      order: pick(v.order, ["most", "least"] as const),
    };
  } catch {
    return null;
  }
}
