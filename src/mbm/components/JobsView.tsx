"use client";

import Select from "./Select";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import Floating from "./Floating";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { deleteCategory, deleteJob, jobEntryCount, mergeJobs, placeIdFor, resetColor, saveCategory, saveJob, setJobCategory, type JobPrefs } from "@/app/mbm/actions";
import PageMark from "./PageMark";
import { setPrivate } from "@/app/mbm/social/actions";
import Menu from "./IconMenu";
import PlaceSearch from "./PlaceSearch";
import { PALETTE, themeById, type Theme } from "@/mbm/colors";
import { eventJobId, overlap } from "@/mbm/eventJob";
import SettingsGroup, { groupIcon } from "./SettingsGroup";
import ShrinkHeader from "./ShrinkHeader";

// Jobs and categories. Each job's settings are written as what will actually happen ("Work starts
// by itself when you arrive at Russell Labs…"), with an "In short" line that updates as you change
// them. A category (School) gives its jobs its color, and settings they follow unless changed.

export type Job = JobPrefs & { id: string; name: string; color: string; own_color?: string | null; category_id?: string | null; last_used_at?: string | null; private?: boolean; calendar_names?: string[]; calendar_ignore?: string[]; color_by_hand?: boolean };
// A name on your calendar (last 60 days and next 30): how many times.
export type CalEvent = { title: string; n: number };
export type Category = JobPrefs & { id: string; name: string; color: string; private?: boolean; color_by_hand?: boolean };

// (The colors to pick from: your theme's, or the usual ones.)
const Swatches = createContext<{ colors: string[]; theme: boolean }>({ colors: PALETTE, theme: false });
type Place = { id: string; name: string };
type Mode = "always" | "calendar" | "never";

const blank: JobPrefs = { stop_on_commute: null, places: null, start_mode: null, weekly_goal_min: null, hide_from_stats: null };
const RECENT = 5;
const STALE_DAYS = 50; // (not used in this long: listed apart, below)

// Which page: the list, Categories, or one job (deleting: opened at "Delete?").
export type JobsViewKind = "list" | "categories" | { job: string; deleting?: boolean } | { category: string }; // (category "new": adding one)
type Props = { view?: JobsViewKind; jobs: Job[]; categories: Category[]; places: Place[]; needsSql?: boolean; now?: number; events?: CalEvent[]; theme?: string | null; own?: Theme[] };

export default function JobsView(props: Props) {
  const t = themeById(props.theme, props.own);
  return (
    <Swatches.Provider value={{ colors: t?.colors ?? PALETTE, theme: !!t }}>
      {props.view === "categories" ? (
        <CategoriesPage {...props} />
      ) : typeof props.view === "object" && "category" in props.view ? (
        <CategoryPage {...props} category={props.view.category} />
      ) : typeof props.view === "object" ? (
        <JobPage {...props} job={props.view.job} deleting={!!props.view.deleting} />
      ) : (
        <JobsPage {...props} />
      )}
    </Swatches.Provider>
  );
}

const Back = ({ href, label }: { href: string; label: string }) => (
  <p className="text-sm font-semibold text-muted">
    <Link href={href} className="inline-flex items-center gap-1 hover:text-ink">
      <svg viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M12.5 4.5 7 10l5.5 5.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {label}
    </Link>
  </p>
);

// A job's or category's page top: its color and name, which stick at the top as you scroll down
// (shrinking into a bar, like Stats'). The link back folds away.
function StickyHead({ back, color, name }: { back: { href: string; label: string }; color?: string; name: string }) {
  // (No big drawing behind it here: the settings cover it.)
  return (
    <>
      <ShrinkHeader
        top={<Back {...back} />}
        controls={null}
        title={
          <h1 className="flex min-w-0 items-center gap-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
            {color && <span className="size-4 shrink-0 rounded-full" style={{ background: color }} aria-hidden="true" />}
            <span className="truncate">{name}</span>
          </h1>
        }
      />
    </>
  );
}

// A page's top: where it sits (a link back), its title, what it's for.
function Head({ back, title, note, children }: { back: { href: string; label: string }; title: ReactNode; note?: string; children?: ReactNode }) {
  return (
    <>
      <PageMark kind="jobs" />
      <Back {...back} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
        {children}
      </div>
      {note && <p className="mt-2 max-w-2xl text-muted">{note}</p>}
    </>
  );
}

// Settings → Jobs → one job: its settings, on a page of their own.
function JobPage({ jobs, categories, places, events = [], job: id, deleting }: Props & { job: string; deleting: boolean }) {
  const router = useRouter();
  const job = jobs.find((j) => j.id === id);
  return (
    <div className="relative isolate">
      <StickyHead back={{ href: "/account/jobs", label: "Jobs" }} color={job?.color} name={job?.name ?? "Not found"} />
      {job ? (
        <div className="mt-4">
          <JobSettings key={`${job.id}-${deleting}-${job.name}`} job={job} jobs={jobs} categories={categories} places={places} events={events} startDeleting={deleting} onDone={() => router.push("/account/jobs")} />
        </div>
      ) : (
        <p className="mt-4 text-muted">That job isn&apos;t here anymore.</p>
      )}
    </div>
  );
}

// Settings → Jobs → Categories: each opens its own page, and so does a new one.
function CategoriesPage({ jobs, categories, needsSql = false }: Props) {
  return (
    <div className="relative isolate">
      <Head back={{ href: "/account/jobs", label: "Jobs" }} title="Categories" note="A category gives its jobs one color, and settings they follow unless you change them.">
        {!needsSql && (
          <Link href="/account/jobs/categories/new" className="flex items-center gap-1.5 rounded-control bg-accent px-4 py-2.5 text-sm font-semibold text-accent-ink">
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
            New category
          </Link>
        )}
      </Head>
      <ul className="mt-6 divide-y divide-line overflow-hidden rounded-card border border-line bg-paper">
        {categories.map((c) => {
          const its = jobs.filter((j) => j.category_id === c.id);
          return (
            <li key={c.id}>
              <Link href={`/account/jobs/categories/${c.id}`} className="group flex items-center gap-4 px-5 py-4 transition-colors hover:bg-surface/60">
                <span className="h-10 w-1.5 shrink-0 rounded-full" style={{ background: c.color }} aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block font-display text-lg font-semibold">{c.name}</span>
                  <span className="block truncate text-sm text-muted">{its.length ? its.map((j) => j.name).join(", ") : "No jobs in it yet. Pick it in a job's settings."}</span>
                </span>
                {c.weekly_goal_min && <span className="shrink-0 text-sm text-muted">{hours(c.weekly_goal_min)}/{c.goal_per ?? "week"}</span>}
                <svg viewBox="0 0 20 20" className="size-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path d="M7.5 4.5 13 10l-5.5 5.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </Link>
            </li>
          );
        })}
        {categories.length === 0 && <li className="px-5 py-4 text-sm text-muted">None yet. A category like School can hold CS577, CS577 DIS and ENTOM201.</li>}
      </ul>
    </div>
  );
}

// Settings → Jobs → Categories → one (or a new one): its settings, grouped like a job's.
function CategoryPage({ jobs, categories, places, category: id }: Props & { category: string }) {
  const router = useRouter();
  const category = id === "new" ? undefined : categories.find((c) => c.id === id);
  const back = { href: "/account/jobs/categories", label: "Categories" };
  if (id !== "new" && !category)
    return (
      <div className="relative isolate">
        <StickyHead back={back} name="Not found" />
        <p className="mt-4 text-muted">That category isn&apos;t here anymore.</p>
      </div>
    );
  return (
    <div className="relative isolate">
      <StickyHead back={back} color={category?.color} name={category?.name ?? "New category"} />
      <div className="mt-4">
        <CategoryForm category={category} jobs={jobs.filter((j) => category && j.category_id === category.id)} allJobs={jobs} places={places} onDone={() => router.push("/account/jobs/categories")} />
      </div>
    </div>
  );
}

// Settings → Jobs: your jobs on the left (search, sort, filter; each opens its own page), your
// color theme and categories on the right.
function JobsPage({ jobs, categories, places, needsSql = false, now = 0, theme, own = [] }: Props) {
  const router = useRouter();
  const [q, setQ] = useState("");
  // Sort and filter, like Places. Untouched (most recent, all jobs), it's your 5 most recent.
  const [sort, setSort] = useState<"recent" | "az" | "za" | "oldest">("recent");
  const [show, setShow] = useState("all"); // all | cat:<id> | none | stale | auto
  const catOf = (j: Job) => categories.find((c) => c.id === j.category_id) ?? null;
  // (Old links, /account/jobs#job-<id>: that job's own page now.)
  useEffect(() => {
    const m = window.location.hash.match(/^#job-(.+)$/);
    if (m) router.replace(`/account/jobs/${m[1]}`);
  }, [router]);

  const query = q.trim().toLowerCase();
  const stale = (j: Job) => !!now && (!j.last_used_at || +new Date(j.last_used_at) < now - STALE_DAYS * 864e5);
  const browsing = !query && sort === "recent" && show === "all"; // (the usual view)
  const kept = (j: Job) =>
    show === "all" ||
    (show === "none" && !j.category_id) ||
    (show === "stale" && stale(j)) ||
    (show === "auto" && ["always", "calendar"].includes((j.start_mode ?? catOf(j)?.start_mode) ?? "")) || // (its own setting, or its category's)
    show === `cat:${j.category_id}`;
  const usedAt = (j: Job) => (j.last_used_at ? +new Date(j.last_used_at) : 0);
  const byName = (a: Job, b: Job) => a.name.localeCompare(b.name);
  const sorted = (list: Job[]) =>
    [...list].sort((a, b) =>
      sort === "az" ? byName(a, b) : sort === "za" ? byName(b, a) : sort === "oldest" ? usedAt(a) - usedAt(b) || byName(a, b) : usedAt(b) - usedAt(a) || byName(a, b),
    );
  const matches = (j: Job) => !query || j.name.toLowerCase().includes(query) || !!catOf(j)?.name.toLowerCase().includes(query);
  const found = browsing ? jobs.filter((j) => !stale(j)).slice(0, RECENT) : sorted(jobs.filter((j) => matches(j) && kept(j)));
  const old = browsing ? jobs.filter(stale) : [];
  const showName = show === "none" ? "No category" : show === "stale" ? `Not used in ${STALE_DAYS}+ days` : show === "auto" ? "Start by themselves" : categories.find((c) => `cat:${c.id}` === show)?.name;
  const shown = found;
  const list = (items: Job[], empty?: string) => (
    <ul className="mt-2 divide-y divide-line overflow-hidden rounded-card border border-line bg-paper">
      {items.map((j) => (
        <li key={j.id} id={`job-${j.id}`} className="group relative scroll-mt-24">
          <Link
            href={needsSql ? "#" : `/account/jobs/${j.id}`}
            aria-disabled={needsSql}
            className="flex w-full items-center gap-3 rounded-[inherit] px-5 py-3.5 pr-24 text-left outline-none hover:bg-surface/60 focus-visible:bg-surface/60"
          >
            <span className="size-3.5 shrink-0 rounded-full" style={{ background: j.color }} aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate font-semibold">{j.name}</span>
            <span className="hidden max-w-[50%] truncate text-sm text-muted sm:block">{short(j, catOf(j), places)}</span>
            {catOf(j) && <span className="shrink-0 rounded-full bg-surface px-2.5 py-0.5 text-xs font-semibold">{catOf(j)!.name}</span>}
          </Link>
          {/* Edit and delete, on the right when you point at it. */}
          {!needsSql && (
            <span className="absolute right-3 top-[1.6rem] flex -translate-y-1/2 gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
              <IconButton label={`Edit ${j.name}`} onClick={() => router.push(`/account/jobs/${j.id}`)}>
                <path d="M4 20h4L19 9l-4-4L4 16v4z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
              </IconButton>
              <IconButton
                label={`Delete ${j.name}`}
                danger
                onClick={() => router.push(`/account/jobs/${j.id}?delete=1`)}
              >
                <path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </IconButton>
            </span>
          )}
        </li>
      ))}
      {items.length === 0 && empty && <li className="px-5 py-4 text-sm text-muted">{empty}</li>}
    </ul>
  );

  const t = themeById(theme, own);
  return (
    <div className="relative isolate">
      <Head
        back={{ href: "/account", label: "Settings" }}
        title="Jobs"
        note="Choose where each job happens, and whether it starts and stops by itself. Put jobs in a category to give them one color and the same settings."
      />
      {needsSql && (
        <p role="alert" className="mt-4 rounded-control bg-surface px-4 py-3 text-sm text-danger">
          Run 043_jobs_and_categories.sql, then 044_clearer_jobs.sql, in Supabase to use this page.
        </p>
      )}
      <div className="mt-8 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        {/* Jobs: a search, with your 5 most recent before you type (or sort or filter them all). */}
        <section className="min-w-0">
          <div className="relative">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted">
              <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2.2" />
              <path d="M20 20l-3.5-3.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setQ("")}
              placeholder={`Search your ${jobs.length} jobs…`}
              aria-label="Search your jobs"
              className="w-full rounded-full border border-line bg-paper py-3 pl-11 pr-11 outline-none focus:border-ink [&::-webkit-search-cancel-button]:hidden"
            />
            {q && <ClearSearch onClear={() => setQ("")} />}
          </div>
          <div className="mt-4 flex items-center justify-between gap-3">
            <p className="text-sm font-semibold text-muted">{browsing ? "Used most recently" : query ? `${found.length} found` : `${found.length} ${found.length === 1 ? "job" : "jobs"}`}</p>
            <div className="flex items-center gap-1.5">
              {show !== "all" && (
                <button
                  type="button"
                  onClick={() => setShow("all")}
                  aria-label={`Stop showing only ${showName}`}
                  className="flex items-center gap-1.5 rounded-full bg-ink py-1 pl-3 pr-2 text-sm font-semibold text-paper"
                >
                  {showName}
                  <span aria-hidden="true" className="text-paper/70">
                    ×
                  </span>
                </button>
              )}
              <Menu
                label="Sort"
                icon={<path d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />}
                value={sort}
                onPick={(v) => setSort(v as typeof sort)}
                options={[
                  ["recent", "Used most recently"],
                  ["oldest", "Used longest ago"],
                  ["az", "A to Z"],
                  ["za", "Z to A"],
                ]}
              />
              <Menu
                label="Filter"
                active={show !== "all"}
                icon={<path d="M4 5h16l-6 7.5V19l-4 1.5v-8L4 5z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />}
                value={show}
                onPick={setShow}
                options={[
                  ["all", "All jobs"],
                  ...categories.map((c) => [`cat:${c.id}`, c.name] as const),
                  ["none", "No category"],
                  ["auto", "Start by themselves"],
                  ["stale", `Not used in ${STALE_DAYS}+ days`],
                ]}
              />
            </div>
          </div>
          {list(shown, query ? `No job called “${q.trim()}”.` : browsing ? "No jobs yet. They appear here once you track something." : "No jobs here.")}
          {old.length > 0 && (
            <>
              <p className="mt-6 text-sm font-semibold text-muted">
                Not used in {STALE_DAYS}+ days · {old.length}
              </p>
              {list(old)}
            </>
          )}
        </section>

        {/* Look & groups: your color theme and categories, each its own page. */}
        {!needsSql && (
          <aside className="overflow-hidden rounded-card border border-line bg-paper lg:sticky lg:top-24 max-lg:order-first">
            <div className="bg-accent px-5 py-4 text-accent-ink">
              <h2 className="font-display text-lg font-semibold">Look &amp; groups</h2>
              <p className="text-sm text-accent-ink/75">How your jobs look, and what they&apos;re grouped in.</p>
            </div>
            <ul className="divide-y divide-line">
              {theme !== undefined && (
                <li>
                  <GroupLink href="/account/jobs/colors" title="Color theme" note={t?.name ?? "None yet"}>
                    <span className="flex h-3 w-20 shrink-0 overflow-hidden rounded-full" aria-hidden="true">
                      {(t?.colors ?? PALETTE).slice(0, 8).map((c) => (
                        <span key={c} className="flex-1" style={{ background: c }} />
                      ))}
                    </span>
                  </GroupLink>
                </li>
              )}
              <li>
                <GroupLink href="/account/jobs/categories" title="Categories" note={categories.length ? `${categories.length} ${categories.length === 1 ? "category" : "categories"}` : "None yet"}>
                  <span className="flex shrink-0 -space-x-1" aria-hidden="true">
                    {categories.slice(0, 5).map((c) => (
                      <span key={c.id} className="size-3.5 rounded-full ring-2 ring-paper" style={{ background: c.color }} />
                    ))}
                  </span>
                </GroupLink>
              </li>
            </ul>
          </aside>
        )}
      </div>
    </div>
  );
}

// A row in Look & groups: what it is, a line about it, a little picture, and an arrow.
function GroupLink({ href, title, note, children }: { href: string; title: string; note: string; children: ReactNode }) {
  return (
    <Link href={href} className="group flex items-center gap-3 px-5 py-4 transition-colors hover:bg-surface/60">
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{title}</span>
        <span className="block truncate text-sm text-muted">{note}</span>
      </span>
      {children}
      <svg viewBox="0 0 20 20" className="size-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M7.5 4.5 13 10l-5.5 5.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </Link>
  );
}

// ---------- What the settings add up to, in plain words ----------

type Effective = { stop: boolean; places: string[]; mode: Mode; hidden: boolean; goal: number | null; per: "day" | "week"; eventEnd: boolean };
const effective = (p: JobPrefs, parent: JobPrefs | null): Effective => ({
  stop: p.stop_on_commute ?? parent?.stop_on_commute ?? true,
  places: p.places ?? parent?.places ?? [],
  mode: (p.start_mode ?? parent?.start_mode ?? "never") as Mode,
  hidden: p.hide_from_stats ?? parent?.hide_from_stats ?? false,
  goal: p.weekly_goal_min,
  per: p.goal_per ?? "week",
  eventEnd: p.stop_at_event_end ?? parent?.stop_at_event_end ?? false,
});
const list = (names: string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`);
const hours = (min: number) => (min < 60 ? `${min}m` : min % 60 === 0 ? `${min / 60}h` : `${(min / 60).toFixed(1)}h`);

function sentences(name: string, e: Effective, places: Place[], groupOf = false): string[] {
  const it = groupOf ? "they" : name;
  const at = list(e.places.map((id) => places.find((p) => p.id === id)?.name ?? "a place"));
  const out: string[] = [];
  if (e.places.length) {
    if (e.mode === "always") out.push(`${groupOf ? "Each" : name} starts by itself when you arrive at ${at}.`);
    else if (e.mode === "calendar") out.push(`${groupOf ? "Each" : name} starts by itself when you arrive at ${at}, but only if it's on your calendar then.`);
    else out.push(`${groupOf ? "Each" : name} happens at ${at}. You start it yourself.`);
    out.push(
      e.stop
        ? `Going between ${e.places.length > 1 ? "these places" : "there and back"} keeps ${groupOf ? "it" : "it"} going (the trip shows under it). Arriving anywhere else stops it, from when you left.`
        : `It keeps going when you leave, until you stop it.`,
    );
  } else {
    out.push(
      e.stop
        ? `${groupOf ? "Each" : name} stops by itself when you leave the place where you started it.`
        : `${groupOf ? "Each" : name} keeps going when you leave, until you stop it.`,
    );
  }
  if (e.eventEnd) out.push(`${groupOf ? "Each" : "It"} stops when its calendar event ends.`);
  if (e.goal) out.push(`Goal: ${hours(e.goal)} a ${e.per}${groupOf ? ", all together" : ""}.`);
  if (e.hidden) out.push(`Left out of Stats (${it === name ? "it still shows" : "they still show"} on the Day bar).`);
  return out;
}

function short(j: Job, c: Category | null, places: Place[]) {
  const e = effective(j, c);
  const at = e.places.map((id) => places.find((p) => p.id === id)?.name ?? "a place").join(", ");
  const bits = [];
  if (at) bits.push(at);
  if (at && e.mode === "always") bits.push("starts itself");
  if (at && e.mode === "calendar") bits.push("starts if planned");
  if (e.eventEnd) bits.push("stops at event end");
  if (!e.stop) bits.push("doesn't stop when you leave");
  if (e.goal) bits.push(`${hours(e.goal)}/${e.per}`);
  if (e.hidden) bits.push("not in Stats");
  return bits.join(" · ");
}

// ---------- A job ----------

const TagIcon = groupIcon(<><path d="M3 12V4h8l10 10-8 8z" /><circle cx="7.5" cy="8.5" r="1.5" /></>);
const WhereIcon = groupIcon(<><path d="M12 21s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12z" /><circle cx="12" cy="9" r="2.5" /></>);
const GoalIcon = groupIcon(<><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4.5" /><circle cx="12" cy="12" r="0.8" /></>);
const LockIcon = groupIcon(<><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>);

// Leaving with changes not saved (a link anywhere on the page, or closing the tab): "Save your
// changes?" Save, Discard, or Keep editing. The Cancel button itself just goes. (The browser's
// own back button isn't caught: only closing or reloading the tab gets the browser's question.)
function useLeaveGuard(dirty: boolean, save: () => Promise<boolean>, what: string): ReactNode {
  const router = useRouter();
  const [to, setTo] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  useEffect(() => {
    const unload = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) e.preventDefault();
    };
    const click = (e: MouseEvent) => {
      if (!dirtyRef.current || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || (url.pathname === window.location.pathname && url.search === window.location.search)) return;
      e.preventDefault();
      e.stopPropagation();
      setTo(url.pathname + url.search + url.hash);
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", click, true);
    };
  }, []);
  if (!to) return null;
  const go = () => {
    dirtyRef.current = false;
    router.push(to);
  };
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="leave-title" className="fixed inset-0 z-[60] grid place-items-center bg-ink/30 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-sm rounded-card bg-paper p-6 shadow-xl ring-1 ring-line">
        <h2 id="leave-title" className="font-display text-xl font-semibold">
          Save your changes{what ? ` to ${what}` : ""}?
        </h2>
        <p className="mt-1 text-sm text-muted">You changed things here and haven&apos;t saved them.</p>
        <div className="mt-5 flex flex-wrap gap-2">
          <button
            type="button"
            autoFocus
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              const ok = await save();
              setSaving(false);
              if (ok) go();
              else setTo(null);
            }}
            className="h-11 rounded-control bg-accent px-5 font-semibold text-accent-ink disabled:opacity-60"
          >
            {saving ? "Saving…" : "Save"}
          </button>
          <button type="button" disabled={saving} onClick={go} className="h-11 rounded-control px-4 text-sm font-semibold text-danger hover:bg-danger/10">
            Discard
          </button>
          <button type="button" disabled={saving} onClick={() => setTo(null)} className="ml-auto h-11 rounded-control px-4 text-sm font-semibold text-muted hover:bg-surface">
            Keep editing
          </button>
        </div>
      </div>
    </div>
  );
}

// Merging another job into this one (LG and Large group): a link, then room opens under it to find
// the other job, see what moves, pick the name, and merge. This job's settings stay.
function MergeJob({ job, jobs }: { job: Job; jobs: Job[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [other, setOther] = useState<Job | null>(null);
  const [counts, setCounts] = useState<[number, number] | null>(null);
  const [nameChoice, setNameChoice] = useState<"mine" | "theirs" | "new">("mine");
  const [newName, setNewName] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const query = q.trim().toLowerCase();
  const found = query ? jobs.filter((j) => j.id !== job.id && j.name.toLowerCase().includes(query)).slice(0, 6) : [];
  const pick = (j: Job) => {
    setOther(j);
    setNameChoice("mine");
    setNewName("");
    setCounts(null);
    Promise.all([jobEntryCount(job.id), jobEntryCount(j.id)]).then(setCounts);
  };
  const name = nameChoice === "mine" ? job.name : nameChoice === "theirs" ? (other?.name ?? "") : newName.trim();
  const merge = () =>
    start(async () => {
      if (!other) return;
      const res = await mergeJobs(job.id, other.id, name);
      if (!res.ok) return setMessage(res.message);
      setMessage(null);
      setOpen(false);
      setOther(null);
      setQ("");
      router.refresh();
    });
  const n = (k: number) => `${k} ${k === 1 ? "entry" : "entries"}`;
  return (
    <div className="mt-6 border-t border-line pt-5">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex items-center gap-2 text-sm font-semibold text-muted hover:text-ink"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 3v6a6 6 0 0 0 6 6h0a6 6 0 0 1 6 6v0M18 3v6a6 6 0 0 1-3 5.2" />
          <path d="M3 6l3-3 3 3M15 6l3-3 3 3" />
        </svg>
        Merge with another job
        <svg viewBox="0 0 20 20" className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M5 8l5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {/* (Room that opens under it, not a dropdown: there's more in it than a list.) */}
      {open && (
        <div className="mt-3 grid gap-4 rounded-[16px] bg-surface/60 p-4">
          {!other ? (
            <>
              <input
                autoFocus
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Type a job's name"
                aria-label="The job to merge with"
                className="w-full rounded-control border border-line bg-paper px-3 py-2.5"
              />
              {found.length > 0 && (
                <ul className="divide-y divide-line overflow-hidden rounded-[12px] bg-paper ring-1 ring-line">
                  {found.map((j) => (
                    <li key={j.id}>
                      <button type="button" onClick={() => pick(j)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-surface/60">
                        <span className="size-3 shrink-0 rounded-full" style={{ background: j.color }} aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate font-semibold">{j.name}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {query && !found.length && <p className="text-sm text-muted">No other job called that.</p>}
            </>
          ) : (
            <>
              {/* What happens, drawn: the two jobs at the bottom, arrows up into the one they
                  become (its name as you choose it, this job's color, every entry). */}
              <div className="mx-auto grid w-[360px] max-w-full justify-items-center">
                <span className="flex items-center gap-2 rounded-full bg-accent px-4 py-2 text-sm text-accent-ink shadow-sm">
                  <span className="size-2.5 rounded-full ring-1 ring-accent-ink/40" style={{ background: job.color }} aria-hidden="true" />
                  <b key={name} className="rest-in">{name || "…"}</b>
                  <span className="text-accent-ink/70">{counts ? n(counts[0] + counts[1]) : "…"}</span>
                </span>
                {/* Two smooth arrows: up from each job, curving in, side by side into it. (Drawn
                    at 360 px across, the two jobs in its quarters.) */}
                <svg className="h-14 w-full text-muted" viewBox="0 0 360 56" fill="none" aria-hidden="true">
                  <defs>
                    <marker id="merge-head" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                      <path d="M1.5 1.5 8.5 5 1.5 8.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                    </marker>
                  </defs>
                  <path d="M90 54 C90 30 168 34 168 8" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" markerEnd="url(#merge-head)" />
                  <path d="M270 54 C270 30 192 34 192 8" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" markerEnd="url(#merge-head)" />
                </svg>
                <div className="grid w-full grid-cols-2 gap-2">
                  {[job, other].map((j, k) => (
                    <div key={j.id} className="flex justify-center">
                      <span className="flex max-w-full items-center gap-2 rounded-full bg-paper px-3 py-1.5 text-sm ring-1 ring-line">
                        <span className="size-2.5 shrink-0 rounded-full" style={{ background: j.color }} aria-hidden="true" />
                        <b className="truncate">{j.name}</b>
                        <span className="shrink-0 text-muted">{counts ? n(counts[k]) : "…"}</span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <p className="text-sm font-semibold">Call it</p>
                  <button type="button" onClick={() => setOther(null)} className="text-xs font-semibold text-muted underline underline-offset-2 hover:text-ink">
                    Pick another job
                  </button>
                </div>
                {/* Either name, or type a new one right in the third (picking it as you do). */}
                <div role="radiogroup" aria-label="Call it" className="grid gap-1.5">
                  {(
                    [
                      ["mine", job.name],
                      ["theirs", other.name],
                    ] as const
                  ).map(([v, label]) => (
                    <label key={v} className={`flex cursor-pointer items-center gap-3 rounded-control px-3 py-2.5 ring-1 transition-colors ${nameChoice === v ? "bg-paper ring-ink/60" : "ring-line hover:bg-paper/70"}`}>
                      <input type="radio" name="merge-name" checked={nameChoice === v} onChange={() => setNameChoice(v)} className="size-4 shrink-0 accent-[var(--accent)]" />
                      <span className={`text-sm ${nameChoice === v ? "font-semibold" : ""}`}>{label}</span>
                    </label>
                  ))}
                  <label className={`flex cursor-text items-center gap-3 rounded-control px-3 py-1.5 ring-1 transition-colors ${nameChoice === "new" ? "bg-paper ring-ink/60" : "ring-line hover:bg-paper/70"}`}>
                    <input type="radio" name="merge-name" checked={nameChoice === "new"} onChange={() => setNameChoice("new")} aria-label="A new name" className="size-4 shrink-0 accent-[var(--accent)]" />
                    <input
                      value={newName}
                      onFocus={() => setNameChoice("new")}
                      onChange={(e) => {
                        setNewName(e.target.value);
                        setNameChoice("new");
                      }}
                      placeholder="Something new"
                      aria-label="A new name for both"
                      className={`min-w-0 flex-1 bg-transparent py-1 text-sm placeholder:text-muted ${nameChoice === "new" ? "font-semibold" : ""}`}
                      style={{ outline: "none" }}
                    />
                  </label>
                </div>
              </div>
              <p className="text-sm text-muted">
                It keeps {job.name}&apos;s color and settings; {other.name}&apos;s own settings go. This can&apos;t be undone.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" disabled={pending || !name} onClick={merge} className="h-11 rounded-control bg-accent px-5 font-semibold text-accent-ink disabled:opacity-60">
                  {pending ? "Merging…" : `Merge into ${name || "…"}`}
                </button>
                <button type="button" onClick={() => setOpen(false)} className="h-11 rounded-control px-4 text-sm font-semibold text-muted hover:bg-paper">
                  Cancel
                </button>
              </div>
            </>
          )}
          {message && <p className="text-sm text-danger">{message}</p>}
        </div>
      )}
    </div>
  );
}

function JobSettings({
  job,
  jobs,
  categories,
  places,
  events,
  onDone,
  startDeleting = false,
}: {
  job: Job;
  jobs: Job[];
  categories: Category[];
  places: Place[];
  events: CalEvent[];
  onDone: () => void;
  startDeleting?: boolean;
}) {
  const router = useRouter();
  const [p, setP] = useState<JobPrefs & { category_id: string | null }>({
    stop_on_commute: job.stop_on_commute ?? null,
    places: job.places ?? null,
    start_mode: job.start_mode ?? null,
    weekly_goal_min: job.weekly_goal_min ?? null,
    goal_per: job.goal_per ?? "week",
    hide_from_stats: job.hide_from_stats ?? null,
    ...(job.stop_at_event_end !== undefined ? { stop_at_event_end: job.stop_at_event_end } : {}),
    category_id: job.category_id ?? null,
  });
  const [color, setColor] = useState(job.category_id ? (job.own_color ?? job.color) : job.color);
  const [name, setName] = useState(job.name);
  const [byHand, setByHand] = useState(!!job.color_by_hand);
  const [calNames, setCalNames] = useState<string[]>(job.calendar_names ?? []);
  const [calIgnore, setCalIgnore] = useState<string[]>(job.calendar_ignore ?? []);
  const draft = { ...job, name: name.trim() || job.name, calendar_names: calNames, calendar_ignore: calIgnore };
  const cat = categories.find((c) => c.id === p.category_id) ?? null;
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [deleting, setDeleting] = useState(startDeleting);
  // (What it was when the page opened: anything different is unsaved, and leaving asks.)
  const [was] = useState(() => JSON.stringify({ p, color, name, calNames, calIgnore }));
  const dirty = JSON.stringify({ p, color, name, calNames, calIgnore }) !== was;
  const write = async () => {
      const res = await saveJob(job.id, {
        ...p,
        ...(color !== (job.category_id ? (job.own_color ?? job.color) : job.color) ? { color } : {}),
        ...(name.trim() !== job.name ? { name } : {}),
        ...(calNames.join("\n") !== (job.calendar_names ?? []).join("\n") ? { calendar_names: calNames } : {}),
        ...(calIgnore.join("\n") !== (job.calendar_ignore ?? []).join("\n") ? { calendar_ignore: calIgnore } : {}),
      });
      if (!res.ok) {
        setMessage(res.message);
        return false;
      }
      router.refresh();
      return true;
  };
  const save = () =>
    start(async () => {
      if (await write()) onDone();
    });
  const guard = useLeaveGuard(dirty && !pending, write, job.name);
  return (
    <div className="grid gap-5">
      {guard}
      <InShort lines={sentences(job.name, effective(p, cat), places)} />
      <SettingsGroup icon={TagIcon} title="Basics" note="Its name, category and color.">
      <Field title="Name">
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} aria-label="Name" className="w-full max-w-sm rounded-control border border-line bg-paper px-3 py-2.5 focus:border-ink" style={{ outline: "none" }} />
      </Field>
      <Field title="Category">
        <Select
          value={p.category_id ?? ""}
          onChange={(v) => setP({ ...p, category_id: v || null })}
          label="Category"
          className="w-full max-w-sm"
          options={[{ value: "", label: "No category" }, ...categories.map((c) => ({ value: c.id, label: c.name }))]}
        />
      </Field>
      <Field title="Color">
        <JobColor
          color={color}
          onChange={setColor}
          category={cat}
          onReset={
            byHand && color === (job.category_id ? (job.own_color ?? job.color) : job.color)
              ? async () => {
                  const res = await resetColor("job", job.id);
                  if (res.ok && res.color) setColor(res.color);
                  if (res.ok) setByHand(false);
                  return res;
                }
              : undefined
          }
        />
      </Field>
      <MergeJob job={job} jobs={jobs} />
      </SettingsGroup>
      <SettingsGroup icon={WhereIcon} title="Where & when" note="Where it happens, and when it starts and stops by itself.">
      <Prefs
        part="where"
        name={job.name}
        value={p}
        onChange={(v) => setP({ ...p, ...v })}
        parent={cat}
        places={places}
        calendar={
          <OnCalendar
            job={draft}
            jobs={jobs}
            events={events}
            names={calNames}
            onChange={(n) => {
              setCalNames(n);
              // (Synced back: no longer taken off.)
              setCalIgnore((x) => x.filter((i) => !n.some((m) => m.trim().toLowerCase() === i.trim().toLowerCase())));
            }}
            onIgnore={(t) => setCalIgnore((x) => [...x, t])}
          />
        }
        synced={calNames.length > 0 || events.some((e) => eventJobId(e.title, jobs.map((j) => (j.id === job.id ? draft : j))) === job.id)}
      />
      </SettingsGroup>
      <SettingsGroup icon={GoalIcon} title="Goal & stats" note="A goal to aim for, and whether it counts in Stats.">
        <Prefs part="goal" name={job.name} value={p} onChange={(v) => setP({ ...p, ...v })} parent={cat} places={places} />
      </SettingsGroup>
      <SettingsGroup icon={LockIcon} title="Privacy" note="What others see of it.">
        <PrivateSwitch kind="job" id={job.id} on={!!job.private} inherited={!!cat?.private} />
      </SettingsGroup>
      {deleting ? (
        <DeleteJob job={job} jobs={jobs} onCancel={() => setDeleting(false)} onDone={onDone} />
      ) : (
        <Buttons pending={pending} onSave={save} onCancel={onDone} onDelete={() => setDeleting(true)} deleteLabel="Delete job" message={message} />
      )}
    </div>
  );
}

// Which calendar events are this job: ones that match it by name by themselves, and ones you sync
// (searched from your calendar's names, so you don't have to remember them exactly). They start
// it when it starts by itself, and suggest it.
function OnCalendar({ job, jobs, events, names, onChange, onIgnore }: { job: Job; jobs: Job[]; events: CalEvent[]; names: string[]; onChange: (n: string[]) => void; onIgnore: (title: string) => void }) {
  const all = jobs.map((j) => (j.id === job.id ? job : j));
  const lower = new Set(names.map((n) => n.trim().toLowerCase()));
  const auto = events.filter((e) => eventJobId(e.title, all) === job.id && !lower.has(e.title.trim().toLowerCase()));
  const others = events
    .filter((e) => eventJobId(e.title, all) !== job.id)
    .sort((a, b) => overlap(job.name, b.title) - overlap(job.name, a.title) || b.n - a.n);
  const owner = (title: string) => jobs.find((j) => j.id === eventJobId(title, jobs))?.name;
  return (
    <Field title="Sync calendar event" help="Syncs a calendar event to this job, used for starting jobs automatically.">
      <ListBox add={<AddEvent job={job.name} options={others} owner={owner} onAdd={(t) => onChange([...names, t])} empty={events.length === 0} />}>
        {names.map((n) => (
          <ListRow key={n} icon="calendar" name={n} onRemove={() => onChange(names.filter((x) => x !== n))} />
        ))}
        {auto.map((e) => (
          <ListRow key={e.title} icon="calendar" name={e.title} note="Same name" onRemove={() => onIgnore(e.title)} />
        ))}
      </ListBox>
    </Field>
  );
}

// A job's places or calendar events: one box, a row each, and adding at the bottom.
function ListBox({ children, add }: { children: ReactNode; add: ReactNode }) {
  return (
    <div className="max-w-md divide-y divide-line rounded-card border border-line bg-paper">
      {children}
      {add}
    </div>
  );
}

function ListRow({ icon, name, note, onRemove }: { icon: "place" | "calendar"; name: string; note?: string; onRemove?: () => void }) {
  return (
    <div className="flex items-center gap-3 px-3.5 py-2.5">
      <RowIcon icon={icon} />
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {note && <span className="shrink-0 text-xs text-muted">{note}</span>}
      {onRemove && (
        <button type="button" onClick={onRemove} className="shrink-0 rounded-control px-2 py-1 text-xs font-semibold text-muted hover:bg-surface hover:text-danger">
          Remove
        </button>
      )}
    </div>
  );
}

function RowIcon({ icon }: { icon: "place" | "calendar" | "add" }) {
  return (
    <span className="grid size-7 shrink-0 place-items-center rounded-control bg-surface text-muted" aria-hidden="true">
      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {icon === "place" ? (
          <>
            <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" />
            <circle cx="12" cy="10" r="2.3" />
          </>
        ) : icon === "calendar" ? (
          <>
            <rect x="3.5" y="5" width="17" height="15" rx="3" />
            <path d="M3.5 10h17M8 3v4M16 3v4" />
          </>
        ) : (
          <path d="M12 6v12M6 12h12" />
        )}
      </svg>
    </span>
  );
}

function AddRow({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-3 rounded-b-card px-3.5 py-2.5 text-left text-sm font-semibold text-muted transition-colors first:rounded-t-card hover:bg-surface/60 hover:text-ink">
      <RowIcon icon="add" />
      {label}
    </button>
  );
}

// Search your calendar's names (or type one that isn't on it yet) to sync.
function AddEvent({ job, options, owner, onAdd, empty }: { job: string; options: CalEvent[]; owner: (t: string) => string | undefined; onAdd: (t: string) => void; empty: boolean }) {
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [lit, setLit] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  if (!open) return <AddRow label="Sync a calendar event" onClick={() => setOpen(true)} />;
  const t = q.trim().toLowerCase();
  const hits = (t ? options.filter((o) => o.title.toLowerCase().includes(t)) : options).slice(0, 40);
  const typed = q.trim() && !options.some((o) => o.title.toLowerCase() === t) ? [{ title: q.trim(), n: 0 }] : [];
  const rows = [...hits, ...typed];
  // (Already another job's: it moves here, once you say so.)
  const pick = async (title: string) => {
    const other = owner(title);
    if (other) {
      setOpen(false);
      setQ("");
      const yes = await confirm({ title: `Move “${title}” to ${job}?`, body: `It's synced to ${other} now. It'll start ${job} instead.`, confirmLabel: "Move it" });
      if (yes) onAdd(title);
      return;
    }
    onAdd(title);
    setOpen(false);
    setQ("");
  };
  const close = () => {
    setOpen(false);
    setQ("");
  };
  return (
    <div className="flex items-center gap-3 px-3.5 py-2">
      <RowIcon icon="calendar" />
      <input
        ref={field}
        autoFocus
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setLit(0);
        }}
        onBlur={(e) => !pop.current?.contains(e.relatedTarget as Node) && close()}
        onKeyDown={(e) => {
          if (e.key === "Escape") close();
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setLit((i) => Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1))));
          }
          if (e.key === "Enter") {
            e.preventDefault();
            if (rows[lit]) pick(rows[lit].title);
          }
        }}
        placeholder={empty ? "Type the event's name" : "Search your calendar"}
        aria-label="Search your calendar"
        className="min-w-0 flex-1 bg-transparent py-1 text-sm"
        style={{ outline: "none" }}
      />
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={close} className="shrink-0 rounded-control px-2 py-1 text-xs font-semibold text-muted hover:bg-surface hover:text-ink">
        Cancel
      </button>
      {rows.length > 0 && (
        <Floating anchor={field} popRef={pop}>
          <ul role="listbox" aria-label="Calendar events" onMouseDown={(e) => e.preventDefault()} className="max-h-72 w-96 max-w-[90vw] overflow-y-auto rounded-card bg-paper p-1.5 shadow-xl shadow-ink/15 ring-1 ring-line">
            {rows.map((o, i) => {
              const synced = o.n ? owner(o.title) : undefined;
              return (
                <li
                  key={o.title + i}
                  role="option"
                  aria-selected={i === lit}
                  onMouseEnter={() => setLit(i)}
                  onClick={() => pick(o.title)}
                  className={`flex cursor-pointer items-center justify-between gap-3 rounded-control px-3 py-2 text-sm ${i === lit ? "bg-surface" : ""}`}
                >
                  <span className="min-w-0 truncate">{o.n ? o.title : `Use “${o.title}”`}</span>
                  {(synced || !o.n) && <span className="shrink-0 text-xs text-muted">{synced ?? "not on your calendar yet"}</span>}
                </li>
              );
            })}
          </ul>
        </Floating>
      )}
    </div>
  );
}

function DeleteJob({ job, jobs, onCancel, onDone }: { job: Job; jobs: Job[]; onCancel: () => void; onDone: () => void }) {
  const router = useRouter();
  const [count, setCount] = useState<number | null>(null);
  const [what, setWhat] = useState<"move" | "delete">("move");
  const others = jobs.filter((j) => j.id !== job.id);
  const [to, setTo] = useState(others[0]?.id ?? "");
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    let live = true;
    jobEntryCount(job.id).then((n) => live && setCount(n));
    return () => {
      live = false;
    };
  }, [job.id]);
  const go = () =>
    start(async () => {
      const res = await deleteJob(job.id, count && what === "move" ? to : null);
      if (!res.ok) return setMessage(res.message);
      router.refresh();
      onDone();
    });
  const n = count ?? 0;
  return (
    <div role="alertdialog" aria-label={`Delete ${job.name}`} className="mt-6 rounded-card border border-danger/30 bg-paper p-5">
      <p className="font-semibold">Delete {job.name}?</p>
      {count === null ? (
        <p className="mt-1 text-sm text-muted">Counting its entries…</p>
      ) : n === 0 ? (
        <p className="mt-1 text-sm text-muted">It has no entries, so nothing else changes.</p>
      ) : (
        <div className="mt-3 grid gap-2.5 text-sm">
          <p className="text-muted">
            It has {n} {n === 1 ? "entry" : "entries"}. What should happen to {n === 1 ? "it" : "them"}?
          </p>
          <label className="flex flex-wrap items-center gap-2.5">
            <input type="radio" checked={what === "move"} onChange={() => setWhat("move")} className="size-4 accent-[var(--accent)]" />
            Move {n === 1 ? "it" : "them"} to
            <Select value={to} onChange={setTo} disabled={what !== "move"} label="Move to" className="w-56" options={others.map((j) => ({ value: j.id, label: j.name }))} />
          </label>
          <label className="flex items-center gap-2.5">
            <input type="radio" checked={what === "delete"} onChange={() => setWhat("delete")} className="size-4 accent-[var(--accent)]" />
            Delete {n === 1 ? "it" : `all ${n}`} too (that time becomes untracked; can&apos;t be undone)
          </label>
        </div>
      )}
      <div className="mt-4 flex items-center gap-2">
        <button type="button" onClick={go} disabled={pending || count === null || (what === "move" && n > 0 && !to)} className="h-10 rounded-control bg-danger px-5 text-sm font-semibold text-paper disabled:opacity-60">
          {pending ? "Deleting…" : n > 0 && what === "move" ? `Move and delete ${job.name}` : `Delete ${job.name}`}
        </button>
        <button type="button" onClick={onCancel} className="h-10 rounded-control px-4 text-sm font-semibold text-muted hover:bg-surface">
          Keep it
        </button>
      </div>
      {message && <p className="mt-2 text-sm text-danger">{message}</p>}
    </div>
  );
}

// ---------- A category ----------

// A category's jobs: each with a × to take it out, and any other job to put in. Saved right away.
function CategoryJobs({ category, jobs, all }: { category: Category; jobs: Job[]; all: Job[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const move = (j: Job, to: string | null) =>
    start(async () => {
      const res = await setJobCategory(j.id, to);
      setMessage(res.ok ? null : (res.message ?? "That didn't save."));
      if (res.ok) {
        setAdding(false);
        router.refresh();
      }
    });
  const others = all.filter((j) => j.category_id !== category.id).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className={pending ? "opacity-60 transition-opacity" : "transition-opacity"}>
      <ListBox
        add={
          adding ? (
            <div className="flex items-center gap-2 px-3 py-2.5">
              <Select
                value=""
                onChange={(v) => {
                  const j = all.find((x) => x.id === v);
                  if (j) move(j, category.id);
                }}
                label="A job to put in it"
                className="w-full max-w-sm"
                options={[{ value: "", label: "Pick a job…" }, ...others.map((j) => ({ value: j.id, label: j.category_id ? `${j.name} (now in another category)` : j.name }))]}
              />
              <button type="button" onClick={() => setAdding(false)} className="rounded-control px-3 py-2 text-sm font-semibold text-muted hover:bg-surface">
                Cancel
              </button>
            </div>
          ) : (
            <AddRow label="Add a job" onClick={() => setAdding(true)} />
          )
        }
      >
        {jobs.map((j) => (
          <div key={j.id} className="flex items-center gap-3 px-3 py-2.5">
            <span className="size-3 shrink-0 rounded-full" style={{ background: j.color }} aria-hidden="true" />
            <Link href={`/account/jobs/${j.id}`} className="min-w-0 flex-1 truncate font-semibold hover:underline">
              {j.name}
            </Link>
            <button type="button" disabled={pending} onClick={() => move(j, null)} aria-label={`Take ${j.name} out of ${category.name}`} className="grid size-8 place-items-center rounded-full text-muted transition-colors hover:bg-surface hover:text-danger">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
              </svg>
            </button>
          </div>
        ))}
      </ListBox>
      {message && <p className="mt-1.5 text-sm text-danger">{message}</p>}
    </div>
  );
}

function CategoryForm({ category, jobs, allJobs, places, onDone }: { category?: Category; jobs: Job[]; allJobs: Job[]; places: Place[]; onDone: () => void }) {
  const router = useRouter();
  const [name, setName] = useState(category?.name ?? "");
  const swatches = useContext(Swatches);
  const [color, setColor] = useState(category?.color ?? swatches.colors[3 % swatches.colors.length]);
  const [picked, setPicked] = useState(false); // (you chose its color: it stays when the theme changes)
  const [byHand, setByHand] = useState(!!category?.color_by_hand);
  const [p, setP] = useState<JobPrefs>(
    category
      ? { stop_on_commute: category.stop_on_commute, places: category.places, start_mode: category.start_mode, weekly_goal_min: category.weekly_goal_min, goal_per: category.goal_per, hide_from_stats: category.hide_from_stats, ...(category.stop_at_event_end !== undefined ? { stop_at_event_end: category.stop_at_event_end } : {}) }
      : blank,
  );
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // (Unsaved: anything different from when the page opened. A new one: once it has a name or
  // anything set.)
  const [was] = useState(() => JSON.stringify({ name, color, p }));
  const dirty = JSON.stringify({ name, color, p }) !== was && (!!category || !!name.trim() || JSON.stringify(p) !== JSON.stringify(blank));
  const write = async () => {
    const res = await saveCategory({ id: category?.id, name, color, colorPicked: picked, ...p });
    if (!res.ok) {
      setMessage(res.message);
      return false;
    }
    router.refresh();
    return true;
  };
  const save = () =>
    start(async () => {
      if (await write()) onDone();
    });
  const remove = () =>
    start(async () => {
      if (!category) return;
      const res = await deleteCategory(category.id);
      if (!res.ok) return setMessage(res.message);
      router.refresh();
      onDone();
    });
  const label = name.trim() || "This category";
  const guard = useLeaveGuard(dirty && !pending, write, name.trim() || (category ? category.name : "the new category"));
  return (
    <div className="grid gap-5">
      {guard}
      <InShort lines={[`Every job in ${label} is this color.`, ...sentences(label, effective(p, null), places, true)]} />
      <SettingsGroup icon={TagIcon} title="Basics" note={category ? "Its name, color and jobs." : "Its name and color."}>
        <Field title="Name">
          <input autoFocus={!category} value={name} onChange={(e) => setName(e.target.value)} placeholder="School" className="w-full max-w-sm rounded-control border border-line bg-paper px-3 py-2.5" />
        </Field>
        <Field title="Color" help={`Every job in ${label} gets this color. A job taken out of it gets its own color back.`}>
          <ColorChoice
            color={color}
            onChange={(c) => {
              setColor(c);
              setPicked(true);
            }}
            onReset={
              category && byHand && !picked
                ? async () => {
                    const res = await resetColor("category", category.id);
                    if (res.ok && res.color) setColor(res.color);
                    if (res.ok) setByHand(false);
                    return res;
                  }
                : undefined
            }
          />
        </Field>
        <Field title="Jobs in it">
          {category ? <CategoryJobs category={category} jobs={jobs} all={allJobs} /> : <p className="text-sm text-muted">Add it first, then put jobs in it here.</p>}
        </Field>
      </SettingsGroup>
      <SettingsGroup icon={WhereIcon} title="Where & when" note="For its jobs. A job can still choose differently.">
        <Prefs part="where" name={`${label}'s jobs`} value={p} onChange={(v) => setP({ ...p, ...v })} places={places} group />
      </SettingsGroup>
      <SettingsGroup icon={GoalIcon} title="Goal & stats" note="For all its jobs together.">
        <Prefs part="goal" name={`${label}'s jobs`} value={p} onChange={(v) => setP({ ...p, ...v })} places={places} group />
      </SettingsGroup>
      {category && (
        <SettingsGroup icon={LockIcon} title="Privacy" note="What others see of its jobs.">
          <PrivateSwitch kind="category" id={category.id} on={!!category.private} />
        </SettingsGroup>
      )}
      <Buttons pending={pending} onSave={save} onCancel={onDone} onDelete={category ? remove : undefined} deleteLabel="Delete category (its jobs stay)" message={message} saveLabel={category ? "Save" : "Add"} />
    </div>
  );
}

// ---------- The settings ----------

// A job's (parent: its category, which unset settings follow) or a category's.
function Prefs({
  name,
  value,
  onChange: change,
  parent = null,
  places: known,
  group = false,
  calendar = null,
  synced = true,
  part = "all",
}: {
  part?: "all" | "where" | "goal"; // (where: places, starting and stopping; goal: goal and Stats)
  name: string;
  value: JobPrefs;
  onChange: (v: Partial<JobPrefs>) => void;
  parent?: Category | null;
  places: Place[];
  group?: boolean;
  calendar?: ReactNode; // (a job's synced calendar events, right under its places)
  synced?: boolean; // (any calendar events are this job: else "When the calendar event ends" is greyed out)
}) {
  // (A place found in the search that wasn't yours yet: shown by name until the page reloads.)
  const [added, setAdded] = useState<Place[]>([]);
  const places = [...known, ...added.filter((a) => !known.some((k) => k.id === a.id))];
  const onChange = (v: Partial<JobPrefs>, place?: Place) => {
    if (place) setAdded((a) => [...a, place]);
    change(v);
  };
  const e = effective(value, parent);
  const following = !group && value.places === null && !!parent?.places?.length;
  const myPlaces = value.places ?? (following ? parent!.places! : []);
  const at = list(e.places.map((id) => places.find((p) => p.id === id)?.name ?? "a place"));
  const it = group ? "it" : name;
  // "Same as School (…)" first, when there's a category.
  const same = (shown: string) => (parent ? [{ v: null, label: `Same as ${parent.name}`, note: shown }] : []);
  const parentMode = (parent?.start_mode ?? "never") as Mode;
  const modeWords: Record<Mode, string> = { always: "start by itself", calendar: "start only if it's on your calendar", never: "you start it yourself" };
  const where = part !== "goal";
  const goals = part !== "where";
  return (
    <>
      {where && (
      <>
      <Field title={group ? "Where do they happen?" : `Where does ${name} happen?`} help="Your named places (name a stop on the Day map to make one). Leave it empty if it can happen anywhere.">
        <ListBox
          add={following ? null : <AddPlace places={places.filter((p) => !myPlaces.includes(p.id))} onAdd={(id, place) => onChange({ places: [...myPlaces, id] }, place)} />}
        >
          {myPlaces.map((id) => (
            <ListRow
              key={id}
              icon="place"
              name={places.find((p) => p.id === id)?.name ?? "A place"}
              note={following ? `${parent!.name}'s` : undefined}
              onRemove={following ? undefined : () => onChange({ places: myPlaces.filter((x) => x !== id) })}
            />
          ))}
        </ListBox>
        {parent?.places?.length ? (
          <button type="button" onClick={() => onChange({ places: following ? [...parent.places!] : null })} className="mt-2 text-sm font-semibold text-muted underline underline-offset-2 hover:text-ink">
            {following ? "Use different places" : `Use ${parent.name}'s places instead`}
          </button>
        ) : null}
      </Field>
      {calendar}

      <Field title={e.places.length ? `When you arrive at ${at}` : "When you arrive"} help={e.places.length ? undefined : "Add a place above first: this is about arriving at one."}>
        <Choices
          disabled={!e.places.length}
          value={value.start_mode}
          onChange={(v) => onChange({ start_mode: v as Mode | null })}
          options={[
            ...same(modeWords[parentMode]),
            { v: "always", label: `Start ${it} automatically` },
            { v: "calendar", label: `Start ${it} only if it's on my calendar then` },
            { v: "never", label: "Don't start it. I'll start it myself" },
          ]}
        />
      </Field>

      {value.stop_at_event_end !== undefined && (
        <Field title="When the calendar event ends" help={synced ? undefined : "Sync a calendar event above first: this is about its end."}>
          <Choices
            disabled={!synced}
            value={value.stop_at_event_end === null ? null : value.stop_at_event_end ? "stop" : "keep"}
            onChange={(v) => onChange({ stop_at_event_end: v === null ? null : v === "stop" })}
            options={[
              ...same(parent?.stop_at_event_end ? "stops" : "keeps going"),
              { v: "stop", label: `Stop ${it} then` },
              { v: "keep", label: `Keep ${it} going` },
            ]}
          />
        </Field>
      )}

      <Field title="When you leave">
        <Choices
          value={value.stop_on_commute === null ? null : value.stop_on_commute ? "stop" : "keep"}
          onChange={(v) => onChange({ stop_on_commute: v === null ? null : v === "stop" })}
          options={[
            ...same(parent?.stop_on_commute === false ? "keeps going" : "stops"),
            e.places.length
              ? { v: "stop", label: `Stop ${it} when I get somewhere that isn't ${e.places.length > 1 ? "one of its places" : at}`, note: e.places.length > 1 ? `Trips between ${at} stay part of it, with the trip shown under it.` : "It stops from the moment you left." }
              : { v: "stop", label: `Stop ${it} when I leave the place where I started it` },
            { v: "keep", label: `Keep ${it} going until I stop it` },
          ]}
        />
      </Field>
      </>
      )}

      {goals && (
      <>
      <Field title="Goal" help={`${group ? "For all its jobs together. " : ""}Shown on Stats: a daily goal on each day (and ×7 on the week), a weekly one on the week.`}>
        <Goal value={value.weekly_goal_min} per={value.goal_per ?? "week"} onChange={(min, per) => onChange({ weekly_goal_min: min, goal_per: per })} />
      </Field>

      <Field title="Stats">
        <Choices
          value={value.hide_from_stats === null ? null : value.hide_from_stats ? "hide" : "show"}
          onChange={(v) => onChange({ hide_from_stats: v === null ? null : v === "hide" })}
          options={[
            ...same(parent?.hide_from_stats ? "left out" : "counted"),
            { v: "show", label: `Count ${it} in Stats` },
            { v: "hide", label: `Leave ${it} out of Stats`, note: "It still shows on the Day bar." },
          ]}
        />
      </Field>
      </>
      )}
    </>
  );
}

// Private: others (followers, anyone you share with) see it as "Busy", in grey. Saved right away.
function PrivateSwitch({ kind, id, on, inherited = false }: { kind: "job" | "category"; id: string; on: boolean; inherited?: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState(on);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    // (Bubbles like every other setting; saved right away.)
    <div className="mt-5">
      {inherited && !value && <p className="mb-2 text-sm text-muted">Its category is private, so it already shows as Busy.</p>}
      <Choices
        disabled={pending}
        value={value ? "private" : "shown"}
        onChange={(v) => {
          const next = v === "private";
          if (next === value) return;
          setValue(next);
          start(async () => {
            const res = await setPrivate(kind, id, next);
            if (!res.ok) {
              setValue(!next);
              setMessage(res.message);
            } else {
              setMessage(null);
              router.refresh();
            }
          });
        }}
        options={[
          { v: "shown", label: kind === "job" ? "Show it as it is" : "Show them as they are", note: "To whoever you share your day with." },
          { v: "private", label: kind === "job" ? "Keep this job private" : "Keep these jobs private", note: "Others see “Busy” on anything you share. You still see it as it is." },
        ]}
      />
      {message && <p className="mt-1.5 text-sm text-danger">{message}</p>}
    </div>
  );
}

function Choices({ value, onChange, options, disabled = false }: { value: string | null; onChange: (v: string | null) => void; options: { v: string | null; label: string; note?: string }[]; disabled?: boolean }) {
  // Nothing chosen and no category: the first real option is the default.
  const chosen = options.some((o) => o.v === value) ? value : options.find((o) => o.v === null) ? null : defaultOf(options);
  return (
    <div role="radiogroup" className={`grid gap-1.5 ${disabled ? "pointer-events-none opacity-45" : ""}`}>
      {options.map((o) => {
        const on = chosen === o.v;
        return (
          <label key={String(o.v)} className={`flex cursor-pointer items-start gap-3 rounded-control px-3 py-2.5 ring-1 transition-colors ${on ? "bg-paper ring-ink/60" : "ring-line hover:bg-paper/70"}`}>
            <input type="radio" checked={on} onChange={() => onChange(o.v)} disabled={disabled} className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" />
            <span className="text-sm">
              <span className={on ? "font-semibold" : ""}>{o.label}</span>
              {o.note && <span className="mt-0.5 block text-xs text-muted">{o.v === null ? `Right now: ${o.note}` : o.note}</span>}
            </span>
          </label>
        );
      })}
    </div>
  );
}
// (Without a category, an unset setting shows its default: stop when you leave, don't start,
// count in Stats.)
function defaultOf(options: { v: string | null }[]) {
  const vs = options.map((o) => o.v);
  if (vs.includes("never")) return "never";
  if (vs.includes("stop")) return "stop";
  if (vs.includes("show")) return "show";
  return vs[0];
}

function InShort({ lines }: { lines: string[] }) {
  return (
    <div aria-live="polite" className="rounded-card bg-paper px-5 py-4 ring-1 ring-line">
      <p className="text-xs font-semibold text-muted">In short</p>
      <p className="mt-1 text-[15px] leading-relaxed">{lines.join(" ")}</p>
    </div>
  );
}

function Field({ title, help, children }: { title: string; help?: string; children: ReactNode }) {
  return (
    <div className="mt-6">
      <p className="font-semibold">{title}</p>
      {help && <p className="mb-2 mt-0.5 text-sm text-muted">{help}</p>}
      <div className={help ? "" : "mt-2"}>{children}</div>
    </div>
  );
}

function Buttons({ pending, onSave, onCancel, onDelete, deleteLabel, message, saveLabel = "Save" }: { pending: boolean; onSave: () => void; onCancel: () => void; onDelete?: () => void; deleteLabel: string; message: string | null; saveLabel?: string }) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <button type="button" onClick={onSave} disabled={pending} className="h-11 rounded-control bg-accent px-6 font-semibold text-accent-ink disabled:opacity-60">
        {pending ? (saveLabel === "Add" ? "Adding…" : "Saving…") : saveLabel}
      </button>
      <button type="button" onClick={onCancel} className="h-11 rounded-control px-4 text-sm font-semibold text-muted hover:bg-surface">
        Cancel
      </button>
      {onDelete && (
        <button type="button" onClick={onDelete} disabled={pending} className="ml-auto h-11 rounded-control px-4 text-sm font-semibold text-danger hover:bg-danger/10">
          {deleteLabel}
        </button>
      )}
      {message && (
        <p role="alert" className="w-full text-sm text-danger">
          {message}
        </p>
      )}
    </div>
  );
}

// Adding a place to a job: a search (your places, then actual places, which become yours).
function AddPlace({ places, onAdd }: { places: Place[]; onAdd: (id: string, place: Place) => void }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!open) return <AddRow label="Add a place" onClick={() => setOpen(true)} />;
  return (
    <div className="px-3.5 py-2.5">
      <div className="flex items-center gap-3">
        <RowIcon icon="place" />
        <div className="min-w-0 flex-1">
          <PlaceSearch
            places={places.map((p) => ({ ...p, lat: 0, lng: 0 }))}
            autoFocus
            busy={pending}
            placeholder="Search your places, or anywhere"
            onPick={(p) =>
              start(async () => {
                const res = await placeIdFor(p);
                if (!res.ok || !res.id) return setMessage(res.ok ? "Couldn't add that." : res.message);
                onAdd(res.id, { id: res.id, name: p.label });
                setOpen(false);
                setMessage(null);
              })
            }
          />
        </div>
        <button type="button" onClick={() => setOpen(false)} className="shrink-0 rounded-control px-2 py-1 text-xs font-semibold text-muted hover:bg-surface hover:text-ink">
          Cancel
        </button>
      </div>
      {message && <p className="mt-1 text-xs text-danger">{message}</p>}
    </div>
  );
}

// A goal: an amount (minutes or hours) a day or a week. Stored in minutes.
function Goal({ value, per, onChange }: { value: number | null; per: "day" | "week"; onChange: (min: number | null, per: "day" | "week") => void }) {
  const [unit, setUnit] = useState<"min" | "h">(value && value < 60 ? "min" : "h");
  const shown = value ? (unit === "h" ? Math.round((value / 60) * 100) / 100 : value) : "";
  const set = (n: string, u = unit, p = per) => onChange(n === "" ? null : Math.max(1, Math.min(p === "day" ? 1440 : 10080, Math.round(Number(n) * (u === "h" ? 60 : 1)))) || null, p);
  return (
    <span className="flex flex-wrap items-center gap-2 text-sm">
      <input type="number" min={0} step={unit === "h" ? 0.5 : 5} value={shown} onChange={(e) => set(e.target.value)} placeholder="None" aria-label="Goal amount" className="w-24 rounded-control border border-line bg-paper px-3 py-2.5" />
      <Select
        value={unit}
        label="Minutes or hours"
        className="w-32"
        onChange={(v) => {
          const u = v as "min" | "h";
          setUnit(u);
          if (shown !== "") set(String(shown), u);
        }}
        options={[
          { value: "min", label: "minutes" },
          { value: "h", label: "hours" },
        ]}
      />
      <Select
        value={per}
        label="Per day or week"
        className="w-32"
        onChange={(v) => onChange(value, v as "day" | "week")}
        options={[
          { value: "day", label: "a day" },
          { value: "week", label: "a week" },
        ]}
      />
    </span>
  );
}

// A job's own color (not while it's in a category: then it's the category's).
function JobColor({ color, onChange, category, onReset }: { color: string; onChange: (c: string) => void; category: Category | null; onReset?: () => Promise<{ ok: boolean; message?: string }> }) {
  if (category)
    return (
      <p className="flex items-center gap-2 text-sm text-muted">
        <span className="size-5 rounded-full" style={{ background: category.color }} aria-hidden="true" />
        {category.name}&apos;s color. Take it out of {category.name} to give it its own.
      </p>
    );
  return <ColorChoice color={color} onChange={onChange} onReset={onReset} />;
}

// Swatches (your theme's), any color, and "Reset to theme" for one you picked yourself.
function ColorChoice({ color, onChange, onReset }: { color: string; onChange: (c: string) => void; onReset?: () => Promise<{ ok: boolean; message?: string }> }) {
  const { colors, theme } = useContext(Swatches);
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const known = colors.includes(color);
  return (
    <div>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Color">
        {colors.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={color === c}
            aria-label={c}
            onClick={() => onChange(c)}
            className={`grid size-8 place-items-center rounded-full transition-transform hover:scale-110 ${color === c ? "ring-2 ring-ink ring-offset-2 ring-offset-paper" : ""}`}
            style={{ background: c }}
          >
            {color === c && <Tick />}
          </button>
        ))}
        <label
          className={`relative grid size-8 cursor-pointer place-items-center rounded-full ${known ? "ring-1 ring-line" : "ring-2 ring-ink ring-offset-2 ring-offset-paper"}`}
          title="Any color"
          style={known ? {} : { background: color }}
        >
          <input type="color" value={color} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" />
          {known ? <span className="text-sm text-muted">+</span> : <Tick />}
        </label>
        {!known && <span className="self-center text-sm text-muted">Your own color</span>}
      </div>
      {theme && onReset && (
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const res = await onReset();
              setMessage(res.ok ? null : (res.message ?? "That didn't work."));
            })
          }
          className="mt-3 text-sm font-semibold text-muted underline-offset-2 hover:text-ink hover:underline disabled:opacity-50"
        >
          {pending ? "Resetting…" : "Reset to theme"}
        </button>
      )}
      {message && <p className="mt-1 text-sm text-danger">{message}</p>}
    </div>
  );
}


// (The chosen color: a tick on it.)
function Tick() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="pointer-events-none drop-shadow">
      <path d="M5 12.5l4.5 4.5L19 7.5" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconButton({ label, onClick, danger = false, children }: { label: string; onClick: () => void; danger?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className={`grid size-8 place-items-center rounded-full text-muted hover:bg-surface ${danger ? "hover:text-danger" : "hover:text-ink"}`}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        {children}
      </svg>
    </button>
  );
}

export function ClearSearch({ onClear }: { onClear: () => void }) {
  return (
    <button type="button" onClick={onClear} aria-label="Clear the search" className="absolute right-2.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-full text-muted hover:bg-surface hover:text-ink">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
      </svg>
    </button>
  );
}
