import type { PlanStep } from "@open-factory/shared";
import { render, screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import { resetSeq } from "@/test/session-fixtures";
import { RowHarness, rowToggle, toolRow } from "./test-row";

beforeEach(() => resetSeq());

const steps: PlanStep[] = [
  { text: "Read the spec", status: "completed" },
  { text: "Write tests", status: "completed" },
  { text: "Implement", status: "completed" },
  { text: "Run the suite", status: "in_progress" },
  { text: "Typecheck", status: "pending" },
  { text: "Lint", status: "pending" },
  { text: "Commit", status: "pending" },
];
const RESULT = "Todos have been modified successfully.";
/** A plan call: the checklist is the call's `args.steps`; the result carries nothing. */
const planRow = (s: PlanStep[]) =>
  toolRow("TodoWrite", {}, { op: "plan", steps: s }, { text: RESULT });

test("collapsed: Updated plan · 3/7 done", () => {
  render(<RowHarness row={planRow(steps)} />);
  expect(rowToggle()).toHaveTextContent(/^Updated plan · 3\/7 done$/);
});

test("expanded: the checklist from the call, read-only, each item's state in words", () => {
  render(<RowHarness open row={planRow(steps)} />);
  const items = screen.getAllByRole("listitem");
  expect(items.map((i) => i.textContent)).toEqual([
    "Done: Read the spec",
    "Done: Write tests",
    "Done: Implement",
    "In progress: Run the suite",
    "To do: Typecheck",
    "To do: Lint",
    "To do: Commit",
  ]);
  expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  expect(screen.queryByRole("button", { name: /Run the suite/ })).not.toBeInTheDocument();
  expect(screen.queryByText(RESULT)).not.toBeInTheDocument();
});

test("a plan without steps still reads Updated plan", () => {
  render(<RowHarness open row={planRow([])} />);
  expect(rowToggle()).toHaveTextContent(/^Updated plan$/);
  expect(screen.queryAllByRole("listitem")).toHaveLength(0);
});

test("steps without text are skipped", () => {
  render(
    <RowHarness
      open
      row={planRow([
        { text: "", status: "pending" },
        { text: "Ok", status: "completed" },
        { text: "  ", status: "pending" },
      ])}
    />,
  );
  expect(rowToggle()).toHaveTextContent("Updated plan · 1/1 done");
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
});
