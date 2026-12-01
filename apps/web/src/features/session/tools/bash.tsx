import { useId } from "react";
import type { ToolRow } from "../rows";
import { OutputPlate, OutputTail, ShowInput, TruncatedNote } from "./parts";

/** The shell call's command and the agent's own description of it. */
function shellArgs(row: ToolRow) {
  const a = row.call.args;
  return a.op === "shell"
    ? { command: a.command, description: (a.description ?? "").trim() }
    : { command: "", description: "" };
}

/** Collapsed: the description, then the command muted and truncating on the same line; with no
 *  description, `$ command` (spec §9.2). */
function BashSummary({ row }: { row: ToolRow }) {
  const { command, description } = shellArgs(row);
  if (!description)
    return <span className="min-w-0 flex-1 truncate font-mono text-[0.8125rem]">$ {command}</span>;
  return (
    <>
      <span className="min-w-0 truncate">{description}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-[0.8125rem] text-muted-foreground">
        {command}
      </span>
    </>
  );
}

/** The command adds to the collapsed line when it is multi-line, longer than the row shows at the
 *  usual width (80 characters, the description beside it or not), or was capped. */
const commandAdds = (row: ToolRow, command: string) =>
  command.includes("\n") ||
  command.length > 80 ||
  Object.keys(row.truncated ?? {}).some((k) => k.startsWith("input."));

/** Expanded: the output's tail first, stderr in its own plate, then the command behind "Show input"
 *  when it adds something (spec §9.2). Before the result lands, the command itself. */
function BashBody({ row }: { row: ToolRow }) {
  const { command } = shellArgs(row);
  // The adapter keeps the two apart: `text` is stdout, `detail.stderr` its own plate.
  const output = row.result?.text ?? "";
  const stderr = row.result?.detail?.op === "shell" ? row.result.detail.stderr : undefined;
  const stderrId = useId();
  const input = (
    <>
      <OutputPlate>{`$ ${command}`}</OutputPlate>
      <TruncatedNote row={row} prefix="input." />
    </>
  );
  if (!row.result) return input;
  return (
    <>
      {output.trim() ? (
        <OutputTail text={output} />
      ) : (
        !stderr && <p className="text-[0.8125rem] text-muted-foreground">No output</p>
      )}
      {stderr && (
        // The label names its plate for assistive technology too.
        // biome-ignore lint/a11y/useSemanticElements: a fieldset is for form controls, not an output plate
        <div role="group" aria-labelledby={stderrId}>
          <p id={stderrId} className="text-[0.8125rem] leading-[1.125rem] text-destructive/80">
            stderr
          </p>
          <OutputTail text={stderr} />
        </div>
      )}
      <TruncatedNote row={row} prefix="result." />
      {commandAdds(row, command) && <ShowInput>{input}</ShowInput>}
    </>
  );
}

export const bashRenderer = { Summary: BashSummary, Body: BashBody };
