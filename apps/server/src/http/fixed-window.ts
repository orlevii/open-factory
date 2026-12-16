/**
 * An in-memory fixed-window rate limit for one process (ADR 0013): each key may `hit` `limit` times per window of
 * `windowMs`, counted from its first hit. Ended windows are swept at most once a window, so the map stays bounded by
 * the keys seen in the last two windows.
 */
export function createFixedWindowLimiter(o: {
  limit: number;
  windowMs: number;
  now: () => number;
}): { hit(key: string): boolean } {
  const windows = new Map<string, { start: number; count: number }>();
  let lastSweep = o.now();
  return {
    hit(key) {
      const now = o.now();
      if (now - lastSweep >= o.windowMs) {
        for (const [k, w] of windows) if (now - w.start >= o.windowMs) windows.delete(k);
        lastSweep = now;
      }
      const w = windows.get(key);
      if (!w || now - w.start >= o.windowMs) {
        windows.set(key, { start: now, count: 1 });
        return true;
      }
      w.count += 1;
      return w.count <= o.limit;
    },
  };
}
