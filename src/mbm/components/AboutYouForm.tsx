"use client";

import { DatePicker } from "./DateTime";
import Select from "./Select";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { saveProfile } from "@/app/mbm/actions";
import { BMI_BANDS, bmiOf, EDUCATION, EXERCISE, RACES, SMOKING, STATES, type Profile } from "@/mbm/life";

const field = "w-full rounded-control border border-line bg-paper px-3 py-2.5 text-ink focus:border-ink";

// Name, birthday, sex, group and state: what U.S. life tables are broken down by. All optional
// (each one you leave out uses everyone's average instead).
// (split: Settings → About you's own layout, two boxes, one over the other, one row each: you,
// and how you live. Elsewhere (the Future page's "Edit your details"), the plain grid.)
type Sleep = { perDay: number; days: number } | null; // (seconds a day, over that many tracked days)
export default function AboutYouForm({ profile, onDone, split = false, sleep = null }: { profile: Profile | null; onDone?: () => void; split?: boolean; sleep?: Sleep }) {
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
  if (split) return <Split profile={profile} pending={pending} message={message} save={save} sleep={sleep} />;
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

// What each one does to how long people live, in plain words: the numbers the Future page goes
// by (life.ts, with its sources). Sex, group and state straight from the tables there.
const lo = Object.entries(STATES).reduce((a, b) => (b[1] < a[1] ? b : a));
const hi = Object.entries(STATES).reduce((a, b) => (b[1] > a[1] ? b : a));
const INFO = {
  sex: "In the U.S., women live about 5 years longer than men: 81.4 years at birth, against 76.5. (CDC life tables, 2024.)",
  race: "Life expectancy at birth runs from 71.1 years for American Indian and Alaska Native people to 85.8 for Asian Americans; 79.0 for everyone. (CDC life tables, 2024.)",
  state: `Where you live matters too: from ${lo[1].toFixed(1)} years in ${lo[0]} to ${hi[1].toFixed(1)} in ${hi[0]}, against 77.5 for the U.S. (CDC state life tables, 2022.)`,
  education: "People with a bachelor's live about 11 years longer than those who didn't finish high school: 84.2 years against 73.5, counted from age 25. (IHME, Lancet Public Health, 2025.)",
  smoking: "Smoking now takes more than 10 years off, against never smoking. Quitting before 35 gives back about 10 of them. (Jha et al., NEJM, 2013.)",
  sleep: "Sleeping under 7 hours a night is linked to about a 14% higher risk of death than 7 to 8 hours, and 9 hours or more to about 34% higher. It's shown here, not counted in your years: studies give it as risk, not years. (79 studies, GeroScience, 2025.)",
  weight: "Against a healthy weight (BMI 18.5 to 25): overweight costs about 1 year, obesity 2.4 to 9 years the higher it goes, and underweight about 4.5. (Bhaskaran et al., Lancet Diabetes & Endocrinology, 2018.)",
  exercise: "Even under 75 minutes a week of exercise adds about 1.8 years over none; 450 minutes or more adds about 4.5. (Moore et al., PLOS Medicine, 2012.)",
};

// One thing on one line: its name (with what it does, from the info mark), then the box for it.
function Row({ label, info, children }: { label: string; info?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-4 border-b border-line py-3 first:pt-0 last:border-0 last:pb-0">
      <span className="flex w-40 shrink-0 items-center gap-1.5 text-sm font-semibold">
        {label}
        {info && <Info text={info} />}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

// An "i": pointing at it a moment (or tabbing to it) brings up what it says.
function Info({ text }: { text: string }) {
  return (
    <span tabIndex={0} aria-label={text} className="group/info relative shrink-0 rounded-full text-muted outline-none focus-visible:ring-2 focus-visible:ring-accent">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9.5" />
        <path d="M12 11v5.5M12 7.6v.1" />
      </svg>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 w-64 -translate-x-1/2 rounded-[12px] bg-paper px-3 py-2 text-xs font-normal leading-snug text-ink opacity-0 shadow-lg ring-1 ring-line transition-opacity duration-150 group-hover/info:opacity-100 group-hover/info:delay-[300ms] group-focus-visible/info:opacity-100 motion-reduce:transition-none"
      >
        {text}
      </span>
    </span>
  );
}

// Height (feet, inches) and weight (pounds), on one line, with the BMI they make as you type.
function Body({ profile }: { profile: Profile | null }) {
  const h = profile?.height_in ?? null;
  const [ft, setFt] = useState(h === null ? "" : String(Math.floor(h / 12)));
  const [inch, setInch] = useState(h === null ? "" : String(h % 12));
  const [lb, setLb] = useState(profile?.weight_lb == null ? "" : String(profile.weight_lb));
  const height = ft || inch ? Number(ft || 0) * 12 + Number(inch || 0) : null;
  const bmi = bmiOf({ height_in: height, weight_lb: lb ? Number(lb) : null });
  const band = bmi === null || !Number.isFinite(bmi) ? null : BMI_BANDS.find((b) => bmi < b.upTo);
  const box = (name: string, value: string, set: (v: string) => void, unit: string, w: string, max: number) => (
    <label className="relative">
      <input
        name={name}
        value={value}
        onChange={(e) => set(e.target.value.replace(/\D/g, "").slice(0, 3))}
        inputMode="numeric"
        aria-label={unit}
        className={`${field.replace("w-full ", "")} ${w} pr-8 text-sm`}
        style={{ outline: "none" }}
        maxLength={max}
      />
      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted">{unit === "pounds" ? "lb" : unit === "feet" ? "ft" : "in"}</span>
    </label>
  );
  return (
    <div className="flex flex-wrap items-center gap-2">
      {box("height_ft", ft, setFt, "feet", "w-[4.5rem]", 1)}
      {box("height_inch", inch, setInch, "inches", "w-[4.5rem]", 2)}
      {box("weight_lb", lb, setLb, "pounds", "w-24", 3)}
      {band && bmi !== null && (
        <span className="text-xs text-muted">
          BMI <b className="text-ink">{bmi.toFixed(1)}</b>, {band.label.toLowerCase()}
        </span>
      )}
    </div>
  );
}

// Your sleep, from your tracked Sleep (not asked): how long a night, and which side of 7 to 9
// hours. Information only.
function SleepLine({ sleep }: { sleep: Sleep }) {
  if (!sleep) return <p className="text-sm text-muted">Track a week of Sleep and it shows up here.</p>;
  const h = sleep.perDay / 3600;
  const min = Math.round(sleep.perDay / 60);
  const hm = `${Math.floor(min / 60)}h ${min % 60}m`;
  const [word, tone] = h < 7 ? ["Under 7 hours", "bg-[#f3e1d6] text-[#8a4a2f]"] : h >= 9 ? ["9 hours or more", "bg-[#f3e1d6] text-[#8a4a2f]"] : ["In the 7 to 9 hour range", "bg-[#e2ecdf] text-[#3f6b47]"];
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <span>
        <b className="num">{hm}</b> a night
      </span>
      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone}`}>{word}</span>
      <span className="text-xs text-muted">Your last {sleep.days} tracked days</span>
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

function Split({ profile, pending, message, save, sleep }: { profile: Profile | null; pending: boolean; message: string | null; save: (fd: FormData) => void; sleep: Sleep }) {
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
          <Row label="Sex" info={INFO.sex}>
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
          <Row label="Race or ethnicity" info={INFO.race}>{pick("race", profile?.race, RACES)}</Row>
          <Row label="State" info={INFO.state}>{pick("state", profile?.state, Object.keys(STATES).map((x) => ({ id: x, label: x })))}</Row>
        </Box>
        <Box title="Habits" note="How you live, day to day.">
          <Row label="School" info={INFO.education}>{pick("education", profile?.education, EDUCATION)}</Row>
          <Row label="Smoking" info={INFO.smoking}>{pick("smoking", profile?.smoking, SMOKING)}</Row>
          <Row label="Exercise" info={INFO.exercise}>{pick("exercise", profile?.exercise, EXERCISE)}</Row>
          <Row label="Height & weight" info={INFO.weight}>
            <Body profile={profile} />
          </Row>
          <Row label="Sleep" info={INFO.sleep}>
            <SleepLine sleep={sleep} />
          </Row>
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
