"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { Suspense, use, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition, type ReactNode, type RefObject } from "react";
import type { Focus } from "./DayMapInner";
import PinnedStatCards from "./PinnedStatCards";
import type { How } from "./HowIcon";
import { isMoving } from "@/mbm/moving";
import { useRouter } from "next/navigation";
import Avatar from "./Avatar";
import { useNow } from "./useNow";
import { dayRange, dayTitle, span } from "@/mbm/time";
import DayBar from "./DayBar";
import { layOut } from "./segments";
import type { Activity, Block } from "@/mbm/data";
import { answerRequest, cancelRequest, follow, unfollow, type Profile, type Slice } from "@/app/mbm/social/actions";

const FriendMap = dynamic(() => import("./FriendMap"), { ssr: false, loading: () => <div className="h-[28rem] animate-pulse rounded-card bg-surface" /> });

// Someone's profile: name and picture (staying at the top as you scroll), then whatever they share
// with you: what they're doing, their day bar, their map, and days they pinned. Pointing at the
// bar lights up the map, and the other way round. preview: your own, as someone else would see it
// (Settings → What others see): nothing to click.
export default function FriendProfile({
  profile,
  tz,
  renderedAt,
  preview = false,
  pinnedBars,
}: {
  profile: Profile;
  tz: string;
  renderedAt: number;
  preview?: boolean;
  pinnedBars?: Promise<Record<string, Slice[] | null>>; // (each pinned day's bar, for its preview)
}) {
  // (The profile page: the wide layout. The preview in Settings, small: the one below.)
  if (!preview) return <Wide p={profile} tz={tz} renderedAt={renderedAt} pinnedBars={pinnedBars} />;
  return <Stacked profile={profile} tz={tz} renderedAt={renderedAt} preview />;
}

function Stacked({ profile: p, tz, renderedAt, preview = false }: { profile: Profile; tz: string; renderedAt: number; preview?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const now = useNow(renderedAt);
  const act = (f: () => Promise<{ ok: true } | { ok: false; message: string }>) =>
    start(async () => {
      const res = await f();
      setMessage(res.ok ? null : res.message);
      router.refresh();
    });
  const nothing = !p.now && !p.bar && !p.stops && !p.pinned.length && !p.pinnedStats?.length;
  const [focus, setFocus] = useState<Focus | null>(null); // (pointing at the bar → the map)
  const [marks, setMarks] = useState<{ start: number; end: number }[] | null>(null); // (pointing at the map → the bar)
  const shape = useMemo(() => asBlocks(p.bar ?? []), [p.bar]);
  const headRef = useRef<HTMLDivElement>(null);

  return (
    <div>
      {!preview && (
        <p className="text-sm font-semibold text-muted">
          <Link href="/social" className="hover:text-ink">
            Social
          </Link>
        </p>
      )}
      {/* (Once the big picture and name scroll away: a small copy stays at the top.) */}
      {!preview && <StickyWho p={p} watch={headRef} />}
      {/* The top: their background picture (098) behind their picture, name and counts, all inside
          it (a dark fade at the bottom so the words read on any picture); a plain soft card
          without one. */}
      <div
        ref={headRef}
        className={`relative flex flex-wrap items-end gap-5 overflow-hidden ${preview ? "-mx-4 -mt-4 rounded-t-[16px] rounded-b-[20px] px-5 pb-5 pt-24" : "mt-4 rounded-card px-6 pb-6 pt-32"} ${p.banner ? "text-white" : "bg-surface"}`}
        style={p.banner ? { backgroundImage: `linear-gradient(to bottom, rgb(0 0 0 / 0) 25%, rgb(0 0 0 / 0.6)), url(${p.banner})`, backgroundSize: "cover", backgroundPosition: "center" } : undefined}
      >
        <span className="relative">
          <span className="block rounded-full ring-4 ring-paper">
            <Avatar src={p.avatar} name={p.name} size={88} />
          </span>
          {p.close && <CloseStar />}
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-display text-3xl font-semibold tracking-tight">{p.name ?? p.username}</h1>
          <p className={`flex flex-wrap items-center gap-2 ${p.banner ? "text-white/85" : "text-muted"}`}>
            {p.username && <span>@{p.username}</span>}
            {p.follows_me && p.relation !== "self" && (
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${p.banner ? "bg-white/20 backdrop-blur" : "bg-paper"}`}>Follows you</span>
            )}
          </p>
          <p className="mt-2 flex gap-5 text-sm">
            <span>
              <b className="font-display text-base tabular-nums">{p.followers ?? 0}</b> <span className={p.banner ? "text-white/80" : "text-muted"}>{p.followers === 1 ? "follower" : "followers"}</span>
            </span>
            <span>
              <b className="font-display text-base tabular-nums">{p.following_count ?? 0}</b> <span className={p.banner ? "text-white/80" : "text-muted"}>following</span>
            </span>
          </p>
        </div>
        {p.relation !== "self" && !preview && (
          <div className="flex flex-wrap gap-2">
            {p.requested_me && (
              <>
                <button type="button" disabled={pending} onClick={() => act(() => answerRequest(p.id, true))} className="rounded-control bg-accent px-4 py-2 text-sm font-semibold text-accent-ink disabled:opacity-50">
                  Accept request
                </button>
                <button type="button" disabled={pending} onClick={() => act(() => answerRequest(p.id, false))} className="rounded-control bg-paper px-4 py-2 text-sm font-semibold text-ink hover:bg-line disabled:opacity-50">
                  Decline
                </button>
              </>
            )}
            {p.following ? (
              <button type="button" disabled={pending} onClick={() => act(() => unfollow(p.id))} className="group rounded-control bg-paper px-4 py-2 text-sm font-semibold text-ink hover:bg-line disabled:opacity-50">
                <span className="group-hover:hidden">Following</span>
                <span className="hidden group-hover:inline">Unfollow</span>
              </button>
            ) : p.requested ? (
              <button type="button" disabled={pending} onClick={() => act(() => cancelRequest(p.id))} className="rounded-control bg-paper px-4 py-2 text-sm font-semibold text-ink hover:bg-line disabled:opacity-50">
                Requested
              </button>
            ) : (
              <button type="button" disabled={pending} onClick={() => act(() => follow(p.id))} className="rounded-control bg-accent px-4 py-2 text-sm font-semibold text-accent-ink disabled:opacity-50">
                {p.follows_me ? "Follow back" : "Follow"}
              </button>
            )}
          </div>
        )}
      </div>
      {message && <p className="mt-3 text-sm text-danger">{message}</p>}

      {/* Their pinned stats (100), right under the top. */}
      {p.pinnedStats && p.pinnedStats.length > 0 && (
        <div className={preview ? "mt-4" : "mt-6"}>
          <PinnedStatCards stats={p.pinnedStats} compact={preview} />
        </div>
      )}

      {/* Which day: today, or one they pinned. (In the preview: just shown, nothing to open.) */}
      {(p.pinned.length > 0 || !p.today) &&
        (preview ? (
          <section className="mt-5">
            <h3 className="font-display text-base font-semibold">Pinned days</h3>
            <ul className="mt-2 grid gap-2">
              {p.pinned.map((d) => (
                <li key={d} className="flex items-center gap-2.5 rounded-[14px] bg-surface/70 px-3 py-2.5">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="shrink-0 text-muted">
                    <rect x="3" y="4" width="18" height="17" rx="3" />
                    <path d="M3 9h18M8 2v4M16 2v4" />
                  </svg>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{dayTitle(d)}</span>
                    <span className="block text-xs text-muted">Its bar and map</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <div className="mt-6 flex flex-wrap gap-2">
            <Chip href={`/social/${p.username}`} on={p.today}>
              Today
            </Chip>
            {p.pinned.map((d) => (
              <Chip key={d} href={`/social/${p.username}?day=${d}`} on={p.day === d}>
                {dayTitle(d)}
              </Chip>
            ))}
          </div>
        ))}

      {/* Nothing running: Untracked, and for how long (since their last entry ended). */}
      {!p.now && p.today && p.sees.now && <Untracked since={p.idle_since ?? lastEnd(p.bar, now)} now={now} />}

      {p.now && (
        <section className="mt-6 flex items-center gap-4 rounded-card px-5 py-4 text-white" style={{ background: p.now.color }}>
          <span className="relative flex size-3">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-white/70" />
            <span className="relative inline-flex size-3 rounded-full bg-white" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm opacity-80">Doing now</p>
            <p className="truncate text-xl font-semibold">{p.now.name}</p>
          </div>
          <p className="font-semibold tabular-nums">{span(now - +new Date(p.now.since))}</p>
        </section>
      )}

      {(p.bar || p.stops) && (
        <Section title={p.today ? "Today" : dayTitle(p.day)}>
          {p.bar && (
            <FriendBar
              key={p.day} // (a new day: its own whole-day view, not the last day's)
              slices={p.bar}
              day={p.day}
              tz={tz}
              now={p.today ? now : dayRange(p.day, tz).end.getTime()}
              marks={marks}
              onHover={
                p.stops
                  ? (h) => {
                      if (!h) return setFocus(null);
                      const name = h.block?.activity_id ? shape.activities.find((a) => a.id === h.block!.activity_id)?.name : null;
                      const kind: Focus["kind"] = !h.block ? "any" : isMoving(name) ? "moving" : "still";
                      setFocus((f) => (f && f.start === h.start && f.end === h.end && f.kind === kind ? f : { start: h.start, end: h.end, kind }));
                    }
                  : undefined
              }
            />
          )}
          {p.stops && (
            <div className={p.bar ? "mt-4" : ""}>
              <FriendMap profile={p} tz={tz} {...shape} focus={focus} onPointer={setMarks} className={preview ? "h-72" : "h-[28rem]"} />
            </div>
          )}
        </Section>
      )}

      {nothing && (
        <p className="mt-8 rounded-card bg-surface px-5 py-4 text-sm text-muted">
          {p.relation === "self"
            ? preview
              ? "They'd see just your name and picture."
              : "You're not sharing anything yet. Pick what others see with the gear on Social."
            : p.following
              ? `${p.name ?? p.username} isn't sharing anything with you yet.`
              : `Only ${p.name ?? p.username}'s name and picture are shown. Follow them to see more, if they share it.`}
        </p>
      )}
    </div>
  );
}

// Their picture and name, small, along the top once the big ones have scrolled out of view.
function StickyWho({ p, watch }: { p: Profile; watch: RefObject<HTMLDivElement | null> }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = watch.current;
    if (!el) return;
    // (Out of view under the top bar, 4rem tall.)
    const io = new IntersectionObserver(([e]) => setShown(!e.isIntersecting), { rootMargin: "-64px 0px 0px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [watch]);
  return (
    // (Fixed under the top bar, the page's width: stays even when the profile is short.)
    <div aria-hidden={!shown} className={`fixed inset-x-0 top-16 z-30 border-b border-line bg-paper/95 backdrop-blur transition-opacity duration-150 ${shown ? "opacity-100" : "pointer-events-none opacity-0"}`}>
      <div className="mx-auto flex w-full items-center gap-3 px-4 py-2.5 sm:px-[3%]">
        <Avatar src={p.avatar} name={p.name} size={36} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-display font-semibold leading-tight">{p.name ?? p.username}</p>
          {p.username && <p className="truncate text-xs text-muted">@{p.username}</p>}
        </div>
        {p.now && (
          <span className="flex max-w-[45%] items-center gap-2 rounded-full px-3 py-1 text-sm font-semibold text-white" style={{ background: p.now.color }}>
            <span className="size-2 shrink-0 rounded-full bg-white" />
            <span className="truncate">{p.now.name}</span>
          </span>
        )}
      </div>
    </div>
  );
}

// On your close friends: a green star on their picture.
function CloseStar() {
  return (
    <span title="Close friend" aria-label="Close friend" className="absolute -bottom-0.5 -right-0.5 grid size-7 place-items-center rounded-full bg-[#2f9e5b] text-white ring-[3px] ring-paper">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="m12 2.5 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5-4.8-4.6 6.6-.9z" />
      </svg>
    </span>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="font-display text-xl font-semibold">{title}</h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Chip({ href, on, children }: { href: string; on: boolean; children: React.ReactNode }) {
  return (
    <Link href={href} className={`rounded-full px-3 py-1.5 text-sm font-semibold ${on ? "bg-ink text-paper" : "ring-1 ring-line hover:bg-surface"}`}>
      {children}
    </Link>
  );
}

// Their day as entries, the shape the Day page's bar and map take (one job per name and color).
function asBlocks(slices: NonNullable<Profile["bar"]>): { blocks: Block[]; activities: Activity[] } {
  const activities = new Map<string, Activity>();
  const blocks = slices.map((s, i) => {
    const id = `${s.name}|${s.color}`;
    if (!activities.has(id)) activities.set(id, { id, name: s.name, color: s.color, last_used_at: "" });
    return { id: `slice-${i}`, started_at: s.start, ended_at: s.end, activity_id: id, note: null, source: "manual" as const, confirmed: true };
  });
  return { blocks, activities: [...activities.values()] };
}

// Their day bar: the same as the Day page's (hover for what each part was, pinch or ⌘/Ctrl+scroll
// to zoom, drag to move along), just to look at.
function FriendBar({
  slices,
  day,
  tz,
  now,
  marks = null,
  onHover,
  slim,
  resting,
  quiet,
  zoomSlot,
  rangeSlot,
  hows,
}: {
  slices: NonNullable<Profile["bar"]>;
  day: string;
  tz: string;
  now: number;
  marks?: { start: number; end: number }[] | null;
  onHover?: (span: { start: number; end: number; block?: Block; at?: number } | null) => void;
  slim?: boolean; // (as the Day page's: folded up, or full with its names over and under)
  resting?: boolean;
  quiet?: boolean;
  zoomSlot?: HTMLElement | null;
  rangeSlot?: HTMLElement | null;
  hows?: { start: number; end: number; how: How }[];
}) {
  const { start, end } = dayRange(day, tz);
  const dayStart = start.getTime();
  const dayEnd = end.getTime();
  const { blocks, activities } = asBlocks(slices);
  const { placed, gaps } = layOut(blocks, dayStart, dayEnd, now);
  const lanes = Math.max(1, ...placed.map((x) => x.lane + 1));
  return <DayBar placed={placed} lanes={lanes} gaps={gaps} dayKey={day} dayStart={dayStart} dayEnd={dayEnd} now={now} tz={tz} byId={new Map(activities.map((a) => [a.id, a]))} marks={marks} onHover={onHover} slim={slim} resting={resting} quiet={quiet} zoomSlot={zoomSlot} rangeSlot={rangeSlot} hows={hows} wholeDay />;
}


// When the last thing on their bar ended, if it ended before now (the bar's fallback when 082
// isn't run yet).
function lastEnd(bar: Profile["bar"], now: number): string | null {
  const end = Math.max(0, ...(bar ?? []).map((s) => +new Date(s.end)));
  return end && end < now - 60_000 ? new Date(end).toISOString() : null;
}

function Untracked({ since, now, band = false }: { since: string | null; now: number; band?: boolean }) {
  return (
    <section
      className={`flex items-center gap-4 px-5 text-ink ${band ? "rounded-t-card border-b border-line py-3.5" : "mt-6 rounded-card py-4 ring-1 ring-line"}`}
      style={{ background: "repeating-linear-gradient(135deg, var(--surface) 0 10px, color-mix(in srgb, var(--line) 55%, var(--surface)) 10px 20px)" }}
    >
      <span className="size-3 rounded-full bg-muted/50" />
      <div className="min-w-0 flex-1">
        <p className="text-sm text-muted">Doing now</p>
        <p className="truncate text-xl font-semibold">Untracked</p>
      </div>
      {since && <p className="font-semibold tabular-nums text-muted">{span(Math.max(0, now - +new Date(since)))}</p>}
    </section>
  );
}

// ---- The profile page, wide ----
//
// On a computer: a little room at the screen's edges; a column on the left, about a third (their
// profile: banner, picture, name, counts, follow buttons; a line; the stats they pinned); the rest
// their map, in a frame like the Day page's, with a box over its top: what they're doing now, and
// their day bar (the Day page's own: zoom, fold up / open with the names over it). The profile and
// that box line up, top and height. Under the map: their pinned days, each with a tiny bar of that
// day; clicking one shows that day here. On a phone, one under another: profile, pins, the box,
// map, pinned days.
//
// Anything you're not allowed to see keeps its place, blurred: a made-up stand-in (the same for
// everyone, never theirs), nothing written on it, so you can't tell whether they have it or just
// don't share it. Something you can see that they simply haven't got says so.
function Wide({ p, tz, renderedAt, pinnedBars }: { p: Profile; tz: string; renderedAt: number; pinnedBars?: Promise<Record<string, Slice[] | null>> }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const now = useNow(renderedAt);
  const act = (f: () => Promise<{ ok: true } | { ok: false; message: string }>) =>
    start(async () => {
      const res = await f();
      setMessage(res.ok ? null : res.message);
      router.refresh();
    });
  const [focus, setFocus] = useState<Focus | null>(null);
  const [marks, setMarks] = useState<{ start: number; end: number }[] | null>(null);
  const shape = useMemo(() => asBlocks(p.bar ?? []), [p.bar]);
  const head = useRef<HTMLDivElement>(null); // (the profile, on the left)
  const dayBox = useRef<HTMLDivElement>(null); // (doing now and the bar, over the map)
  // (How much of the map's top the box over it covers: the map fits the day below that. The
  // profile and that box keep their own heights.)
  const [mapCover, setMapCover] = useState(0);
  useLayoutEffect(() => {
    const b = dayBox.current;
    if (!b) return;
    const measure = () => setMapCover(b.offsetHeight + 24);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(b);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  // The bar, as the Day page's: full with its names over and under it (to start with, showing the
  // whole day), or folded up; the zoom and the times shown go in its header.
  const [folded, setFolded] = useState(false); // (full, with its names, to start with)
  const [inBox, setInBox] = useState(false);
  const [zoomSlot, setZoomSlot] = useState<HTMLElement | null>(null);
  const [rangeSlot, setRangeSlot] = useState<HTMLElement | null>(null);
  const [hows, setHows] = useState<{ start: number; end: number; how: How }[]>([]); // (from the map: commutes on the bar as their way of getting there)
  const self = p.relation === "self";
  const dayLabel = p.today ? "Today" : dayTitle(p.day);

  const profile = (
    <div ref={head} className="flex flex-col overflow-hidden rounded-card ring-1 ring-line">
      {/* Their banner (098) behind their picture, name and counts; a plain top without one. */}
      <div
        className={`relative flex flex-1 flex-col justify-end gap-3 px-5 pb-5 ${p.banner ? "min-h-[17rem] pt-28 text-white" : "min-h-[12rem] bg-surface pt-16"}`}
        style={p.banner ? { backgroundImage: `linear-gradient(to bottom, rgb(0 0 0 / 0) 15%, rgb(0 0 0 / 0.62)), url(${p.banner})`, backgroundSize: "cover", backgroundPosition: "center" } : undefined}
      >
        <div className="flex items-end gap-4">
          <span className="relative shrink-0">
            <span className="block rounded-full ring-4 ring-paper">
              <Avatar src={p.avatar} name={p.name} size={76} />
            </span>
            {p.close && <CloseStar />}
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="truncate font-display text-2xl font-semibold tracking-tight xl:text-3xl">{p.name ?? p.username}</h1>
            <p className={`flex flex-wrap items-center gap-2 text-sm ${p.banner ? "text-white/85" : "text-muted"}`}>
              {p.username && <span>@{p.username}</span>}
              {p.follows_me && !self && <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${p.banner ? "bg-white/20 backdrop-blur" : "bg-paper"}`}>Follows you</span>}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex gap-5 text-sm">
            <span>
              <b className="font-display text-base tabular-nums">{p.followers ?? 0}</b> <span className={p.banner ? "text-white/80" : "text-muted"}>{p.followers === 1 ? "follower" : "followers"}</span>
            </span>
            <span>
              <b className="font-display text-base tabular-nums">{p.following_count ?? 0}</b> <span className={p.banner ? "text-white/80" : "text-muted"}>following</span>
            </span>
          </p>
          {!self && (
            <div className="flex flex-wrap gap-2">
              {p.requested_me && (
                <>
                  <button type="button" disabled={pending} onClick={() => act(() => answerRequest(p.id, true))} className="rounded-control bg-accent px-4 py-2 text-sm font-semibold text-accent-ink disabled:opacity-50">
                    Accept request
                  </button>
                  <button type="button" disabled={pending} onClick={() => act(() => answerRequest(p.id, false))} className="rounded-control bg-paper px-4 py-2 text-sm font-semibold text-ink hover:bg-line disabled:opacity-50">
                    Decline
                  </button>
                </>
              )}
              {p.following ? (
                <button type="button" disabled={pending} onClick={() => act(() => unfollow(p.id))} className="group rounded-control bg-paper px-4 py-2 text-sm font-semibold text-ink ring-1 ring-line hover:bg-line disabled:opacity-50">
                  <span className="group-hover:hidden">Following</span>
                  <span className="hidden group-hover:inline">Unfollow</span>
                </button>
              ) : p.requested ? (
                <button type="button" disabled={pending} onClick={() => act(() => cancelRequest(p.id))} className="rounded-control bg-paper px-4 py-2 text-sm font-semibold text-ink ring-1 ring-line hover:bg-line disabled:opacity-50">
                  Requested
                </button>
              ) : (
                <button type="button" disabled={pending} onClick={() => act(() => follow(p.id))} className="rounded-control bg-accent px-4 py-2 text-sm font-semibold text-accent-ink disabled:opacity-50">
                  {p.follows_me ? "Follow back" : "Follow"}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      {message && <p className="bg-paper px-5 py-2 text-sm text-danger">{message}</p>}
    </div>
  );

  const doingNow = !p.sees.now ? (
    <Blurred className="rounded-t-card rounded-b-none">
      <FakeNow />
    </Blurred>
  ) : !p.today ? null : p.now ? (
    <section className="flex items-center gap-4 rounded-t-card px-5 py-3.5 text-white" style={{ background: p.now.color }}>
      <span className="relative flex size-3 shrink-0">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-white/70" />
        <span className="relative inline-flex size-3 rounded-full bg-white" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-xs opacity-85">Doing now</p>
        <p className="truncate font-display text-xl font-semibold leading-tight">{p.now.name}</p>
      </div>
      <p className="font-semibold tabular-nums">{span(now - +new Date(p.now.since))}</p>
    </section>
  ) : (
    <Untracked since={p.idle_since ?? lastEnd(p.bar, now)} now={now} band />
  );

  // Doing now, then their day bar: over the top of the map.
  const day = (
    <div
      ref={dayBox}
      onMouseEnter={() => setInBox(true)}
      onMouseLeave={() => setInBox(false)}
      className="flex flex-col rounded-card bg-paper/90 shadow-xl shadow-ink/15 ring-1 ring-ink/10 backdrop-blur-md"
    >
      {doingNow}
      <div className="flex flex-col px-4 pb-3 pt-3 sm:px-5">
        <div className={`${folded ? "mb-2.5" : "mb-1"} flex items-center gap-3`}>
          <p className="shrink-0 font-display text-lg font-semibold tracking-tight">
            {dayLabel}
            {p.today && <span className="ml-2 text-sm font-normal text-muted">{dayTitle(p.day)}</span>}
          </p>
          {folded && <div ref={setZoomSlot} className="flex shrink-0 items-center gap-1" />}
          {!folded && <div ref={setRangeSlot} className="min-w-0 flex-1 text-xs text-muted" />}
          {folded && <div className="flex-1" />}
          {!p.today && (
            <Link href={`/social/${p.username}`} className="shrink-0 text-sm font-semibold text-muted hover:text-ink">
              Back to today
            </Link>
          )}
          {p.sees.bar && !!p.bar?.length && (
            <button
              type="button"
              onClick={() => setFolded((f) => !f)}
              aria-label={folded ? "Show the full bar" : "Fold the bar up"}
              title={folded ? "Full bar" : "Smaller bar"}
              className="grid size-8 shrink-0 place-items-center rounded-full bg-paper text-muted ring-1 ring-line transition-colors hover:bg-surface hover:text-ink"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true" className={folded ? "rotate-180" : ""}>
                <path d="M5 15l7-7 7 7" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          )}
        </div>
        {!p.sees.bar ? (
          <Blurred>
            <FakeBar />
          </Blurred>
        ) : p.bar && p.bar.length ? (
          <FriendBar
            key={p.day} // (a new day: its own whole-day view, not the last day's)
            slices={p.bar}
            day={p.day}
            tz={tz}
            now={p.today ? now : dayRange(p.day, tz).end.getTime()}
            marks={marks}
            slim={folded}
            resting={!folded}
            quiet={inBox}
            zoomSlot={folded ? zoomSlot : null}
            rangeSlot={folded ? null : rangeSlot}
            hows={hows}
            onHover={
              p.stops
                ? (h) => {
                    if (!h) return setFocus(null);
                    const name = h.block?.activity_id ? shape.activities.find((a) => a.id === h.block!.activity_id)?.name : null;
                    const kind: Focus["kind"] = !h.block ? "any" : isMoving(name) ? "moving" : "still";
                    setFocus((f) => (f && f.start === h.start && f.end === h.end && f.kind === kind ? f : { start: h.start, end: h.end, kind }));
                  }
                : undefined
            }
          />
        ) : (
          <p className="rounded-[14px] bg-surface px-4 py-3 text-sm text-muted">Nothing tracked {p.today ? "yet today" : "that day"}.</p>
        )}
      </div>
    </div>
  );

  const pins =
    p.pinnedStats === null || p.pinnedStats === undefined ? (
      <Blurred>
        <FakeStats />
      </Blurred>
    ) : p.pinnedStats.length ? (
      <PinnedStatCards stats={p.pinnedStats} compact />
    ) : (
      <p className="text-sm text-muted">{self ? "You haven't" : `${p.name ?? p.username} hasn't`} pinned any stats yet.</p>
    );

  return (
    <div>
      {/* Back: where you came from (or Social, if you came straight here). */}
      <button
        type="button"
        onClick={() => {
          const fromHere = typeof document !== "undefined" && document.referrer.startsWith(location.origin);
          if (fromHere && window.history.length > 1) router.back();
          else router.push("/social");
        }}
        aria-label="Back"
        className="inline-flex items-center gap-1.5 rounded-full py-1.5 pl-2 pr-3.5 text-sm font-semibold text-muted ring-1 ring-line transition-colors hover:bg-surface hover:text-ink"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Back
      </button>
      <StickyWho p={p} watch={head} />
      <div className="mt-3 flex flex-col gap-5 lg:grid lg:grid-cols-[35fr_65fr] lg:items-start lg:gap-6">
        {/* The left column: their profile, a line, their pins. */}
        <aside className="flex flex-col gap-5">
          {profile}
          {/* Compare: your day and theirs, played together (only when they share their map and day). */}
          {!self && p.sees.map && p.sees.bar && (
            <Link
              href={`/social/${p.username}/compare${p.today ? "" : `?day=${p.day}`}`}
              className="-mt-2 flex items-center justify-center gap-2 rounded-[12px] bg-ink px-4 py-3 text-sm font-semibold text-paper transition-[filter,transform] hover:brightness-110 active:scale-[0.99]"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <circle cx="8" cy="9" r="3.2" />
                <circle cx="16" cy="9" r="3.2" />
                <path d="M3 19c.8-3 2.8-4.5 5-4.5s4.2 1.5 5 4.5M11 19c.8-3 2.8-4.5 5-4.5s4.2 1.5 5 4.5" />
              </svg>
              Compare our days
            </Link>
          )}
          <div aria-hidden="true" className="h-px bg-ink/80" />
          {pins}
        </aside>
        {/* The map, framed like the Day page's, with doing now and their bar over its top. (Not
            clipped: the bar's pop-ups reach past the box; the map inside is rounded on its own.) */}
        <div className="flex flex-col gap-5 lg:block">
          <div className="relative flex min-h-[24rem] flex-col rounded-card border-[1.5px] border-ink lg:min-h-[calc(100dvh-9rem)]">
            <div className="absolute inset-0 overflow-hidden rounded-[inherit]">
              {!p.sees.map ? (
                <Blurred className="h-full rounded-none">
                  <FakeMap />
                </Blurred>
              ) : p.stops && (p.stops.length || p.route?.length) ? (
                <FriendMap profile={p} tz={tz} {...shape} focus={focus} onPointer={setMarks} onHows={setHows} frameless topCover={mapCover} className="h-full" />
              ) : (
                <div className="grid h-full place-items-center bg-surface">
                  <p className="text-sm text-muted">No places {p.today ? "yet today" : "that day"}.</p>
                </div>
              )}
            </div>
            <div className="relative z-20 m-3 sm:m-4">{day}</div>
          </div>
          {/* Their pinned days: each opens here, this same page for that day. */}
          <section aria-label="Pinned days" className="lg:mt-5">
            <p className="mb-2 font-display text-base font-semibold">Pinned days</p>
            {!p.sees.bar && !p.pinned.length ? (
              <Blurred>
                <FakeDays />
              </Blurred>
            ) : p.pinned.length ? (
              <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {p.pinned.map((d) => (
                  <li key={d}>
                    <Link
                      href={`/social/${p.username}?day=${d}`}
                      aria-current={p.day === d ? "page" : undefined}
                      className={`flex flex-col gap-2 rounded-[16px] px-4 py-3 ring-1 transition-colors ${p.day === d ? "bg-surface ring-ink" : "ring-line hover:bg-surface"}`}
                    >
                      <span className="text-sm">
                        <span className="text-muted">See pinned day: </span>
                        <span className="font-semibold">{dayTitle(d)}</span>
                      </span>
                      {p.sees.bar ? (
                        <Suspense fallback={<span className="h-2.5 rounded-full bg-line/60" />}>
                          <MiniBar day={d} tz={tz} bars={pinnedBars} />
                        </Suspense>
                      ) : (
                        <Blurred>
                          <span className="block h-2.5 rounded-full" style={{ background: "linear-gradient(90deg, #d9cbb8 0 20%, #7aa0c8 20% 45%, #d9cbb8 45% 60%, #c98f5a 60% 80%, #d9cbb8 80%)" }} />
                        </Blurred>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">{self ? "You haven't" : `${p.name ?? p.username} hasn't`} pinned any days yet.</p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

// A pinned day's bar, tiny: what was tracked across the day, in each job's colour.
function MiniBar({ day, tz, bars }: { day: string; tz: string; bars?: Promise<Record<string, Slice[] | null>> }) {
  const all = bars ? use(bars) : {};
  const slices = all[day] ?? [];
  const { start, end } = dayRange(day, tz);
  const a = start.getTime();
  const len = end.getTime() - a;
  return (
    <span className="relative block h-2.5 overflow-hidden rounded-full bg-line/50">
      {slices.map((s, i) => {
        const l = Math.max(0, (+new Date(s.start) - a) / len);
        const r = Math.min(1, (+new Date(s.end) - a) / len);
        return r > l ? <span key={i} className="absolute inset-y-0" style={{ left: `${l * 100}%`, width: `${(r - l) * 100}%`, background: s.color }} /> : null;
      })}
    </span>
  );
}

// Something you can't see: its stand-in, blurred, nothing to read or click.
function Blurred({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div aria-hidden="true" className={`pointer-events-none select-none overflow-hidden ${/rounded/.test(className) ? "" : "rounded-card"} ${className}`}>
      <div className="h-full blur-md">{children}</div>
    </div>
  );
}

// The stand-ins (made up, the same for everyone).
function FakeBar() {
  const parts: [number, string][] = [
    [14, "#d9cbb8"],
    [18, "#7aa0c8"],
    [6, "#d9cbb8"],
    [22, "#c98f5a"],
    [10, "#9bbf8a"],
    [12, "#d9cbb8"],
    [18, "#4d6f99"],
  ];
  return (
    <div className="flex h-16 gap-1 rounded-[12px] bg-surface p-1">
      {parts.map(([w, c], i) => (
        <span key={i} className="rounded-[8px]" style={{ width: `${w}%`, background: c }} />
      ))}
    </div>
  );
}
function FakeNow() {
  return (
    <div className="flex h-full min-h-[7rem] flex-col justify-center gap-2 rounded-card bg-[#7aa0c8] px-5 py-4 text-white">
      <p className="text-sm">Doing now</p>
      <p className="font-display text-2xl font-semibold">Something</p>
      <p className="font-semibold">1h 20m</p>
    </div>
  );
}
function FakeStats() {
  return (
    <div className="grid gap-3">
      {["#7aa0c8", "#c98f5a"].map((c) => (
        <div key={c} className="flex h-28 flex-col justify-end gap-1.5 rounded-[18px] p-3" style={{ background: `${c}22` }}>
          <div className="flex h-10 items-end gap-1">
            {[40, 70, 30, 90, 55, 65, 20].map((h, i) => (
              <span key={i} className="flex-1 rounded-sm" style={{ height: `${h}%`, background: c }} />
            ))}
          </div>
          <span className="h-3 w-2/3 rounded bg-ink/30" />
        </div>
      ))}
    </div>
  );
}
function FakeDays() {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {[0, 1].map((i) => (
        <div key={i} className="flex flex-col gap-2 rounded-[16px] px-4 py-3 ring-1 ring-line">
          <span className="h-3 w-1/2 rounded bg-ink/30" />
          <span className="h-2.5 rounded-full" style={{ background: "linear-gradient(90deg, #d9cbb8 0 20%, #7aa0c8 20% 45%, #d9cbb8 45% 60%, #c98f5a 60% 80%, #d9cbb8 80%)" }} />
        </div>
      ))}
    </div>
  );
}
// A map, roughly: land, a park, a lake, streets.
function FakeMap() {
  return (
    <svg viewBox="0 0 800 600" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
      <rect width="800" height="600" fill="#eef0e8" />
      <path d="M520 0h280v210c-60 30-140 20-200-10s-70-120-80-200z" fill="#bcd9ec" />
      <rect x="90" y="330" width="170" height="130" rx="16" fill="#cfe5c3" />
      <g stroke="#ffffff" strokeWidth="14" fill="none" strokeLinecap="round">
        <path d="M0 260 C200 240 380 300 800 280" />
        <path d="M300 0 L330 600" />
        <path d="M0 470 L800 520" />
        <path d="M600 280 L640 600" />
      </g>
      <g stroke="#dcdcd3" strokeWidth="5" fill="none">
        <path d="M0 140 L800 160M0 380 L800 400M150 0 L170 600M460 0 L470 600M720 220 L740 600" />
      </g>
      <path d="M180 250 C260 180 360 260 420 230 S560 300 610 380" stroke="#4d6f99" strokeWidth="6" fill="none" strokeLinecap="round" />
      <circle cx="180" cy="250" r="10" fill="#3e281b" />
      <circle cx="610" cy="380" r="10" fill="#3e281b" />
    </svg>
  );
}
