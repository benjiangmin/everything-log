"use client";

import { TimePicker } from "./DateTime";
import { useEffect, useState } from "react";
import { bestGuesses, nowInfo, startEntry, type Guess } from "@/app/mbm/actions";
import type { NowInfo } from "@/mbm/data";
import { DEFAULT_TZ, clock, dayKeyOf, hhmm, zonedTime } from "@/mbm/time";
import ActivityInput from "./ActivityInput";
import SidePanel from "./SidePanel";
import { inBackground, shownDay } from "./saving";

// What the panel needs, from the day the page already has (today's): shown at once, then the
// server's answer (it also knows when your last entry ended on an earlier day).
function fromPage(): NowInfo | null {
  const day = shownDay(dayKeyOf(new Date(), DEFAULT_TZ));
  if (!day) return null;
  const lastEnd = day.blocks.reduce<string | null>((m, b) => (b.ended_at && (!m || b.ended_at > m) ? b.ended_at : m), null);
  if (!lastEnd) return null; // (nothing ended today: the server knows when the last one did)
  return { tz: day.tz, activities: day.activities, running: day.running, lastEnd, loadedAt: Date.now() };
}

type Since = "last" | "now" | "custom";

// "What are you doing?": type it (or tap one of your usual ones) and it starts.
//   + Start / the sidebar: what's already running keeps going (stop each one from the page).
//   Switch (switching): what's running stops, and the new thing takes over from that moment.
// By default it starts "since last entry": when the last entry ended (switching: now).
export default function NowPanel({ switching = false, initial = "", onClose }: { switching?: boolean; initial?: string; onClose: () => void }) {
  const [info, setInfo] = useState<NowInfo | null>(fromPage);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState(initial);
  const [since, setSince] = useState<Since>("now"); // (Now by default; Since last entry when you forgot)
  const [custom, setCustom] = useState(() => {
    const i = fromPage();
    return i ? hhmm(new Date(i.loadedAt), i.tz) : "";
  });
  const pending = false; // (Start closes the panel at once: nothing to wait on here)
  const [guesses, setGuesses] = useState<Guess[]>([]);

  // What's running and when your last entry ended, then the best guesses for right now (your
  // history, where you are, your calendar: at most two). In that order: the page's calls to the
  // server go one at a time, and the guesses are slow (they check your calendar first), so asked
  // first they held up the rest of the panel.
  useEffect(() => {
    let live = true;
    (async () => {
      const res = await nowInfo();
      if (!live) return;
      if (res.ok) {
        setInfo(res.info);
        setCustom((c) => c || hhmm(new Date(res.info.loadedAt), res.info.tz));
      } else setError(res.message);
      const g = await bestGuesses().catch(() => null);
      if (live && g) setGuesses(g);
    })();
    return () => {
      live = false;
    };
  }, []);

  const tz = info?.tz ?? "America/Chicago";
  const byId = new Map((info?.activities ?? []).map((a) => [a.id, a]));
  const running = info?.running ?? [];
  const names = running.map((b) => (b.activity_id ? byId.get(b.activity_id)?.name : null) ?? "Something");

  // What "since last entry" means right now, shown on the button.
  const lastLabel = (() => {
    if (!info) return "";
    if (switching && running.length) return "now"; // what's running stops now: that's the last entry
    if (!info.lastEnd) return "now";
    const sameDay = dayKeyOf(new Date(info.lastEnd), tz) === dayKeyOf(new Date(info.loadedAt), tz);
    const t = clock(info.lastEnd, tz);
    return sameDay ? t : `${new Date(info.lastEnd).toLocaleDateString("en-US", { timeZone: tz, weekday: "short" })} ${t}`;
  })();

  function go(name: string) {
    if (!name.trim() || !info) return;
    let sinceValue: string = since;
    if (since === "custom") {
      if (!custom) return setError("Pick a time.");
      const [h, m] = custom.split(":").map(Number);
      sinceValue = zonedTime(dayKeyOf(new Date(), tz), h * 60 + m, tz).toISOString();
    }
    setError(null);
    // (Closes now; what's running pulses until it's saved: saving.ts.)
    inBackground({ label: `start ${name.trim()}`, kind: "now" }, () => startEntry({ name, since: sinceValue, stopRunning: switching }));
    onClose();
  }

  return (
    <SidePanel
      title={switching && running.length ? "Switch to…" : "What are you doing?"}
      subtitle={
        info
          ? running.length
            ? switching
              ? `Stops ${names.join(", ")}`
              : `Also running: ${names.join(", ")} (keeps going)`
            : "Nothing running right now"
          : error
            ? ""
            : "Loading…"
      }
      onClose={onClose}
    >
      {info && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            go(text);
          }}
          className={`flex flex-col gap-4 ${pending ? "opacity-70" : ""}`}
        >
          {guesses.length > 0 && !text && (
            <div aria-label="Best guesses" className="flex flex-col gap-2">
              <p className="text-sm font-semibold text-ink">Best guess{guesses.length > 1 ? "es" : ""}</p>
              {guesses.map((g) => (
                <button
                  key={g.activity_id}
                  type="button"
                  disabled={pending}
                  // (Fills it in, so you can still change when it started before starting it.)
                  onClick={() => setText(g.name)}
                  className="flex items-center gap-3 rounded-control bg-surface px-3.5 py-2.5 text-left ring-1 ring-line transition-colors hover:bg-line/60"
                >
                  <span aria-hidden="true" className="size-3 shrink-0 rounded-full" style={{ background: g.color }} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-ink">{g.name}</span>
                    {g.why[0] && <span className="block truncate text-xs text-muted">{g.why.slice(0, 2).join(" · ")}</span>}
                  </span>
                  <span className="shrink-0 text-xs font-semibold text-muted">Pick</span>
                </button>
              ))}
            </div>
          )}
          <ActivityInput activities={info.activities} value={text} onChange={setText} onEnter={go} pickOnly placeholder={guesses.length ? "Or type something else…" : "Cooking, Class, Gaming…"} autoFocus />

          {/* Started when: stacked rows, like the phone */}
          <div>
            <p className="mb-1.5 text-sm font-semibold text-ink">Started</p>
            <div role="radiogroup" aria-label="Started" className="flex flex-col gap-2">
              <WhenRow icon="bolt" title="Now" time={info ? clock(new Date(info.loadedAt), tz) : ""} on={since === "now" || (since === "last" && lastLabel === "now")} onPick={() => setSince("now")} />
              {lastLabel !== "now" && (
                <WhenRow icon="back" title="Since last entry" time={lastLabel} on={since === "last"} onPick={() => setSince("last")} />
              )}
              <WhenRow icon="clock" title="Pick a time" on={since === "custom"} onPick={() => setSince("custom")} open={since === "custom"} />
            </div>
            {since === "custom" && (
              <TimePicker value={custom} onChange={setCustom} label="Started at" defaultOpen className="mt-2 w-full" />
            )}
          </div>

          <button
            type="submit"
            disabled={pending || !text.trim()}
            className="h-11 rounded-control bg-accent font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {pending ? "Starting…" : switching && running.length ? "Switch" : "Start"}
          </button>
        </form>
      )}
      {error && <p className="mt-3 text-sm text-danger">{error}</p>}
    </SidePanel>
  );
}

const ICONS = {
  back: "M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
  bolt: "M13 2 3 14h9l-1 8 10-12h-9l1-8z",
  clock: "M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z",
};

// One "started" choice: icon, name, time on the right; the chosen one is filled, like the phone.
function WhenRow({ icon, title, time, on, open, onPick }: { icon: keyof typeof ICONS; title: string; time?: string; on: boolean; open?: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onPick}
      className={`flex min-h-12 items-center gap-3.5 rounded-[14px] px-4 text-left font-semibold transition-colors active:scale-[0.99] ${
        on ? "bg-accent text-accent-ink" : "bg-surface text-ink ring-1 ring-line hover:bg-line/60"
      }`}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-[18px] shrink-0" fill={icon === "bolt" ? "currentColor" : "none"} stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
        <path d={ICONS[icon]} />
      </svg>
      <span className="flex-1">{title}</span>
      {time ? (
        <span className="num font-normal opacity-80">{time}</span>
      ) : (
        <svg aria-hidden="true" viewBox="0 0 24 24" className={`size-3.5 opacity-60 transition-transform ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round">
          <path d="m6 9 6 6 6-6" />
        </svg>
      )}
    </button>
  );
}
