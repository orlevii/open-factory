import { safeDecode } from "@/lib/safe-decode";

/** "a/b" → ["a", "b"]; "" → []. */
export const segmentsOf = (path: string): string[] => path.split("/").filter((s) => s !== "");

export const joinPath = (segments: string[]): string => segments.join("/");

/** "a/b" → "a"; "a" → "". */
export const parentOf = (path: string): string => joinPath(segmentsOf(path).slice(0, -1));

/** "a/b" → "b"; "" → "". */
export const nameOf = (path: string): string => segmentsOf(path).at(-1) ?? "";

/** "a/b/c" → ["", "a", "a/b"]: the root and each folder above the path, not the path itself. */
export const ancestorsOf = (path: string): string[] => {
  const segments = segmentsOf(path);
  return segments.map((_, i) => joinPath(segments.slice(0, i)));
};

/** The splat for the router: each segment encodeURIComponent'd once, joined by "/". */
export const toSplat = (path: string): string =>
  segmentsOf(path)
    .map((s) => encodeURIComponent(s))
    .join("/");

/** Decodes each segment of a router splat back into a path. */
export const fromSplat = (splat: string | undefined): string =>
  joinPath(segmentsOf(splat ?? "").map(safeDecode));

/** The value for a `?path=` query parameter. */
export const apiPath = (path: string): string => encodeURIComponent(path);
