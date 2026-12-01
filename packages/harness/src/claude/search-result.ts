import type { SearchResult } from "@open-factory/shared";

/** At most this many files are kept from a result, with the true count beside them (spec §9.1). */
const MAX_FILES = 200;

export type SearchMode = "files" | "content" | "count";

const FOUND = /^Found (\d+) (?:files?|matches|match|lines?)\b/i;
// Count mode's last line: "Found 12 total occurrences across 3 files."
const FOUND_TOTAL = /^Found (\d+) total occurrences? across (\d+) files?\.?$/i;
const NONE = /^No (?:files|matches) found\.?$/i;
const TRUNCATED_NOTE = /^\(Results are truncated/;
// A content hit's file prefix: a path-like token (a slash or an extension, no spaces) and a colon.
const HIT = /^([^\s:]*\/[^\s:]*|[^\s:/]+\.\w+):(.*)$/;
// A count line: the file, a colon, its number of occurrences.
const COUNT = /^(.+):(\d+)$/;

// A one-file search prints no file name: a hit `12:text`, a context line `12-text`.
const BARE_LINE = /^\d+([:-])/;

const NUMBERED_CONTEXT = /-\d+-/g;

/** A context line `<known file>-12-text`: each `-N-` in the line is tried as the end of the file
 *  name, a set lookup each, so the cost follows the line's length, not the number of files. */
function numberedContext(line: string, known: ReadonlySet<string>) {
  for (const m of line.matchAll(NUMBERED_CONTEXT)) {
    const file = line.slice(0, m.index);
    if (known.has(file)) return { file, text: line.slice(file.length + 1) };
  }
  return undefined;
}

/** A context line without line numbers, `<known file>-text`: each dash tried the same way. */
function plainContext(line: string, known: ReadonlySet<string>) {
  for (let i = line.indexOf("-"); i >= 0; i = line.indexOf("-", i + 1)) {
    const file = line.slice(0, i);
    if (known.has(file)) return { file, text: line.slice(i + 1) };
  }
  return undefined;
}

/** Content mode: matches read `path:12:text`, context lines `path-12-text` with `--` between
 *  blocks. A numbered context line of a file seen on a match comes first (its text may hold a
 *  colon); then a match, so `a.ts-old.ts:3:x` stays a match; then an unnumbered context line.
 *  A line that is none of these (a multiline match's continuation, a path with spaces, `Makefile:3:x`)
 *  lands in the unnamed group, file "", as a match. Only when no line at all is a hit or context
 *  is the output not a content result: undefined. */
function parseContent(lines: string[], found: number | undefined): SearchResult | undefined {
  const known = new Set<string>();
  for (const line of lines) {
    const m = HIT.exec(line);
    if (m?.[1]) known.add(m[1]);
  }
  const groups: { file: string; lines: { text: string; match: boolean }[] }[] = [];
  let count = 0;
  let recognised = 0;
  for (const line of lines) {
    if (line === "--") continue; // the separator between context blocks
    const numbered = numberedContext(line, known);
    const hit = numbered ? undefined : HIT.exec(line);
    let ctx = numbered ?? (hit ? undefined : plainContext(line, known));
    // With no file-prefixed hit anywhere, `12:text` and `12-text` lines are one file's hits and context.
    const bare = known.size === 0 && !ctx && !hit ? BARE_LINE.exec(line) : null;
    if (bare?.[1] === "-") ctx = { file: "", text: line };
    if (ctx || hit || bare) recognised++;
    const m = ctx ? undefined : hit;
    const file = ctx?.file ?? m?.[1] ?? "";
    const entry = { text: ctx?.text ?? (m ? (m[2] ?? "") : line), match: !ctx };
    if (entry.match) count++;
    const last = groups.at(-1);
    if (last && last.file === file) last.lines.push(entry);
    else groups.push({ file, lines: [entry] });
  }
  // Nothing recognised as a hit or context: the output is not a content result (an error, say).
  if (lines.length > 0 && recognised === 0) return undefined;
  return { kind: "content", count: found ?? count, groups };
}

/** Count mode: `path:N` lines and a closing "Found N total occurrences across M files." */
function parseCounts(lines: string[]): SearchResult {
  let total: number | undefined;
  let fileCount: number | undefined;
  const files: { file: string; n?: number }[] = [];
  let sum = 0;
  for (const line of lines) {
    const t = FOUND_TOTAL.exec(line.trim());
    if (t) {
      total = Number(t[1]);
      fileCount = Number(t[2]);
      continue;
    }
    const m = COUNT.exec(line);
    if (m) sum += Number(m[2]);
    if (files.length < MAX_FILES)
      files.push(m ? { file: m[1] ?? "", n: Number(m[2]) } : { file: line });
  }
  return { kind: "counts", count: total ?? sum, fileCount: fileCount ?? files.length, files };
}

/** Grep and Glob results carry no meta: their count and file list come from `content` (spec §9.1).
 *  The count is "Found N files" when the first line says so, else the line count. Files and count
 *  output always parse (unexpected count lines become plain lines); content output that is not
 *  no line of it is `path:line` or context shaped (an error, say) parses to undefined, so the caller
 *  shows the raw text instead; a stray line among hits keeps its groups. */
export function parseSearch(content: string, mode: SearchMode): SearchResult | undefined {
  let lines = content
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((l) => l.trim() && !TRUNCATED_NOTE.test(l.trim()));
  let found: number | undefined;
  const first = lines[0]?.trim() ?? "";
  if (NONE.test(first)) lines = [];
  else if (mode !== "count") {
    const m = FOUND.exec(first);
    if (m) {
      found = Number(m[1]);
      lines = lines.slice(1);
    }
  }
  if (mode === "count") return parseCounts(lines);
  if (mode === "content") return parseContent(lines, found);
  return { kind: "files", count: found ?? lines.length, files: lines.slice(0, MAX_FILES) };
}
