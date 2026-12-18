"use client";

import { DatePicker } from "./DateTime";
import Select from "./Select";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { saveProfile } from "@/app/mbm/actions";
import { EDUCATION, EXERCISE, RACES, SMOKING, STATES, type Profile } from "@/mbm/life";

const field = "w-full rounded-control border border-line bg-paper px-3 py-2.5 text-ink focus:border-ink";

// Name, birthday, sex, group and state: what U.S. life tables are broken down by. All optional
// (each one you leave out uses everyone's average instead).
// (split: Settings → About you's own layout, two boxes, one over the other, one row each: you,
// and how you live. Elsewhere (the Future page's "Edit your details"), the plain grid.)
export default function AboutYouForm({ profile, onDone, split = false }: { profile: Profile | null; onDone?: () => void; split?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const save = (fd: FormData) =>
    start(async () => {
      const res = await saveProfile(fd);
      if (!res.ok) return setMessage(res.message);
      setMessage(null);
      onDone?.();
      router.refresh();
    });
  if (split) return <Split profile={profile} pending={pending} message={message} save={save} />;
  return (
    <form action={save} className="grid gap-4 sm:grid-cols-2">
      <label className="grid gap-1.5 text-sm font-semibold">
        Name
        <input name="name" defaultValue={profile?.name ?? ""} autoComplete="given-name" placeholder="What should we call you?" className={field} style={{ outline: "none" }} />
      </label>
      <label className="grid gap-1.5 text-sm font-semibold">
        Birthday
        <DatePicker name="birthday" defaultValue={profile?.birthday ?? ""} max={new Date().toISOString().slice(0, 10)} label="Birthday" placeholder="Pick your birthday" />
      </label>
      <fieldset className="grid gap-1.5 text-sm font-semibold">
        <legend className="mb-1.5">Sex</legend>
        <div className="flex gap-2">
          {(["female", "male"] as const).map((s) => (
            <label key={s} className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-control border border-line px-3 py-2.5 font-normal has-[:checked]:border-ink has-[:checked]:bg-surface has-[:checked]:font-semibold">
              <input type="radio" name="sex" value={s} defaultChecked={profile?.sex === s} className="sr-only" />
              {s === "female" ? "Female" : "Male"}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="grid gap-1.5 text-sm font-semibold">
        Race or ethnicity
        <Select name="race" defaultValue={profile?.race ?? ""} options={[{ value: "", label: "Choose…" }, ...RACES.map((r) => ({ value: r.id, label: r.label }))]} />
      </label>
      <label className="grid gap-1.5 text-sm font-semibold sm:col-span-2">
        State you live in
        <Select name="state" defaultValue={profile?.state ?? ""} options={[{ value: "", label: "Choose…" }, ...Object.keys(STATES).map((s) => ({ value: s, label: s }))]} />
      </label>
      {(
        [
          ["education", "School", EDUCATION, profile?.education],
          ["smoking", "Smoking", SMOKING, profile?.smoking],
          ["exercise", "Exercise", EXERCISE, profile?.exercise],
        ] as const
      ).map(([key, label, options, value]) => (
        <label key={key} className={`grid gap-1.5 text-sm font-semibold ${key === "exercise" ? "sm:col-span-2" : ""}`}>
          {label}
          <Select name={key} defaultValue={value ?? ""} options={[{ value: "", label: "Choose…" }, ...options.map((o) => ({ value: o.id, label: o.label }))]} />
        </label>
      ))}
      <p className="text-xs text-muted sm:col-span-2">
        Only used here, to pick the right life table. Anything you leave out uses everyone&apos;s average. Life tables only come by female and male.
      </p>
      <div className="flex items-center gap-3 sm:col-span-2">
        <button type="submit" disabled={pending} className="h-11 rounded-control bg-accent px-5 font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-60">
          {pending ? "Saving…" : "Save"}
        </button>
        {onDone && (
          <button type="button" onClick={onDone} className="h-11 rounded-control px-4 text-sm font-semibold text-muted hover:bg-surface hover:text-ink">
            Cancel
          </button>
        )}
        {message && (
          <p role="alert" className="text-sm text-danger">
            {message}
          </p>
        )}
      </div>
    </form>
  );
}

// One thing on one line: its name, then the box for it.
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-4 border-b border-line py-3 first:pt-0 last:border-0 last:pb-0">
      <span className="w-28 shrink-0 text-sm font-semibold">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function Box({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <section className="rounded-card border border-line bg-paper p-6">
      <h2 className="font-display text-xl font-semibold">{title}</h2>
      <p className="mt-0.5 text-sm text-muted">{note}</p>
      <div className="mt-5">{children}</div>
    </section>
  );
}

function Split({ profile, pending, message, save }: { profile: Profile | null; pending: boolean; message: string | null; save: (fd: FormData) => void }) {
  const pick = (name: string, value: string | null | undefined, options: readonly { id: string; label: string }[]) => (
    <Select name={name} defaultValue={value ?? ""} options={[{ value: "", label: "Choose…" }, ...options.map((o) => ({ value: o.id, label: o.label }))]} />
  );
  return (
    <form action={save} className="grid gap-5">
      <div className="grid gap-5">
        <Box title="Personal" note="Who you are and where you live.">
          <Row label="Name">
            <input name="name" defaultValue={profile?.name ?? ""} autoComplete="given-name" placeholder="What should we call you?" className={field} style={{ outline: "none" }} />
          </Row>
          <Row label="Birthday">
            <DatePicker name="birthday" defaultValue={profile?.birthday ?? ""} max={new Date().toISOString().slice(0, 10)} label="Birthday" placeholder="Pick your birthday" />
          </Row>
          <Row label="Sex">
            <div role="radiogroup" aria-label="Sex" className="flex gap-2">
              {(["female", "male"] as const).map((x) => (
                <label key={x} className="flex flex-1 cursor-pointer items-center justify-center rounded-control border border-line px-3 py-2.5 text-sm has-[:checked]:border-ink has-[:checked]:bg-surface has-[:checked]:font-semibold">
                  <input type="radio" name="sex" value={x} defaultChecked={profile?.sex === x} className="sr-only" />
                  {/* (The symbols, ♀ and ♂, drawn; the word for screen readers.) */}
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    {x === "female" ? (
                      <>
                        <circle cx="12" cy="9" r="5.5" />
                        <path d="M12 14.5V22M8.5 18.5h7" />
                      </>
                    ) : (
                      <>
                        <circle cx="10" cy="14" r="5.5" />
                        <path d="M14 10l6-6M14.5 4H20v5.5" />
                      </>
                    )}
                  </svg>
                  <span className="sr-only">{x === "female" ? "Female" : "Male"}</span>
                </label>
              ))}
            </div>
          </Row>
          <Row label="Race or ethnicity">{pick("race", profile?.race, RACES)}</Row>
          <Row label="State">{pick("state", profile?.state, Object.keys(STATES).map((x) => ({ id: x, label: x })))}</Row>
        </Box>
        <Box title="Habits" note="How you live, day to day.">
          <Row label="School">{pick("education", profile?.education, EDUCATION)}</Row>
          <Row label="Smoking">{pick("smoking", profile?.smoking, SMOKING)}</Row>
          <Row label="Exercise">{pick("exercise", profile?.exercise, EXERCISE)}</Row>
        </Box>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="submit" disabled={pending} className="h-11 rounded-control bg-accent px-5 font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-60">
          {pending ? "Saving…" : "Save"}
        </button>
        {message ? (
          <p role="alert" className="text-sm text-danger">
            {message}
          </p>
        ) : (
          <p className="text-xs text-muted">Anything you leave out uses everyone&apos;s average. Life tables only come by female and male.</p>
        )}
      </div>
    </form>
  );
}
