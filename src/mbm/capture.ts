// A day saved as a route test (tests/routes): its stops, dots, entries and trails, and every
// answer the map got while drawing it from scratch (the route server's, Google's directions, the
// map's buildings and streets), so the tests can draw it again offline, exactly the same. On the
// Day page: window.__mbmCapture() in the browser's console, which downloads it. Only you have it:
// it's where you went that day.
import { drawDayFresh, type DayInput } from "./draw";
import { forgetBetween, knownBetween } from "./buildings";

export type Fixture = Omit<DayInput, "now"> & { day: string; tz: string; capturedAt: number; net: Record<string, { status: number; body: unknown }>; between: [string, boolean][]; engine: string; drawn: Record<string, [number, number][][]> };

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

export async function captureDay(d: Omit<DayInput, "now"> & { day: string; tz: string; engine: string }): Promise<Fixture> {
  const net: Fixture["net"] = {};
  const now = Date.now();
  forgetBetween();
  // Every answer from the map's servers while it draws (the same key the tests look them up by).
  const realFetch = window.fetch;
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await realFetch(input, init);
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    // (Any server but this site and your database: the route server, Google's directions, the map's
    // buildings, and the Overpass mirrors that answer "is there a building in between?".)
    // (And a server's "can't do that one" (400): the website answers it differently, e.g. the plain
    // match instead of the detailed one, so the tests need to hear it too, not a "busy".)
    if ((res.ok || res.status === 400) && /^https?:/.test(url) && !url.startsWith(location.origin) && !/supabase\.co/.test(url)) {
      const body = typeof init?.body === "string" ? init.body : undefined;
      try {
        const json = await res.clone().json();
        net[hex(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(`${url}\n${body ?? ""}`)))] = { status: res.status, body: json };
      } catch {}
    }
    return res;
  };
  // From scratch: nothing this browser kept from drawing before (or it'd never ask the servers).
  const getItem = Storage.prototype.getItem;
  const setItem = Storage.prototype.setItem;
  Storage.prototype.getItem = function (k: string) {
    return k.startsWith("mbm-") ? null : getItem.call(this, k);
  };
  Storage.prototype.setItem = function (k: string, v: string) {
    if (!k.startsWith("mbm-")) setItem.call(this, k, v);
  };
  // (And what it drew here, so the tests can check they draw the same thing outside a browser.)
  const drawn: Fixture["drawn"] = {};
  try {
    for (const t of await drawDayFresh({ visits: d.visits, points: d.points, blocks: d.blocks, cells: d.cells, now }))
      drawn[t.key] = t.pieces.map((p) => p.path.map((s) => [+s.lat.toFixed(6), +s.lng.toFixed(6)] as [number, number]));
  } finally {
    window.fetch = realFetch;
    Storage.prototype.getItem = getItem;
    Storage.prototype.setItem = setItem;
  }
  return { day: d.day, tz: d.tz, engine: d.engine, capturedAt: now, visits: d.visits, points: d.points, blocks: d.blocks, cells: d.cells, net, between: knownBetween(), drawn };
}

export function download(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
