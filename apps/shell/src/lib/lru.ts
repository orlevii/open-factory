import { liveFrameCap } from "./limits.ts";

/**
 * Marks `host` as the most recently used live frame. `live` is most recent first; whatever falls beyond `cap` is
 * evicted (least recent last). Pure: the input is never changed.
 */
export function touchLru(
  live: readonly string[],
  host: string,
  cap: number = liveFrameCap(),
): { live: string[]; evicted: string[] } {
  const next = [host, ...live.filter((h) => h !== host)];
  return { live: next.slice(0, cap), evicted: next.slice(cap) };
}
