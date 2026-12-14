import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import Loading from "@/mbm/components/Loading";
import { mbmTz } from "@/mbm/data";
import { mbm, mbmReady, mbmUser } from "@/mbm/supabase";
import FriendProfile from "@/mbm/components/FriendProfile";
import { loadProfile, type Slice } from "../actions";

export const metadata = { title: "Profile" };

// Someone's profile: what they share with you (FriendProfile). ?day=: one of their pinned days.
export default function PersonPage(props: PageProps<"/mbm/social/[username]">) {
  return (
    // (Wide: a little room at the screen's edges, the rest the profile.)
    <main className="mx-auto w-full px-4 pb-24 pt-6 sm:px-[3%]">
      <Suspense fallback={<Loading tall />}>
        {Promise.all([props.params, props.searchParams]).then(([p, sp]) => (
          <Person username={decodeURIComponent(p.username)} day={typeof sp.day === "string" ? sp.day : undefined} />
        ))}
      </Suspense>
    </main>
  );
}

async function Person({ username, day }: { username: string; day?: string }) {
  await connection();
  if (!mbmReady()) return <p className="rounded-card bg-surface px-5 py-4 text-sm">Minute by Minute isn&apos;t connected yet.</p>;
  if (!(await mbmUser())) redirect(`/login?next=${encodeURIComponent(`/social/${username}`)}`);
  const profile = await loadProfile(username, day);
  if (!profile) return <p className="rounded-card bg-surface px-5 py-4 text-sm">There&apos;s nobody called @{username} you can see.</p>;
  // (Each pinned day's bar, for its little preview under the map: asked for alongside, not waited on.)
  const pinnedBars = profile.sees.bar && profile.pinned.length ? dayBars(profile.id, profile.pinned) : Promise.resolve({});
  return <FriendProfile profile={profile} tz={mbmTz()} renderedAt={await loadedAt()} pinnedBars={pinnedBars} />;
}

async function dayBars(id: string, days: string[]): Promise<Record<string, Slice[] | null>> {
  const client = await mbm();
  const got = await Promise.all(
    days.slice(0, 12).map((d) =>
      client
        .rpc("social_profile", { p_user: id, p_day: d, p_tz: mbmTz() })
        .then(({ data }) => [d, ((data as { bar?: Slice[] } | null)?.bar ?? null) as Slice[] | null] as const, () => [d, null] as const),
    ),
  );
  return Object.fromEntries(got);
}

async function loadedAt() {
  return Date.now();
}
