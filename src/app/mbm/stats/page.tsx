import Link from "next/link";
import { Suspense } from "react";
import Loading from "@/mbm/components/Loading";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { mbmTz } from "@/mbm/data";
import { mbmReady, mbmUser } from "@/mbm/supabase";
import { isDayKey } from "@/mbm/time";
import { getPins, getPlaceStats, getStats, isRange, periodOf, todayKey, type Period, type Range, getJobMeta, getJobStats } from "@/mbm/stats";
import StatsView from "@/mbm/components/StatsView";
import ReflectButton from "@/mbm/components/ReflectButton";
import { iconsFor } from "@/mbm/appIcons";
import { RANGE_COLOR, VIEW_COLOR } from "@/mbm/components/RangeRail";
import StatsNav, { type StatsViewKind } from "@/mbm/components/StatsNav";
import PlaceStatsView from "@/mbm/components/PlaceStatsView";
import JobStatsView from "@/mbm/components/JobStatsView";
import { PLACES_COOKIE, readPlacePrefs } from "@/mbm/placePrefs";
import { JOBS_COOKIE, readJobPrefs } from "@/mbm/jobPrefs";
import { DAY_DUE_HOUR, WEEK_DUE_DAY } from "@/mbm/goals";
import JumpTo from "@/mbm/components/JumpTo";
import ShrinkHeader from "@/mbm/components/ShrinkHeader";
import NoPhoneHint from "@/mbm/components/NoPhoneHint";

export const metadata = { title: "Stats" };

// Stats: a day, week, month or year at a time. ?range=day|week|month|year&day=YYYY-MM-DD (any
// day in it; default: now). ?view=jobs|places: those instead (Places for the same kind of span).
export default function MbmStatsPage(props: PageProps<"/mbm/stats">) {
  return (
    <main className="mx-auto w-full max-w-6xl px-4 pb-24 pt-6 sm:pt-8">
      <Suspense fallback={<Loading tall />}>
        {props.searchParams.then((sp) => (
          <StatsFor
            view={sp.view === "jobs" || sp.view === "places" ? sp.view : "time"}
            range={isRange(sp.range) ? sp.range : null}
            day={typeof sp.day === "string" ? sp.day : undefined}
            q={typeof sp.q === "string" ? sp.q.slice(0, 60) : ""}
          />
        ))}
      </Suspense>
    </main>
  );
}

// (Jobs and Places keep their span and day too: Jobs' links all went to /stats?view=jobs, which
// is today's day, whatever you picked, Dec 17.)
const href = (range: Range, day?: string, view: StatsViewKind = "time") => `/stats?${view === "time" ? "" : `view=${view}&`}range=${range}${day ? `&day=${day}` : ""}`;

async function StatsFor({ view, range: askedRange, day: asked, q }: { view: StatsViewKind; range: Range | null; day?: string; q: string }) {
  await connection();
  // (Places: picks up where you left off, its span and filters, kept in a cookie.)
  const jar = await cookies();
  const placePrefs = view === "places" ? readPlacePrefs(jar.get(PLACES_COOKIE)?.value) : null;
  const jobPrefs = view === "jobs" ? readJobPrefs(jar.get(JOBS_COOKIE)?.value) : null;
  const range: Range = askedRange ?? (view === "places" ? (placePrefs?.range ?? "month") : view === "jobs" ? (jobPrefs?.range ?? "week") : "day");
  if (!mbmReady()) return <p className="rounded-card bg-surface px-5 py-4 text-sm">Minute by Minute isn&apos;t connected yet.</p>;
  const user = await mbmUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(href(range, asked, view))}`);

  const tz = mbmTz();
  const today = todayKey(tz);
  const dayKey = isDayKey(asked) && asked <= today ? asked : today;
  const period = periodOf(range, dayKey, today);
  const isNow = period.first <= today && today < period.next;
  const nav = (
    <StatsNav
      view={view}
      range={range}
      hrefFor={{
        range: { day: href("day", asked), week: href("week", asked), month: href("month", asked), year: href("year", asked) },
        // (Each opens as you left it: its own span, from its cookie.)
        jobs: "/stats?view=jobs",
        places: "/stats?view=places",
      }}
    />
  );
  const frame = (body: React.ReactNode) => (
    // (The side menu's fixed to the screen's left edge on wide screens; the page stays in the middle
    // of the screen, moving right only as far as it has to to clear the menu.)
    <div className="flex flex-col gap-4 lg:[padding-left:max(0px,calc(var(--stats-nav,0px)-(100vw-72rem)/2+1.5rem))]">
      {nav}
      <div className="min-w-0">{body}</div>
    </div>
  );

  if (view === "jobs") {
    const jobs = await getJobStats(period, tz).catch((e: Error) => e);
    return frame(
      <>
        <Header period={period} range={range} isNow={isNow} dayKey={dayKey} today={today} view="jobs" asked={asked} />
        {jobs instanceof Error ? (
          <p className="mt-6 rounded-card bg-surface px-5 py-4 text-sm text-danger">{jobs.message}</p>
        ) : (
          <JobStatsView
            key={`${period.first}-${range}`}
            stats={jobs}
            range={range}
            isNow={isNow}
            title={period.title}
            spans={{ day: href("day", asked, "jobs"), week: href("week", asked, "jobs"), month: href("month", asked, "jobs"), year: href("year", asked, "jobs") }}
            saved={jobPrefs}
          />
        )}
      </>,
    );
  }

  if (view === "places") {
    const places = await getPlaceStats(period, tz).catch((e: Error) => e);
    return frame(
      <>
        <Header period={period} range={range} isNow={isNow} dayKey={dayKey} today={today} view="places" asked={asked} />
        {places instanceof Error ? (
          <p className="mt-6 rounded-card bg-surface px-5 py-4 text-sm text-danger">{places.message}</p>
        ) : (
          <PlaceStatsView
            key={`${period.first}-${range}`}
            places={places}
            range={range}
            isNow={isNow}
            saved={placePrefs}
            title={period.title}
            spans={{ day: href("day", asked, "places"), week: href("week", asked, "places"), month: href("month", asked, "places"), year: href("year", asked, "places") }}
          />
        )}
      </>,
    );
  }

  const [stats, pins, meta] = await Promise.all([getStats(period, tz).catch((e: Error) => e), getPins(range).catch(() => null), getJobMeta().catch(() => ({ jobs: {}, categories: {} }))]);
  // The apps' icons come with the page (it waits for them), so they don't pop in one by one.
  const icons = stats instanceof Error ? {} : await iconsFor(stats.apps.map((a) => a.app));
  // (Goals running short: today's from 5 PM, this week's from Thursday. goals.ts.)
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  const due = isNow && ((range === "day" && hour >= DAY_DUE_HOUR) || (range === "week" && weekday >= WEEK_DUE_DAY));

  return frame(
    <>
      <NoPhoneHint what="Places, commutes and screen time" className="mb-3" />
      <Header period={period} range={range} isNow={isNow} dayKey={dayKey} today={today} view="time" asked={asked} />
      {stats instanceof Error ? (
        <p className="mt-6 rounded-card bg-surface px-5 py-4 text-sm text-danger">{stats.message}</p>
      ) : (
        <StatsView key={`${period.first}-${range}-${q}`} stats={stats} range={range} tz={tz} dayKey={period.first} isNow={isNow} query={q} pins={pins} meta={meta} icons={icons} due={due} />
      )}
    </>,
  );
}

// Which day / week / month / year this is, with back / forward / jump: stays at the top as you
// scroll. On Places, a Day / Week / Month / Year switch too.
function Header({ period, range, isNow, dayKey, today, view }: { period: Period; range: Range; isNow: boolean; dayKey: string; today: string; view: StatsViewKind; asked?: string }) {
  const arrow = "grid size-10 place-items-center rounded-control transition-colors hover:bg-surface";
  const to = (r: Range, d?: string) => href(r, d, view);
  // (Jobs and Places: a span switch, in their own color.)
  const side = view === "places" || view === "jobs" ? VIEW_COLOR[view] : null;
  return (
    <ShrinkHeader
      top={
        side ? (
          // (Jobs and Places: their span's down in their own row of filters; here just "Your week in
          // jobs", the span in its color.)
          <p className="text-sm font-semibold text-muted">
            Your <span style={{ color: RANGE_COLOR[range] }}>{range}</span> in {view}
          </p>
        ) : (
          // (The words share a baseline: "at a glance" is smaller, and centred it sat higher.)
          <p className="flex items-baseline gap-2 text-sm font-semibold capitalize" style={{ color: RANGE_COLOR[range] }}>
            <span aria-hidden="true" className="size-2.5 self-center rounded-full" style={{ background: RANGE_COLOR[range] }} />
            {range}
            <span className="text-xs font-medium normal-case text-muted">at a glance</span>
          </p>
        )
      }
      controls={
        <div className="flex items-center gap-1">
          <JumpTo range={range} current={dayKey} today={today} color={side ?? RANGE_COLOR[range]} view={side ? (view as "places" | "jobs") : undefined} />
          <Link href={to(range, period.prev)} aria-label={`The ${range} before`} className={arrow}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </Link>
          {!isNow && (
            <Link href={to(range)} className="rounded-control px-3 py-2 text-sm font-semibold transition-colors hover:bg-surface">
              {range === "day" ? "Today" : `This ${range}`}
            </Link>
          )}
          <Link
            href={period.after ? to(range, period.after) : "#"}
            aria-label={`The ${range} after`}
            aria-disabled={!period.after}
            className={`${arrow} ${period.after ? "" : "pointer-events-none opacity-30"}`}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M9 5l7 7-7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </Link>
        </div>
      }
      title={
        <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
          {period.title}
        </h1>
      }
      extra={view === "time" && range === "day" ? <ReflectButton dayKey={period.first} today={isNow} /> : undefined}
    />
  );
}
