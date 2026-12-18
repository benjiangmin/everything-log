// What others see → Exceptions (149): the parts of your profile one person can be shown or hidden
// whatever your general setting says. (Not in social/actions.ts: a server-actions file can only
// hand out functions.)
export const EXCEPTION_PARTS = ["now", "bar", "days", "pins", "map"] as const;
export type ExceptionPart = (typeof EXCEPTION_PARTS)[number];
export const PART_LABEL: Record<ExceptionPart, { label: string; short: string; note: string }> = {
  now: { label: "What you're doing now", short: "what you're doing now", note: "Your current job and how long it's been going." },
  bar: { label: "Your day bar", short: "your day bar", note: "Today's jobs, start to finish." },
  days: { label: "Pinned days", short: "your pinned days", note: "Past days you chose, with their bar and map." },
  pins: { label: "Pinned stats", short: "your pinned stats", note: "The numbers on your profile, like screen time." },
  map: { label: "Your map", short: "your map", note: "Where you went that day." },
};

// What your general setting `set` gives this person, by how you're linked (from Social: they
// follow you; you follow them; they're on your close friends). Same rules as the database's.
export function generalSees(set: string | undefined, part: ExceptionPart, p: { follows_me?: boolean; following?: boolean; close?: boolean }): boolean {
  const v = set ?? "nobody";
  const follower = !!p.follows_me;
  const mutual = follower && !!p.following;
  if (v === "nobody") return false;
  if (v === "close") return follower && !!p.close;
  if (part === "map") return v === "close" ? follower && !!p.close : v === "mutuals" ? mutual : v === "followers" ? follower : false;
  return v === "anyone" || (v === "followers" && follower) || (v === "mutuals" && mutual);
}
