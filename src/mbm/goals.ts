import type { JobMeta, Range, Stats } from "./stats";

// Goals on Stats (043, 049): a job's or a category's minutes per day or per week. Shown on its own
// span only (a per-day goal on a day, a per-week goal on a week): reached in pastel green, not yet
// in pastel red. Not yet, and running short of time to get there (a day from 5 PM, a week from
// Thursday), it also gets the blue dot, which shows on Stats in the top bar and on Day / Week.

export type GoalNote = { text: string; met: boolean; due: boolean };

export const DAY_DUE_HOUR = 17; // 5 PM
export const WEEK_DUE_DAY = 4; // Thursday (weeks run Sunday to Saturday)

export function goalNote(seconds: number, goal: number | null | undefined, per: "day" | "week" = "week", range: Range, due: boolean): GoalNote | undefined {
  if (!goal) return undefined;
  if (!((range === "day" && per === "day") || (range === "week" && per === "week"))) return undefined;
  const t = goal < 60 ? `${goal}m` : goal % 60 ? `${(goal / 60).toFixed(1)}h` : `${goal / 60}h`;
  const met = seconds / 60 >= goal;
  return { text: `${Math.round((seconds / 60 / goal) * 100)}% of ${t} goal`, met, due: !met && due };
}

// The goals for this span not reached yet (jobs and categories; hidden jobs left out).
export function unmetGoals(activities: Stats["activities"], meta: JobMeta, per: "day" | "week"): string[] {
  const secs = new Map(activities.map((a) => [a.name.trim().toLowerCase(), a.seconds]));
  const out: string[] = [];
  const byCat = new Map<string, number>();
  for (const [k, j] of Object.entries(meta.jobs)) {
    const s = secs.get(k) ?? 0;
    if (j.category && !j.hidden) byCat.set(j.category, (byCat.get(j.category) ?? 0) + s);
    if (j.hidden || !j.goal || (j.per ?? "week") !== per) continue;
    if (s / 60 < j.goal) out.push(j.name ?? k);
  }
  for (const [id, c] of Object.entries(meta.categories)) {
    if (!c.goal || (c.per ?? "week") !== per) continue;
    if ((byCat.get(id) ?? 0) / 60 < c.goal) out.push(c.name);
  }
  return out;
}
