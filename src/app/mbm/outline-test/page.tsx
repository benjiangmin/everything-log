import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import Loading from "@/mbm/components/Loading";
import { mbm, mbmReady, mbmUser } from "@/mbm/supabase";
import OutlineTest, { type Compared } from "@/mbm/components/OutlineTest";

export const metadata = { title: "Building outlines: a test" };

// A test (not linked from anywhere): each of your places that's linked to a real Google place,
// with its building as OpenStreetMap has it (what the app uses now) next to the building Google
// gives for that place (Geocoding API, building outlines and entrances), and how much they
// overlap. Only your own places. Asked from the server, with a key that never reaches the page.
// ?ids=<google place id>,… adds Google places that aren't yours (no outline of ours to compare).
export default function OutlineTestPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="mx-auto w-full max-w-6xl px-4 pb-24 pt-8">
      <Suspense fallback={<Loading tall />}>
        <Test searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const MAX = 15; // (places asked about per page: each is a paid lookup past the free monthly amount)

async function Test({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  if (!mbmReady()) return <p className="rounded-card bg-surface px-5 py-4 text-sm">Minute by Minute isn&apos;t connected yet.</p>;
  const user = await mbmUser();
  if (!user) redirect("/login?next=/outline-test");
  const key = process.env.GOOGLE_SERVER_KEY;
  if (!key) return <p className="rounded-card bg-surface px-5 py-4 text-sm">GOOGLE_SERVER_KEY isn&apos;t set on the server.</p>;
  const sp = await searchParams;
  const page = Math.max(1, Math.min(50, Number(sp.page) || 1));
  const extra = String(sp.ids ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^[A-Za-z0-9_-]{10,300}$/.test(s));

  const client = await mbm();
  const { data, error, count } = await client
    .from("places")
    .select("id, name, own_name, real_name, google_id, lat, lng, outline", { count: "exact" })
    .not("google_id", "is", null)
    .order("name")
    .range((page - 1) * MAX, page * MAX - 1);
  if (error) return <p className="rounded-card bg-surface px-5 py-4 text-sm">Couldn&apos;t read your places: {error.message}</p>;

  type Row = { id: string; name: string; own_name: string | null; real_name: string | null; google_id: string; lat: number; lng: number; outline: [number, number][] | null };
  const rows = (data ?? []) as Row[];
  const asks = [
    ...rows.map((r) => ({ key: r.id, name: r.own_name ?? r.name, real: r.real_name, googleId: r.google_id, pin: { lat: r.lat, lng: r.lng }, osm: r.outline && r.outline.length >= 3 ? r.outline : null })),
    ...(page === 1 ? extra : []).filter((id) => !rows.some((r) => r.google_id === id)).map((id) => ({ key: id, name: "(a Google place)", real: null, googleId: id, pin: null, osm: null })),
  ].slice(0, MAX + 5);

  const compared: Compared[] = await Promise.all(
    asks.map(async (a): Promise<Compared> => {
      const g = await googleBuilding(a.googleId, key);
      const google = g.ok ? g.outlines : [];
      const first = google[0] ?? null;
      return {
        ...a,
        status: g.ok ? "ok" : g.status,
        shape: g.ok ? g.shape : "",
        google,
        entrances: g.ok ? g.entrances : [],
        googleArea: first ? area(first) : null,
        osmArea: a.osm ? area(a.osm) : null,
        overlap: a.osm && first ? overlap(a.osm, first) : null,
      };
    }),
  );
  const pages = Math.max(1, Math.ceil((count ?? rows.length) / MAX));
  return <OutlineTest compared={compared} page={page} pages={pages} total={count ?? rows.length} ids={extra.join(",")} />;
}

// Google's building for a place (Geocoding API v4, "search destinations": where outlines moved
// from v3, which answers without them): the place's own outline when it's a building, else the
// building it's in; and its entrances. As [lat, lng] rings.
type Poly = { type: string; coordinates: unknown };
type View = { displayName?: { text?: string }; structureType?: string; displayPolygon?: Poly };
async function googleBuilding(
  placeId: string,
  key: string,
): Promise<{ ok: true; outlines: [number, number][][]; entrances: { lat: number; lng: number; preferred: boolean }[]; shape: string } | { ok: false; status: string }> {
  try {
    const res = await fetch("https://geocode.googleapis.com/v4/geocode/destinations", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "*" },
      body: JSON.stringify({ place: `places/${placeId}` }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json()) as {
      error?: { status?: string; message?: string };
      destinations?: {
        primary?: View;
        containingPlaces?: View[];
        entrances?: { location?: { latitude?: number; longitude?: number; lat?: number; lng?: number }; tags?: string[]; entranceTags?: string[] }[];
      }[];
    };
    // (Google's message, never the key: it isn't in it, but just in case.)
    if (!res.ok || body.error) return { ok: false, status: `${body.error?.status ?? res.status}${body.error?.message ? `: ${body.error.message.split(key).join("…")}` : ""}` };
    const d = body.destinations?.[0];
    const views = [d?.primary, ...(d?.containingPlaces ?? [])].filter((v): v is View => !!v);
    // (What it said each was, for reading the result: a POINT inside a BUILDING inside GROUNDS…)
    const shape = views.map((v) => `${v.structureType ?? "?"}${v.displayPolygon ? "▢" : ""} ${v.displayName?.text ?? ""}`.trim()).join(" ⊂ ") || "nothing";
    const building = views.find((v) => v.structureType === "BUILDING" && v.displayPolygon);
    const outlines: [number, number][][] = [];
    const p = building?.displayPolygon;
    if (p) {
      // GeoJSON: [lng, lat]. A Polygon's outer ring, or each MultiPolygon piece's.
      const rings = p.type === "MultiPolygon" ? (p.coordinates as number[][][][]).map((x) => x[0]) : [(p.coordinates as number[][][])[0]];
      for (const r of rings) if (r?.length >= 3) outlines.push(r.map(([lng, lat]) => [lat, lng] as [number, number]));
    }
    const entrances = (d?.entrances ?? [])
      .map((e) => ({ lat: e.location?.latitude ?? e.location?.lat, lng: e.location?.longitude ?? e.location?.lng, preferred: [...(e.tags ?? []), ...(e.entranceTags ?? [])].includes("PREFERRED") }))
      .filter((e): e is { lat: number; lng: number; preferred: boolean } => typeof e.lat === "number" && typeof e.lng === "number");
    return { ok: true, outlines, entrances, shape };
  } catch (e) {
    return { ok: false, status: e instanceof Error ? e.message : "failed" };
  }
}

// ---- Shapes, in metres ----
const metresOf = (origin: [number, number]) => {
  const k = Math.cos((origin[0] * Math.PI) / 180);
  return ([la, ln]: [number, number]): [number, number] => [(ln - origin[1]) * 111_320 * k, (la - origin[0]) * 110_540];
};
function inside(o: [number, number][], x: number, y: number) {
  let c = false;
  for (let i = 0, j = o.length - 1; i < o.length; j = i++) {
    const [xi, yi] = o[i];
    const [xj, yj] = o[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
function area(o: [number, number][]) {
  const m = o.map(metresOf(o[0]));
  let s = 0;
  for (let i = 0, j = m.length - 1; i < m.length; j = i++) s += (m[j][0] + m[i][0]) * (m[j][1] - m[i][1]);
  return Math.round(Math.abs(s / 2));
}
// How much two outlines are the same: shared area over the area of either (100: identical).
// Counted on a half-metre grid.
function overlap(a: [number, number][], b: [number, number][]) {
  const to = metresOf(a[0]);
  const A = a.map(to);
  const B = b.map(to);
  const xs = [...A, ...B].map((p) => p[0]);
  const ys = [...A, ...B].map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  // (Coarser for a big pair, so it stays quick.)
  const step = Math.max(0.5, Math.sqrt(((x1 - x0) * (y1 - y0)) / 400_000));
  let na = 0;
  let nb = 0;
  let both = 0;
  for (let x = x0; x <= x1; x += step)
    for (let y = y0; y <= y1; y += step) {
      const ia = inside(A, x, y);
      const ib = inside(B, x, y);
      if (ia) na++;
      if (ib) nb++;
      if (ia && ib) both++;
    }
  const union = na + nb - both;
  return union ? Math.round((100 * both) / union) : 0;
}
