"use client";

import { DatePicker } from "./DateTime";
import { useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { saveBanner } from "@/app/mbm/actions";
import { useRouter } from "next/navigation";
import FriendProfile from "./FriendProfile";
import Select from "./Select";
import { addPinnedStat, pinDay, removePinnedStat, updatePinnedStat, setShare, setUsername, type Profile, type Share, type StatKind, type StatSpan } from "@/app/mbm/social/actions";
import { SPAN_TEXT, statText } from "./PinnedStatCards";
import ShareExceptions from "./ShareExceptions";
import type { Exception } from "@/app/mbm/social/actions";

// Settings → What others see: your username, then who sees what, in groups (your day, your map),
// each a row of buttons. Beside it, your profile as someone would see it (pick who: anyone, a
// follower, a mutual, a close friend), changing as you change things. Name and picture always
// show. Private jobs show as "Busy" (Jobs).

type Who = "anyone" | "follower" | "mutual" | "close";
const WHO: { id: Who; label: string }[] = [
  { id: "anyone", label: "Anyone" },
  { id: "follower", label: "Follower" },
  { id: "mutual", label: "Mutual" },
  { id: "close", label: "Close friend" },
];
const PEOPLE = [
  { id: "nobody", label: "Nobody" },
  { id: "close", label: "Close friends" }, // (150)
  { id: "mutuals", label: "Mutuals" },
  { id: "followers", label: "Followers" },
  { id: "anyone", label: "Anyone" },
] as const;
const MAP_PEOPLE = [
  { id: "nobody", label: "Nobody" },
  { id: "close", label: "Close friends" },
  { id: "mutuals", label: "Mutuals" },
  { id: "followers", label: "Followers" },
] as const;
// What each choice means, in words: shown over it when you point at it a moment.
const MEANS: Record<string, string> = {
  nobody: "Only you can see this.",
  close: "Only followers you've added to your close friends, on Social.",
  mutuals: "People you follow who follow you back.",
  followers: "Everyone who follows you, whether or not you follow them.",
  anyone: "Anyone on Minute by Minute, even people who don't follow you.",
};
const ONOFF = [
  { id: "on", label: "Show" },
  { id: "off", label: "Hide" },
] as const;

// Who sees a thing set to `set`, for each kind of viewer. (A close friend here is a mutual on your
// close friends: the most anyone can see.)
function sees(set: string, who: Who, map = false): boolean {
  if (set === "nobody") return false;
  if (set === "close") return who === "close";
  if (map) return set === "close" ? who === "close" : set === "mutuals" ? who === "mutual" || who === "close" : who !== "anyone";
  if (set === "anyone") return true;
  if (set === "followers") return who !== "anyone";
  return who === "mutual" || who === "close";
}

// Your profile as `who` would see it with these settings.
function asSeenBy(p: Profile, share: Share, who: Who): Profile {
  const map = sees(share.map, who, true);
  const days = sees(share.days, who);
  const names = share.map_names !== "off";
  const routes = share.map_routes !== "off";
  return {
    ...p,
    relation: "none",
    following: who !== "anyone",
    follows_me: who === "mutual" || who === "close",
    close: who === "close",
    requested: false,
    requested_me: false,
    pinned: days ? p.pinned : [],
    sees: { now: sees(share.now, who), bar: sees(share.bar, who), stats: sees(share.stats, who), map, names, routes },
    now: sees(share.now, who) ? p.now : null,
    idle_since: sees(share.now, who) ? p.idle_since : null,
    bar: sees(share.bar, who) ? p.bar : undefined,
    stats: sees(share.stats, who) ? p.stats : undefined,
    stops: map ? p.stops?.map((s) => (names ? s : { ...s, name: null, outline: null })) : undefined,
    route: map && routes ? p.route : undefined,
    locked: map && routes ? p.locked : undefined,
    pinnedStats: sees(share.pins ?? "nobody", who) ? p.pinnedStats : null,
  };
}

export default function ShareSettings({
  username,
  share,
  pinned,
  today,
  me,
  tz,
  renderedAt,
  options,
  exceptions = null,
}: {
  exceptions?: Exception[] | null; // (null: 149 not run yet)
  options: { jobs: { id: string; name: string; color: string }[]; categories: { id: string; name: string; color: string }[]; places: { id: string; name: string }[]; apps: string[] };
  username: string | null;
  share: Partial<Share>;
  pinned: string[];
  today: string;
  me: Profile | null;
  tz: string;
  renderedAt: number;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [name, setName] = useState(username ?? "");
  const [value, setValue] = useState<Share>({ now: "nobody", bar: "nobody", stats: "nobody", days: "nobody", pins: "nobody", map: "nobody", map_names: "on", map_routes: "on", ...share } as Share);
  const [day, setDay] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [who, setWho] = useState<Who>("follower");
  const run = (f: () => Promise<{ ok: true } | { ok: false; message: string }>) =>
    start(async () => {
      const res = await f().catch(() => ({ ok: false as const, message: "That didn't save. Try again." }));
      setMessage(res.ok ? null : res.message);
      if (res.ok) router.refresh();
    });
  const change = (k: keyof Share, v: string) => {
    const next = { ...value, [k]: v };
    setValue(next);
    run(() => setShare(next));
  };
  const [banner, setBanner] = useState<string | null>(me?.banner ?? null);
  const file = useRef<HTMLInputElement>(null);
  const seen = useMemo(() => (me ? asSeenBy({ ...me, pinned, banner }, value, who) : null), [me, pinned, value, who, banner]);
  const mapOff = value.map === "nobody";

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
      <div className="grid gap-5">
        {/* Your username and your background: one part, a line between. */}
        <Group icon={<AtIcon />} title="Your profile" note="Your name and picture always show, so people know it's you.">
          <div className="grid gap-3">
            <div>
              <p className="font-semibold">Username</p>
              <p className="text-sm text-muted">How people find you.</p>
            </div>
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => setUsername(name));
            }}
          >
            <span className="flex min-w-48 flex-1 items-center rounded-full border border-line bg-paper px-4 focus-within:border-ink">
              <span className="text-muted">@</span>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="username" aria-label="Username" className="w-full bg-transparent py-2.5 pl-1" style={{ outline: "none" }} />
            </span>
            <button type="submit" disabled={pending || name.trim() === (username ?? "")} className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-accent-ink disabled:opacity-40">
              Save
            </button>
          </form>
          </div>
          <div className="grid gap-3 border-t border-line pt-6">
            <div>
              <p className="font-semibold">Background</p>
              <p className="text-sm text-muted">A picture behind your name and picture at the top of your profile. Everyone sees it.</p>
            </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => file.current?.click()}
              className="relative h-24 w-56 overflow-hidden rounded-[16px] bg-surface bg-cover bg-center ring-1 ring-line"
              style={banner ? { backgroundImage: `url(${banner})` } : undefined}
              aria-label="Pick a background picture"
            >
              {!banner && <span className="text-sm font-semibold text-muted">Pick a picture</span>}
            </button>
            <input
              ref={file}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                run(async () => {
                  const url = await wide(f).catch(() => null);
                  if (!url) return { ok: false as const, message: "That picture couldn't be read." };
                  const res = await saveBanner(url);
                  if (res.ok) setBanner(url);
                  return res;
                });
              }}
            />
            {/* Change (pencil) and remove (trash), one over the other, beside it. */}
            {banner && (
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => file.current?.click()}
                  aria-label="Change background"
                  className="grid size-10 place-items-center rounded-full text-muted ring-1 ring-line transition-colors hover:bg-surface hover:text-ink disabled:opacity-40"
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 20h9" />
                    <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                  </svg>
                </button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    run(async () => {
                      const res = await saveBanner("");
                      if (res.ok) setBanner(null);
                      return res;
                    })
                  }
                  aria-label="Remove background"
                  className="grid size-10 place-items-center rounded-full text-danger ring-1 ring-line transition-colors hover:bg-surface disabled:opacity-40"
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
                  </svg>
                </button>
              </div>
            )}
          </div>
          </div>
        </Group>

        <Group icon={<DayIcon />} title="Your day" note="Who sees each part of your day.">
          <Setting icon={<NowIcon />} label="What you're doing now" note="Your current job and how long it's been going.">
            <Buttons label="What you're doing now" options={PEOPLE} value={value.now} disabled={pending} onPick={(v) => change("now", v)} />
          </Setting>
          <Setting icon={<BarIcon />} label="Your day bar" note="Today's jobs, start to finish.">
            <Buttons label="Your day bar" options={PEOPLE} value={value.bar} disabled={pending} onPick={(v) => change("bar", v)} />
          </Setting>
          {/* Pinned days: their own part, with who sees them, the days, and a day to add. */}
          <Section icon={<PinIcon />} title="Pinned days" note="Past days you choose, with their bar and map, for people to look back on.">
            <Buttons label="Who sees your pinned days" options={PEOPLE} value={value.days} disabled={pending} onPick={(v) => change("days", v)} />
            <ItemList empty="No days pinned yet.">
              {pinned.map((d) => (
                <Item key={d} icon={<DayIcon />} title={longDay(d)} detail={agoText(d, today)} onRemove={() => run(() => pinDay(d, false))} disabled={pending} />
              ))}
            </ItemList>
            <AddRow label="Pin a day">
              <DatePicker value={day} max={yesterday(today)} onChange={setDay} label="A day to pin" placeholder="" className="w-56" />
              <button
                type="button"
                disabled={pending || !day || pinned.includes(day)}
                onClick={() => {
                  run(() => pinDay(day, true));
                  setDay("");
                }}
                className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-accent-ink disabled:opacity-40"
              >
                Pin day
              </button>
            </AddRow>
          </Section>
        </Group>

        <Group icon={<StatIcon />} title="Pinned stats" note="Up to 6 numbers on your profile, like your time eating this week or your visits to a place this year.">
          <Setting icon={<PeopleIcon />} label="Who sees them">
            <Buttons label="Who sees your pinned stats" options={PEOPLE} value={value.pins ?? "nobody"} disabled={pending} onPick={(v) => change("pins", v)} />
          </Setting>
          <PinBuilder options={options} pinned={me?.pinnedStats ?? []} pending={pending} run={run} />
        </Group>

        <Group icon={<MapIcon />} title="Your map" note="Where you went that day. Close friends are picked from your followers on Social.">
          <Setting icon={<PeopleIcon />} label="Who sees it">
            <Buttons label="Who sees your map" options={MAP_PEOPLE} value={value.map} disabled={pending} onPick={(v) => change("map", v)} />
          </Setting>
          <Setting icon={<NameIcon />} label="Stop names" note="Off: your stops are dots, with no names or buildings." off={mapOff}>
            <Buttons label="Stop names" options={ONOFF} value={value.map_names ?? "on"} disabled={pending || mapOff} onPick={(v) => change("map_names", v)} />
          </Setting>
          <Setting icon={<RouteIcon />} label="Routes" note="Off: just the stops, no lines between them." off={mapOff}>
            <Buttons label="Routes" options={ONOFF} value={value.map_routes ?? "on"} disabled={pending || mapOff} onPick={(v) => change("map_routes", v)} />
          </Setting>
        </Group>
        <Group icon={<PersonIcon />} title="Exceptions" note="People who see more or less than your settings give them.">
          <ShareExceptions people={exceptions} />
        </Group>
        {message && <p className="text-sm text-danger">{message}</p>}
      </div>

      {/* The preview: your profile as they'd see it. */}
      <aside className="rounded-card border border-line bg-surface/50 p-5 lg:sticky lg:top-24">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-semibold">Preview</h2>
          <Buttons label="Preview as" options={WHO} value={who} onPick={setWho} small />
        </div>
        <p className="mt-1 text-sm text-muted">Your profile today, as {who === "anyone" ? "anyone" : `a ${WHO.find((w) => w.id === who)!.label.toLowerCase()}`} sees it.</p>
        <div className="mt-4 max-h-[calc(100dvh-14rem)] overflow-y-auto rounded-[16px] bg-paper p-4 ring-1 ring-line">
          {seen ? <FriendProfile profile={seen} tz={tz} renderedAt={renderedAt} preview /> : <p className="text-sm text-muted">Pick a username to see your profile.</p>}
        </div>
      </aside>
    </div>
  );
}

function Group({ icon, title, note, children }: { icon: ReactNode; title: string; note?: string; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-card border border-line bg-paper">
      {/* Its heading on a brown band across the top, so the parts stand apart. */}
      <div className="flex items-start gap-3 bg-accent px-6 py-5 text-accent-ink sm:px-7">
        <span className="grid size-10 shrink-0 place-items-center rounded-[12px] bg-accent-ink/15">{icon}</span>
        <div>
          <h2 className="font-display text-xl font-semibold">{title}</h2>
          {note && <p className="mt-0.5 text-sm text-accent-ink/75">{note}</p>}
        </div>
      </div>
      <div className="p-6 pt-0 sm:p-7 sm:pt-0">
      <div className="mt-6 grid gap-6">{children}</div>
      </div>
    </section>
  );
}

function Setting({ icon, label, note, off = false, children }: { icon: ReactNode; label: string; note?: string; off?: boolean; children: ReactNode }) {
  return (
    <div className={`flex gap-3 transition-opacity ${off ? "opacity-45" : ""}`}>
      <span className="mt-0.5 grid size-8 shrink-0 place-items-center text-muted">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{label}</p>
        {note && <p className="text-sm text-muted">{note}</p>}
        <div className="mt-3">{children}</div>
      </div>
    </div>
  );
}

// A row of buttons, one picked (like Stats → Places' sorting).
function Buttons<T extends string>({
  label,
  options,
  value,
  onPick,
  disabled = false,
  small = false,
}: {
  label: string;
  options: readonly { id: T; label: string }[];
  value: string;
  onPick: (v: T) => void;
  disabled?: boolean;
  small?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={`inline-flex w-fit max-w-full flex-wrap rounded-control bg-surface p-1 ${small ? "text-xs" : "text-sm"}`}>
      {options.map((o) => (
        <span key={o.id} className="group/opt relative">
          <button
            type="button"
            role="radio"
            aria-checked={value === o.id}
            disabled={disabled}
            onClick={() => value !== o.id && onPick(o.id)}
            className={`rounded-[9px] font-semibold transition-colors disabled:cursor-not-allowed ${small ? "px-2.5 py-1" : "px-3.5 py-2"} ${value === o.id ? "bg-paper text-ink shadow-sm" : "text-muted hover:text-ink"}`}
          >
            {o.label}
          </button>
          {/* (Who that is, in words, before you pick it.) */}
          {MEANS[o.id] && !small && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-full z-30 mt-2 w-56 -translate-x-1/2 rounded-[12px] bg-paper px-3 py-2 text-xs font-normal leading-snug text-ink opacity-0 shadow-lg ring-1 ring-line transition-opacity duration-150 group-hover/opt:opacity-100 group-hover/opt:delay-[300ms] motion-reduce:transition-none"
            >
              {MEANS[o.id]}
            </span>
          )}
        </span>
      ))}
    </div>
  );
}

const yesterday = (d: string) => {
  const t = new Date(`${d}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() - 1);
  return t.toISOString().slice(0, 10);
};

// (Pictures as functions: the icons are defined further down the file.)
const STAT_KINDS: { id: StatKind; label: string; icon: () => ReactNode }[] = [
  { id: "job", label: "Time on a job", icon: () => <ClockIcon /> },
  { id: "category", label: "Time on a category", icon: () => <FolderIcon /> },
  { id: "place_visits", label: "Visits to a place", icon: () => <NameIcon /> },
  { id: "place_time", label: "Time at a place", icon: () => <TimerPinIcon /> },
  { id: "screen", label: "Screen time", icon: () => <PhoneIcon /> },
  { id: "app_time", label: "Time in an app", icon: () => <AppIcon /> },
];
const STAT_SPANS: { id: StatSpan; label: string }[] = [
  { id: "day", label: "Today" },
  { id: "week", label: "This week" },
  { id: "month", label: "This month" },
  { id: "year", label: "This year" },
  { id: "all", label: "All time" },
];

// Your pinned stats (each with a ×), then a stat to add: what kind, which one, which time frame.
function PinBuilder({
  options,
  pinned,
  pending,
  run,
}: {
  options: { jobs: { id: string; name: string; color: string }[]; categories: { id: string; name: string; color: string }[]; places: { id: string; name: string }[]; apps: string[] };
  pinned: NonNullable<Profile["pinnedStats"]>;
  pending: boolean;
  run: (f: () => Promise<{ ok: true } | { ok: false; message: string }>) => void;
}) {
  const [kind, setKind] = useState<StatKind>("job");
  const [ref, setRef] = useState("");
  const [span, setSpan] = useState<StatSpan>("week");
  const [editing, setEditing] = useState<string | null>(null); // (a pinned stat being changed)
  const editor = useRef<HTMLDivElement>(null);
  // (ref: the job / category / place's id, or the app's name; screen time needs nothing.)
  const list = kind === "job" ? options.jobs : kind === "category" ? options.categories : kind === "app_time" ? options.apps.map((a) => ({ id: a, name: a })) : options.places;
  const needsPick = kind !== "screen";
  const full = pinned.length >= 6;
  return (
    <>
      <Section icon={<StatIcon />} title="Your pinned stats" note={`${pinned.length} of 6, in this order on your profile.`}>
        <ItemList empty="Nothing pinned yet.">
          {pinned.map((s) => {
            const t = statText(s);
            const k = STAT_KINDS.find((x) => x.id === s.kind)!;
            return (
              <Item
                key={s.id}
                icon={k.icon()}
                color={s.color ?? "#4b7f76"}
                title={t.title}
                detail={`${k.label}, ${SPAN_TEXT[s.span]}`}
                editing={editing === s.id}
                onEdit={() => {
                  setEditing(s.id);
                  setKind(s.kind);
                  setRef(s.ref ?? s.app ?? "");
                  setSpan(s.span);
                  editor.current?.scrollIntoView({ behavior: "smooth", block: "center" });
                }}
                onRemove={() => {
                  if (editing === s.id) setEditing(null);
                  run(() => removePinnedStat(s.id));
                }}
                disabled={pending}
              />
            );
          })}
        </ItemList>
      </Section>
      <Section
        icon={editing ? <EditIcon /> : <PlusIcon />}
        title={editing ? "Change this stat" : "Pin a stat"}
        note={editing ? "Pick what it counts, which one, and over what time, then save." : full ? "That's 6, the most. Unpin one to add another." : "What to count, which one, and over what time."}
      >
        {(!full || editing) && (
          <div ref={editor} className="grid gap-4">
            <div role="radiogroup" aria-label="What kind" className="grid grid-cols-2 gap-2">
              {STAT_KINDS.map((k) => (
                <button
                  key={k.id}
                  type="button"
                  role="radio"
                  aria-checked={kind === k.id}
                  onClick={() => {
                    setKind(k.id);
                    setRef("");
                  }}
                  className={`flex items-center gap-2 rounded-[12px] px-3 py-2.5 text-left text-sm font-semibold transition-colors ${kind === k.id ? "bg-ink text-paper" : "bg-surface text-muted hover:text-ink"}`}
                >
                  {k.icon()}
                  {k.label}
                </button>
              ))}
            </div>
            {needsPick &&
              (kind === "app_time" && !list.length ? (
                <p className="rounded-[14px] bg-surface/60 px-4 py-3 text-sm text-muted">No apps yet. They come from the phone&apos;s Shortcuts automations (Settings → Apps on the phone).</p>
              ) : (
                <Select
                  value={ref}
                  onChange={setRef}
                  label={kind === "job" ? "Which job" : kind === "category" ? "Which category" : kind === "app_time" ? "Which app" : "Which place"}
                  options={[
                    { value: "", label: kind === "job" ? "Pick a job" : kind === "category" ? "Pick a category" : kind === "app_time" ? "Pick an app" : "Pick a place" },
                    ...list.map((o) => ({ value: o.id, label: o.name })),
                  ]}
                />
              ))}
            <Buttons label="Time frame" options={STAT_SPANS} value={span} onPick={setSpan} />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={pending || (needsPick && !ref)}
                onClick={() =>
                  run(async () => {
                    const app = kind === "app_time" ? ref : undefined;
                    const res = editing ? await updatePinnedStat(editing, kind, ref, span, app) : await addPinnedStat(kind, ref, span, app);
                    if (res.ok) {
                      setRef("");
                      setEditing(null);
                    }
                    return res;
                  })
                }
                className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-accent-ink disabled:opacity-40"
              >
                {editing ? "Save" : "Pin it"}
              </button>
              {editing && (
                <button
                  type="button"
                  onClick={() => {
                    setEditing(null);
                    setRef("");
                  }}
                  className="rounded-full px-5 py-2.5 text-sm font-semibold text-muted ring-1 ring-line hover:bg-surface hover:text-ink"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
        )}
      </Section>
    </>
  );
}

// A part of its own inside a setting (pinned days, pinned stats): a line above, a heading with
// its icon, then what it holds.
function Section({ icon, title, note, children }: { icon: ReactNode; title: string; note?: string; children: ReactNode }) {
  return (
    <div className="grid gap-4 border-t border-line pt-6">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 grid size-8 shrink-0 place-items-center text-muted">{icon}</span>
        <div>
          <p className="font-semibold">{title}</p>
          {note && <p className="text-sm text-muted">{note}</p>}
        </div>
      </div>
      <div className="grid gap-4 sm:pl-11">{children}</div>
    </div>
  );
}

// What's been added, one row each, in a box of its own.
function ItemList({ empty, children }: { empty: string; children: ReactNode[] }) {
  return children.length ? (
    <ul className="divide-y divide-line overflow-hidden rounded-[16px] bg-paper ring-1 ring-line">{children}</ul>
  ) : (
    <p className="rounded-[16px] bg-surface/60 px-4 py-4 text-sm text-muted">{empty}</p>
  );
}

function Item({
  icon,
  color,
  title,
  detail,
  onRemove,
  onEdit,
  editing = false,
  disabled,
}: {
  icon: ReactNode;
  color?: string;
  title: string;
  detail: string;
  onRemove: () => void;
  onEdit?: () => void;
  editing?: boolean;
  disabled: boolean;
}) {
  return (
    <li className={`flex items-center gap-3 px-4 py-3 transition-colors ${editing ? "bg-surface/70" : ""}`}>
      <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-surface" style={color ? { color } : undefined}>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{title}</span>
        <span className="block truncate text-sm text-muted">{detail}</span>
      </span>
      {onEdit && (
        <button type="button" disabled={disabled || editing} onClick={onEdit} className="rounded-full px-3 py-1.5 text-sm font-semibold text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-40">
          {editing ? "Editing" : "Edit"}
        </button>
      )}
      <button type="button" disabled={disabled} onClick={onRemove} className="rounded-full px-3 py-1.5 text-sm font-semibold text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-40">
        Unpin
      </button>
    </li>
  );
}

// Adding one: a soft panel with what to add and its button.
function AddRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-[16px] bg-surface/60 p-3 pl-4">
      <span className="text-sm font-semibold text-muted">{label}</span>
      {children}
    </div>
  );
}

const longDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const agoText = (d: string, today: string) => {
  const days = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${d}T12:00:00Z`)) / 86400000);
  return days === 1 ? "Yesterday" : days < 7 ? `${days} days ago` : days < 60 ? `${Math.round(days / 7)} weeks ago` : `${Math.round(days / 30)} months ago`;
};

// A picture shrunk in the browser for your background: the middle of it, 1200 × 500, as a JPEG.
function wide(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const W = 1200;
      const H = 500;
      const c = document.createElement("canvas");
      c.width = W;
      c.height = H;
      const scale = Math.max(W / img.width, H / img.height);
      const w = W / scale;
      const h = H / scale;
      c.getContext("2d")!.drawImage(img, (img.width - w) / 2, (img.height - h) / 2, w, h, 0, 0, W, H);
      URL.revokeObjectURL(img.src);
      let q = 0.82;
      let url = c.toDataURL("image/jpeg", q);
      while (url.length > 380000 && q > 0.4) url = c.toDataURL("image/jpeg", (q -= 0.1));
      resolve(url);
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(f);
  });
}

const icon = (d: ReactNode) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);
const AtIcon = () => icon(<><circle cx="12" cy="12" r="4" /><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8" /></>);
const EditIcon = () => icon(<><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="m13.5 6.5 4 4" /></>);
const PhoneIcon = () => icon(<><rect x="6" y="2" width="12" height="20" rx="3" /><path d="M11 18h2" /></>);
const AppIcon = () => icon(<><rect x="4" y="4" width="7" height="7" rx="2" /><rect x="13" y="4" width="7" height="7" rx="2" /><rect x="4" y="13" width="7" height="7" rx="2" /><rect x="13" y="13" width="7" height="7" rx="2" /></>);
const PlusIcon = () => icon(<><path d="M12 5v14M5 12h14" /></>);
const StatIcon = () => icon(<><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></>);
const ClockIcon = () => icon(<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>);
const FolderIcon = () => icon(<><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></>);
const TimerPinIcon = () => icon(<><path d="M12 21s-6-5.4-6-10a6 6 0 0 1 12 0c0 4.6-6 10-6 10z" /><path d="M12 8v3l2 1" /></>);
const DayIcon = () => icon(<><rect x="3" y="4" width="18" height="17" rx="3" /><path d="M3 9h18M8 2v4M16 2v4" /></>);
const NowIcon = () => icon(<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>);
const BarIcon = () => icon(<><rect x="2" y="9" width="20" height="6" rx="3" /><path d="M9 9v6M15 9v6" /></>);
const PinIcon = () => icon(<><path d="M12 17v5" /><path d="M9 3h6l-1 6 3 3v2H7v-2l3-3z" /></>);
const MapIcon = () => icon(<><path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2z" /><path d="M9 4v14M15 6v14" /></>);
const PersonIcon = () => icon(<><circle cx="12" cy="8" r="4" /><path d="M4.5 21a7.5 7.5 0 0 1 15 0" /></>);
const PeopleIcon = () => icon(<><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18.5 14a6.5 6.5 0 0 1 3 6" /></>);
const NameIcon = () => icon(<><path d="M12 21s-7-6.4-7-11.5a7 7 0 0 1 14 0C19 14.6 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></>);
const RouteIcon = () => icon(<><circle cx="6" cy="19" r="2.5" /><circle cx="18" cy="5" r="2.5" /><path d="M8.5 19H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.5" /></>);
