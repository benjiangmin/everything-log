"use client";

import Link, { useLinkStatus } from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { Range } from "@/mbm/stats";
import { NEWS_DOT } from "@/mbm/useSocialNews";
import { useGoalNudges } from "@/mbm/useGoalNudges";
import { Glyph, RANGE_COLOR } from "./RangeRail";

// Stats' side menu: Day / Week / Month / Year at the top; Jobs and Places down at the bottom, in
// the plain coffee of the page's boxes. On wide
// screens it sits down the left and folds down to a slim strip of pictures (remembered on this
// browser); on phones it slides out from the left. A blue dot on Day / Week when a goal's running
// short (goals.ts).
export type StatsViewKind = "time" | "jobs" | "places";
export const VIEW_COLOR = { jobs: "#8a6c4c", places: "#4b7f76" } as const;

const KEY = "mbm-stats-nav-folded";
const listeners = new Set<() => void>();
const readFolded = () => {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
};
const setFolded = (v: boolean) => {
  try {
    localStorage.setItem(KEY, v ? "1" : "0");
  } catch {}
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

// (Its width, also given to the page as --stats-nav, so the page's middle column can move over
// when the screen's too narrow for both: see the stats page.)
const OPEN = "15.5rem";
const FOLDED = "6rem";

type Item = { id: string; label: string; href: string; on: boolean; color: string; glyph: React.ReactNode; dot?: boolean; plain?: boolean };

export default function StatsNav({ view, range, hrefFor }: { view: StatsViewKind; range: Range; hrefFor: { range: Record<Range, string>; jobs: string; places: string } }) {
  const folded = useSyncExternalStore(subscribe, readFolded, () => false);
  const [open, setOpen] = useState(false); // (phones: the slide-out)
  const nudges = useGoalNudges();
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--stats-nav", folded ? FOLDED : OPEN);
    return () => {
      root.style.removeProperty("--stats-nav");
    };
  }, [folded]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);

  const ranges: Item[] = (["day", "week", "month", "year"] as const).map((r) => ({
    id: r,
    label: r,
    href: hrefFor.range[r],
    on: view === "time" && r === range,
    color: RANGE_COLOR[r],
    glyph: <Glyph range={r} color="currentColor" />,
    dot: (r === "day" && nudges.day.length > 0) || (r === "week" && nudges.week.length > 0),
  }));
  const views: Item[] = [
    { id: "jobs", label: "Jobs", href: hrefFor.jobs, on: view === "jobs", color: VIEW_COLOR.jobs, glyph: <JobsGlyph />, plain: true },
    { id: "places", label: "Places", href: hrefFor.places, on: view === "places", color: VIEW_COLOR.places, glyph: <PlacesGlyph />, plain: true },
  ];
  const current = [...ranges, ...views].find((i) => i.on);

  const list = (slim: boolean, onPick?: () => void) => (
    <div className="flex min-h-full flex-col gap-3">
      {ranges.map((i) => (
        <Tile key={i.id} item={i} slim={slim} onPick={onPick} />
      ))}
      <div className="mt-auto flex flex-col gap-3 pt-3">
        <hr className="mb-1 border-line" />
        {views.map((i) => (
          <Tile key={i.id} item={i} slim={slim} onPick={onPick} />
        ))}
      </div>
    </div>
  );

  return (
    <>
      {/* Phones: a button that slides the menu out. */}
      <div className="lg:hidden">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex items-center gap-2 rounded-control bg-surface px-3 py-2 text-sm font-semibold"
          aria-expanded={open}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
          <span className="capitalize" style={{ color: current?.color }}>
            {current?.label}
          </span>
          {ranges.some((i) => i.dot) && <span aria-label="A goal isn't reached yet" className={NEWS_DOT} />}
        </button>
        {open && (
          <div className="fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-label="Stats views">
            <button type="button" aria-label="Close" onClick={() => setOpen(false)} className="absolute inset-0 bg-black/30" />
            <nav className="absolute inset-y-0 left-0 flex w-64 flex-col overflow-y-auto bg-paper p-4 shadow-2xl panel-slide-left">
              {list(false, () => setOpen(false))}
            </nav>
          </div>
        )}
      </div>

      {/* Wide screens: down the left edge of the screen, under the top bar; folds to a strip. */}
      <nav
        aria-label="Stats views"
        style={{ width: folded ? FOLDED : OPEN }}
        className="fixed bottom-0 left-0 top-16 z-30 hidden flex-col overflow-y-auto border-r border-line bg-paper px-4 py-4 transition-[width] duration-200 lg:flex"
      >
        {list(folded)}
      </nav>
      {/* The fold / show tab: on the menu's edge, half tucked under it. */}
      <button
        type="button"
        onClick={() => setFolded(!folded)}
        aria-label={folded ? "Show the side menu" : "Fold the side menu"}
        title={folded ? "Show" : "Fold"}
        style={{ left: `calc(${folded ? FOLDED : OPEN} - 2px)` }}
        className="fixed top-[5.25rem] z-20 hidden h-10 w-6 place-items-center rounded-r-[10px] border border-l-0 border-line bg-paper text-muted shadow-sm transition-[left,color] duration-200 hover:text-ink lg:grid"
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true" className={folded ? "" : "rotate-180"}>
          <path d="M9 5l7 7-7 7" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </>
  );
}

function Tile({ item: i, slim, onPick }: { item: Item; slim: boolean; onPick?: () => void }) {
  return (
    <Link
      href={i.href}
      onClick={onPick}
      aria-current={i.on ? "page" : undefined}
      aria-label={slim ? i.label : undefined}
      title={slim ? i.label : undefined}
      className={`relative flex shrink-0 items-center overflow-hidden rounded-[20px] transition-[transform,background-color,box-shadow] duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${
        slim ? "size-16 justify-center" : "min-h-[4.5rem] gap-4 px-5 py-4"
      } ${i.on ? "text-[#fbf6ef] shadow-lg" : `hover:-translate-y-0.5 ${i.plain ? "bg-surface text-ink hover:bg-line/70" : ""}`}`}
      style={
        // (Jobs and Places: the coffee of the page's boxes, a deeper coffee when picked.)
        i.plain
          ? i.on
            ? { background: "var(--muted)", outlineColor: "var(--muted)" }
            : { outlineColor: "var(--muted)" }
          : i.on
            ? { background: i.color, boxShadow: `0 12px 28px -12px ${i.color}` }
            : { background: `${i.color}1a`, color: i.color, outlineColor: i.color }
      }
    >
      <span className={`flex shrink-0 items-center ${slim ? "[&>svg]:h-4" : "[&>svg]:h-[22px]"} ${i.plain && !i.on ? "text-muted" : ""}`}>
        <Busy glyph={i.glyph} slim={slim} />
      </span>
      {!slim && <p className="font-display text-2xl font-semibold capitalize leading-none">{i.label}</p>}
      {i.dot && <span aria-label="A goal isn't reached yet" title="A goal isn't reached yet" className={`${NEWS_DOT} absolute right-3 top-3 size-2.5 ring-2 ring-paper`} />}
    </Link>
  );
}

// While the page you picked is on its way: a spinner where its picture was, in the same color.
function Busy({ glyph, slim }: { glyph: React.ReactNode; slim: boolean }) {
  const { pending } = useLinkStatus();
  if (!pending) return <>{glyph}</>;
  const s = slim ? 16 : 22;
  // (The picture stays, unseen, holding its room, so the name beside it doesn't jump.)
  return (
    <span className={`relative flex items-center ${slim ? "[&>svg]:h-4" : "[&>svg]:h-[22px]"}`}>
      <span className={`invisible flex ${slim ? "[&>svg]:h-4" : "[&>svg]:h-[22px]"}`}>{glyph}</span>
      <svg width={s} height={s} viewBox="0 0 24 24" fill="none" role="status" aria-label="Loading" className={`absolute top-1/2 -translate-y-1/2 animate-spin ${slim ? "left-1/2 -ml-2" : "left-0"}`}>
        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" opacity="0.25" />
        <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      </svg>
    </span>
  );
}

function JobsGlyph() {
  return (
    <svg width="56" height="22" viewBox="0 0 56 22" aria-hidden="true" className="w-auto self-start">
      <rect x="0" y="1" width="30" height="5" rx="2.5" fill="currentColor" />
      <rect x="0" y="8.5" width="44" height="5" rx="2.5" fill="currentColor" opacity="0.7" />
      <rect x="0" y="16" width="20" height="5" rx="2.5" fill="currentColor" opacity="0.5" />
    </svg>
  );
}

function PlacesGlyph() {
  return (
    <svg width="56" height="22" viewBox="0 0 56 22" aria-hidden="true" className="w-auto self-start">
      <path d="M9 21s-7-6.4-7-11.5a7 7 0 0 1 14 0C16 14.6 9 21 9 21z" fill="currentColor" />
      <circle cx="9" cy="9.5" r="2.6" fill="var(--paper)" />
      <path d="M24 17h28" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" opacity="0.5" />
      <path d="M24 10h18" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" opacity="0.7" />
    </svg>
  );
}
