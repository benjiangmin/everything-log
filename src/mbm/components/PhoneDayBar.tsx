"use client";

import { useEffect, useRef, useState } from "react";
import type { Activity, Block } from "@/mbm/data";
import { clock, dayRange, span } from "@/mbm/time";
import { layOut } from "./segments";

// The phone app's Map: the day's bar standing up along the left of the map, the website's day bar
// turned on its side (morning at the top, now further down). Closed, a slim strip of the day's
// colors; tapped, it slides out over the map to show the names and times, and tapped again (or
// the map) it slides back. At its top: what you're doing now and where you are; under that, the
// two zoom buttons (the last couple of hours, following now; or the whole day).

export const BAR_CLOSED = 56; // px wide, closed (the map fits the day to the right of it)

const ZOOM_IN = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5M11 8v6M8 11h6" />
  </svg>
);
const ZOOM_OUT = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5M8 11h6" />
  </svg>
);

export default function PhoneDayBar({
  blocks,
  activities,
  dayKey,
  tz,
  now,
  stayed,
  open,
  onOpen,
  style,
}: {
  blocks: Block[];
  activities: Activity[];
  dayKey: string;
  tz: string;
  now: number;
  stayed: { at: string | null; since: string } | null;
  open: boolean;
  onOpen: (open: boolean) => void;
  style?: React.CSSProperties; // (where it sits: clear of the clock, and above the app's tab bar)
}) {
  const { start, end } = dayRange(dayKey, tz);
  const dayStart = start.getTime();
  const dayEnd = end.getTime();
  const live = now >= dayStart && now < dayEnd;
  // Following now (the last 2 hours and the next one, as the website's bar opens on today), or
  // the whole day.
  const [follow, setFollow] = useState(live);
  const [from, to] =
    follow && live
      ? (() => {
          const len = Math.min(dayEnd - dayStart, 3 * 3600_000);
          const a = Math.max(dayStart, Math.min(dayEnd - len, now - 2 * 3600_000));
          return [a, a + len];
        })()
      : [dayStart, dayEnd];
  const at = (t: number) => ((Math.min(to, Math.max(from, t)) - from) / (to - from)) * 100;
  const { placed, gaps } = layOut(blocks, dayStart, dayEnd, now);
  const byId = new Map(activities.map((a) => [a.id, a]));
  const shown = placed.filter((p) => p.end > from && p.start < to);
  const running = [...blocks].reverse().find((b) => !b.ended_at);
  const runningJob = running?.activity_id ? byId.get(running.activity_id) : undefined;
  const marks = hourMarks(from, to, tz);
  // (How tall the day is on screen, so a name only shows in an entry tall enough for it.)
  const frame = useRef<HTMLDivElement>(null);
  const [tall, setTall] = useState(0);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setTall(el.clientHeight - 6));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // (Tapping anywhere on it opens or closes it; its buttons are their own.)
  const toggle = () => {
    onOpen(!open);
    tap();
  };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-expanded={open}
      aria-label={open ? "Close the day" : "Open the day"}
      onClick={toggle}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && toggle()}
      className="absolute left-3 z-40 flex flex-col overflow-hidden rounded-[18px] bg-paper/95 shadow-[0_6px_24px_rgb(62_40_27/0.18)] ring-1 ring-line backdrop-blur"
      style={{ ...style, width: open ? "min(65vw, 22rem)" : BAR_CLOSED, transition: "width 320ms cubic-bezier(0.22,1,0.36,1)" }}
    >
      {/* What you're doing, and where you are. */}
      <div className={`shrink-0 ${open ? "px-3.5 pb-2 pt-3" : "px-1.5 pb-1.5 pt-2.5"}`}>
        {open ? (
          <div className="min-w-0">
            <p className="text-[11px] text-muted">{running ? "Doing now" : "Nothing running"}</p>
            {running && (
              <p className="flex items-baseline gap-2">
                <span className="size-2.5 shrink-0 translate-y-[-1px] rounded-full" style={{ background: runningJob?.color ?? "#7f5539" }} />
                <span className="min-w-0 flex-1 truncate text-[15px] font-semibold leading-tight text-ink">{runningJob?.name ?? "Something"}</span>
                <span className="num shrink-0 text-[13px] font-semibold text-ink">{span(now - +new Date(running.started_at))}</span>
              </p>
            )}
            {stayed && (
              <p className="mt-1 truncate text-[12px] text-muted">
                {stayed.at ? (
                  <>
                    At <span className="font-semibold text-ink">{stayed.at}</span> since {clock(stayed.since, tz)}
                  </>
                ) : (
                  <>On the way since {clock(stayed.since, tz)}</>
                )}
              </p>
            )}
          </div>
        ) : (
          // Closed: just the color of what's running, pulsing, and how long.
          <div className="flex flex-col items-center gap-1">
            <span className="relative grid size-5 place-items-center">
              {running && <span className="absolute inline-flex size-5 animate-ping rounded-full opacity-30" style={{ background: runningJob?.color ?? "#7f5539" }} />}
              <span className="relative size-3 rounded-full ring-2 ring-paper" style={{ background: running ? (runningJob?.color ?? "#7f5539") : "var(--line)" }} />
            </span>
            <span className="num text-[10px] font-semibold leading-none text-ink">{running ? span(now - +new Date(running.started_at)) : "–"}</span>
          </div>
        )}
        {/* The two views (as the website's two zoom icons): stacked when closed, side by side open. */}
        <div className={`mt-2 flex rounded-full bg-surface p-0.5 ${open ? "w-fit flex-row" : "mx-auto w-fit flex-col"}`}>
          <button
            type="button"
            aria-label="Zoom in on now"
            aria-pressed={follow && live}
            disabled={!live}
            onClick={(e) => {
              e.stopPropagation();
              setFollow(true);
              tap();
            }}
            className={`grid size-8 place-items-center rounded-full transition-colors disabled:opacity-40 ${follow && live ? "bg-paper text-ink shadow-sm" : "text-muted"}`}
          >
            {ZOOM_IN}
          </button>
          <button
            type="button"
            aria-label="The whole day"
            aria-pressed={!(follow && live)}
            onClick={(e) => {
              e.stopPropagation();
              setFollow(false);
              tap();
            }}
            className={`grid size-8 place-items-center rounded-full transition-colors ${!(follow && live) ? "bg-paper text-ink shadow-sm" : "text-muted"}`}
          >
            {ZOOM_OUT}
          </button>
        </div>
      </div>

      {/* The day, top to bottom. Open: the times down its left side. */}
      <div className={`flex min-h-0 flex-1 ${open ? "px-2.5 pb-2.5" : "px-1.5 pb-1.5"}`}>
        {open && (
          <div className="relative w-8 shrink-0">
            {marks.map((m) => (
              <span key={m.t} className="num absolute right-1.5 -translate-y-1/2 text-[10px] leading-none text-muted" style={{ top: `${at(m.t)}%` }}>
                {m.label}
              </span>
            ))}
          </div>
        )}
        <div ref={frame} className="relative min-w-0 flex-1 overflow-hidden rounded-control bg-paper ring-1 ring-line">
          {/* (Everything 3 px in from the edge, so the pills never touch it, as on the website.) */}
          <div className="absolute inset-[3px]">
            {gaps
              .filter((g) => g.end > from && g.start < to)
              .map((g) => (
                <div
                  key={g.start}
                  aria-hidden="true"
                  className="absolute inset-x-0 rounded-[9px] bg-[repeating-linear-gradient(135deg,var(--line)_0_6px,transparent_6px_12px)]"
                  style={{ top: `${at(g.start)}%`, height: `${at(g.end) - at(g.start)}%` }}
                />
              ))}
            {shown.map((p) => {
              const a = p.block.activity_id ? byId.get(p.block.activity_id) : undefined;
              const top = at(p.start);
              const h = at(p.end) - top;
              // (Something inside something else: a narrower one on its right side, on top.)
              const inner = p.lane > 0;
              const px = (h / 100) * tall;
              return (
                <div
                  key={p.block.id}
                  className={`absolute overflow-hidden ${inner ? "left-[45%] right-0 z-10 ring-2 ring-paper" : "inset-x-0"}`}
                  style={{
                    top: `${top}%`,
                    height: `max(${h}%, 3px)`,
                    background: a?.color ?? "#a98467",
                    // (Corners no rounder than a third of how tall it is: a short one stays a block.)
                    borderRadius: "min(9px, 33%)",
                  }}
                >
                  {open && !inner && px >= 18 && (
                    <span className={`pointer-events-none block truncate px-2 text-[11px] font-semibold leading-tight text-white/95 [text-shadow:0_1px_2px_rgb(0_0_0/0.25)] ${px >= 34 ? "pt-1" : "pt-[3px]"}`}>
                      {a?.name ?? "Something"}
                      {px >= 34 && (
                        <span className="block text-[10px] font-normal opacity-85">
                          {clock(new Date(p.start), tz)}–{p.block.ended_at ? clock(new Date(p.end), tz) : "now"}
                        </span>
                      )}
                    </span>
                  )}
                </div>
              );
            })}
            {/* Now: a line across. */}
            {live && now > from && now < to && (
              <div aria-hidden="true" className="absolute inset-x-[-3px] z-20 h-0.5 -translate-y-1/2 bg-ink" style={{ top: `${at(now)}%` }} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// A tap you can feel: the app turns this into a haptic (MapCard.swift).
function tap() {
  (window as unknown as { webkit?: { messageHandlers?: { mbm?: { postMessage: (m: string) => void } } } }).webkit?.messageHandlers?.mbm?.postMessage("tap");
}

// Hour labels down the side: every hour zoomed in, every 3 for the whole day.
function hourMarks(from: number, to: number, tz: string) {
  const step = (to - from > 8 * 3600_000 ? 3 : 1) * 3600_000;
  const out: { t: number; label: string }[] = [];
  // (On the hour in your time zone: whole hours from a time that's on the hour.)
  const first = Math.ceil(from / 3600_000) * 3600_000;
  for (let t = first; t <= to; t += 3600_000) {
    const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: tz }).format(t));
    if (step > 3600_000 && hour % 3 !== 0) continue;
    if (t - from < 15 * 60_000 || to - t < 15 * 60_000) continue; // (not crammed against the ends)
    const h12 = hour % 12 || 12;
    out.push({ t, label: `${h12}${hour < 12 ? "a" : "p"}` });
  }
  return out;
}
