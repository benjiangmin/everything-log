"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Avatar from "./Avatar";
import { searchPeople, setException, type Exception, type Person, type Share } from "@/app/mbm/social/actions";
import { EXCEPTION_PARTS, PART_LABEL, generalSees, type ExceptionPart } from "@/mbm/exceptions";

// What others see → Exceptions: people who see more or less than your settings give them (your
// dad sees your map and day bar, not your pinned days). Each one opens their own page to set
// theirs; adding someone takes you there.

// In words: what's different for them.
export function exceptionSummary(e: Exception["exceptions"]): string {
  const shown = EXCEPTION_PARTS.filter((k) => e[k] === "show").map((k) => PART_LABEL[k].short);
  const hidden = EXCEPTION_PARTS.filter((k) => e[k] === "hide").map((k) => PART_LABEL[k].short);
  const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : xs[0]);
  if (!shown.length && !hidden.length) return "Nothing different yet.";
  return [shown.length ? `Sees ${list(shown)}` : "", hidden.length ? `${shown.length ? "but not" : "Doesn't see"} ${list(hidden)}` : ""].filter(Boolean).join(" ") + ".";
}

export default function ShareExceptions({ people }: { people: Exception[] | null }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Person[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) return;
    let live = true;
    const wait = window.setTimeout(() => searchPeople(t).then((r) => live && setFound(r)), 200);
    return () => {
      live = false;
      window.clearTimeout(wait);
    };
  }, [q]);
  if (people === null) return <p className="text-sm text-muted">Run supabase/minute-by-minute/149_share_exceptions.sql in Supabase to set these.</p>;
  const have = new Set(people.map((p) => p.id));
  const add = (p: Person) =>
    start(async () => {
      const res = await setException(p.id, {});
      if (!res.ok) return setMessage(res.message);
      setMessage(null);
      router.push(`/account/sharing/${encodeURIComponent(p.username ?? p.id)}`);
    });
  const shown = q.trim().length >= 2 ? found : [];
  return (
    <div className="grid gap-4">
      {people.length > 0 ? (
        <ul className="divide-y divide-line overflow-hidden rounded-[16px] bg-paper ring-1 ring-line">
          {people.map((p) => (
            <li key={p.id}>
              <Link href={`/account/sharing/${encodeURIComponent(p.username ?? p.id)}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-surface/60">
                <Avatar src={p.avatar} name={p.name ?? p.username} size={40} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">
                    {p.name ?? p.username} {p.username && <span className="font-normal text-muted">@{p.username}</span>}
                  </span>
                  <span className="block truncate text-sm text-muted">{exceptionSummary(p.exceptions)}</span>
                </span>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-muted">
                  <path d="M9 5l7 7-7 7" />
                </svg>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-[16px] bg-surface/60 px-4 py-4 text-sm text-muted">No one yet. Everyone sees what your settings above give them.</p>
      )}
      {/* Adding someone: find them by name or username. */}
      <div className="relative rounded-[16px] bg-surface/70 p-3">
        <label className="flex items-center gap-3">
          <span className="pl-1 text-sm font-semibold text-muted">Add a person</span>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Find someone by name or username"
            className="min-w-0 flex-1 rounded-full border border-line bg-paper px-4 py-2.5 text-sm focus:border-ink"
            style={{ outline: "none" }}
          />
        </label>
        {shown.length > 0 && (
          <ul className="mt-2 divide-y divide-line overflow-hidden rounded-[14px] bg-paper ring-1 ring-line">
            {shown.slice(0, 6).map((p) => (
              <li key={p.id}>
                <button type="button" disabled={pending || have.has(p.id)} onClick={() => add(p)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-surface/60 disabled:opacity-50">
                  <Avatar src={p.avatar} name={p.name ?? p.username} size={32} />
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                    {p.name ?? p.username} {p.username && <span className="font-normal text-muted">@{p.username}</span>}
                  </span>
                  <span className="text-xs font-semibold text-muted">{have.has(p.id) ? "Added" : "Add"}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {q.trim().length >= 2 && !shown.length && <p className="mt-2 px-1 text-sm text-muted">No one by that name.</p>}
      </div>
      {message && <p className="text-sm text-danger">{message}</p>}
    </div>
  );
}

// One person's page: each part, as your settings give it to them, or shown, or hidden.
export function ExceptionEditor({ person, share }: { person: Exception; share: Partial<Share> }) {
  const router = useRouter();
  const [value, setValue] = useState(person.exceptions);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const save = (next: Exception["exceptions"] | null) =>
    start(async () => {
      const res = await setException(person.id, next);
      if (!res.ok) return setMessage(res.message);
      setMessage(null);
      if (next === null) router.push("/account/sharing");
      else router.refresh();
    });
  const pick = (k: ExceptionPart, v: "set" | "show" | "hide") => {
    const next = { ...value };
    if (v === "set") delete next[k];
    else next[k] = v;
    setValue(next);
    save(next);
  };
  const who = person.name ?? person.username ?? "They";
  return (
    <div className="grid gap-5">
      <section className="rounded-card border border-line bg-paper p-6 sm:p-7">
        <div className="flex items-center gap-4">
          <Avatar src={person.avatar} name={who} size={56} />
          <div className="min-w-0">
            <h2 className="truncate font-display text-xl font-semibold text-[#8a5a3c]">{who}</h2>
            <p className="text-sm text-muted">
              {person.username && <>@{person.username}, </>}
              {person.follows_me && person.following ? "a mutual" : person.follows_me ? "follows you" : person.following ? "you follow them" : "not following you"}
              {person.close ? ", on your close friends" : ""}
            </p>
          </div>
        </div>
        <div className="mt-6 grid gap-5">
          {EXCEPTION_PARTS.map((k) => {
            const now = value[k] ?? "set";
            const general = generalSees(share[k], k, person);
            return (
              <div key={k} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line pt-5 first:border-0 first:pt-0">
                <div className="min-w-0">
                  <p className="font-semibold">{PART_LABEL[k].label}</p>
                  <p className="text-sm text-muted">{PART_LABEL[k].note}</p>
                </div>
                <div role="radiogroup" aria-label={PART_LABEL[k].label} className="inline-flex rounded-control bg-surface p-1 text-sm">
                  {(
                    [
                      ["set", `As set (${general ? "sees it" : "doesn't"})`],
                      ["show", "Show"],
                      ["hide", "Hide"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={now === id}
                      disabled={pending}
                      onClick={() => now !== id && pick(k, id)}
                      className={`rounded-[9px] px-3.5 py-2 font-semibold transition-colors ${now === id ? "bg-paper text-ink shadow-sm" : "text-muted hover:text-ink"}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={pending} onClick={() => save(null)} className="rounded-full px-4 py-2 text-sm font-semibold text-danger ring-1 ring-line hover:bg-surface">
          Take {who} off exceptions
        </button>
        <p className="text-sm text-muted">They&apos;ll see what your settings give everyone like them. Blocking someone still hides everything.</p>
      </div>
      {message && <p className="text-sm text-danger">{message}</p>}
    </div>
  );
}
