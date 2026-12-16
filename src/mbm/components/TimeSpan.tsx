import { clock, span } from "@/mbm/time";

// A stretch of time on one line: when (10:06 PM – 11:00 PM), then how long, bold in a pill of the
// text's own color (as on the phone's day bar), so the two read apart at a glance.
// (end: null, still going: "now", and how long up to now, the time the caller gives. ms: how long,
// when it isn't simply end minus start, e.g. a place's time spread over several visits.)
export default function TimeSpan({ start, end, tz, ms, now }: { start: number; end: number | null; tz: string; ms?: number; now?: number }) {
  return (
    <span className="num inline-flex items-center gap-1.5 whitespace-nowrap">
      <span>
        {clock(new Date(start), tz)} – {end === null ? "now" : clock(new Date(end), tz)}
      </span>
      <span className="rounded-full bg-current/15 px-1.5 py-px font-bold">{span(ms ?? (end ?? now ?? start) - start)}</span>
    </span>
  );
}
