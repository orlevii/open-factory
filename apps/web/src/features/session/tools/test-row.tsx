import type { AnyEvent, ToolArgs, ToolDetail } from "@open-factory/shared";
import { QueryClientProvider } from "@tanstack/react-query";
import { screen } from "@testing-library/react";
import { useState } from "react";
import { createQueryClient } from "@/lib/query-client";
import { se, toolCallEv } from "@/test/session-fixtures";
import { buildRows, type ToolRow } from "../rows";
import { ToolCallRow } from "../tool-call-row";

/** Test helper: one tool call (and its result when `result` is given) as the timeline builds it.
 *  `args` is derived from the Claude-shaped name and input by `toolCallEv`, unless `args` is given;
 *  the result is neutral: its `text` (stdout) and `detail`, as the adapter sends them. */
export function toolRow(
  name: string,
  input: unknown,
  result?: { text: string; isError?: boolean; detail?: ToolDetail },
  args?: ToolArgs,
): ToolRow {
  const events: AnyEvent[] = [
    toolCallEv({ type: "tool_call", callId: "tu1", name, input, ...(args ? { args } : {}) }),
  ];
  if (result)
    events.push({
      type: "tool_result",
      callId: "tu1",
      text: result.text,
      isError: result.isError ?? false,
      ...(result.detail ? { detail: result.detail } : {}),
    });
  const row = buildRows(events.map((e) => se(e))).rows[0];
  if (row?.kind !== "tool") throw new Error("no tool row");
  return row;
}

/** Test helper: the row as the timeline renders it (`data-row` on its own button, the body its
 *  sibling), toggling like the timeline does. */
export function RowHarness({ row, open = false }: { row: ToolRow; open?: boolean }) {
  const [expanded, setExpanded] = useState(open);
  // One client per mounted harness, so a test never reads what another left in the cache.
  const [qc] = useState(() => createQueryClient({ queries: { retry: false } }));
  return (
    <QueryClientProvider client={qc}>
      <ToolCallRow
        row={row}
        expanded={expanded}
        onToggle={() => setExpanded((x) => !x)}
        rowProps={{ "data-row": row.key }}
      />
    </QueryClientProvider>
  );
}

/** The row's toggle (its collapsed line). */
export const rowToggle = () => screen.getAllByRole("button")[0] as HTMLElement;
