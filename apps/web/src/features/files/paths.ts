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

/** The value for a `?path=` query parameter. */
export const apiPath = (path: string): string => encodeURIComponent(path);
