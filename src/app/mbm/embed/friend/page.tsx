import { Suspense } from "react";
import AskAppToSignIn from "@/mbm/components/AskAppToSignIn";
import { connection } from "next/server";
import { mbm, mbmReady, mbmUser } from "@/mbm/supabase";
import { mbmTz } from "@/mbm/data";
import { isMapLook, isRouteColor } from "@/mbm/mapLooks";
import type { Profile } from "@/app/mbm/social/actions";
import PhoneFriendMap from "@/mbm/components/PhoneFriendMap";

export const metadata = { title: "Map" };
export const viewport = { width: "device-width", initialScale: 1, maximumScale: 1, userScalable: false, viewportFit: "cover" };

// The phone app's map on someone's profile (Social): their day's map, drawn the way their own Day
// map is, in your map style, only to look at. ?user=<id>&day=YYYY-MM-DD. Your own (the preview in
// What others see) can be shown without stop names or routes: ?names=off&routes=off.
export default function EmbedFriendPage({ searchParams }: PageProps<"/mbm/embed/friend">) {
  return (
    <main className="fixed inset-0 bg-paper">
      <Suspense fallback={<div className="size-full animate-pulse bg-surface" />}>
        <Inner searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Inner({ searchParams }: { searchParams: PageProps<"/mbm/embed/friend">["searchParams"] }) {
  await connection();
  const sp = await searchParams;
  const user = await mbmUser();
  // (Signed out: the phone's hour-long sign-in ran out. The app signs this page in again.)
  if (!mbmReady() || !user) return <AskAppToSignIn />;
  const id = typeof sp.user === "string" && /^[0-9a-f-]{36}$/i.test(sp.user) ? sp.user : null;
  const day = typeof sp.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.day) ? sp.day : null;
  if (!id) return <p className="grid size-full place-items-center text-sm text-muted">Nobody to show.</p>;
  const client = await mbm();
  const [{ data }, { data: prof }, { data: theirs }] = await Promise.all([
    client.rpc("social_profile", { p_user: id, p_day: day, p_tz: mbmTz() }),
    client.from("profiles").select("map_look, map_route").eq("user_id", user.id).maybeSingle(),
    client.rpc("social_route_color", { p_user: id }), // (145: their routes' colour; before it, yours)
  ]);
  let p = data as Profile | null;
  if (!p?.stops) return <p className="grid size-full place-items-center px-6 text-center text-sm text-muted">No map to show.</p>;
  // (Your own, previewed with your switches: what they'd see.)
  if (id === user.id) {
    if (sp.names === "off") p = { ...p, stops: p.stops?.map((s) => ({ ...s, name: null, outline: null })) };
    if (sp.routes === "off") p = { ...p, route: undefined, locked: undefined };
  }
  const { map_look: look, map_route: route } = (prof as { map_look?: unknown; map_route?: unknown } | null) ?? {};
  // (cover: points at the bottom the app covers, its bar's card in the full-screen map.)
  const c = Number(sp.cover);
  const cover = Number.isFinite(c) && c > 0 && c < 400 ? c : 0;
  return <PhoneFriendMap profile={p} tz={mbmTz()} look={isMapLook(look) ? look : null} route={isRouteColor(theirs) ? theirs : isRouteColor(route) ? route : null} cover={cover} zoom={sp.zoom === "1"} />;
}
