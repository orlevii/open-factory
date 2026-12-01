import type { SearchResult } from "@open-factory/shared";
import { useState } from "react";
import type { ToolRow } from "../rows";
import { ExpandButton, OutputTail } from "./parts";

/** Shown before "Show all": the first 20 files, or 20 content hits. */
const SHOW = 20;

type SearchMode = "files" | "content" | "count";

const str = (v: unknown) => (typeof v === "string" ? v : "");
function searchInput(row: ToolRow) {
  const i = (row.call.input ?? {}) as Record<string, unknown>;
  return {
    pattern: str(i.pattern),
    path: str(i.path),
    mode: (row.call.name === "Grep" && (i.output_mode === "content" || i.output_mode === "count")
      ? i.output_mode
      : "files") as SearchMode,
  };
}

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function countLabel(r: SearchResult): string {
  if (r.kind === "files") return r.count === 0 ? "no files" : counted(r.count, "file", "files");
  if (r.count === 0) return "no matches";
  const matches = counted(r.count, "match", "matches");
  return r.kind === "counts" ? `${matches} in ${counted(r.fileCount, "file", "files")}` : matches;
}

// TEMP (T-8 Task 4): the parser moved to packages/harness/src/claude/search-result.ts. Until Task 9
// feeds the parsed result from the row's op detail, the web shows no count and no hit list.
function useParsed(_row: ToolRow): SearchResult | undefined {
  return undefined;
}

/** "pattern in path · 6 files" (spec §9.2); the pattern alone while running. */
function SearchSummary({ row }: { row: ToolRow }) {
  const { pattern, path } = searchInput(row);
  const parsed = useParsed(row);
  return (
    <span className="flex min-w-0 flex-1 items-baseline whitespace-pre">
      <span className="min-w-0 truncate font-mono text-[0.8125rem]">{pattern}</span>
      {path && (
        <>
          <span className="shrink-0 text-muted-foreground"> in </span>
          <span className="min-w-0 truncate font-mono text-[0.8125rem]">{path}</span>
        </>
      )}
      {parsed && <span className="shrink-0 text-muted-foreground"> · {countLabel(parsed)}</span>}
    </span>
  );
}

const ROW = "font-mono text-[0.8125rem] leading-[1.125rem] [overflow-wrap:anywhere]";

function FileList({ result }: { result: Extract<SearchResult, { kind: "files" }> }) {
  const [all, setAll] = useState(false);
  const shown = all ? result.files : result.files.slice(0, SHOW);
  const more = result.count - result.files.length;
  return (
    <div>
      <ul className="space-y-0.5">
        {shown.map((f, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a static list; paths may repeat
          <li key={i} className={ROW}>
            {f}
          </li>
        ))}
      </ul>
      {all
        ? more > 0 && (
            <p className="text-[0.8125rem] leading-[1.125rem] text-muted-foreground">
              and {more} more
            </p>
          )
        : result.count > shown.length && (
            <ExpandButton onExpand={() => setAll(true)}>Show all {result.count} files</ExpandButton>
          )}
    </div>
  );
}

function CountList({ result }: { result: Extract<SearchResult, { kind: "counts" }> }) {
  const [all, setAll] = useState(false);
  const shown = all ? result.files : result.files.slice(0, SHOW);
  return (
    <div>
      <ul className="space-y-0.5">
        {shown.map((f, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a static list; paths may repeat
          <li key={i} className={ROW}>
            {f.file}
            {f.n !== undefined && <span className="text-muted-foreground"> · {f.n}</span>}
          </li>
        ))}
      </ul>
      {!all && result.files.length > shown.length && (
        <ExpandButton onExpand={() => setAll(true)}>
          Show all {result.files.length} files
        </ExpandButton>
      )}
    </div>
  );
}

/** Content hits under their file; context lines dimmer. The first 20 lines, then "Show all". */
function HitList({ result }: { result: Extract<SearchResult, { kind: "content" }> }) {
  const [all, setAll] = useState(false);
  let budget = all ? Number.POSITIVE_INFINITY : SHOW;
  let total = 0;
  const groups: typeof result.groups = [];
  for (const g of result.groups) {
    total += g.lines.length;
    if (budget <= 0) continue;
    const lines = g.lines.slice(0, budget);
    budget -= lines.length;
    groups.push({ file: g.file, lines });
  }
  const shown = groups.reduce((n, g) => n + g.lines.length, 0);
  return (
    <div className="space-y-1.5">
      {groups.map((g, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a static list; a file may recur
        <div key={i}>
          {g.file && <p className={`${ROW} text-foreground`}>{g.file}</p>}
          {g.lines.map((l, j) => (
            <p
              // biome-ignore lint/suspicious/noArrayIndexKey: a static list
              key={j}
              data-context={l.match ? undefined : ""}
              className={`${ROW} ${g.file ? "pl-4" : ""} text-muted-foreground ${l.match ? "" : "opacity-70"}`}
            >
              {l.text}
            </p>
          ))}
        </div>
      ))}
      {!all && total > shown && (
        <ExpandButton onExpand={() => setAll(true)}>
          Show all {counted(result.count, "match", "matches")}
        </ExpandButton>
      )}
    </div>
  );
}

/** The first 20 files (mono rows), "Show all N files"; content hits grouped by file. A failure shows
 *  its output. */
function SearchBody({ row }: { row: ToolRow }) {
  const parsed = useParsed(row);
  if (row.state === "failed" && row.result) return <OutputTail text={row.result.content} />;
  if (!parsed || parsed.count === 0) return null;
  if (parsed.kind === "files") return <FileList result={parsed} />;
  if (parsed.kind === "counts") return <CountList result={parsed} />;
  return <HitList result={parsed} />;
}

export const searchRenderer = { Summary: SearchSummary, Body: SearchBody };
