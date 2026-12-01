import type { ToolArgs } from "@open-factory/shared";
import { CodePlate } from "../quiet-line";
import type { ToolRow } from "../rows";
import { TruncatedNote } from "./parts";

/** One-line summary: a command, else a file path, pattern, URL or description, else the first string
 *  of the input. */
export const toolSummary = (args: ToolArgs, input: unknown): string => {
  if (args.op === "shell") return args.command;
  const i = (input ?? {}) as Record<string, unknown>;
  for (const k of ["file_path", "path", "pattern", "url", "description"]) {
    const v = i[k];
    if (typeof v === "string") return v;
  }
  const first = Object.values(i).find((v) => typeof v === "string");
  return typeof first === "string" ? first : "";
};

/** The tool's name (an identifier, so mono; at most 60% of the line, the full name in its title),
 *  then its one-line summary, muted. */
function GenericSummary({ row }: { row: ToolRow }) {
  const { name, input, args } = row.call;
  return (
    <>
      <span title={name} className="min-w-0 max-w-[60%] shrink-0 truncate font-mono">
        {name}
      </span>
      <span className="min-w-0 flex-1 truncate font-mono text-[0.8125rem] text-muted-foreground">
        {toolSummary(args, input)}
      </span>
    </>
  );
}

/** Today's body: the input as JSON, then the result, each in a capped plate. */
function GenericBody({ row }: { row: ToolRow }) {
  return (
    <>
      <CodePlate>{JSON.stringify(row.call.input, null, 2)}</CodePlate>
      <TruncatedNote row={row} prefix="input." />
      {row.result && <CodePlate>{row.result.text}</CodePlate>}
      <TruncatedNote row={row} prefix="result." />
    </>
  );
}

/** Unknown tools, and tools whose renderer needs detail a result doesn't carry (spec §9.2). */
export const genericRenderer = { Summary: GenericSummary, Body: GenericBody };
