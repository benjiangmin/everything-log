import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import Loading from "@/mbm/components/Loading";
import Compare from "@/mbm/components/Compare";
import { getDay, mbmTz } from "@/mbm/data";
import { mbmReady, mbmUser } from "@/mbm/supabase";
import { dayKeyOf, dayTitle, isDayKey } from "@/mbm/time";
import { loadProfile, myProfile } from "../../actions";

export const metadata = { title: "Compare" };

// Compare: your day and someone's played together on one map, on one clock (Compare.tsx). Only
// with what they already let you see: their map and their bar. ?day=: today, or one they pinned.
export default function ComparePage(props: { params: Promise<{ username: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="relative h-[calc(100dvh-4rem)] w-full overflow-hidden">
      <Suspense
        fallback={
          <div className="p-6">
            <Loading tall />
          </div>
        }
      >
        {Promise.all([props.params, props.searchParams]).then(([p, sp]) => (
          <CompareFor username={decodeURIComponent(p.username)} day={typeof sp.day === "string" ? sp.day : undefined} />
        ))}
      </Suspense>
    </main>
  );
}

async function CompareFor({ username, day: asked }: { username: string; day?: string }) {
  await connection();
  if (!mbmReady()) return <p className="m-6 rounded-card bg-surface px-5 py-4 text-sm">Minute by Minute isn&apos;t connected yet.</p>;
  if (!(await mbmUser())) redirect(`/login?next=${encodeURIComponent(`/social/${username}/compare`)}`);
  const tz = mbmTz();
  const today = dayKeyOf(new Date(), tz);
  const dayKey = isDayKey(asked) && asked <= today ? asked : today;
  const [them, me, mine] = await Promise.all([loadProfile(username, dayKey === today ? undefined : dayKey), myProfile(), getDay(dayKey).catch((e: Error) => e)]);
  if (!them) return <p className="m-6 rounded-card bg-surface px-5 py-4 text-sm">There&apos;s nobody called @{username} you can see.</p>;
  if (them.relation === "self") redirect("/social");
  if (!them.sees.map || !them.sees.bar)
    return <p className="m-6 rounded-card bg-surface px-5 py-4 text-sm">{them.name ?? `@${them.username}`} doesn&apos;t share their map and their day with you, so there&apos;s nothing to compare.</p>;
  if (mine instanceof Error) return <p className="m-6 rounded-card bg-surface px-5 py-4 text-sm text-danger">{mine.message}</p>;
  // (Another day of theirs: only one they pinned. Asked for one they didn't: theirs came back as today.)
  if (them.day !== dayKey) redirect(`/social/${username}/compare`);
  return (
    <Compare
      key={dayKey}
      mine={mine}
      me={{ name: me?.name ?? null, avatar: me?.avatar ?? null }}
      them={them}
      tz={tz}
      today={dayKey === today}
      title={dayTitle(dayKey)}
    />
  );
}
