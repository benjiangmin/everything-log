import { contains, SERVERS, type Outline } from "./buildings";

// A name for a stop that has none (not one of your places, and the phone didn't name it), from
// OpenStreetMap, in this order:
//   1. a named place (a shop, café, library…) inside the building you were in, the closest;
//   2. the building's own name;
//   3. outdoors (no building): a named place right by the spot;
//   4. the street address (OpenStreetMap's Nominatim);
//   5. the coordinates.
// undefined: OpenStreetMap couldn't be reached just now (try again next time).

// Things with a name that aren't somewhere you'd go (street furniture, parking and the like).
const NOT_A_PLACE = new Set([
  "parking", "parking_entrance", "parking_space", "bicycle_parking", "motorcycle_parking", "bench", "waste_basket",
  "waste_disposal", "recycling", "vending_machine", "post_box", "telephone", "atm", "charging_station", "fountain",
  "drinking_water", "shelter", "toilets", "bus_station", "taxi", "clock", "loading_dock", "grit_bin",
]);
const KINDS = ["amenity", "shop", "tourism", "leisure", "office", "craft", "healthcare", "club"];

type El = { type: string; tags?: Record<string, string>; lat?: number; lon?: number; center?: { lat: number; lon: number } };

const metres = (a: [number, number], b: [number, number]) => {
  const x = (b[1] - a[1]) * Math.cos((a[0] * Math.PI) / 180) * 111320;
  const y = (b[0] - a[0]) * 110540;
  return Math.hypot(x, y);
};

async function osmAround(lat: number, lng: number, within: number): Promise<El[] | undefined> {
  const at = `around:${within},${lat.toFixed(6)},${lng.toFixed(6)}`;
  const q = `[out:json][timeout:8];nwr(${at})[name];out tags center;`;
  for (const server of SERVERS) {
    try {
      const res = await fetch(`${server}?data=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(9000), cache: "no-store" });
      if (!res.ok) continue;
      const body = (await res.json()) as { remark?: string; elements?: El[] };
      if (body.remark || !Array.isArray(body.elements)) continue;
      return body.elements;
    } catch {
      // next server
    }
  }
  return undefined;
}

async function address(lat: number, lng: number): Promise<string | null | undefined> {
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}`, {
      // (Nominatim asks every app to say who it is.)
      headers: { "User-Agent": "MinuteByMinute/1.0 (https://minutexminute.com)", "Accept-Language": "en" },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!res.ok) return undefined;
    const body = (await res.json()) as { error?: string; address?: Record<string, string> };
    const a = body.address;
    if (!a) return null;
    const road = a.road ?? a.pedestrian ?? a.footway ?? a.path ?? a.cycleway;
    if (road) return a.house_number ? `${a.house_number} ${road}` : road;
    return a.neighbourhood ?? a.suburb ?? a.hamlet ?? a.village ?? null;
  } catch {
    return undefined;
  }
}

export async function stopName(lat: number, lng: number, building: Outline | null): Promise<string | undefined> {
  const here: [number, number] = [lat, lng];
  const els = await osmAround(lat, lng, building ? 60 : 25);
  if (els === undefined) return undefined;
  const spot = (e: El): [number, number] | null => (e.center ? [e.center.lat, e.center.lon] : e.lat != null && e.lon != null ? [e.lat, e.lon] : null);
  const named = els.filter((e) => e.tags?.name?.trim());
  const place = (e: El) => KINDS.some((k) => e.tags?.[k] && !NOT_A_PLACE.has(e.tags[k]));
  const closest = (list: El[]) =>
    list
      .map((e) => ({ e, at: spot(e) }))
      .filter((x): x is { e: El; at: [number, number] } => !!x.at)
      .sort((a, b) => metres(here, a.at) - metres(here, b.at))[0];
  if (building) {
    // 1. A place inside your building (its pin within it), the closest to you.
    const inside = closest(named.filter((e) => place(e) && e.tags?.building == null && spot(e) && contains(building, ...spot(e)!)));
    if (inside) return inside.e.tags!.name!.trim();
    // 2. The building's own name (a named building, or a place drawn as the building, in it).
    const own = closest(named.filter((e) => e.type !== "node" && spot(e) && contains(building, ...spot(e)!)));
    if (own) return own.e.tags!.name!.trim();
  } else {
    // 3. Outdoors: a named place right by you.
    const by = closest(named.filter(place));
    if (by && metres(here, by.at) <= 15) return by.e.tags!.name!.trim();
  }
  // 4. The address. 5. The coordinates.
  const addr = await address(lat, lng);
  if (addr === undefined) return undefined;
  return addr ?? `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}
