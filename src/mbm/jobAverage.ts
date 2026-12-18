import type { Range } from "./stats";

// Stats → Jobs: each job against your average day / week / month / year of it. The average is over
// the days (weeks, months, years) you did it, before this one, in a recent stretch: the last 30
// days, 12 weeks, 12 months, or every year. Not with fewer than AVERAGE_MIN of them: too few to
// say. (Its own file: the page in the browser shows the stretch too, and stats.ts is server-only.)
export const AVERAGE_OVER: Record<Range, { count: number | null; label: string }> = {
  day: { count: 30, label: "the last 30 days" },
  week: { count: 12, label: "the last 12 weeks" },
  month: { count: 12, label: "the last 12 months" },
  year: { count: null, label: "every year before" },
};
export const AVERAGE_MIN = 5;
