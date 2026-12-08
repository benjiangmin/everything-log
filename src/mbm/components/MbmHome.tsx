"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { keepGoingOn, nudges, setPinnedJobs, stopEntry } from "@/app/mbm/actions";
import type { Nudge } from "@/mbm/smart";
import type { Activity, Block, Day } from "@/mbm/data";
import { clock, span } from "@/mbm/time";
import { undo, undoable } from "@/mbm/undo";
import { isMoving } from "@/mbm/moving";
import { openMbm } from "./open";
import { useSeconds } from "./useSeconds";

// Home: what's running, as a big rounded square (its color, a ticking stopwatch, Stop and Switch),
// or a dark one with a "+" when nothing is. Several running: a deck of them, the ones behind
// peeking out (click one to bring it to the front). Your pinned jobs stack down its left side (drag
// one to another spot). Under it all, a box for what's coming (for now: the notes and
// cards that were on home). Every start opens the side panel (filled in), where you say when it
// started.
export default function MbmHome({ day, renderedAt, pins, children }: { day: Day; renderedAt: number; pins: string[]; children?: React.ReactNode }) {
  const router = useRouter();
  const byId = new Map(day.activities.map((a) => [a.id, a]));
  const running = day.running;
  const [stopping, runStop] = useTransition();
  const [stopped, setStopped] = useState<{ name: string; ms: number; color: string } | null>(null);
  // (AI suggestions: a word about something that's been going a while. Gone once answered.)
  const [nudge, setNudge] = useState<Nudge[]>([]);
  const [pinned, setPinned] = useState<string[]>(pins);
  const [pinPicking, setPinPicking] = useState(false);
  // (The running circle in front: the one you clicked last, else the first.)
  const [frontId, setFrontId] = useState<string | null>(null);
  const savePins = (next: string[]) => {
    setPinned(next);
    void setPinnedJobs(next);
  };
  const pin = (id: string, on: boolean) => savePins(on ? [...pinned.filter((x) => x !== id), id] : pinned.filter((x) => x !== id));

  useEffect(() => {
    let live = true;
    nudges()
      .then((n) => live && setNudge(n))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  // The "logged" note goes by itself after a while.
  useEffect(() => {
    if (!stopped) return;
    const id = setTimeout(() => setStopped(null), 6000);
    return () => clearTimeout(id);
  }, [stopped]);

  const stop = (b: Block) =>
    runStop(async () => {
      const a = b.activity_id ? byId.get(b.activity_id) : undefined;
      const res = await undoable(day.dayKey, "Stop", () => stopEntry(b.id));
      if (res.ok) setStopped({ name: a?.name ?? "Something", ms: Date.now() - +new Date(b.started_at), color: a?.color ?? "#a98467" });
    });

  const start = (name?: string) => openMbm({ kind: "now", switch: running.length > 0, name });

  const runningIds = new Set(running.map((b) => b.activity_id));
  // Pinned (yours, the same on the phone): up to 6, not what's running.
  const pinnedJobs = pinned.map((id) => byId.get(id)).filter((a): a is Activity => !!a && !runningIds.has(a.id)).slice(0, 6);
  // (Front first, then the rest in order: the deck, top to bottom.)
  const front = running.find((b) => b.id === frontId) ?? running[0];
  const deck = front ? [front, ...running.filter((b) => b.id !== front.id)] : [];
  const notes = nudge.filter((n) => running.some((b) => b.id === n.block_id));

  return (
    <section aria-label="Right now" className="flex flex-1 flex-col">
      <div className="relative mx-auto mt-2 w-full max-w-[640px] [container-type:inline-size]">
        <Pinned
          jobs={pinnedJobs}
          canAdd={pinned.length < 6}
          running={running.length > 0}
          onStart={start}
          onUnpin={(id) => pin(id, false)}
          onMove={(order) => savePins([...order, ...pinned.filter((id) => !order.includes(id))])}
          onAdd={() => setPinPicking((x) => !x)}
          picker={
            pinPicking ? (
              <PinPicker
                jobs={day.activities.filter((a) => !pinned.includes(a.id) && !isMoving(a.name))}
                onPick={(id) => {
                  pin(id, true);
                  setPinPicking(false);
                }}
                onClose={() => setPinPicking(false)}
              />
            ) : null
          }
        >
          {/* Start alongside: a small tab hanging from the top-left corner, like a bookmark. */}
          {front && (
            <button
              type="button"
              onClick={() => openMbm({ kind: "now" })}
              className="absolute left-[7%] top-0 z-20 flex items-center gap-1 rounded-b-[10px] bg-paper/90 px-2.5 pb-1.5 pt-1 text-xs font-semibold text-muted shadow-sm ring-1 ring-line transition-colors hover:text-ink"
            >
              <Plus /> Start alongside
            </button>
          )}
          <div className={`absolute inset-0 transition-opacity ${stopping ? "opacity-70" : ""}`}>
            {deck.length ? (
              deck.map((b, k) => (
                <Running
                  key={b.id}
                  depth={k}
                  of={deck.length}
                  block={b}
                  activity={b.activity_id ? byId.get(b.activity_id) : undefined}
                  tz={day.tz}
                  renderedAt={renderedAt}
                  busy={stopping}
                  onFront={() => setFrontId(b.id)}
                  onStop={() => stop(b)}
                  onSwitch={() => openMbm({ kind: "now", switch: true })}
                />
              ))
            ) : (
              <Idle onClick={() => start()} />
            )}
          </div>
        </Pinned>
      </div>

      {/* For later. For now it holds what used to sit on home: a word from the AI about something
          running long, and the notes and cards from the page (the phone, Google Calendar, …). */}
      <div className="mt-10 flex flex-1 flex-col rounded-t-[28px] border border-b-0 border-ink px-5 pb-10 pt-6 sm:px-7">
        <p className="font-display text-lg font-semibold text-muted">Coming soon</p>
        {notes.map((n) => (
          <div key={n.block_id} role="status" className="home-pop mt-5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[18px] bg-surface px-4 py-3 ring-1 ring-line">
            <p className="min-w-0 flex-1 text-sm text-ink">{n.message}</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setNudge((x) => x.filter((y) => y.block_id !== n.block_id));
                  void keepGoingOn(n.block_id);
                }}
                className="rounded-full px-3 py-1.5 text-sm font-semibold text-muted transition-colors hover:bg-line/60 hover:text-ink"
              >
                Keep going
              </button>
              <button
                type="button"
                disabled={stopping}
                onClick={() => {
                  const b = running.find((x) => x.id === n.block_id);
                  setNudge((x) => x.filter((y) => y.block_id !== n.block_id));
                  if (b) stop(b);
                }}
                className="rounded-full bg-accent px-3.5 py-1.5 text-sm font-semibold text-accent-ink transition-opacity hover:opacity-90"
              >
                Stop {n.name}
              </button>
            </div>
          </div>
        ))}
        {children}
      </div>

      {/* Just stopped: how long it was, with Undo (like the phone's). */}
      {stopped && (
        <div role="status" className="home-toast fixed bottom-24 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-full bg-accent py-2.5 pl-3 pr-2 text-accent-ink shadow-2xl shadow-ink/30">
          <span aria-hidden="true" className="grid size-7 place-items-center rounded-full" style={{ background: stopped.color }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="m5 12.5 4.5 4.5L19 7.5" />
            </svg>
          </span>
          <span className="text-sm">
            <span className="font-semibold">{stopped.name}</span>
            <span className="opacity-75"> · {span(stopped.ms)} logged</span>
          </span>
          <button
            type="button"
            onClick={() => {
              setStopped(null);
              void undo().then(() => router.refresh());
            }}
            className="rounded-full bg-accent-ink/15 px-3 py-1 text-sm font-semibold transition-colors hover:bg-accent-ink/25"
          >
            Undo
          </button>
        </div>
      )}
    </section>
  );
}

// Your pinned jobs, down the left side of the square: six spots, evenly spaced from the top to the
// bottom of it, the pins from the top (and the "+" to pin another, while there's room). Drag one
// onto another spot to move it there (the others make room as you go); a click starts it.
const SPOTS = 6;
function Pinned({
  jobs,
  canAdd,
  running,
  onStart,
  onUnpin,
  onMove,
  onAdd,
  picker,
  children,
}: {
  jobs: Activity[];
  canAdd: boolean;
  running: boolean;
  onStart: (name: string) => void;
  onUnpin: (id: string) => void;
  onMove: (order: string[]) => void;
  onAdd: () => void;
  picker: React.ReactNode;
  children: React.ReactNode;
}) {
  const column = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ id: string; x0: number; y0: number; dx: number; dy: number; moved: boolean; to: number } | null>(null);
  const spot = (i: number) => ((i + 0.5) / SPOTS) * 100; // (% down the column: a spot's middle)
  const ids = jobs.map((a) => a.id);
  // (While dragging: the order with the dragged one moved to the spot it's over.)
  const order = drag?.moved ? moveTo(ids, ids.indexOf(drag.id), drag.to) : ids;
  // The pinned spot nearest a point on the page (only the jobs' spots, not the "+").
  const nearest = (cy: number) => {
    const r = column.current?.getBoundingClientRect();
    if (!r || !jobs.length) return 0;
    const i = Math.floor(((cy - r.top) / r.height) * SPOTS);
    return Math.max(0, Math.min(jobs.length - 1, i));
  };
  return (
    <div className="mb-6 flex w-full items-stretch gap-[4cqw]">
      <div ref={column} className="relative w-[13cqw] shrink-0">
        {/* (Always in the same order on the page, only their spots change: moving one in the page
            while it's being dragged lets go of the pointer.) */}
        {ids.map((id) => {
          const a = jobs.find((j) => j.id === id)!;
          // (The one being dragged stays at its own spot, moved by the pointer.)
          const y = drag?.moved && drag.id === id ? spot(ids.indexOf(id)) : spot(order.indexOf(id));
          const dragging = drag?.id === id && drag.moved;
          return (
            <div
              key={id}
              className={`group absolute left-0 w-full -translate-y-1/2 ${dragging ? "z-30" : "z-10 transition-[top] duration-300 ease-out"}`}
              style={{ top: `${y}%`, ...(dragging ? { transform: `translate(${drag.dx}px, calc(-50% + ${drag.dy}px))` } : {}) }}
            >
              <button
                type="button"
                title={running ? `Switch to ${a.name}` : `Start ${a.name}`}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setDrag({ id, x0: e.clientX, y0: e.clientY, dx: 0, dy: 0, moved: false, to: ids.indexOf(id) });
                }}
                onPointerMove={(e) => {
                  if (!drag || drag.id !== id) return;
                  const dx = e.clientX - drag.x0;
                  const dy = e.clientY - drag.y0;
                  const moved = drag.moved || Math.hypot(dx, dy) > 6;
                  setDrag({ ...drag, dx, dy, moved, to: moved ? nearest(e.clientY) : drag.to });
                }}
                onPointerUp={() => {
                  if (!drag || drag.id !== id) return;
                  if (drag.moved) onMove(moveTo(ids, ids.indexOf(id), drag.to));
                  else onStart(a.name);
                  setDrag(null);
                }}
                onPointerCancel={() => setDrag(null)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  onStart(a.name);
                }}
                className={`home-pop mx-auto grid aspect-square w-[9.5cqw] touch-none select-none place-items-center rounded-[28%] font-display text-[3.6cqw] font-bold shadow-sm ring-1 ring-line transition-transform duration-200 ${
                  dragging ? "scale-110 cursor-grabbing shadow-xl" : "cursor-grab hover:-translate-y-0.5 active:scale-95"
                }`}
                style={{ background: `color-mix(in srgb, ${a.color} 18%, var(--paper))`, color: a.color }}
              >
                {initial(a.name)}
              </button>
              <span className={`pointer-events-none mt-0.5 block truncate text-center text-[clamp(10px,1.9cqw,12px)] font-semibold leading-tight text-ink ${dragging ? "opacity-0" : ""}`}>{a.name}</span>
              <button
                type="button"
                onClick={() => onUnpin(id)}
                aria-label={`Unpin ${a.name}`}
                title="Unpin"
                className="absolute -top-1.5 right-0 grid size-5 place-items-center rounded-full bg-paper text-muted opacity-0 shadow-sm ring-1 ring-line transition-opacity hover:text-ink focus-visible:opacity-100 group-hover:opacity-100"
              >
                <svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
          );
        })}
        {canAdd && (
          <div className="absolute left-0 z-20 w-full -translate-y-1/2 transition-[top] duration-300 ease-out" style={{ top: `${spot(jobs.length)}%` }}>
            <button
              type="button"
              onClick={onAdd}
              aria-label="Pin a job"
              title="Pin a job"
              className="mx-auto grid aspect-square w-[9.5cqw] place-items-center rounded-[28%] border-2 border-dashed border-line text-muted transition-colors hover:border-muted hover:text-ink"
            >
              <svg viewBox="0 0 24 24" className="size-[40%]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M12 5v14M5 12h14" />
              </svg>
            </button>
            {picker}
          </div>
        )}
      </div>
      {/* The square: what's running, or the "+". */}
      <div className="relative aspect-square min-w-0 flex-1">{children}</div>
    </div>
  );
}

const moveTo = (ids: string[], from: number, to: number) => {
  const next = ids.filter((_, i) => i !== from);
  next.splice(to, 0, ids[from]);
  return next;
};

// What's running: a big rounded square in its color, its name, a ticking stopwatch, and round
// Switch and Stop buttons. Several: stacked like a deck, each further one a little up and to the
// right and behind, peeking out. Pointing at one lifts it; clicking one behind brings it to the front.
function Running({
  depth,
  of,
  block,
  activity,
  tz,
  renderedAt,
  busy,
  onFront,
  onStop,
  onSwitch,
}: {
  depth: number;
  of: number;
  block: Block;
  activity?: Activity;
  tz: string;
  renderedAt: number;
  busy: boolean;
  onFront: () => void;
  onStop: () => void;
  onSwitch: () => void;
}) {
  const now = useSeconds(renderedAt);
  const color = activity?.color ?? "#a98467";
  const light = isLight(color);
  const fg = light ? "#2b1c14" : "#fff";
  const name = activity?.name ?? "Something";
  const top = depth === 0;
  const k = Math.min(depth, 3);
  return (
    <div
      className="pointer-events-none absolute inset-0 transition-transform duration-500 ease-[cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:transition-none"
      style={{ transform: `translate(${k * 3.5}%, ${-k * 3.5}%) scale(${1 - k * 0.035})`, zIndex: of - depth }}
    >
      {/* (Its box lets the pointer through: only the rounded square itself is in the way.) */}
      <div
        role={top ? undefined : "button"}
        tabIndex={top ? undefined : 0}
        aria-label={top ? undefined : `Bring ${name} to the front`}
        onClick={top ? undefined : onFront}
        onKeyDown={
          top
            ? undefined
            : (e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                onFront();
              }
        }
        className={`home-rise pointer-events-auto relative grid size-full place-items-center overflow-hidden rounded-[12%] text-center transition-transform duration-200 ${top ? "hover:-translate-y-1" : "cursor-pointer hover:-translate-y-2"}`}
        style={{
          background: `linear-gradient(135deg, ${color}, color-mix(in srgb, ${color} 90%, #000))`, // (solid: one behind mustn't show through)
          color: fg,
          boxShadow: `0 18px 40px -16px color-mix(in srgb, ${color} 70%, transparent), 0 2px 10px rgb(0 0 0 / 0.10)`,
        }}
      >
        <div className={`relative flex w-[78%] flex-col items-center transition-opacity duration-300 ${top ? "opacity-100" : "pointer-events-none opacity-0"}`} aria-hidden={!top}>
          <p className="line-clamp-2 font-display text-[5cqw] font-bold leading-tight">
            {name}
            {block.by_ai && (
              <span title="Started by AI" className="ml-1.5 align-middle opacity-80">
                ✦
              </span>
            )}
          </p>
          <p className="num mt-[1.5cqw] font-display text-[12cqw] font-bold leading-none tracking-tight">{stopwatch(now - +new Date(block.started_at))}</p>
          <p className="mt-[2cqw] flex items-center gap-1.5 text-[2.6cqw] font-semibold opacity-80">
            <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7v5l3 2" />
            </svg>
            since {clock(block.started_at, tz)}
          </p>
          {block.note && <p className="mt-1 max-w-full truncate text-[2.3cqw] italic opacity-75">{block.note}</p>}
          <div className="mt-[4.5cqw] flex items-center gap-[3cqw]">
            <button
              type="button"
              onClick={onSwitch}
              tabIndex={top ? undefined : -1}
              aria-label="Switch to something else"
              title="Switch"
              className="grid size-[11cqw] place-items-center rounded-full shadow-lg shadow-black/15 transition-transform hover:scale-105 active:scale-95"
              style={{ background: light ? "rgb(43 28 20 / 0.12)" : "rgb(255 255 255 / 0.22)", color: fg }}
            >
              <SwitchIcon />
            </button>
            <button
              type="button"
              onClick={onStop}
              disabled={busy}
              tabIndex={top ? undefined : -1}
              aria-label={`Stop ${name}`}
              title={`Stop ${name}`}
              className="grid size-[11cqw] place-items-center rounded-full bg-white shadow-lg shadow-black/15 transition-transform hover:scale-105 active:scale-95 disabled:opacity-70"
            >
              <span className="size-[3.4cqw] rounded-[4px]" style={{ background: color }} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// Nothing running: a dark rounded square with a big breathing "+".
function Idle({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="home-rise flex size-full flex-col items-center justify-center rounded-[12%] bg-accent text-accent-ink shadow-xl shadow-accent/30 transition-transform hover:-translate-y-1 active:scale-[0.98]"
    >
      <span className="relative grid size-[26cqw] place-items-center">
        <span aria-hidden="true" className="home-breathe absolute inset-0 rounded-full bg-accent-ink/15" />
        <span className="relative grid size-[18cqw] place-items-center rounded-full bg-accent-ink text-accent">
          <svg aria-hidden="true" className="size-[45%]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </span>
      </span>
      <span className="mt-[3.5cqw] block font-display text-[4.2cqw] font-bold">Start something</span>
    </button>
  );
}

const initial = (name: string) => name.trim().charAt(0).toUpperCase() || "?";

// 1:05:09, or 4:09 under an hour.
function stopwatch(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

// Light enough that dark text reads better on it.
function isLight(hex: string) {
  const h = hex.replace("#", "");
  if (h.length < 6) return false;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.62;
}

function Plus() {
  const s = 12;
  return (
    <svg aria-hidden="true" width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
function SwitchIcon() {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 8h13l-3.5-3.5M20 16H7l3.5 3.5" />
    </svg>
  );
}
// The pinned "+": pick a job to pin (search as you type).
function PinPicker({ jobs, onPick, onClose }: { jobs: Activity[]; onPick: (id: string) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const shown = jobs.filter((a) => a.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 30);
  return (
    <div className="absolute left-1/2 top-full z-40 mt-2 w-64 -translate-x-1/2 rounded-[16px] bg-paper p-2 shadow-xl ring-1 ring-line">
      <input
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
        placeholder="Pin a job…"
        className="w-full rounded-[10px] bg-surface px-3 py-2 text-sm outline-none ring-1 ring-line focus:ring-muted"
      />
      <ul className="mt-1 max-h-64 overflow-y-auto">
        {shown.map((a) => (
          <li key={a.id}>
            <button type="button" onClick={() => onPick(a.id)} className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-left text-sm hover:bg-surface">
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: a.color }} />
              <span className="truncate">{a.name}</span>
            </button>
          </li>
        ))}
        {!shown.length && <li className="px-2.5 py-2 text-sm text-muted">No job by that name.</li>}
      </ul>
    </div>
  );
}
