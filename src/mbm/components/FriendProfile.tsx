"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition, type RefObject } from "react";
import type { Focus } from "./DayMapInner";
import PinnedStatCards from "./PinnedStatCards";
import { isMoving } from "@/mbm/moving";
import { useRouter } from "next/navigation";
import Avatar from "./Avatar";
import { useNow } from "./useNow";
import { dayRange, dayTitle, span } from "@/mbm/time";
import DayBar from "./DayBar";
import { layOut } from "./segments";
import type { Activity, Block } from "@/mbm/data";
import { answerRequest, cancelRequest, follow, unfollow, type Profile } from "@/app/mbm/social/actions";

const FriendMap = dynamic(() => import("./FriendMap"), { ssr: false, loading: () => <div className="h-[28rem] animate-pulse rounded-card bg-surface" /> });

// Someone's profile: name and picture (staying at the top as you scroll), then whatever they share
// with you: what they're doing, their day bar, their map, and days they pinned. Pointing at the
// bar lights up the map, and the other way round. preview: your own, as someone else would see it
// (Settings → What others see): nothing to click.
export default function FriendProfile({ profile: p, tz, renderedAt, preview = false }: { profile: Profile; tz: string; renderedAt: number; preview?: boolean }) {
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
      <div className="mx-auto flex w-full max-w-4xl items-center gap-3 px-4 py-2.5">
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
}: {
  slices: NonNullable<Profile["bar"]>;
  day: string;
  tz: string;
  now: number;
  marks?: { start: number; end: number }[] | null;
  onHover?: (span: { start: number; end: number; block?: Block; at?: number } | null) => void;
}) {
  const { start, end } = dayRange(day, tz);
  const dayStart = start.getTime();
  const dayEnd = end.getTime();
  const { blocks, activities } = asBlocks(slices);
  const { placed, gaps } = layOut(blocks, dayStart, dayEnd, now);
  const lanes = Math.max(1, ...placed.map((x) => x.lane + 1));
  return <DayBar placed={placed} lanes={lanes} gaps={gaps} dayKey={day} dayStart={dayStart} dayEnd={dayEnd} now={now} tz={tz} byId={new Map(activities.map((a) => [a.id, a]))} marks={marks} onHover={onHover} />;
}


// When the last thing on their bar ended, if it ended before now (the bar's fallback when 082
// isn't run yet).
function lastEnd(bar: Profile["bar"], now: number): string | null {
  const end = Math.max(0, ...(bar ?? []).map((s) => +new Date(s.end)));
  return end && end < now - 60_000 ? new Date(end).toISOString() : null;
}

function Untracked({ since, now }: { since: string | null; now: number }) {
  return (
    <section
      className="mt-6 flex items-center gap-4 rounded-card px-5 py-4 text-ink ring-1 ring-line"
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
