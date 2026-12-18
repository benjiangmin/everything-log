"use client";

import TimeSpan from "./TimeSpan";
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { useSaving } from "./saving";
import { HowIcon, type How } from "./HowIcon";
import type { Activity, Block, PhoneUse } from "@/mbm/data";
import { clock, zonedTime } from "@/mbm/time";
import type { Placed } from "./segments";
import { retimeBlocks } from "@/app/mbm/actions";
import { undoable } from "@/mbm/undo";
import { isMoving } from "@/mbm/moving";

// Something still planned for later today (Google Calendar, or the Plan tab): shown dashed in the
// part of the day that hasn't happened yet. at: where it is, when known (lit up on the map).
export type DayPlan = { id: string; title: string; start: number; end: number; location: string | null; at: { lat: number; lng: number } | null };

// The whole day (midnight to midnight) as one bar: each entry in its activity's color, untracked
// time striped, the rest of today plain, and a line at "now". Overlapping entries stack in rows.
// Hover an entry for what it was; click it to change it; drag either end of it to change its
// times (it snaps to round times, and to the entries next to it).
// On the day page (not compact) you can zoom in: pinch or Ctrl+scroll over the bar, or the − / +
// buttons. Drag (or scroll sideways) to move around. The time marks get finer as you zoom.
export default function DayBar({
  placed,
  gaps,
  dayKey,
  dayStart,
  dayEnd,
  now,
  tz,
  byId,
  onSelect,
  onSelectGap,
  splitGap,
  onHover,
  marks = null,
  markArrows = true,
  noteSlot,
  spotlight = null,
  phone = [],
  compact = false,
  slim = false,
  zoomSlot = null,
  wholeDay = false,
  rangeSlot = null,
  plans = [],
  onTuck,
  onLift,
  onSelectPlan,
  onHoverPlan,
  resting = false,
  hows = [],
  quiet = false,
}: {
  resting?: boolean; // (the day box, big: names over and under the entries while you're not in it)
  hows?: { start: number; end: number; how: How }[]; // (how each trip went: a commute's name is its icon)
  quiet?: boolean; // (the pointer's in the day box: those names fade out)
  plans?: DayPlan[];
  onTuck?: (b: Block) => Promise<string | null>; // (a problem, or null) a sandwiched entry (Work, Coffee, Work): under one joined Work
  onLift?: (b: Block) => Promise<string | null>; // …and back up again (the job cut around it)
  onSelectPlan?: (p: DayPlan) => void; // click: change it on the Plan tab
  onHoverPlan?: (p: DayPlan | null) => void; // hover: where it is, on the map
  placed: Placed[];
  lanes: number;
  gaps: { start: number; end: number }[]; // untracked: nothing at all going on

  dayKey: string;
  dayStart: number;
  dayEnd: number;
  now: number;
  tz: string;
  byId: Map<string, Activity>;
  onSelect?: (b: Block) => void;
  onSelectGap?: (gap: { start: number; end: number }) => void; // click untracked time to fill it in
  // An untracked stretch over more than one stop: the part at time t (where you were, or a trip),
  // so pointing along it shows and fills in just that part.
  splitGap?: (t: number, gap: { start: number; end: number }) => { start: number; end: number; where: string } | null;
  onHover?: (span: { start: number; end: number; block?: Block; at?: number } | null) => void; // at: the time under the pointer
  noteSlot?: HTMLElement | null; // (small bar: where the merge note goes, after the date)
  markArrows?: boolean; // the little "v" over what's outlined: for pointing at the map, not at the bar itself
  marks?: { start: number; end: number }[] | null; // outlined (what you're hovering on the map) // what's hovered (the map lights it up)
  spotlight?: { spans: { start: number; end: number }[]; ms: number } | null; // (from a stats tile: zoomed to fit, flashed, then fades)
  phone?: PhoneUse[]; // apps you used (a thin line under the bar)
  compact?: boolean; // the home page's smaller version
  slim?: boolean; // the day page with the map opened up: a shorter bar, no zoom row
  zoomSlot?: HTMLElement | null; // where the zoom icons go: the box's header, by undo / redo
  wholeDay?: boolean; // (open on the whole day, even today: someone's profile)
  rangeSlot?: HTMLElement | null; // where the zoomed-in times (or the pinch hint) go: the box's header
}) {
  // Just left the row under: the hover clears in half a second, unless you point at something
  // first (e.g. its ↑, past a small gap).
  const [leftRow, setLeftRow] = useState(false);
  // Just left an entry under a job, heading up to its ↑ over the bar: the job it's under
  // (which the pointer crosses on the way) doesn't take the bubble for a moment.
  // (The entry you left; cleared with the hover, or once you reach its ↑.)
  // (Kept in a ref: the job's pill is entered in the same moment the row is left, before a
  // re-render.)
  const crossing = useRef<string | null>(null);
  const setCrossing = (id: string | null) => {
    crossing.current = id;
    // (Only for a moment: not still passing over them minutes later.)
    if (id) window.setTimeout(() => crossing.current === id && (crossing.current = null), 900);
  };
  // What the bubble is about: an entry, or an untracked stretch.
  const [hover, setHoverState] = useState<{ start: number; end: number; block?: Block; phone?: PhoneUse; plan?: DayPlan } | null>(null);
  // (The latest onHover, so a re-render doesn't restart the half second.)
  const tellHover = useRef(onHover);
  useEffect(() => {
    tellHover.current = onHover;
  });
  useEffect(() => {
    if (!leftRow) return;
    const t = setTimeout(() => {
      setLeftRow(false);
      setCrossing(null);
      setHoverState(null);
      tellHover.current?.(null);
    }, 700);
    return () => clearTimeout(t);
  }, [leftRow]);
  // (On the way up to its buttons, what it's inside, and what that's inside, are passed over.)
  function isCrossing(b?: Block) {
    const c = crossing.current;
    if (!c) return false;
    if (!b) return true;
    for (let q = parentOf.get(c); q; q = parentOf.get(q.block.id)) if (q.block.id === b.id) return true;
    return false;
  }
  const setHover = (h: { start: number; end: number; block?: Block } | null) => {
    if (isCrossing(h?.block)) return;
    // (Pointing at something new: a pending "clear" from leaving the row under mustn't wipe it.)
    if (h) setLeftRow(false);
    if (hover?.plan) onHoverPlan?.(null);
    setHoverState(h);
    onHover?.(h && { start: h.start, end: h.end, block: h.block });
  };
  const hoverPlan = (p: DayPlan) => {
    onHover?.(null);
    setHoverState({ start: p.start, end: p.end, plan: p });
    onHoverPlan?.(p);
  };
  const total = dayEnd - dayStart;
  const zoomable = !compact;
  // The part of the day on screen. Whole day unless zoomed in.
  const [view, setView] = useState<[number, number]>([dayStart, dayEnd]);
  // "Now": zoomed in on the last 2 hours and the next one, moving along as the time does. Any
  // zooming or dragging of your own stops it following.
  // (Today opens zoomed in on now; another day, on the whole day.)
  const live = now > dayStart && now < dayEnd;
  const [follow, setFollow] = useState(live && !wholeDay);
  const followed: [number, number] = (() => {
    const len = Math.min(dayEnd - dayStart, 3 * 3600_000);
    const start = Math.min(dayEnd - len, Math.max(dayStart, now - 2 * 3600_000));
    return [start, start + len];
  })();
  const [from, to] = zoomable ? (follow && live ? followed : view) : [dayStart, dayEnd];
  const shown = to - from;
  const zoomed = shown < total - 1000;
  const at = (t: number) => ((t - from) / shown) * 100;
  const busy = useSaving().filter((s) => s.kind === "span");
  const showNow = now > from && now < to;

  // Keep the view inside the day, no closer than 10 minutes.
  const fit = (a: number, b: number): [number, number] => {
    const len = Math.min(total, Math.max(MIN_VIEW, b - a));
    const start = Math.min(dayEnd - len, Math.max(dayStart, a));
    return [start, start + len];
  };
  // The zoom icons glide from one view to the other (pinching and dragging don't: they follow
  // your hand). Instant with reduced motion.
  const glide = useRef(0);
  const glideTo = (target: [number, number], then?: () => void) => {
    cancelAnimationFrame(glide.current);
    const start: [number, number] = [from, to];
    setFollow(false);
    setView(start);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still) {
      setView(target);
      then?.();
      return;
    }
    const t0 = performance.now();
    const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
    const step = (t: number) => {
      const k = ease(Math.min(1, (t - t0) / 380));
      setView([start[0] + (target[0] - start[0]) * k, start[1] + (target[1] - start[1]) * k]);
      if (k < 1) glide.current = requestAnimationFrame(step);
      else then?.();
    };
    glide.current = requestAnimationFrame(step);
  };
  // (Zooming or moving it yourself: it stops following now, from where it is.)
  const takeOver = () => {
    cancelAnimationFrame(glide.current);
    if (!follow) return;
    setFollow(false);
    setView([from, to]);
  };
  const zoomAround = (factor: number, frac = 0.5) => {
    takeOver();
    setView(([a, b]) => {
      const len = b - a;
      const pivot = a + len * frac;
      return fit(pivot - (pivot - a) * factor, pivot + (b - pivot) * factor);
    });
  };

  // Arriving from a stats tile: glide out (or in) to fit everything it's about, with a little room.
  useEffect(() => {
    if (!spotlight?.spans.length || !zoomable) return;
    const a = Math.min(...spotlight.spans.map((x) => x.start));
    const b = Math.max(...spotlight.spans.map((x) => x.end));
    const pad = Math.max(10 * 60_000, (b - a) * 0.08);
    const id = setTimeout(() => glideTo(fit(a - pad, b + pad)), 150);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, [spotlight]);

  // Pinch / Ctrl+scroll zooms around the pointer; sideways scroll pans. A plain scroll still
  // scrolls the page. (Needs a non-passive listener so the browser doesn't zoom the page too.)
  const barRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  // The edges of what the pointer is over (in the bar's box), for the bubble's line.
  // (up/down: room on screen above and below it, past the top bar, so the bubble picks a side it fits.)
  const [anchor, setAnchor] = useState<{ top: number; bottom: number; h: number; up: number; down: number } | null>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const bubbleH = useRef(110); // (the last bubble's height: a fair guess for the next)
  const anchorEl = useRef<HTMLElement | null>(null); // (what it points at)
  // Where the bubble's thing is, and the room around it on screen right now.
  const measure = () => {
    const w = wrapRef.current;
    const el = anchorEl.current;
    if (!w || !el?.isConnected) return;
    const r = el.getBoundingClientRect();
    const box = w.getBoundingClientRect();
    if (bubbleRef.current) bubbleH.current = bubbleRef.current.offsetHeight;
    const cover = document.querySelector("header[data-covers-map]")?.getBoundingClientRect().bottom ?? 0;
    const need = bubbleH.current + 40 + 8;
    setAnchor({ top: r.top - box.top, bottom: r.bottom - box.top, h: box.height, up: r.top - Math.max(0, cover) - need, down: window.innerHeight - r.bottom - need });
  };
  // While a bubble is up: measured again once it's drawn (its real height), and as the page
  // scrolls or resizes, so it never ends up under the top bar or off the screen.
  useEffect(() => {
    if (!hover) return;
    const frame = requestAnimationFrame(measure);
    window.addEventListener("scroll", measure, { passive: true, capture: true });
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", measure, { capture: true });
      window.removeEventListener("resize", measure);
    };
  }, [hover]);

  const [barWidth, setBarWidth] = useState(1000); // in px (for chips: see pill)
  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBarWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const el = barRef.current;
    if (!el || !zoomable) return;
    const onWheel = (e: WheelEvent) => {
      const rect = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const frac = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
        zoomAround(Math.exp(Math.max(-0.25, Math.min(0.25, e.deltaY * 0.01))), frac);
        return;
      }
      // Sideways (trackpad swipe, or Shift+scroll) moves around while zoomed in.
      const dx = e.shiftKey ? e.deltaY : e.deltaX;
      if (!zoomed || Math.abs(dx) <= Math.abs(e.shiftKey ? 0 : e.deltaY)) return;
      e.preventDefault();
      takeOver();
      const move = (dx / rect.width) * shown;
      setView(fit(from + move, to + move));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  });

  // Drag to move around while zoomed in (a drag never counts as a click on an entry).
  const drag = useRef<{ x: number; view: [number, number]; moved: boolean } | null>(null);
  const dragged = useRef(false);
  const onPointerDown = (e: PointerEvent) => {
    if (!zoomed || e.button !== 0) return;
    drag.current = { x: e.clientX, view: [from, to], moved: false };
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || !barRef.current) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) < 4) return;
    if (!d.moved) {
      d.moved = true;
      takeOver();
      barRef.current.setPointerCapture(e.pointerId);
      setHover(null);
    }
    const move = -(dx / barRef.current.getBoundingClientRect().width) * (d.view[1] - d.view[0]);
    setView(fit(d.view[0] + move, d.view[1] + move));
  };
  const onPointerUp = () => {
    dragged.current = Boolean(drag.current?.moved);
    drag.current = null;
  };

  // ---------- Dragging an entry's edge to change its time ----------
  // linked: (no longer used: only the entry you grab moves.)
  type Edge = { id: string; side: "start" | "end"; linked: { id: string; side: "start" | "end" } | null; min: number; max: number; at: number; orig: number };
  const [edge, setEdge] = useState<Edge | null>(null);
  // Saved changes, shown until the page's data catches up (was: the entry's times before).
  const [moves, setMoves] = useState<Record<string, { start: number; end: number; was: string }>>({});
  const [edgeError, setEdgeError] = useState<string | null>(null);
  // A ↓ you clicked: its pulse stays (whatever you point at) until the day comes back joined.
  // (ids: the entries it joins, which glide into place when the day comes back.)
  // (A ↓ or a ↑ you clicked. from: what it was inside then; it's done once that changes.
  // ids: what moves, which glides into place when the day comes back.)
  const [tucking, setTucking] = useState<{ kind: "tuck" | "lift"; id: string; from: string | null; text: string; ids: string[] } | null>(null);
  // The ↓ you're pointing at (its middle entry's id): what it'll join lights up, arrows in.
  const [aim, setAim] = useState<string | null>(null);
  const resizable = !compact && Boolean(onSelect);
  const MIN = 60000;

  function withMoves(p: Placed): Placed {
    let { start, end } = p;
    const m = moves[p.block.id];
    if (m && m.was === `${p.start}-${p.end}`) ({ start, end } = m);
    if (edge) {
      const side = edge.id === p.block.id ? edge.side : edge.linked?.id === p.block.id ? edge.linked.side : null;
      if (side === "start") start = edge.at;
      if (side === "end") end = edge.at;
    }
    return start === p.start && end === p.end ? p : { ...p, start, end };
  }

  const beginEdge = (e: PointerEvent, p: Placed, side: "start" | "end") => {
    if (e.button !== 0) return;
    e.stopPropagation(); // (not a pan)
    e.preventDefault();
    // Only the entry you grab moves: the one next to it stays where it is (they can overlap;
    // the bar stacks overlapping entries).
    const linked: Edge["linked"] = null;
    const min = side === "end" ? p.start + MIN : dayStart;
    const max = side === "end" ? Math.min(now, dayEnd) : p.end - MIN;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    setHover(null);
    setEdgeError(null);
    const orig = side === "start" ? p.start : p.end;
    setEdge({ id: p.block.id, side, linked, min, max, at: orig, orig });
  };

  // Where the pointer is, snapped: to the edges of other entries and "now" first, then to round
  // times (finer as you zoom in), within ~10 px; otherwise to the minute.
  const snap = (raw: number, e: Edge) => {
    const width = barRef.current?.getBoundingClientRect().width ?? 1;
    const near = (10 / width) * shown;
    const skip = new Set([e.id, e.linked?.id]);
    const edges = [now, ...placed.filter((q) => !skip.has(q.block.id)).flatMap((q) => [q.start, q.end])];
    const best = edges.reduce((b, t) => (Math.abs(t - raw) < Math.abs(b - raw) ? t : b), Infinity);
    if (Math.abs(best - raw) <= near) return best;
    const g = (shown <= 2 * 3600000 ? 5 : shown <= 8 * 3600000 ? 15 : 30) * 60000;
    const grid = dayStart + Math.round((raw - dayStart) / g) * g;
    if (Math.abs(grid - raw) <= near) return grid;
    return dayStart + Math.round((raw - dayStart) / 60000) * 60000;
  };

  const moveEdge = (e: PointerEvent) => {
    if (!edge || !barRef.current) return;
    const r = barRef.current.getBoundingClientRect();
    const raw = from + ((e.clientX - r.left) / r.width) * shown;
    const t = Math.min(edge.max, Math.max(edge.min, snap(raw, edge)));
    if (t !== edge.at) setEdge({ ...edge, at: t });
  };

  const endEdge = () => {
    const e = edge;
    if (!e) return;
    dragged.current = true; // (so letting go isn't a click that opens the entry)
    setEdge(null);
    if (Math.abs(e.at - e.orig) < 30000) return;
    const iso = new Date(e.at).toISOString();
    const changes = [{ id: e.id, [e.side]: iso }, ...(e.linked ? [{ id: e.linked.id, [e.linked.side]: iso }] : [])];
    const next = { ...moves };
    for (const c of changes) {
      const p = placed.find((q) => q.block.id === c.id);
      if (!p) continue;
      next[c.id] = { start: "start" in c ? e.at : p.start, end: "end" in c ? e.at : p.end, was: `${p.start}-${p.end}` };
    }
    setMoves(next);
    undoable(dayKey, "Move an edge", () => retimeBlocks(changes)).then((res) => {
      if (res.ok) return;
      setMoves((m) => {
        const back = { ...m };
        for (const c of changes) delete back[c.id];
        return back;
      });
      setEdgeError(res.message);
    });
  };

  // Time marks for what's on screen: labels and faint lines, finer as you zoom in. Placed by
  // the real clock time, so daylight-saving days still line up.
  const { labels, lines } = marksFor(dayKey, tz, dayStart, dayEnd, from, to);
  // The bar: your main entries as rounded pills with small gaps between them. Something running
  // alongside (+ Start) goes in a thin strip under the bar instead of squashing it.
  const height = compact ? 48 : slim ? 50 : 80;
  const shownPlaced = placed.map(withMoves);
  const shownPlans = plans.filter((p) => p.end > now && p.start < dayEnd && p.end > from && p.start < to);
  const main = shownPlaced.filter((p) => p.lane === 0);
  const side = shownPlaced.filter((p) => p.lane > 0);
  // Sandwiched: hovering it shows a ↓, and the two around it become one with it under them
  // (tuck_between, 052).
  // Rows (133): an entry sits a row under the smallest entry it's inside, and next to what's
  // inside the same one.
  const parentOf = new Map<string, Placed>();
  shownPlaced.forEach((p) => {
    let best: Placed | undefined;
    for (const q of shownPlaced) {
      if (q === p || q.start > p.start || q.end < p.end) continue;
      if (q.start === p.start && q.end === p.end && q.block.id > p.block.id) continue; // (the very same times: the older id is outside)
      if (!best || q.end - q.start < best.end - best.start) best = q;
    }
    if (best) parentOf.set(p.block.id, best);
  });
  const sandwich = new Map<string, Block>(); // middle's id → the entry before it
  const trio = new Map<string, [Placed, Placed, Placed]>(); // middle's id → before, it, after
  // Right between two of the same job on its row, end to end (a minute's slack each side): Work,
  // Coffee, Work; Commute, Getting subway, Commute. Its ↓ moves just it down a row, under them
  // joined (tuck_between, 133).
  const rows = new Map<string, Placed[]>();
  shownPlaced.forEach((p) => {
    const k = parentOf.get(p.block.id)?.block.id ?? "";
    rows.set(k, [...(rows.get(k) ?? []), p]);
  });
  rows.forEach((row) => {
    row.sort((x, y) => x.start - y.start);
    row.forEach((p, i) => {
      const b = row[i - 1];
      const a = row[i + 1];
      if (!b || !a || !p.block.ended_at || !b.block.ended_at) return;
      if (p.start - b.end > 60_000 || a.start - p.end > 60_000) return;
      const job = b.block.activity_id;
      if (!job || job !== a.block.activity_id || job === p.block.activity_id) return;
      sandwich.set(p.block.id, b.block);
      trio.set(p.block.id, [b, p, a]);
    });
  });
  // Done once it's no longer between the two (it's under the joined one now), or it's gone.
  const tuck = tucking && (parentOf.get(tucking.id)?.block.id ?? null) === tucking.from && shownPlaced.some((q) => q.block.id === tucking.id) ? tucking : null;
  const aimed = aim && !tuck ? trio.get(aim) : undefined;
  const aimedIds = new Set(aimed?.map((x) => x.block.id));
  const dimByMarks = true; // (marks shown by dimming the rest, not outlines and arrows)
  // Just joined (the day came back): the joined one grows across, what went under drops in.
  const settling = tucking && !tuck ? new Set(tucking.ids) : null;
  const settled = settling !== null;
  useEffect(() => {
    if (!settled) return;
    const t = setTimeout(() => setTucking(null), 1200);
    return () => clearTimeout(t);
  }, [settled]);
  // Under a job (on a row below, all of it inside one entry above): hovering it shows a ↑ that
  // brings it back up and cuts the job around it (lift_out).
  const under = new Map<string, Block>(); // its id → the entry it's under
  side.forEach((p) => {
    const w = parentOf.get(p.block.id);
    if (p.block.ended_at && w && w.block.activity_id !== p.block.activity_id) under.set(p.block.id, w.block);
  });
  // (Pointing at something with a ↓ or ↑ over the bar.)
  function hasButtons() {
    const id = hover?.block?.id;
    return !!id && ((!!onTuck && sandwich.has(id)) || (!!onLift && under.has(id)));
  }
  const sideRows = Math.max(0, ...side.map((p) => p.lane));
  // Left / width of a pill, with a 1px gap each side. Something too short to see (a 2-minute
  // Commute on the whole day) becomes a small chip centred on its time, so it's still there.
  const tiny = (start: number, end: number) => ((at(end) - at(start)) / 100) * barWidth < TINY_PX;
  const pill = (start: number, end: number) => {
    const l = at(start);
    const w = at(end) - l;
    if (tiny(start, end)) return { left: `calc(${l + w / 2}% - ${TINY_PX / 2}px)`, width: `${TINY_PX}px` };
    return { left: `calc(${l}% + 1px)`, width: `max(calc(${w}% - 2px), 2px)` };
  };

  const nameOf = (b: Block) => (b.activity_id ? byId.get(b.activity_id) : undefined);
  // The part of an untracked stretch under the pointer (see splitGap).
  const [gapPart, setGapPart] = useState<{ start: number; end: number; where: string } | null>(null);
  const timeAtX = (x: number) => {
    const r = barRef.current!.getBoundingClientRect();
    return from + ((x - r.left) / r.width) * shown;
  };
  const pointGap = (x: number, g: { start: number; end: number }) => {
    if (!barRef.current || edge) return;
    // (Moving over it, its bubble is up, even if "entering" was missed, e.g. the bar redrew under
    // a pointer that never moved off it.)
    if (hover?.block || hover?.plan || hover?.phone || hover?.start !== g.start || hover?.end !== g.end) setHover(g);
    const t = timeAtX(x);
    const part = splitGap?.(t, g) ?? null;
    setGapPart((p) => (p && part && p.start === part.start && p.end === part.end ? p : part));
    onHover?.({ start: g.start, end: g.end, at: t });
  };
  // The time under the pointer, as it moves along an entry (one entry can cover two places: the
  // map lights up the one you were at then).
  const pointAt = (x: number, p: Placed) => {
    const el = barRef.current;
    if (edge || isCrossing(p.block)) return;
    if (hover?.block?.id !== p.block.id) setHover(p); // (see pointGap)
    if (!onHover || !el) return;
    const r = el.getBoundingClientRect();
    onHover({ start: p.start, end: p.end, block: p.block, at: from + ((x - r.left) / r.width) * shown });
  };
  // One entry: hover for what it was, click to change it.
  // (A plain function, not a component, so the pills aren't re-made on every hover.)
  const entry = (p: Placed, style: CSSProperties, round: string, handles = false) => {
    const a = nameOf(p.block);
    // Grab either end to change its time (not an end that's off this day, or "now" while running).
    const wide = at(p.end) - at(p.start) > 1.2;
    // (Commutes come from your location, so they stay put: no handles.)
    const fixed = a?.name === "Commute" || p.block.source === "location";
    const startOk = handles && !fixed && wide && +new Date(p.block.started_at) >= dayStart;
    const endOk = handles && !fixed && wide && p.block.ended_at !== null && +new Date(p.block.ended_at) <= dayEnd;
    const grip = (side: "start" | "end") => (
      <span
        aria-hidden="true"
        onPointerDown={(e) => beginEdge(e, p, side)}
        onPointerMove={moveEdge}
        onPointerUp={endEdge}
        onPointerCancel={endEdge}
        onClick={(e) => e.stopPropagation()}
        className={`absolute inset-y-0 w-2.5 cursor-ew-resize touch-none ${side === "start" ? "left-0" : "right-0"} after:absolute after:inset-y-[28%] after:w-[3px] after:rounded-full after:bg-paper/0 after:transition-colors group-hover:after:bg-paper/85 ${
          side === "start" ? "after:left-[3px]" : "after:right-[3px]"
        } ${edge && edge.id === p.block.id && edge.side === side ? "after:bg-paper" : ""}`}
      />
    );
    const label = `${a?.name ?? "Something"}, ${clock(new Date(p.start), tz)} to ${p.block.ended_at ? clock(new Date(p.end), tz) : "now"}`;
    const chip = tiny(p.start, p.end);
    // (Pointing at a ↓: in what it joins, or not. Pointing at something on the map: the entries it
    // covers stay, the rest dim, instead of an outline round slivers that half hid it, Dec 6.)
    const marked = marks?.length ? marks.some((m) => m.start < p.end && m.end > p.start) : null;
    const lit = aimed ? aimedIds.has(p.block.id) : marked;
    const cls = `group absolute ${chip ? "z-[15] rounded-full ring-2 ring-paper" : round} transition-[filter,box-shadow,opacity] ${
      lit === false ? "opacity-25" : p.block.confirmed ? "" : "opacity-60"
    } ${lit ? "z-[16] brightness-110" : hover?.block?.id === p.block.id ? "shadow-md brightness-110" : ""} ${
      settling?.has(p.block.id) && p.block.id !== tucking?.from ? (tucking?.kind === "lift" ? "lift-in" : p.lane > 0 ? "tuck-in" : "") : ""
    }`;
    // (Corners no rounder than a third of its width: a narrow entry (a short one, or the whole day
    // shown) stays a rounded block like the rest, rather than turning into a pill.)
    const widePx = ((at(p.end) - at(p.start)) / 100) * barWidth;
    const look: CSSProperties = {
      ...style,
      ...(!chip && round === "rounded-[9px]" ? { borderRadius: Math.max(3, Math.min(9, widePx / 3)) } : {}),
      background: a?.color ?? "#a98467",
      // (The one being joined: grows across, smoothly, once the day comes back.)
      ...(tucking && (tucking.ids.includes(p.block.id) || p.block.id === tucking.from) ? { transition: "left 550ms cubic-bezier(0.22,1,0.36,1), width 550ms cubic-bezier(0.22,1,0.36,1)" } : {}),
    };
    return onSelect ? (
      <button
        key={p.block.id}
        type="button"
        aria-label={label}
        onMouseEnter={() => setHover(p)}
        // (Off an entry on a row under, up towards its buttons over the bar: what it's inside, on the
        // way, doesn't take over.)
        onMouseLeave={p.lane > 0 ? () => hover?.block?.id === p.block.id && hasButtons() && setCrossing(p.block.id) : undefined}
        onMouseMove={(e) => pointAt(e.clientX, p)}
        onFocus={() => setHover(p)}
        onBlur={() => setHover(null)}
        onClick={() => onSelect(p.block)}
        className={cls}
        style={look}
      >
        {startOk && grip("start")}
        {endOk && grip("end")}
      </button>
    ) : (
      // (Just to look at, e.g. someone's profile: still the anchor for the bubble, so it points here.)
      <div key={p.block.id} data-anchor aria-label={label} onMouseEnter={() => setHover(p)} onMouseMove={(e) => pointAt(e.clientX, p)} className={cls} style={look} />
    );
  };
  // Phone use on screen, cut to the day. Everything counts in the stats; on the bar, a use shorter
  // than a minute shows only once you've zoomed in far enough for it to be a visible sliver
  // (~0.3% of the bar's width).
  const phoneShown = phone
    .filter((u) => u.kind === "app")
    .map((u) => ({ ...u, start: Math.max(dayStart, +new Date(u.started_at)), end: Math.min(dayEnd, u.ended_at ? +new Date(u.ended_at) : now) }))
    .filter((u) => u.end > u.start && u.end > from && u.start < to)
    .filter((u) => u.end - u.start >= 60_000 || (u.end - u.start) / (to - from) >= 0.003);
  // Middle of the part of it that's on screen.
  // (The same for any entry: where its bubble's line, and its ↓ or ↑, go.)
  const mid = (p: { start: number; end: number }) => at((Math.max(p.start, from) + Math.min(p.end, to)) / 2);
  const hoverMid = hover ? mid(hover) : 0;

  // Names that stay up while you're not in the day box: a small bubble (the entry's dot and its
  // name) over or under each entry there's room for, the longest entries first, never touching
  // each other. Not for commutes. Only on the main row.
  const [measureFont, setMeasureFont] = useState<string | null>(null);
  useEffect(() => {
    if (!resting || !wrapRef.current) return;
    const f = getComputedStyle(wrapRef.current).fontFamily;
    setMeasureFont(`600 13px ${f}`);
    // (Once the page's fonts are in, measured again with them.)
    document.fonts?.ready.then(() => setMeasureFont(`600 13px ${f} `));
  }, [resting]);
  const restEdges: { dir: "left" | "right"; name: string; color: string; more: number; left: number; w: number }[] = [];
  const restLabels = (() => {
    if (!resting || !measureFont || barWidth < 50) return [];
    const ctx = typeof document !== "undefined" ? document.createElement("canvas").getContext("2d") : null;
    if (!ctx) return [];
    ctx.font = measureFont.trim();
    const inner = barWidth - 6;
    const fromMap = markArrows && marks?.length ? marks : null;
    const taken: Record<"up" | "down", [number, number][]> = { up: [], down: [] };
    const out: { id: string; name: string; color: string; x: number; left: number; w: number; side: "up" | "down"; how: How | null }[] = [];
    const edges = restEdges;
    // A commute's way of getting there: the trip that overlaps it most (none known: its name).
    const howFor = (p: { start: number; end: number }) => {
      let best: How | null = null;
      let most = 0;
      for (const h of hows) {
        const o = Math.min(h.end, p.end) - Math.max(h.start, p.start);
        if (o > most) [best, most] = [h.how, o];
      }
      return best;
    };
    // Pointing at something on the map whose entries are off the bar's view (zoomed in): a name
    // at that edge, with an arrow out to it. Its room's kept first, so the others go round it.
    if (fromMap) {
      for (const dir of ["left", "right"] as const) {
        const off = main
          .filter((p) => (dir === "left" ? p.end <= from : p.start >= to) && fromMap.some((m) => m.start < p.end && m.end > p.start))
          .sort((x, y) => (dir === "left" ? y.end - x.end : x.start - y.start)); // (the nearest first)
        const names: { name: string; color: string }[] = [];
        for (const p of off) {
          const a = nameOf(p.block);
          if (a && !names.some((n) => n.name === a.name)) names.push({ name: a.name, color: a.color ?? "#a98467" });
        }
        if (!names.length) continue;
        const more = names.length - 1;
        const w = Math.ceil(ctx.measureText(names[0].name).width) + 12 * 2 + 8 + 6 + (more ? Math.ceil(ctx.measureText(`+${more}`).width) + 6 : 0);
        const left = dir === "left" ? EDGE_ARROW : barWidth - EDGE_ARROW - w;
        taken.up.push(dir === "left" ? [0, left + w] : [left, barWidth]);
        edges.push({ dir, name: names[0].name, color: names[0].color, more, left, w });
      }
    }
    const seen = main
      .filter((p) => p.end > from && p.start < to)
      .map((p) => ({ p, a: nameOf(p.block) }))
      // (Pointing at a place or a trip on the map: just the entries there. Commutes too, shown by
      // how they went: see below.)
      .filter(({ p, a }) => a && (fromMap ? fromMap.some((m) => m.start < p.end && m.end > p.start) : true))
      .sort((x, y) => Math.min(y.p.end, to) - Math.max(y.p.start, from) - (Math.min(x.p.end, to) - Math.max(x.p.start, from)));
    for (const { p, a } of seen) {
      const x = 3 + (inner * mid(p)) / 100;
      const how = isMoving(a!.name) ? howFor(p) : null;
      // (A commute with a known way: just its icon, in a small round tag.)
      const w = how ? REST_PILL : Math.ceil(ctx.measureText(a!.name).width) + 12 * 2 + 8 + 6; // (padding, the dot, the gap after it)
      const left = Math.max(0, Math.min(barWidth - w, x - w / 2));
      const free = (side: "up" | "down") => taken[side].every(([l, r]) => left + w + REST_GAP <= l || left >= r + REST_GAP);
      const side = free("up") ? "up" : free("down") ? "down" : null;
      if (!side) continue;
      taken[side].push([left, left + w]);
      out.push({ id: p.block.id, name: a!.name, color: a!.color ?? "#a98467", x, left, w, side, how });
    }
    return out;
  })();
  const restHidden = quiet || !!hover || !!edge;
  // (Where the bar's edges are in the box, for those names' lines: the rows under the bar vary.)
  const [restGeo, setRestGeo] = useState<{ barTop: number; barBottom: number; wrapH: number } | null>(null);
  useLayoutEffect(() => {
    if (!resting) return;
    const b = barRef.current, w = wrapRef.current;
    if (!b || !w) return;
    const measure = () => {
      const g = { barTop: b.offsetTop, barBottom: b.offsetTop + b.offsetHeight, wrapH: w.offsetHeight };
      setRestGeo((o) => (o && o.barTop === g.barTop && o.barBottom === g.barBottom && o.wrapH === g.wrapH ? o : g));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(w);
    ro.observe(b);
    return () => ro.disconnect();
  }, [resting]);
  // The bubble sits over the tail, sliding sideways near the ends so it stays on screen
  // (the tail is always inside it).
  const slide = Math.min(90, Math.max(10, hoverMid));
  // Over the map (slim) the bar is near the top of the screen, and the apps line is under the
  // bar: there the bubble goes below instead of above.
  // Either way, it goes to the other side if it wouldn't fit on screen (and the other side would).
  // With a ↓ (just under the bar) it always goes up; with a ↑ (over the bar), always down: never
  // over the button.
  // Always below: the ↓ / ↑ buttons are over the bar, so it's never in their way (you asked
  // for every bubble to drop down).
  const below = true;
  // Where the line meets what you're pointing at: right at its top edge (bubble above) or its
  // bottom edge (below), measured from the thing itself. (Keyboard focus: the bar's edge.)
  const LINE = 40; // (the bubble's stalk: it sits a little way out from the bar)
  const pos = anchor
    ? below
      ? { bubble: { top: anchor.bottom + LINE }, line: { top: anchor.bottom, height: LINE }, dot: { top: anchor.bottom } }
      : { bubble: { bottom: anchor.h - (anchor.top - LINE) }, line: { top: anchor.top - LINE, height: LINE }, dot: { top: anchor.top } }
    : null;

  // Two ways to look, as two icons: zoomed in on now (following it; on another day, just in a
  // step), or the whole day.
  const lens = (plus: boolean) => (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="10.5" cy="10.5" r="6.5" stroke="currentColor" strokeWidth="2.2" />
      <path d="M15.5 15.5L20 20M7.5 10.5h6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      {plus && <path d="M10.5 7.5v6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />}
    </svg>
  );
  // (Pointing at a ↓: what it'll do, in words, by the zoom icons.)
  const aimNote = aimed
    ? `Join the two ${nameOf(aimed[0].block)?.name ?? "entries"} into one, and move ${nameOf(aimed[1].block)?.name ?? "the one between"} below it`
    : null;
  // (Kept while it fades out.)
  const [lastNote, setLastNote] = useState<string | null>(null);
  if (aimNote && aimNote !== lastNote) setLastNote(aimNote);
  // (Where it goes: after the date when the bar's small, after the times shown when it's big. Fades.)
  const noteEl = (
    <span
      aria-live="polite"
      className={`pointer-events-none min-w-0 truncate whitespace-nowrap text-xs font-medium text-muted transition-opacity duration-200 ${aimNote ? "opacity-100" : "opacity-0"}`}
    >
      {aimNote ?? lastNote}
    </span>
  );
  const zoomTo = (
    <span className="flex items-center">
    <span role="group" aria-label="Zoom" className="flex items-center gap-0.5 rounded-full bg-surface p-0.5 text-muted">
      <button
        type="button"
        aria-pressed={follow}
        aria-label={live ? "Zoom in on now" : "Zoom in"}
        title={live ? "Zoom in on now (moves along with the time)" : "Zoom in"}
        disabled={!live && shown <= MIN_VIEW}
        onClick={() => {
          if (live) return glideTo(followed, () => setFollow(true));
          const pivot = (from + to) / 2;
          glideTo(fit(pivot - (to - from) / 4, pivot + (to - from) / 4));
        }}
        className={`grid size-7 place-items-center rounded-full transition-colors disabled:opacity-40 ${follow ? "bg-paper text-ink shadow-sm" : "hover:text-ink"}`}
      >
        {lens(true)}
      </button>
      <button
        type="button"
        aria-pressed={!follow && !zoomed}
        aria-label="Zoom out to the whole day"
        title="Whole day"
        onClick={() => glideTo([dayStart, dayEnd])}
        className={`grid size-7 place-items-center rounded-full transition-colors ${!follow && !zoomed ? "bg-paper text-ink shadow-sm" : "hover:text-ink"}`}
      >
        {lens(false)}
      </button>
    </span>
    </span>
  );

  return (
    <div
      ref={wrapRef}
      className="relative"
      style={resting ? { paddingTop: REST_BAND, paddingBottom: REST_BAND_DOWN } : undefined}
      onMouseOver={(e) => {
        const w = wrapRef.current;
        if (!w) return;
        // Only something you can point at moves the bubble (an entry, untracked time, a plan, the
        // apps line): not the space around them, and not the ↓/↑, so it stays put.
        const t = e.target as HTMLElement;
        if (t.closest("[data-tuck]") || isCrossing()) return;
        const el = t.closest<HTMLElement>("button, [data-anchor]");
        if (!el) return;
        anchorEl.current = el;
        measure();
      }}
    >
      {/* The names that stay up (see restLabels): over the bar, or under everything under it. */}
      {/* The names that stay up (see restLabels): over the bar, or under everything under it, each
          on a thin line to a small dot on the entry's edge, like the bubble's. */}
      {restGeo &&
        restLabels.map((l) => {
          const fade = `transition-opacity duration-300 motion-reduce:transition-none ${restHidden ? "opacity-0" : "opacity-100"}`;
          const pillTop = l.side === "up" ? REST_PILL_AT : restGeo.wrapH - REST_PILL_AT - REST_PILL;
          const edgeY = l.side === "up" ? restGeo.barTop : restGeo.barBottom;
          const [y0, y1] = l.side === "up" ? [pillTop + REST_PILL, edgeY] : [edgeY, pillTop];
          return (
            <div key={`rest-${l.id}`} aria-hidden="true" className={`pointer-events-none rest-in ${fade}`}>
              <span className="absolute z-10 w-px -translate-x-1/2 bg-muted/60" style={{ left: l.x, top: y0, height: Math.max(0, y1 - y0) }} />
              <span className="absolute z-20 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-muted ring-[1.5px] ring-paper" style={{ left: l.x, top: edgeY }} />
              {l.how ? (
                <div
                  title={l.name}
                  className="absolute z-20 grid place-items-center rounded-full bg-surface/70 text-ink ring-1 ring-line"
                  style={{ left: l.left, width: l.w, top: pillTop, height: REST_PILL }}
                >
                  <HowIcon how={l.how} className="size-4" />
                </div>
              ) : (
                <div
                  className="absolute z-20 flex items-center gap-1.5 whitespace-nowrap rounded-full bg-surface/70 px-3 text-[13px] font-semibold text-ink ring-1 ring-line"
                  style={{ left: l.left, width: l.w, top: pillTop, height: REST_PILL }}
                >
                  <span className="size-2 shrink-0 rounded-full ring-1 ring-ink/25" style={{ background: l.color }} />
                  {l.name}
                </div>
              )}
            </div>
          );
        })}
      {/* Off the view (zoomed in): the name at that edge, an arrow out to it. Up with the others;
          fades in, and gives way to the usual name once it's in view. */}
      {restGeo &&
        restEdges.map((l) => {
          const y = REST_PILL_AT + REST_PILL / 2;
          const [x0, x1] = l.dir === "left" ? [3, l.left] : [l.left + l.w, barWidth - 3];
          return (
            <div key={`edge-${l.dir}`} aria-hidden="true" className={`pointer-events-none rest-in transition-opacity duration-300 motion-reduce:transition-none ${restHidden ? "opacity-0" : "opacity-100"}`}>
              <svg className="absolute z-20 overflow-visible text-muted" style={{ left: x0, top: y - 6, width: x1 - x0, height: 12 }} viewBox={`0 0 ${x1 - x0} 12`} aria-hidden="true">
                {l.dir === "left" ? (
                  <path d={`M${x1 - x0} 6H1.5M6 1.5 1.5 6 6 10.5`} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                ) : (
                  <path d={`M0 6H${x1 - x0 - 1.5}M${x1 - x0 - 6} 1.5 ${x1 - x0 - 1.5} 6 ${x1 - x0 - 6} 10.5`} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                )}
              </svg>
              <div
                className="absolute z-20 flex items-center gap-1.5 whitespace-nowrap rounded-full bg-surface/70 px-3 text-[13px] font-semibold text-ink ring-1 ring-line"
                style={{ left: l.left, width: l.w, top: REST_PILL_AT, height: REST_PILL }}
              >
                <span className="size-2 shrink-0 rounded-full ring-1 ring-ink/25" style={{ background: l.color }} />
                {l.name}
                {l.more > 0 && <span className="text-muted">+{l.more}</span>}
              </div>
            </div>
          );
        })}
      {/* Dragging an edge: the time it'll be. */}
      {edge && (
        <div
          aria-live="polite"
          className={`num pointer-events-none absolute z-40 -translate-x-1/2 whitespace-nowrap rounded-control bg-accent px-2.5 py-1 text-xs font-semibold text-accent-ink shadow-lg ${resting ? "-translate-y-full" : "bottom-full mb-2"}`}
          style={{ left: `${Math.min(95, Math.max(5, at(edge.at)))}%`, ...(resting ? { top: REST_BAND - 8 } : {}) }}
        >
          {edge.side === "start" ? "Starts" : "Ends"} {clock(new Date(edge.at), tz)}
          {edge.linked && <span className="font-normal opacity-70"> · and the one next to it</span>}
        </div>
      )}
      {/* The bubble over the bar: what it was, when, for how long. It floats well above the bar
          (over the box's top edge), joined to the entry by a line. */}
      {hover && !edge && (
        <div
          ref={bubbleRef}
          role="tooltip"
          className={`pointer-events-none absolute z-30 w-max min-w-[11rem] ${hover.plan || hover.phone || hover.block ? "max-w-[20rem]" : ""} ${pos ? "" : below ? "top-full mt-7" : "bottom-full mb-7"} rounded-card bg-accent px-4 py-3 text-accent-ink shadow-xl shadow-ink/30`}
          style={{ left: `${hoverMid}%`, transform: `translateX(-${slide}%)`, ...pos?.bubble }}
        >
          {hover.plan ? (
            <>
              <p className="font-display text-base font-semibold">{hover.plan.title || "Untitled"}</p>
              <p className="num mt-0.5 text-sm opacity-80">
                Planned · {clock(new Date(hover.plan.start), tz)} – {clock(new Date(hover.plan.end), tz)}
              </p>
              {hover.plan.location && <p className="mt-1 line-clamp-2 text-sm opacity-80">{hover.plan.location}</p>}
              {hover.plan.start < now && (
                <p className="mt-1 text-xs opacity-80">{hover.plan.at ? "Starts by itself when you get there." : "Not started yet."}</p>
              )}
              {onSelectPlan && <p className="mt-1 text-xs opacity-70">Click to change it on Plan</p>}
            </>
          ) : hover.phone ? (
            <>
              <p className="font-display text-base font-semibold">{hover.phone.kind === "app" ? (hover.phone.app ?? "An app") : "On your phone"}</p>
              <p className="num mt-0.5 text-sm opacity-80">
                <TimeSpan start={hover.start} end={hover.phone.ended_at ? hover.end : null} ms={hover.end - hover.start} tz={tz} />
              </p>
            </>
          ) : hover.block ? (
            <>
              <p className="flex items-center gap-2 font-display text-base font-semibold">
                <span className="size-2.5 shrink-0 rounded-full ring-1 ring-accent-ink/40" style={{ background: nameOf(hover.block)?.color ?? "#a98467" }} />
                <span className="min-w-0">
                  {nameOf(hover.block)?.name ?? "Something"}
                  {hover.block.by_ai && <span title="Started by AI" className="ml-1.5 opacity-80">✦</span>}
                  {hover.block.note && <span className="ml-2 font-sans text-sm font-normal italic opacity-60">{hover.block.note}</span>}
                </span>
              </p>
              <p className="num mt-0.5 text-sm opacity-80">
                <TimeSpan start={+new Date(hover.block.started_at)} end={hover.block.ended_at ? +new Date(hover.block.ended_at) : null} now={now} tz={tz} />
              </p>
            </>
          ) : (
            <>
              {(() => {
                // Pointing at one part of a stretch over several places: that part.
                const part = gapPart && gapPart.start >= hover.start - 1000 && gapPart.end <= hover.end + 1000 ? gapPart : null;
                const s = part ?? hover;
                return (
                  <>
                    {/* (One line, however long the place's name; then the times.) */}
                    <p className="whitespace-nowrap font-display text-base font-semibold">Untracked{part ? <span className="font-normal opacity-80"> · {part.where}</span> : null}</p>
                    <p className="num mt-0.5 text-sm opacity-80">
                      <TimeSpan start={s.start} end={s.end} tz={tz} />
                    </p>
                  </>
                );
              })()}
            </>
          )}
        </div>
      )}
      {/* The line from the bubble down to the entry, ending in a dot on the bar's edge (the
          bubble slides to stay on screen; the line always points right at the entry). */}
      {hover && !edge && (
        <>
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute z-30 w-[2px] -translate-x-1/2 bg-accent ${pos ? "" : below ? "top-full h-7" : "bottom-full h-7"}`}
            style={{ left: `calc(3px + (100% - 6px) * ${hoverMid / 100})`, ...pos?.line }}
          />
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute z-30 size-2.5 -translate-x-1/2 rounded-full bg-accent ring-2 ring-paper ${pos ? "-translate-y-1/2" : below ? "top-full -translate-y-1/2" : "bottom-full translate-y-1/2"}`}
            style={{ left: `calc(3px + (100% - 6px) * ${hoverMid / 100})`, ...pos?.dot }}
          />
        </>
      )}

      {/* A little "v" over each, pointing down at it: a sliver, or one the same color as the
          outline, is easy to miss. Centred on what's outlined (marks back to back are one
          outline, so one "v" over the middle of them all). */}
      {markArrows && !dimByMarks && (() => {
        const spans = (marks ?? [])
          .map((m) => ({ start: Math.max(m.start, dayStart), end: Math.min(m.end, dayEnd) }))
          .filter((m) => m.end > m.start)
          .sort((x, y) => x.start - y.start);
        const groups: { start: number; end: number }[] = [];
        for (const m of spans) {
          const g = groups[groups.length - 1];
          if (g && m.start <= g.end + 60_000) g.end = Math.max(g.end, m.end);
          else groups.push({ ...m });
        }
        return groups.map((g, i) => {
          const left = at(g.start);
          const right = at(g.end);
          if (right <= 0 || left >= 100) return null;
          return (
            <svg
              key={`v-${i}`}
              aria-hidden="true"
              viewBox="0 0 12 8"
              className="pointer-events-none absolute top-0 z-30 h-2 w-3 -translate-x-1/2 -translate-y-[calc(100%+3px)] overflow-visible text-ink"
              // (The middle of the part you can see, when it runs off an end. The bar's insides sit 3px
              // in from its edge, so the same 3px in here: else it drifted off, more to the right.)
              style={{ left: `calc(3px + (100% - 6px) * ${(Math.max(0, left) + Math.min(100, right)) / 200})` }}
            >
              <path d="M1.5 1.5 6 6.5l4.5-5" fill="none" className="stroke-paper" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M1.5 1.5 6 6.5l4.5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          );
        });
      })()}
      {/* Over the bar, for the entry you're pointing at (any row): ↓ to go a row down, under the
          same job either side of it joined; ↑ to come a row up. Side by side when it has both.
          The bubble drops down, out of their way. */}
      {(onTuck || onLift) && !edge && (
        <div className="relative z-40 h-0">
          {shownPlaced.map((p) => {
            const busy = tuck?.id === p.block.id;
            const tuckBusy = busy && tuck?.kind === "tuck";
            const shown = hover?.block?.id === p.block.id || busy;
            const outer = shown && onTuck ? sandwich.get(p.block.id) : undefined;
            const w = shown && onLift && !tuckBusy ? under.get(p.block.id) : undefined;
            if (!outer && !w) return null;
            const x = `calc(3px + (100% - 6px) * ${mid(p) / 100})`;
            const both = !!outer && !!w;
            const keep = () => {
              setCrossing(null);
              setLeftRow(false);
            };
            const name = nameOf(p.block)?.name ?? "this";
            const btn = "absolute bottom-1.5 grid size-6 -translate-x-1/2 place-items-center rounded-full bg-paper text-ink shadow-md ring-1 ring-ink/20 transition-transform hover:scale-110";
            return (
              <span key={`btn-${p.block.id}`}>
                {outer && (
                  <button
                    type="button"
                    data-tuck
                    // (Not taking focus from the entry: its blur would clear the bubble, and this with it, mid-click.)
                    onMouseDown={(e) => e.preventDefault()}
                    disabled={tuck !== null}
                    onMouseEnter={() => {
                      keep();
                      if (!tuck) setAim(p.block.id);
                    }}
                    onMouseLeave={() => setAim(null)}
                    onClick={(e) => {
                      e.stopPropagation();
                      setEdgeError(null);
                      setAim(null);
                      const on = nameOf(outer)?.name ?? "the one around it";
                      setHover(null); // (it's moving: the bubble would point at where it was)
                      setTucking({
                        kind: "tuck",
                        id: p.block.id,
                        from: parentOf.get(p.block.id)?.block.id ?? null,
                        text: `Putting ${name} under ${on}…`,
                        ids: (trio.get(p.block.id) ?? []).map((t) => t.block.id),
                      });
                      void onTuck!(p.block).then((problem) => {
                        if (problem) {
                          setTucking(null);
                          setEdgeError(problem);
                        }
                      });
                      // (If the day never comes back changed, don't pulse forever.)
                      window.setTimeout(() => setTucking((t) => (t?.id === p.block.id ? null : t)), 10_000);
                    }}
                    aria-label={`Put ${name} a row down, under ${nameOf(outer)?.name ?? "the one around it"}`}
                    className={btn}
                    style={{ left: both ? `calc(${x} - 14px)` : x }}
                  >
                    {tuckBusy && <span aria-hidden="true" className="mbm-shimmer absolute inset-0 rounded-full" />}
                    {(
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path d="M12 5v13M6 12l6 6 6-6" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    )}
                  </button>
                )}
                {w && (
                  <button
                    type="button"
                    data-tuck
                    onMouseDown={(e) => e.preventDefault()}
                    disabled={tuck !== null}
                    onMouseEnter={keep}
                    onClick={(e) => {
                      e.stopPropagation();
                      setEdgeError(null);
                      // (What comes up with it: what's right next to it on its row, as lift_out takes.)
                      const row = (rows.get(w.id) ?? []).slice().sort((x, y) => x.start - y.start);
                      let i0 = row.findIndex((q) => q.block.id === p.block.id);
                      let i1 = i0;
                      while (i0 > 0 && row[i0].start - row[i0 - 1].end <= 5 * 60_000) i0--;
                      while (i1 >= 0 && i1 + 1 < row.length && row[i1 + 1].start - row[i1].end <= 5 * 60_000) i1++;
                      setHover(null); // (it's moving: the bubble would point at where it was)
                      setTucking({
                        kind: "lift",
                        id: p.block.id,
                        from: w.id,
                        text: `Bringing ${name} up…`,
                        ids: i0 >= 0 ? row.slice(i0, i1 + 1).map((q) => q.block.id) : [p.block.id],
                      });
                      void onLift!(p.block).then((problem) => {
                        if (problem) {
                          setTucking(null);
                          setEdgeError(problem);
                        }
                      });
                      window.setTimeout(() => setTucking((t) => (t?.id === p.block.id ? null : t)), 10_000);
                    }}
                    aria-label={`Bring ${name} a row up, and split ${nameOf(w)?.name ?? "the one above"} around it`}
                    className={btn}
                    style={{ left: both ? `calc(${x} + 14px)` : x }}
                  >
                    {tuck?.kind === "lift" && tuck.id === p.block.id && <span aria-hidden="true" className="mbm-shimmer absolute inset-0 rounded-full" />}
                    {(
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path d="M12 19V6M6 12l6-6 6 6" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    )}
                  </button>
                )}
              </span>
            );
          })}
        </div>
      )}
      <div
        ref={barRef}
        className={`relative overflow-hidden rounded-control bg-paper ring-1 ring-line ${zoomed ? "cursor-grab touch-pan-y active:cursor-grabbing" : ""}`}
        style={{ height, transition: "height 250ms cubic-bezier(0.22,1,0.36,1)" }}
        // (Its ↓ is just over the bar, past a small gap: the bubble waits a moment for you.)
        onMouseLeave={() => (isCrossing() ? undefined : hasButtons() ? setLeftRow(true) : setHover(null))}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onClickCapture={(e) => {
          if (!dragged.current) return;
          dragged.current = false;
          e.stopPropagation();
          e.preventDefault();
        }}
      >
        {/* Everything sits 3px in from the bar's edge on all sides, so the pills never touch it
            (their corners follow the bar's: 12px outside, 9px inside). */}
        <div className="absolute inset-[3px]">
        {/* Untracked: striped, full height. The rest of today (not happened yet): plain. */}
        {gaps.map((g) => {
          // (Pointing at a trip on the map that was untracked time: its stripes darken, like an entry
          // staying lit; untracked time it isn't, dims with the rest.)
          const gapLit = marks?.length ? marks.some((m) => m.start < g.end && m.end > g.start) : null;
          const cls = `absolute inset-y-0 rounded-[9px] bg-paper transition-opacity ${
            gapLit ? "z-[16] bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--muted)_30%,var(--line))_0_6px,transparent_6px_12px)]" : "bg-[repeating-linear-gradient(135deg,var(--line)_0_6px,transparent_6px_12px)]"
          } ${gapLit === false ? "opacity-40" : ""}`;
          const style = pill(g.start, g.end);
          return onSelectGap ? (
            <button
              key={g.start}
              type="button"
              aria-label={`Untracked, ${clock(new Date(g.start), tz)} to ${clock(new Date(g.end), tz)}. Fill it in`}
              onMouseEnter={() => {
                setGapPart(null);
                setHover(g);
              }}
              onMouseMove={(e) => pointGap(e.clientX, g)}
              onFocus={() => setHover(g)}
              onBlur={() => setHover(null)}
              onClick={(e) => {
                // (Just the part you're pointing at, when the stretch covers more than one place.)
                const part = splitGap?.(timeAtX(e.clientX), g);
                onSelectGap(part ? { start: part.start, end: part.end } : g);
              }}
              className={`${cls} transition-[filter] hover:brightness-95`}
              style={style}
            />
          ) : (
            <div key={g.start} aria-hidden="true" onMouseEnter={() => setHover(g)} className={cls} style={style} />
          );
        })}
        {now < dayEnd && <div className="absolute inset-y-0 right-0 bg-paper" style={{ left: `${Math.max(0, at(now))}%` }} />}
        {/* Still planned: dashed, in what's left of the day. One whose time has come but hasn't
            started (you're not there yet, or haven't said Start): the box covers what's left of it,
            and a dashed line along the top goes back to when it was meant to start. */}
        {shownPlans.map((p) => {
          const late = p.start < now;
          const from0 = late ? now : p.start;
          const w = ((at(p.end) - at(from0)) / 100) * barWidth;
          const on = hover?.plan?.id === p.id;
          return (
            <span key={p.id} className="contents">
              {late && (
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute top-0 z-[11] h-0 border-t-2 border-dashed ${on ? "border-ink" : "border-ink/35"}`}
                  style={{ left: `${at(p.start)}%`, width: `${at(now) - at(p.start)}%` }}
                />
              )}
              <button
                type="button"
                aria-label={`Planned: ${p.title || "Untitled"}, ${clock(new Date(p.start), tz)} to ${clock(new Date(p.end), tz)}. Change it on Plan`}
                onMouseEnter={() => hoverPlan(p)}
                onFocus={() => hoverPlan(p)}
                onBlur={() => setHover(null)}
                onClick={() => onSelectPlan?.(p)}
                className={`absolute inset-y-0 overflow-hidden rounded-[8px] border-2 border-dashed px-1.5 text-left transition-colors ${
                  on ? "border-ink bg-ink/10" : "border-ink/35 bg-paper hover:border-ink/60"
                }`}
                style={pill(from0, p.end)}
              >
                {w > 44 && !compact && (
                  <span className="pointer-events-none block truncate text-[11px] font-semibold leading-tight text-ink/70">
                    {p.title || "Untitled"}
                    {late && <span className="block font-normal opacity-80">{p.at ? "when you get there" : "not started"}</span>}
                  </span>
                )}
              </button>
            </span>
          );
        })}
        {/* eslint-disable-next-line react-hooks/refs -- (the crossing ref is read only in its pointer handlers) */}
        {main.map((p) => entry(p, { ...pill(p.start, p.end), top: 0, bottom: 0 }, "rounded-[9px]", resizable))}
        {/* Pointing at a ↓: an arrow from each side curving in onto what goes under. */}
        {aimed &&
          aimed[1].lane === 0 &&
          (() => {
            const [b, m, af] = aimed;
            // (The entries sit inside the bar's 3 px edge: the same here, or the tails drift right.)
            const inner = barWidth - 6;
            const X = (t: number) => (Math.min(100, Math.max(0, at(t))) / 100) * inner;
            const mid = X((Math.max(m.start, from) + Math.min(m.end, to)) / 2);
            const y = height / 2;
            // (From inside each one, not far off: a long entry's arrow starts near its edge.)
            // Tails in the middle of each one either side (never more than 70 px out, and at least 16 px
            // from where they meet, so a sliver still gets a proper arc); heads meet in the middle of
            // the one going under. All at the bar's middle height, arcing up over it.
            const sx = Math.min(mid - 28, Math.max(X((Math.max(b.start, from) + Math.min(b.end, to)) / 2), X(m.start) - 70));
            const ex = Math.max(mid + 28, Math.min(X((Math.max(af.start, from) + Math.min(af.end, to)) / 2), X(m.end) + 70));
            // (The same height for both arrows, and never past 24 px up, however tall the bar.)
            const lift = Math.min(height * 0.55, 24);
            // (Coming in at a slant, toward the middle, not straight down: two heads side by side
            // pointing straight down read as a clump.)
            const arc = (x0: number, x1: number) => {
              const dir = Math.sign(x1 - x0) || 1;
              // (The far control point never crosses back past the start: a short arrow was an
              // up-and-back spike.)
              const back = Math.min(22, Math.abs(x1 - x0) * 0.4);
              const pts = [
                [x0, y],
                [x0 + dir * Math.abs(x1 - x0) * 0.1, y - lift],
                [x1 - dir * back, y - lift],
                [x1, y - 2],
              ];
              const d = `M${pts[0].join(",")} C${pts[1].join(",")} ${pts[2].join(",")} ${pts[3].join(",")}`;
              // Its head: two equal strokes back from the tip, aimed along the tail's last stretch
              // (where the curve is a few pixels before the tip, to the tip), not along the curve's
              // direction at the very tip: it's still bending there, so a head aimed that way sat
              // crooked on the tail, one side hugging it, the other splayed out.
              const t = 0.85;
              const bez = (k: 0 | 1) => (1 - t) ** 3 * pts[0][k] + 3 * (1 - t) ** 2 * t * pts[1][k] + 3 * (1 - t) * t ** 2 * pts[2][k] + t ** 3 * pts[3][k];
              const angle = Math.atan2(pts[3][1] - bez(1), pts[3][0] - bez(0));
              const wing = (turn: number) => `${pts[3][0] - 6 * Math.cos(angle + turn)},${pts[3][1] - 6 * Math.sin(angle + turn)}`;
              const head = `M${wing(0.55)} L${pts[3].join(",")} L${wing(-0.55)}`;
              return { d, head };
            };
            // (Black; white only when every entry they cross is truly dark: white reads on each one
            // as clearly as body text, a 4.5:1 contrast. No outline either way.)
            const lum = (color: string) => {
              const hex = color.replace("#", "");
              const [r, g, bl] = [0, 2, 4].map((k) => {
                const c = parseInt(hex.slice(k, k + 2), 16) / 255;
                return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
              });
              return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
            };
            const colorOf = (x: typeof m) => byId.get(x.block.activity_id ?? "")?.color ?? "#a98467";
            const ink = Math.max(...[b, m, af].map((x) => lum(colorOf(x)))) <= 0.183 ? "#fff" : "#000";
            // (The pair only where there's room for both: if either arc would rise higher than it
            // runs across, it's a tall hook over a sliver, so neither is drawn.)
            const arrows = [
              [sx, mid - 12],
              [ex, mid + 12],
            ];
            if (arrows.some(([x0, x1]) => Math.abs(x1 - x0) < lift * 1.2)) return null;
            return (
              <svg aria-hidden="true" className="tuck-arrows pointer-events-none absolute inset-0 z-30 overflow-visible" width={barWidth - 6} height={height}>
                {/* (Heads a little apart, either side of the middle.) */}
                {arrows.map(([x0, x1]) => ({ x0, ...arc(x0, x1) })).map(({ x0, d, head }) => (
                  <g key={d}>
                    <path d={d} fill="none" stroke={ink} strokeWidth="2" strokeLinecap="round" />
                    <path d={head} fill="none" stroke={ink} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    <circle cx={x0} cy={y} r="2.5" fill={ink} />
                  </g>
                ))}
              </svg>
            );
          })()}
        {/* Being saved (a panel closed before its save was done): that time pulses until it's in. */}
        {busy.map((b) => {
          const l = at(Math.max(b.from ?? dayStart, dayStart));
          const r = at(Math.min(b.to ?? dayEnd, dayEnd));
          if (r <= 0 || l >= 100) return null;
          return <div key={b.id} aria-hidden="true" className="mbm-shimmer pointer-events-none absolute inset-y-0 z-20 rounded-[6px]" style={{ left: `${l}%`, width: `${Math.max(r - l, 0.6)}%` }} />;
        })}
        {/* While dragging an edge: a line where it'll go. */}
        {edge && <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 z-30 w-0.5 -translate-x-1/2 bg-ink" style={{ left: `${at(edge.at)}%` }} />}
        {/* Faint lines at the time marks. */}
        {!compact &&
          lines.map((t) => (
            <div key={t} aria-hidden="true" className="pointer-events-none absolute inset-y-0 z-10 w-px bg-paper/25 mix-blend-overlay" style={{ left: `${at(t)}%` }} />
          ))}
        {/* What you're pointing at on the map (each a hair apart, so things back to back get their own outline). */}
        {/* Arriving from a stats tile: each one flashed, held, then faded out. */}
        {spotlight?.spans.map((m, i) => {
          const left = at(Math.max(m.start, dayStart));
          const right = at(Math.min(m.end, dayEnd));
          if (right <= 0 || left >= 100) return null;
          return (
            <div
              key={`spot-${i}`}
              aria-hidden="true"
              className="bar-spotlight pointer-events-none absolute inset-y-0 z-10 rounded-[9px] opacity-0 ring-2 ring-inset ring-ink"
              style={{
                left: `min(calc(${left}% + 1px), calc(${(left + right) / 2}% - 6px))`,
                width: `max(calc(${right - left}% - 2px), 12px)`,
                animation: `bar-spotlight ${spotlight.ms}ms ease-out forwards`,
              }}
            />
          );
        })}
        {showNow && <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 z-20 w-0.5 -translate-x-1/2 bg-ink" style={{ left: `${at(now)}%` }} />}
        </div>
      </div>


      {tuck && (
        <p className="mt-1 text-xs opacity-70" role="status">
          {tuck.text}
        </p>
      )}
      {edgeError && <p className="mt-1 text-xs text-danger">{edgeError}</p>}

      {/* Running alongside (+ Start): a thin strip per extra row, under the bar. */}
      {sideRows > 0 && (
        <div
          className="relative mt-1 overflow-hidden"
          style={{ height: sideRows * 10 - 2 }}
          onMouseEnter={() => setLeftRow(false)}
          onMouseLeave={() => {
            // (Not at once: its ↑ is over the bar, up across the job it's under.)
            if (hasButtons()) setCrossing(hover!.block!.id);
            setLeftRow(true);
          }}
        >
          {/* eslint-disable-next-line react-hooks/refs -- (the crossing ref is read only in its pointer handlers) */}
          {side.map((p) => entry(p, { ...pill(p.start, p.end), top: (p.lane - 1) * 10, height: 8 }, "rounded-full"))}
        </div>
      )}

      {/* Apps you used: a thin line under the bar (hover for which). Under a minute isn't
          shown. Read only: these aren't entries. */}
      {phoneShown.length > 0 && (
        <div className="relative mt-1 h-2 overflow-hidden" onMouseLeave={() => setHoverState(null)}>
          {phoneShown.map((u) => (
            <div
              key={u.id}
              aria-label={`${u.kind === "app" ? (u.app ?? "An app") : "On your phone"}, ${clock(new Date(u.start), tz)} to ${u.ended_at ? clock(new Date(u.end), tz) : "now"}`}
              data-anchor
              onMouseEnter={() => setHoverState({ start: u.start, end: u.end, phone: u })}
              className={`absolute inset-y-0 rounded-full bg-ink/50 ${
                hover?.phone?.id === u.id ? "brightness-75" : ""
              }`}
              style={{ left: `${at(u.start)}%`, width: `max(${at(u.end) - at(u.start)}%, 2px)` }}
            />
          ))}
        </div>
      )}

      {!compact && (
        <div className="relative mt-1 h-4 overflow-hidden text-[11px] text-muted">
          {/* Small notches under the bar, and the times. */}
          {lines.map((t) => (
            <span key={`n${t}`} aria-hidden="true" className="absolute top-0 h-1 w-px bg-muted/40" style={{ left: `${at(t)}%` }} />
          ))}
          {labels.map(({ t, text }) => {
            const x = at(t);
            return (
              <span
                key={t}
                className={`num absolute whitespace-nowrap ${x < 2 ? "" : x > 98 ? "-translate-x-full" : "-translate-x-1/2"}`}
                style={{ left: `${x}%` }}
              >
                {text}
              </span>
            );
          })}
        </div>
      )}

      {/* The zoom icons go up in the box's header (zoomSlot), by undo / redo; the times shown
          too (rangeSlot), where the box's title was. */}
      {zoomable && slim && zoomSlot && createPortal(zoomTo, zoomSlot)}
      {slim && noteSlot && createPortal(noteEl, noteSlot)}
      {zoomable && !slim && rangeSlot && createPortal(
        <span className="flex items-center gap-2">
          {zoomTo}
          {zoomed && <span className="num">{`${clock(new Date(from), tz)} – ${clock(new Date(to), tz)}`}</span>}
          {noteEl}
        </span>,
        rangeSlot,
      )}
      {zoomable && !slim && !rangeSlot && (
        <div className="mt-2 flex items-center justify-between gap-3 text-xs text-muted">
          <span className="num">
            {zoomed ? `${clock(new Date(from), tz)} – ${clock(new Date(to), tz)}` : "Pinch or Ctrl+scroll on the bar to zoom"}
          </span>
          {noteEl}
          <span className="flex items-center gap-1">
            {zoomTo}
          </span>
        </div>
      )}
    </div>
  );
}

const MIN_VIEW = 10 * 60000; // zoom in as far as 10 minutes across
const REST_BAND = 44; // the room over and under the bar for the names that stay up (see restLabels)
const REST_BAND_DOWN = 38; // (under: a little less)
const REST_GAP = 14;
const EDGE_ARROW = 22; // (an off-screen name's arrow: from the bar's edge to its bubble)
const REST_PILL = 28; // (a name bubble's height)
const REST_PILL_AT = 2; // (how far it sits from the top of the box's room over the bar, or the bottom of the room under) // between two of them, at least
const TINY_PX = 7; // narrower than this on screen: drawn as a chip this wide


// Label spacing (minutes) by how much is on screen: the finest that keeps about 8 labels.
const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360];

function marksFor(dayKey: string, tz: string, dayStart: number, dayEnd: number, from: number, to: number) {
  const mins = (to - from) / 60000;
  const found = STEPS.findIndex((s) => mins / s <= 8);
  const li = found === -1 ? STEPS.length - 1 : found;
  const labelStep = STEPS[li];
  const lineStep = li > 0 && mins / STEPS[li - 1] <= 16 ? STEPS[li - 1] : labelStep;
  const step = gcd(labelStep, lineStep);
  // Clock minutes into the day (0 = midnight); a little extra room for daylight-saving days.
  const first = Math.floor(Math.max(0, (from - dayStart) / 60000 - 90) / step) * step;
  const lines: number[] = [];
  const labels: { t: number; text: string }[] = [];
  for (let m = first; m <= 1500; m += step) {
    const isLabel = m % labelStep === 0;
    if (!isLabel && m % lineStep !== 0) continue;
    const t = m === 1440 ? dayEnd : +zonedTime(dayKey, m, tz);
    if (t > to || t > dayEnd) break;
    if (t < from) continue;
    if (isLabel) labels.push({ t, text: timeLabel(m) });
    if (m > 0 && m < 1440) lines.push(t);
  }
  return { labels, lines };
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

// 0 → "12a", 810 → "1:30p"
function timeLabel(m: number) {
  const h = Math.floor(m / 60) % 24;
  const mm = m % 60;
  const hr = h % 12 === 0 ? 12 : h % 12;
  return `${hr}${mm ? `:${String(mm).padStart(2, "0")}` : ""}${h < 12 ? "a" : "p"}`;
}
