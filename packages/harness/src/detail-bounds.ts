import type { Hunk, SearchResult } from "@open-factory/shared";

/*
 * Harness-neutral bounds on a tool's detail (spec §9.1), so a large file or output is cut the same way whichever
 * harness ran the tool.
 */

/** Spec §9.1: detail stays small whatever the tool printed. */
export const HUNKS_CAP_BYTES = 32 * 1024;
export const STDERR_CAP_BYTES = 16 * 1024;
const enc = new TextEncoder();
const dec = new TextDecoder();

/** The last `cap` bytes of UTF-8 at most, never splitting a code point: a failing command's
 *  stderr ends with the error that matters. */
export function tailBytes(s: string, cap: number): string {
  const bytes = enc.encode(s);
  if (bytes.length <= cap) return s;
  let start = bytes.length - cap;
  while (start < bytes.length && ((bytes[start] ?? 0) & 0xc0) === 0x80) start++; // skip continuation bytes
  return dec.decode(bytes.subarray(start));
}

/** Hunks in order until the array would pass 32 KiB serialized; the rest is dropped and marked. */
export function boundedHunks<T>(patch: T[]): { hunks: T[]; partial?: true } {
  const hunks: T[] = [];
  let size = 2; // "[]"
  for (const h of patch) {
    const add = enc.encode(JSON.stringify(h)).length + (hunks.length ? 1 : 0); // "," between
    if (size + add > HUNKS_CAP_BYTES) return { hunks, partial: true };
    size += add;
    hunks.push(h);
  }
  return { hunks };
}

/** One hunk (a created or deleted file's), its lines cut to fit the cap (its line counts stay the full ones). */
export function boundedHunk(hunk: Hunk | undefined): { hunks: Hunk[]; partial?: true } {
  if (!hunk) return { hunks: [] };
  const fits = (h: Hunk) => enc.encode(JSON.stringify([h])).length <= HUNKS_CAP_BYTES;
  if (fits(hunk)) return { hunks: [hunk] };
  let lo = 0;
  let hi = hunk.lines.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (fits({ ...hunk, lines: hunk.lines.slice(0, mid) })) lo = mid;
    else hi = mid - 1;
  }
  return { hunks: [{ ...hunk, lines: hunk.lines.slice(0, lo) }], partial: true };
}

const jsonBytes = (v: unknown) => enc.encode(JSON.stringify(v)).length;

/** A Read's parsed lines cut to the cap (as hunks are): the first lines that fit, `partial` when some were dropped. */
export function boundedLines<T>(lines: T[] | undefined): { lines?: T[]; partial?: true } {
  if (!lines) return {};
  if (jsonBytes(lines) <= HUNKS_CAP_BYTES) return { lines };
  let size = 2;
  let n = 0;
  for (const l of lines) {
    size += jsonBytes(l) + 1;
    if (size > HUNKS_CAP_BYTES) break;
    n++;
  }
  return { lines: lines.slice(0, n), partial: true };
}

/** A content search's groups cut to the cap: the first lines that fit (the count stays the true one). */
export function boundedSearch(result: SearchResult): SearchResult {
  if (result.kind !== "content" || jsonBytes(result.groups) <= HUNKS_CAP_BYTES) return result;
  const groups: typeof result.groups = [];
  let size = 2;
  for (const g of result.groups) {
    const lines: typeof g.lines = [];
    size += jsonBytes({ file: g.file, lines: [] }) + 1;
    for (const l of g.lines) {
      size += jsonBytes(l) + 1;
      if (size > HUNKS_CAP_BYTES)
        return { ...result, groups: lines.length ? [...groups, { ...g, lines }] : groups };
      lines.push(l);
    }
    groups.push({ ...g, lines });
  }
  return { ...result, groups };
}
