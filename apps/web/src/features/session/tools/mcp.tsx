import { useMemo } from "react";
import { Markdown } from "@/components/markdown/markdown";
import type { ToolRow } from "../rows";
import { McpName } from "./mcp-name";
import { isBinary } from "./output";
import { OutputPlate, OutputTail, TruncatedNote } from "./parts";

/** The arguments that say what a call is about, first: stored inputs come back in jsonb's key order
 *  (by length), not the agent's, so "first" alone would often pick `base` over `title`. */
const PREFERRED = ["title", "name", "query", "description", "path", "url"];
const rank = (k: string) => {
  const i = PREFERRED.indexOf(k);
  return i < 0 ? PREFERRED.length : i;
};

/** The input's entries, the preferred keys first; the rest keep their order (a stable sort). */
const entriesOf = (input: unknown): [string, unknown][] =>
  input && typeof input === "object" && !Array.isArray(input)
    ? Object.entries(input).sort(([a], [b]) => rank(a) - rank(b))
    : [];

/** "server · tool" (the server truncates first), then the telling string argument, muted (spec
 *  §9.2). The name isn't capped at 60%: the argument shrinking first is what keeps the tool readable
 *  at 320px. */
function McpSummary({ row }: { row: ToolRow }) {
  const { args } = row.call;
  const first = entriesOf(args.op === "mcp" ? args.arguments : undefined).find(
    ([, v]) => typeof v === "string",
  )?.[1] as string | undefined;
  return (
    <>
      {/* The name keeps its width as long as it can; the argument takes only the room it leaves
          (flex-basis 0), so at narrow widths it gives way first. */}
      {args.op === "mcp" && (
        <McpName
          server={args.server}
          tool={args.tool}
          title={`${args.server} · ${args.tool}`}
          className="font-mono"
        />
      )}
      {first && (
        <span className="min-w-0 flex-1 basis-0 truncate text-[0.8125rem] text-muted-foreground">
          {first}
        </span>
      )}
    </>
  );
}

/** A JSON result, pretty-printed; undefined when the text isn't a JSON object or array. */
function asJson(text: string): string | undefined {
  const t = text.trim();
  if (!t.startsWith("{") && !t.startsWith("[")) return undefined;
  try {
    return JSON.stringify(JSON.parse(t), null, 2);
  } catch {
    return undefined;
  }
}

/** The input as a key/value list: strings as text, anything else as JSON. */
function InputList({ input }: { input: unknown }) {
  const entries = entriesOf(input);
  if (entries.length === 0) return null;
  return (
    <dl className="grid grid-cols-[minmax(0,max-content)_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-[0.8125rem] leading-[1.125rem]">
      {entries.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="truncate font-mono text-muted-foreground">{k}</dt>
          <dd
            dir="auto"
            className={`line-clamp-6 whitespace-pre-wrap [overflow-wrap:anywhere] ${typeof v === "string" ? "" : "font-mono"}`}
          >
            {typeof v === "string" ? v : JSON.stringify(v)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The result: tool-output markdown when it reads as text (outside content, spec §9.3); JSON and
 *  binary output stay text in a plate. */
function McpResult({ text }: { text: string }) {
  const json = useMemo(() => asJson(text), [text]);
  if (json !== undefined) return <OutputPlate>{json}</OutputPlate>;
  if (isBinary(text)) return <OutputTail text={text} />;
  if (!text.trim()) return null;
  return <Markdown source={text} variant="work" untrusted mentions={false} />;
}

/** Expanded: the result first, then the input as a key/value list. A failure shows its output. */
function McpBody({ row }: { row: ToolRow }) {
  const result = row.result;
  return (
    <>
      {result &&
        (row.state === "failed" ? (
          <OutputTail text={result.text} />
        ) : (
          <McpResult text={result.text} />
        ))}
      <TruncatedNote row={row} prefix="result." />
      <InputList input={row.call.args.op === "mcp" ? row.call.args.arguments : undefined} />
      <TruncatedNote row={row} prefix="input." />
    </>
  );
}

export const mcpRenderer = { Summary: McpSummary, Body: McpBody };
