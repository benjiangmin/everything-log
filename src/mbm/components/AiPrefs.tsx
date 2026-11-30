"use client";

import { useState, useTransition } from "react";
import { setAiPrefs } from "@/app/mbm/actions";

type Mode = "off" | "suggest" | "start";
const MODES: { mode: Mode; title: string; note: string }[] = [
  { mode: "off", title: "Off", note: "Suggestions from your history, time of day and calendar, no AI." },
  { mode: "suggest", title: "Suggest", note: "AI works out what you're probably doing wherever you are, and suggests it." },
  { mode: "start", title: "Suggest and start", note: "When it's sure, it starts the job for you (marked ✦) and lets you know, with Undo." },
];

// What the AI may do (094), and whether it may suggest jobs you don't have yet.
export default function AiPrefs({ mode: first, newJobs: firstNew, needsSql, ready }: { mode: Mode; newJobs: boolean; needsSql: boolean; ready: boolean }) {
  const [mode, setMode] = useState<Mode>(first);
  const [newJobs, setNewJobs] = useState(firstNew);
  const [message, setMessage] = useState<string | null>(needsSql ? "Run supabase/minute-by-minute/094_ai_jobs.sql in Supabase first." : null);
  const [pending, run] = useTransition();
  const save = (p: { mode?: Mode; newJobs?: boolean }, undo: () => void) => {
    setMessage(null);
    run(async () => {
      const res = await setAiPrefs(p);
      if (!res.ok) {
        undo();
        setMessage(res.message);
      }
    });
  };
  return (
    <div className="flex flex-col gap-5">
      <div role="radiogroup" aria-label="What AI does" className="grid gap-2 sm:grid-cols-3">
        {MODES.map((m) => {
          const on = mode === m.mode;
          return (
            <button
              key={m.mode}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={pending || needsSql}
              onClick={() => {
                const was = mode;
                setMode(m.mode);
                save({ mode: m.mode }, () => setMode(was));
              }}
              className={`rounded-control px-4 py-3 text-left ring-1 transition-colors disabled:opacity-60 ${on ? "bg-accent text-accent-ink ring-accent" : "ring-line hover:bg-surface"}`}
            >
              <span className="block text-sm font-semibold">{m.title}</span>
              <span className={`mt-0.5 block text-sm ${on ? "opacity-80" : "text-muted"}`}>{m.note}</span>
            </button>
          );
        })}
      </div>
      {mode !== "off" && (
        <div className="flex items-center justify-between gap-4 rounded-control bg-paper px-4 py-3 ring-1 ring-line">
          <span>
            <span className="block text-sm font-semibold">Suggest new jobs</span>
            <span className="block text-sm text-muted">When none of yours fits (&quot;Shopping&quot; at Target). Made only when you use one.</span>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={newJobs}
            aria-label="Suggest new jobs"
            disabled={pending || needsSql}
            onClick={() => {
              const next = !newJobs;
              setNewJobs(next);
              save({ newJobs: next }, () => setNewJobs(!next));
            }}
            className={`relative h-6 w-10 shrink-0 rounded-full transition-colors disabled:opacity-60 ${newJobs ? "bg-accent" : "bg-line"}`}
          >
            <span className={`absolute top-0.5 size-5 rounded-full bg-paper shadow transition-[left] ${newJobs ? "left-[18px]" : "left-0.5"}`} />
          </button>
        </div>
      )}
      {mode !== "off" && !ready && <p className="text-sm text-muted">AI isn&apos;t set up on the website yet, so suggestions work as before for now.</p>}
      {message && <p className="text-sm text-danger">{message}</p>}
    </div>
  );
}
