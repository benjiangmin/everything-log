// Compare's small shared bits (kept out of CompareMaps, which loads only in the browser).

// A building you both went to: where its marker goes, and each of your stops there.
export type Shared = { key: string; at: { lat: number; lng: number }; stops: { id: string; who: 0 | 1; name: string | null; arrived: number; left: number | null }[] };

export const STOP_DOT = 32; // px: a stop's dot, as the Day map draws it (DayMapInner's DOT, on a wide screen)
export const SHARED_ROW = 20; // px: one name's height (as a stop's)
export const SHARED_GAP = 2; // px: between names

// (Each name once, case aside, with who calls it that.)
export function namesAt(stops: Shared["stops"]) {
  const names = new Map<string, Set<0 | 1>>();
  for (const s of stops) {
    const n = s.name ?? "Unnamed stop";
    const k = [...names.keys()].find((x) => x.toLowerCase() === n.toLowerCase()) ?? n;
    names.set(k, (names.get(k) ?? new Set()).add(s.who));
  }
  return [...names.entries()];
}

