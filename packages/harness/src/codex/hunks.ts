import type { Hunk } from "@open-factory/shared";

/** A file's lines; a final newline ends the last line rather than starting an empty one. */
const linesOf = (text: string): string[] => {
  if (text === "") return [];
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
};

/** A created file (F9: an `add`'s `diff` is the raw new content) as one all-added hunk. */
export function hunksFromAdd(content: string): Hunk[] {
  const lines = linesOf(content);
  if (lines.length === 0) return [];
  return [
    {
      oldStart: 0,
      oldLines: 0,
      newStart: 1,
      newLines: lines.length,
      lines: lines.map((l) => `+${l}`),
    },
  ];
}

/** A deleted file (its `diff` taken as the old content) as one all-removed hunk. */
export function hunksFromDelete(content: string): Hunk[] {
  const lines = linesOf(content);
  if (lines.length === 0) return [];
  return [
    {
      oldStart: 1,
      oldLines: lines.length,
      newStart: 0,
      newLines: 0,
      lines: lines.map((l) => `-${l}`),
    },
  ];
}

const HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/**
 * An `update`'s bare unified hunks (F9: `@@ -1 +1 @@\n-alpha\n+beta\n`, no file headers). Text before the first
 * `@@` header (file headers, garbage) is skipped, so anything that isn't a diff gives no hunks. Never throws.
 */
export function hunksFromUpdate(diff: string): Hunk[] {
  const out: Hunk[] = [];
  let cur: Hunk | undefined;
  for (const line of linesOf(diff)) {
    const h = HEADER.exec(line);
    if (h) {
      cur = {
        oldStart: Number(h[1]),
        oldLines: h[2] === undefined ? 1 : Number(h[2]),
        newStart: Number(h[3]),
        newLines: h[4] === undefined ? 1 : Number(h[4]),
        lines: [],
      };
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    // Some writers drop the space of an empty context line.
    if (line === "") cur.lines.push(" ");
    else if (" +-\\".includes(line[0] ?? "")) cur.lines.push(line);
  }
  return out;
}
