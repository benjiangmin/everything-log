// How long one thing plays for in a walk back through a day (Reflect, Compare): a long stretch
// plays for longer, but much less than in proportion (so a whole morning's class doesn't drag),
// a short thing still gets a few seconds to be seen, a trip at least five (its route walked), and
// untracked time a little less.
export function playFor(ms: number, moving: boolean, gap: boolean) {
  const min = ms / 60_000;
  let t = Math.min(6500, Math.max(2600, 2400 + 1100 * Math.log2(1 + min / 20)));
  if (moving) t = Math.max(t, 5200);
  if (gap) t = Math.max(2200, t * 0.7);
  return t;
}

// Smooth in, smooth out: the playhead eases between the ends of each thing.
export const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
