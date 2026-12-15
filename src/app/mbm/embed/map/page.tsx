import { Suspense } from "react";
import AskAppToSignIn from "@/mbm/components/AskAppToSignIn";
import { connection } from "next/server";
import { getDay, mbmTz } from "@/mbm/data";
import { mbm, mbmReady, mbmUser } from "@/mbm/supabase";
import { dayKeyOf } from "@/mbm/time";
import PhoneMap from "@/mbm/components/PhoneMap";
import { isMapLook, isRouteColor } from "@/mbm/mapLooks";

export const metadata = { title: "Map" };
// (Inside the app: the page itself never zooms; pinching zooms the map. viewport-fit cover: the page
// starts at the very top of the screen and runs into the bottom corners; without it the phone kept
// it inside the clock and the home bar, and everything placed from the top sat 47 points too low.)
export const viewport = { width: "device-width", initialScale: 1, maximumScale: 1, userScalable: false, viewportFit: "cover" };

// The phone app's Map tab: today's map, exactly as the Day page draws it (the same routes, stops
// and buildings), only to look at. Shown inside the app (see /mbm/api/web-session).
export default function EmbedMapPage({ searchParams }: PageProps<"/mbm/embed/map">) {
  return (
    <main className="fixed inset-0 bg-paper">
      <Suspense fallback={<div className="size-full animate-pulse bg-surface" />}>
        <Inner searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Inner({ searchParams }: { searchParams: PageProps<"/mbm/embed/map">["searchParams"] }) {
  await connection();
  const t = Number((await searchParams).top);
  const top = (await searchParams).top !== undefined && Number.isFinite(t) && t >= 0 && t < 200 ? t : 54;
  // (Signed out: the phone's hour-long sign-in ran out. The app signs this page in again.)
  if (!mbmReady() || !(await mbmUser())) return <AskAppToSignIn />;
  // (?day=: another day, from the day bar's calendar. Today otherwise; never a day ahead.)
  const today = dayKeyOf(new Date(), mbmTz());
  const asked = (await searchParams).day;
  const dayKey = typeof asked === "string" && /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked < today ? asked : today;
  const day = await getDay(dayKey);
  const b = Number((await searchParams).bottom);
  const bottom = (await searchParams).bottom !== undefined && Number.isFinite(b) && b >= 0 && b < 100 ? b : 34;
  // (The look and route color you picked on the website: Settings → Display. 093; before it, the
  // defaults.)
  const user = await mbmUser();
  const { data: prof } = await (await mbm()).from("profiles").select("map_look, map_route").eq("user_id", user!.id).maybeSingle();
  const { map_look: look, map_route: route } = (prof as { map_look?: unknown; map_route?: unknown } | null) ?? {};
  // (Your picture, for where you are now: asked on its own, so the look above never waits on it.)
  const pic = await (await mbm()).from("profiles").select("name, avatar").eq("user_id", user!.id).maybeSingle();
  const me = pic.error ? null : ((pic.data as { name: string | null; avatar: string | null } | null) ?? null);
  return <PhoneMap day={day} today={today} top={top} bottom={bottom} look={isMapLook(look) ? look : null} route={isRouteColor(route) ? route : null} me={me} />;
}
