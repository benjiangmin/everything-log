import { metres, type Spot } from "./trips";

// How much each dot counts for, in "old dots". Until Dec 2026 the phone sent a dot every 10 m or
// 30 s; walks now get one every 4 m or 10 s (to see which corner you crossed at). Those extra
// dots are the same GPS, so they aren't extra evidence: three dots 4 m apart say about what one
// said before, wobble and all. So anything that adds dots up (which side of the street, how long
// a run of dots was off the map, how many dots back a stretch) counts each by the ground (or time)
// it covers: 10 m or 30 s is one dot, closer is a part of one. Old days' dots come out at about 1
// each, so the rules still read them the same.
export function dotWorth(dots: (Spot & { t: number })[]): number[] {
  return dots.map((d, i) => {
    const a = dots[i - 1];
    const b = dots[i + 1];
    let m = 0;
    let s = 0;
    let n = 0;
    if (a) { m += metres(a, d); s += (d.t - a.t) / 1000; n++; }
    if (b) { m += metres(d, b); s += (b.t - d.t) / 1000; n++; }
    if (!n) return 1;
    return Math.min(1, Math.max(m / n / 10, s / n / 30));
  });
}

export const worthOf = (ws: number[]) => ws.reduce((t, x) => t + x, 0);
