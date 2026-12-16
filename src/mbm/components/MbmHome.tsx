"use client";

import { useEffect, useLayoutEffect, useRef, useState, useTransition, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { keepGoingOn, nudges, setPinnedJobs, startEntry, stopEntry } from "@/app/mbm/actions";
import type { Nudge } from "@/mbm/smart";
import type { Activity, Block, Day } from "@/mbm/data";
import type { Outline } from "@/mbm/buildings";
import { clock, span } from "@/mbm/time";
import { undo, undoable } from "@/mbm/undo";
import { isMoving } from "@/mbm/moving";
import { openMbm } from "./open";
import { useSeconds } from "./useSeconds";
import { inBackground, rememberDay, savingNow, useSaving } from "./saving";

// Home's "Right now", in the phone app's spirit: what's running as a big card in its own color
// (a ticking stopwatch and a round Stop), or a "Start something" card when nothing is; then your
// usual jobs as tiles and the best guesses for right now as rows. Every start opens the side
// panel (filled in), where you say when it started.
// (The pinned strings' lengths for this visit: see MbmHome.)
let hung: { seed: number; left: number } | null = null;

export default function MbmHome({ day, renderedAt, pins, here = null }: { day: Day; renderedAt: number; pins: string[]; here?: Outline | null }) {
  const router = useRouter();
  const byId = new Map(day.activities.map((a) => [a.id, a]));
  useEffect(() => rememberDay(day), [day]); // (panels open with it at once: saving.ts)
  // Something just started from the panel, still being saved: the card pulses till it's in.
  const starting = useSaving().some((s) => s.kind === "now");
  const running = day.running;
  const [first, ...more] = running;
  const [stopping, runStop] = useTransition();
  const [stopped, setStopped] = useState<{ name: string; ms: number; color: string } | null>(null);
  const [pinned, setPinned] = useState<string[]>(pins);
  const [pinPicking, setPinPicking] = useState(false);
  // A pinned job you clicked stays pulled down while its panel's open; when you start it, it's
  // let go and springs back with a jiggle (closed without starting: it just eases back up).
  const [held, setHeld] = useState<string | null>(null);
  const [springing, setSpringing] = useState<string | null>(null);
  useEffect(() => {
    if (!held) return;
    const closed = () => {
      if (savingNow()) setSpringing(held);
      setHeld(null);
    };
    window.addEventListener("mbm:panel-closed", closed);
    return () => window.removeEventListener("mbm:panel-closed", closed);
  }, [held]);
  // How far down each one hangs: anywhere from short to long, its own (by job, not by place in the
  // row), new each time you come to the page, the same while you're on it (the page catching up
  // after a start or stop doesn't reshuffle them).
  // (Kept even if the page catching up puts the row back together: only a fresh visit, more than a
  // moment since it was last on screen, picks new ones.)
  const [seed] = useState(() => (hung && Date.now() - hung.left < 2000 ? hung.seed : Math.floor(renderedAt / 1000)));
  useEffect(() => {
    hung = { seed, left: Infinity };
    return () => {
      if (hung) hung.left = Date.now();
    };
  }, [seed]);
  // Lined up with whole screen pixels, so every string's as thin and sharp as the next (on a
  // half-pixel, a 1 px line blurs over two and looks thicker).
  const row = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const ul = row.current;
    if (!ul) return;
    const snap = () => {
      const dpr = window.devicePixelRatio || 1;
      ul.querySelectorAll<HTMLElement>(".pin-string").forEach((el) => {
        el.style.translate = "";
        const x = el.getBoundingClientRect().left * dpr;
        el.style.translate = `${(Math.round(x) - x) / dpr}px 0`;
      });
    };
    snap();
    const ro = new ResizeObserver(snap);
    ro.observe(ul);
    return () => ro.disconnect();
  }, [pinned.length]);
  const hang = (key: string) => {
    let h = 0;
    for (const ch of key) h = (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0;
    let x = (seed ^ h) >>> 0;
    x = Math.imul(x ^ (x >>> 15), 2246822507) >>> 0;
    x = Math.imul(x ^ (x >>> 13), 3266489909) >>> 0;
    return 8 + (((x ^ (x >>> 16)) >>> 0) % 1000) / 1000 * 52; // (8 to 60 px of string)
  };
  const pin = (id: string, on: boolean) => {
    const next = on ? [...pinned.filter((x) => x !== id), id] : pinned.filter((x) => x !== id);
    setPinned(next);
    void setPinnedJobs(next);
  };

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
  // A pinned job double-clicked: started now, no panel (switched to, if something's going). It
  // pulls down and springs back as when it's started from its panel. Clicked once: its panel, a
  // moment later (a double-click begins with a click: the moment is to see if a second comes).
  const clickWait = useRef(0);
  const quickStart = (a: Activity) => {
    if (runningIds.has(a.id)) return; // (going already)
    setHeld(a.id);
    window.setTimeout(() => {
      setHeld(null);
      setSpringing(a.id);
    }, 220);
    inBackground({ label: `start ${a.name.trim()}`, kind: "now" }, () => startEntry({ name: a.name, since: "now", stopRunning: running.length > 0 }));
  };
  useEffect(() => () => window.clearTimeout(clickWait.current), []);

  const runningIds = new Set(running.map((b) => b.activity_id));
  // Pinned (yours, the same on the phone): up to 6, in your order, always all of them (what's
  // running stays where it is: before, it left the row and the rest shuffled along).
  const pinnedJobs = pinned.map((id) => byId.get(id)).filter((a): a is Activity => !!a).slice(0, 6);

  return (
    <section aria-label="Right now" className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        {/* (A column, so the card fills the width as before: a button on its own only fits its words.) */}
        <div className="relative flex flex-col">
          {first ? (
            <Hero block={first} activity={first.activity_id ? byId.get(first.activity_id) : undefined} tz={day.tz} renderedAt={renderedAt} busy={stopping} onStop={() => stop(first)} here={here} />
          ) : (
            <Idle onClick={() => start()} />
          )}
          {(stopping || starting) && <div aria-hidden="true" className="mbm-shimmer pointer-events-none absolute inset-0 z-20 rounded-[28px]" />}
        </div>
        {/* More than one thing going on: the others, smaller, each with its own Stop. */}
        {more.map((b) => {
          const a = b.activity_id ? byId.get(b.activity_id) : undefined;
          return <Also key={b.id} block={b} activity={a} renderedAt={renderedAt} busy={stopping} onStop={() => stop(b)} />;
        })}
      </div>

      {/* Pinned jobs hang like signs from a line under what you're doing, each on its own string
          (its own length, new each load), tied to the line with a little ring. Point at one and it
          pulls down a touch; click it and it stays down while you start it, then springs back. */}
      <div className="relative">
        {/* (The line: as long as the card's straight bottom edge, between its rounded corners.) */}
        <div aria-hidden="true" className="mx-[28px] h-px bg-ink" />
        <ul ref={row} aria-label="Pinned" className="grid grid-cols-3 gap-x-3 sm:grid-cols-6">
          {pinnedJobs.map((a) => (
            <li key={a.id} className="group relative flex flex-col items-center">
              <span aria-hidden="true" className="-mt-[4px] size-[7px] shrink-0 rounded-full border border-ink bg-paper" />
              <div
                className={`pin-swing flex w-full flex-col items-center ${springing === a.id ? "pin-sway" : ""}`}
                onAnimationEnd={(e) => e.target === e.currentTarget && setSpringing(null)}
              >
                <span
                  aria-hidden="true"
                  className={`pin-string w-px bg-ink ${held === a.id ? "pin-held" : ""} ${springing === a.id ? "pin-spring" : ""}`}
                  style={{ "--len": `${hang(a.id)}px` } as CSSProperties}
                />
                <div className="relative w-full">
                  <button
                    type="button"
                    onClick={(e) => {
                      window.clearTimeout(clickWait.current);
                      if (e.detail >= 2) return quickStart(a);
                      const open = () => {
                        setHeld(a.id);
                        start(a.name);
                      };
                      // (From the keyboard (no clicks counted): its panel at once.)
                      if (e.detail === 0) return open();
                      clickWait.current = window.setTimeout(open, 250);
                    }}
                    title={
                      runningIds.has(a.id) ? `${a.name}: going now` : running.length ? `Switch to ${a.name} (double-click: right away)` : `Start ${a.name} (double-click: now)`
                    }
                    className="flex w-full min-w-0 flex-col items-center gap-2 rounded-[18px] border-[1.5px] border-ink px-2 pb-2.5 pt-3 transition-colors hover:bg-ink/[0.04]"
                  >
                    {/* (Where its icon will go: for now, its first letter on a square in the job's colour.) */}
                    <span
                      aria-hidden="true"
                      className="grid size-11 shrink-0 place-items-center rounded-[13px] font-display text-lg font-bold"
                      style={{ background: a.color, color: isLight(a.color) ? "#2b1c14" : "#fff" }}
                    >
                      {(a.name.trim()[0] ?? "?").toUpperCase()}
                    </span>
                    <span className="line-clamp-2 min-h-9 w-full break-words text-center font-display text-sm font-bold leading-tight text-ink">{a.name}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => pin(a.id, false)}
                    aria-label={`Unpin ${a.name}`}
                    title="Unpin"
                    className="absolute -right-1.5 -top-1.5 grid size-6 place-items-center rounded-full border-[1.5px] border-ink bg-paper text-ink opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
                  >
                    <svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
                      <path d="M6 6l12 12M18 6L6 18" />
                    </svg>
                  </button>
                </div>
              </div>
            </li>
          ))}
          {pinned.length < 6 && (
            <li className="group relative flex flex-col items-center">
              <span aria-hidden="true" className="-mt-[4px] size-[7px] shrink-0 rounded-full border border-ink bg-paper" />
              <span aria-hidden="true" className="pin-string w-px bg-ink" style={{ "--len": `${hang("+")}px` } as CSSProperties} />
              <div className="relative w-full">
                <button
                  type="button"
                  onClick={() => setPinPicking((x) => !x)}
                  data-pin-toggle
                  aria-label="Pin a job"
                  className="grid min-h-[106px] w-full place-items-center rounded-[18px] border-[1.5px] border-dashed border-ink/50 text-muted transition-colors hover:border-ink hover:text-ink"
                >
                  <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                </button>
                {pinPicking && (
                  <PinPicker
                    jobs={day.activities.filter((a) => !pinned.includes(a.id) && !isMoving(a.name))}
                    onPick={(id) => {
                      pin(id, true);
                      setPinPicking(false);
                    }}
                    onClose={() => setPinPicking(false)}
                  />
                )}
              </div>
            </li>
          )}
        </ul>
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

// What's running: its color, its first letter, a ticking stopwatch and a big round Stop.
function Hero({
  block,
  activity,
  tz,
  renderedAt,
  busy,
  onStop,
  here,
}: {
  block: Block;
  activity?: Activity;
  tz: string;
  renderedAt: number;
  busy: boolean;
  onStop: () => void;
  here: Outline | null;
}) {
  const now = useSeconds(renderedAt);
  const color = activity?.color ?? "#a98467";
  const light = isLight(color);
  const fg = light ? "#2b1c14" : "#fff";
  const name = activity?.name ?? "Something";
  return (
    <div
      data-home-top // (home's greeting lines up with it: HomeStage)
      className="home-rise relative flex min-h-[12.5rem] flex-col justify-between overflow-hidden rounded-[28px] p-5 sm:p-6 lg:h-[12.5rem]"
      style={{ background: `linear-gradient(135deg, ${color}, color-mix(in srgb, ${color} 78%, #000 8%))`, color: fg }}
    >
      {/* A slow glow drifting across, so it feels alive. */}
      <span aria-hidden="true" className="home-sheen pointer-events-none absolute -inset-1/2" />
      {/* Where you are: the outline of the building you're in, with a pin in it. */}
      {here && <Building outline={here} color={fg} />}
      <div className="relative flex items-center gap-3">
        {/* A small solid dot (about the title's height), pinging: it's going. */}
        <span aria-hidden="true" className="relative size-5 shrink-0 rounded-full" style={{ background: fg }}>
          <span className="absolute inset-0 animate-ping rounded-full opacity-40 motion-reduce:animate-none" style={{ background: fg, animationDuration: "2.4s" }} />
        </span>
        <p className="min-w-0 flex-1 font-display text-2xl font-bold leading-tight">
          {name}
          {block.by_ai && (
            <span title="Started by AI" className="ml-2 align-middle text-lg opacity-80">
              ✦
            </span>
          )}
        </p>
      </div>
      <div className="relative mt-4 flex items-end justify-between gap-4">
        <div>
          <p className="num font-display text-5xl font-bold tracking-tight sm:text-6xl">{stopwatch(now - +new Date(block.started_at))}</p>
          <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold opacity-80">
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7v5l3 2" />
            </svg>
            since {clock(block.started_at, tz)}
            {block.note && <span className="ml-1 truncate font-normal italic opacity-80">{block.note}</span>}
          </p>
        </div>
        {/* Start something alongside, switch to something else, or stop: round buttons. */}
        <div className="flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => openMbm({ kind: "now" })}
            aria-label="Start something alongside"
            title="Start alongside"
            className="grid size-12 place-items-center rounded-full shadow-lg shadow-black/10 transition-transform hover:scale-105 active:scale-95"
            style={{ background: light ? "rgb(43 28 20 / 0.12)" : "rgb(255 255 255 / 0.22)", color: fg }}
          >
            <Plus />
          </button>
          <button
            type="button"
            onClick={() => openMbm({ kind: "now", switch: true })}
            aria-label="Switch to something else"
            title="Switch"
            className="grid size-12 place-items-center rounded-full shadow-lg shadow-black/10 transition-transform hover:scale-105 active:scale-95"
            style={{ background: light ? "rgb(43 28 20 / 0.12)" : "rgb(255 255 255 / 0.22)", color: fg }}
          >
            <SwitchIcon />
          </button>
          <button
            type="button"
            onClick={onStop}
            disabled={busy}
            aria-label={`Stop ${name}`}
            title={`Stop ${name}`}
            className="grid size-[66px] place-items-center rounded-full bg-white shadow-lg shadow-black/15 transition-transform hover:scale-105 active:scale-95 disabled:opacity-70"
          >
            <span className="size-5 rounded-[5px]" style={{ background: color }} />
          </button>
        </div>
      </div>
    </div>
  );
}

// Another thing going on at the same time: a slim row in its color.
function Also({ block, activity, renderedAt, busy, onStop }: { block: Block; activity?: Activity; renderedAt: number; busy: boolean; onStop: () => void }) {
  const now = useSeconds(renderedAt);
  const color = activity?.color ?? "#a98467";
  return (
    <div className="flex items-center gap-3 rounded-[18px] bg-surface py-2.5 pl-3 pr-2.5 ring-1 ring-line">
      <span aria-hidden="true" className="size-3 shrink-0 rounded-full" style={{ background: color }} />
      <span className="min-w-0 flex-1 truncate font-display font-semibold">{activity?.name ?? "Something"}</span>
      <span className="num text-sm text-muted">{stopwatch(now - +new Date(block.started_at))}</span>
      <button
        type="button"
        onClick={onStop}
        disabled={busy}
        aria-label={`Stop ${activity?.name ?? "it"}`}
        className="grid size-9 place-items-center rounded-full bg-paper shadow-sm ring-1 ring-line transition-transform hover:scale-105 active:scale-95"
      >
        <span className="size-3 rounded-[3px]" style={{ background: color }} />
      </button>
    </div>
  );
}

// Nothing running: a dark card with a breathing "+", as tall as the running card (so home's
// greeting beside it stays the same size either way).
function Idle({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-home-top // (home's greeting lines up with it: HomeStage)
      className="home-rise group flex min-h-[12.5rem] items-center gap-4 rounded-[28px] bg-accent p-5 text-left text-accent-ink shadow-xl shadow-accent/30 transition-[transform,filter] hover:-translate-y-0.5 hover:brightness-110 active:scale-[0.99] sm:p-6 lg:h-[12.5rem]"
    >
      <span className="relative grid size-16 shrink-0 place-items-center">
        <span aria-hidden="true" className="home-breathe absolute inset-0 rounded-full bg-accent-ink/15" />
        <span className="relative grid size-12 place-items-center rounded-full bg-accent-ink text-accent transition-transform group-hover:rotate-90 group-hover:scale-110">
          <Plus big />
        </span>
      </span>
      <span>
        <span className="block font-display text-xl font-bold">Start something</span>
        <span className="block text-sm opacity-70">Nothing&rsquo;s running right now</span>
      </span>
    </button>
  );
}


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

function Plus({ big = false }: { big?: boolean }) {
  const s = big ? 22 : 15;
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
  // A click or tap anywhere else closes it (but not the + that opens it: that toggles it itself).
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (box.current?.contains(t) || t?.closest("[data-pin-toggle]")) return;
      onClose();
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [onClose]);
  return (
    <div ref={box} className="absolute left-0 top-full z-30 mt-2 w-64 rounded-[16px] bg-paper p-2 shadow-xl ring-1 ring-line">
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

// The AI's word about something that's been going a while ("still going?"), with Keep going and
// Stop: one of home's notifications, under the greeting. Gone once answered.
export function HomeNudges({ day }: { day: Day }) {
  const router = useRouter();
  const [nudge, setNudge] = useState<Nudge[]>([]);
  const [stopping, runStop] = useTransition();
  useEffect(() => {
    let live = true;
    nudges()
      .then((n) => live && setNudge(n))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return nudge
    .filter((n) => day.running.some((b) => b.id === n.block_id))
    .map((n) => (
      <div key={n.block_id} role="status" className="home-pop flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[18px] px-4 py-3 ring-1 ring-line">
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
              setNudge((x) => x.filter((y) => y.block_id !== n.block_id));
              runStop(async () => {
                const res = await undoable(day.dayKey, "Stop", () => stopEntry(n.block_id));
                if (res.ok) router.refresh();
              });
            }}
            className="rounded-full bg-accent px-3.5 py-1.5 text-sm font-semibold text-accent-ink transition-opacity hover:opacity-90"
          >
            Stop {n.name}
          </button>
        </div>
      </div>
    ));
}

// The building you're in, drawn small in the running card (between the stopwatch and Stop): its
// outline, north up, fitted to the space, and a place pin in the middle of it.
function Building({ outline, color }: { outline: Outline; color: string }) {
  const lat0 = outline.reduce((t, [la]) => t + la, 0) / outline.length;
  const k = Math.cos((lat0 * Math.PI) / 180);
  const pts = outline.map(([la, ln]) => [ln * k, -la] as const);
  const xs = pts.map((q) => q[0]);
  const ys = pts.map((q) => q[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const size = Math.max(x1 - x0, y1 - y0) || 1;
  const B = 100; // (the box it's fitted in, with room for the line)
  const fit = (q: readonly [number, number]) => [6 + ((q[0] - x0) / size) * (B - 12) + ((B - 12) * (1 - (x1 - x0) / size)) / 2, 6 + ((q[1] - y0) / size) * (B - 12) + ((B - 12) * (1 - (y1 - y0) / size)) / 2];
  const d = pts.map((q, i) => `${i ? "L" : "M"}${fit(q).map((v) => v.toFixed(1)).join(" ")}`).join(" ") + " Z";
  const c = fit([(x0 + x1) / 2, (y0 + y1) / 2]);
  return (
    <svg aria-hidden="true" viewBox={`0 0 ${B} ${B}`} className="pointer-events-none absolute left-[58%] top-1/2 h-[62%] -translate-x-1/2 -translate-y-1/2">
      <path d={d} fill={color} fillOpacity="0.08" stroke={color} strokeOpacity="0.55" strokeWidth="1.6" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      {/* (A map pin, its point on the middle, with a hole in its head.) */}
      <path
        transform={`translate(${c[0]} ${c[1] - 10.5}) scale(0.75)`}
        d="M0 14C-7 5-10 0-10-5a10 10 0 0 1 20 0c0 5-3 10-10 19z M0-9a4 4 0 1 0 0.01 0z"
        fill={color}
        fillOpacity="0.85"
        fillRule="evenodd"
      />
    </svg>
  );
}
