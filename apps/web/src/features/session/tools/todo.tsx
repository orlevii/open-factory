import type { PlanStep } from "@open-factory/shared";
import { Check } from "lucide-react";
import type { ToolRow } from "../rows";

/** The checklist is the call's `args.steps` (a plan update's result carries nothing, spec §9.1);
 *  steps without text are skipped. */
const stepsOf = (row: ToolRow): PlanStep[] | undefined =>
  row.call.args.op === "plan" ? row.call.args.steps.filter((t) => t.text.trim()) : undefined;

/** "Updated plan · 3/7 done". */
function TodoSummary({ row }: { row: ToolRow }) {
  const todos = stepsOf(row);
  const done = todos?.filter((t) => t.status === "completed").length ?? 0;
  return (
    <span className="min-w-0 flex-1 truncate">
      Updated plan
      {todos && todos.length > 0 && (
        <span className="text-muted-foreground">
          {" "}
          · {done}/{todos.length} done
        </span>
      )}
    </span>
  );
}

/** Each box's state in words, for assistive tech; the box itself is decoration. */
const STATUS = { completed: "Done", in_progress: "In progress", pending: "To do" } as const;

/** The checklist, read-only: graphite boxes, filled when done, half-filled in progress. Not
 *  checkboxes (nothing here can be ticked): each item says its state to a screen reader. */
export function PlanSteps({ steps }: { steps: readonly PlanStep[] }) {
  if (steps.length === 0) return null;
  return (
    <ul className="space-y-1">
      {steps.map((t, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a static list; items may repeat
        <li key={i} data-status={t.status} className="flex items-start gap-2 text-sm leading-5">
          <span
            aria-hidden="true"
            className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-primary ${t.status === "completed" ? "bg-primary text-primary-foreground" : ""}`}
          >
            {t.status === "completed" ? (
              <Check className="size-3" strokeWidth={3} />
            ) : t.status === "in_progress" ? (
              <span className="size-2 rounded-[2px] bg-primary" />
            ) : null}
          </span>
          <span
            dir="auto"
            className={`min-w-0 [overflow-wrap:anywhere] ${t.status === "completed" ? "text-muted-foreground" : ""}`}
          >
            <span className="sr-only">{STATUS[t.status]}: </span>
            {t.text}
          </span>
        </li>
      ))}
    </ul>
  );
}

function TodoBody({ row }: { row: ToolRow }) {
  return <PlanSteps steps={stepsOf(row) ?? []} />;
}

export const todoRenderer = { Summary: TodoSummary, Body: TodoBody };
