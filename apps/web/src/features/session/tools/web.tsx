import { Markdown } from "@/components/markdown/markdown";
import type { ToolRow } from "../rows";
import { OutputTail, TruncatedNote } from "./parts";

/** A web call's arguments: a search's query, a fetch's URL. */
const webArgs = (row: ToolRow) => {
  const a = row.call.args;
  return a.op === "web"
    ? { query: a.query ?? "", url: a.url ?? "", prompt: a.prompt ?? "" }
    : { query: "", url: "", prompt: "" };
};

/** A URL's host and path, without scheme, query or fragment; the text itself when it doesn't parse. */
function hostPath(url: string): { host: string; path: string } {
  try {
    const u = new URL(url);
    return { host: u.host, path: u.pathname === "/" ? "" : u.pathname };
  } catch {
    return { host: url, path: "" };
  }
}

/** WebFetch: host + path (spec §9.2); WebSearch: its query. */
function WebSummary({ row }: { row: ToolRow }) {
  const { query, url } = webArgs(row);
  // A search has a query and no URL; a fetch has a URL.
  if (!url) return <span className="min-w-0 flex-1 truncate">{query}</span>;
  const { host, path } = hostPath(url);
  return (
    <span title={url} className="flex min-w-0 flex-1 items-baseline">
      {/* The host shrinks too (at most 60% of the line), so a long one never reaches the chip. */}
      <span className="min-w-0 max-w-[60%] truncate">{host}</span>
      <span className="min-w-0 truncate text-muted-foreground">{path}</span>
    </span>
  );
}

/** The prompt, then the result as tool-output markdown (outside content, spec §9.3). A failure
 *  shows its output as text. */
function WebBody({ row }: { row: ToolRow }) {
  const { prompt } = webArgs(row);
  const result = row.result;
  return (
    <>
      {prompt && (
        <p dir="auto" className="text-[0.8125rem] leading-[1.125rem] text-muted-foreground">
          {prompt}
        </p>
      )}
      {result &&
        (row.state === "failed" ? (
          <OutputTail text={result.text} />
        ) : (
          <Markdown source={result.text} variant="work" untrusted mentions={false} />
        ))}
      <TruncatedNote row={row} prefix="result." />
    </>
  );
}

export const webRenderer = { Summary: WebSummary, Body: WebBody };
