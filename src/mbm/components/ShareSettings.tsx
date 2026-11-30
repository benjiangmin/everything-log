"use client";

import { DatePicker } from "./DateTime";
import { useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { saveBanner } from "@/app/mbm/actions";
import { useRouter } from "next/navigation";
import FriendProfile from "./FriendProfile";
import { pinDay, setShare, setUsername, type Profile, type Share } from "@/app/mbm/social/actions";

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
const ONOFF = [
  { id: "on", label: "Show" },
  { id: "off", label: "Hide" },
] as const;

// Who sees a thing set to `set`, for each kind of viewer. (A close friend here is a mutual on your
// close friends: the most anyone can see.)
function sees(set: string, who: Who, map = false): boolean {
  if (set === "nobody") return false;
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
}: {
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
  const [value, setValue] = useState<Share>({ now: "nobody", bar: "nobody", stats: "nobody", days: "nobody", map: "nobody", map_names: "on", map_routes: "on", ...share } as Share);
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
        <Group icon={<AtIcon />} title="Your username" note="How people find you. Your name and picture always show, so people know it's you.">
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
        </Group>

        <Group icon={<PhotoIcon />} title="Your background" note="A picture behind your name and picture at the top of your profile. Everyone sees it.">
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
            {banner && (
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
                className="rounded-full px-4 py-2 text-sm font-semibold text-muted ring-1 ring-line hover:bg-surface hover:text-ink"
              >
                Remove
              </button>
            )}
          </div>
        </Group>

        <Group icon={<DayIcon />} title="Your day" note="Who sees each part of your day.">
          <Setting icon={<NowIcon />} label="What you're doing now" note="Your current job and how long it's been going.">
            <Buttons label="What you're doing now" options={PEOPLE} value={value.now} disabled={pending} onPick={(v) => change("now", v)} />
          </Setting>
          <Setting icon={<BarIcon />} label="Your day bar" note="Today's jobs, start to finish.">
            <Buttons label="Your day bar" options={PEOPLE} value={value.bar} disabled={pending} onPick={(v) => change("bar", v)} />
          </Setting>
          <Setting icon={<PinIcon />} label="Days you pin" note="Past days you choose, with their bar and map.">
            <Buttons label="Days you pin" options={PEOPLE} value={value.days} disabled={pending} onPick={(v) => change("days", v)} />
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {pinned.map((d) => (
                <button key={d} type="button" disabled={pending} onClick={() => run(() => pinDay(d, false))} className="flex items-center gap-1.5 rounded-full bg-surface py-1.5 pl-3.5 pr-2.5 text-sm font-semibold" title="Stop sharing this day">
                  {d}
                  <span aria-hidden="true" className="text-muted">
                    ×
                  </span>
                </button>
              ))}
              <DatePicker value={day} max={today} onChange={setDay} label="A day to pin" className="w-52" />
              <button
                type="button"
                disabled={pending || !day}
                onClick={() => {
                  run(() => pinDay(day, true));
                  setDay("");
                }}
                className="rounded-full px-4 py-2 text-sm font-semibold ring-1 ring-line hover:bg-surface disabled:opacity-40"
              >
                Pin day
              </button>
            </div>
          </Setting>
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
    <section className="rounded-card border border-line bg-paper p-6 sm:p-7">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-[12px] bg-surface text-ink">{icon}</span>
        <div>
          <h2 className="font-display text-xl font-semibold">{title}</h2>
          {note && <p className="mt-0.5 text-sm text-muted">{note}</p>}
        </div>
      </div>
      <div className="mt-6 grid gap-6">{children}</div>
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
    <div role="radiogroup" aria-label={label} className={`inline-flex max-w-full flex-wrap rounded-control bg-surface p-1 ${small ? "text-xs" : "text-sm"}`}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          disabled={disabled}
          onClick={() => value !== o.id && onPick(o.id)}
          className={`rounded-[9px] font-semibold transition-colors disabled:cursor-not-allowed ${small ? "px-2.5 py-1" : "px-3.5 py-2"} ${value === o.id ? "bg-paper text-ink shadow-sm" : "text-muted hover:text-ink"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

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
const PhotoIcon = () => icon(<><rect x="3" y="5" width="18" height="14" rx="3" /><circle cx="9" cy="10" r="2" /><path d="m21 16-5-5-8 8" /></>);
const DayIcon = () => icon(<><rect x="3" y="4" width="18" height="17" rx="3" /><path d="M3 9h18M8 2v4M16 2v4" /></>);
const NowIcon = () => icon(<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>);
const BarIcon = () => icon(<><rect x="2" y="9" width="20" height="6" rx="3" /><path d="M9 9v6M15 9v6" /></>);
const PinIcon = () => icon(<><path d="M12 17v5" /><path d="M9 3h6l-1 6 3 3v2H7v-2l3-3z" /></>);
const MapIcon = () => icon(<><path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2z" /><path d="M9 4v14M15 6v14" /></>);
const PeopleIcon = () => icon(<><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18.5 14a6.5 6.5 0 0 1 3 6" /></>);
const NameIcon = () => icon(<><path d="M12 21s-7-6.4-7-11.5a7 7 0 0 1 14 0C19 14.6 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></>);
const RouteIcon = () => icon(<><circle cx="6" cy="19" r="2.5" /><circle cx="18" cy="5" r="2.5" /><path d="M8.5 19H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.5" /></>);
