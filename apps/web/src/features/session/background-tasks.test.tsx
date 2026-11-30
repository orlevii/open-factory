import type { BackgroundTask } from "@open-factory/shared";
import { screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { renderInRouter } from "@/test/render-in-router";
import { agentSummary } from "@/test/session-fixtures";
import { BackgroundTasksPanel } from "./background-tasks";
import type { BackgroundRow } from "./use-background-rows";

const startedAt = "2026-11-30T10:00:00.000Z";
const shell = (taskId: string): BackgroundTask => ({
  taskId,
  kind: "shell",
  description: taskId,
  startedAt,
});
const row = (taskId: string, over: Partial<BackgroundRow> = {}): BackgroundRow => ({
  task: shell(taskId),
  live: false,
  ...over,
});

// Mixed kinds, so the noun reads "12 tasks" as the spec's title example does.
const twelve = (): BackgroundTask[] =>
  Array.from({ length: 12 }, (_, i) => ({
    taskId: `t${i}`,
    kind: i % 3 === 0 ? "agent" : i % 3 === 1 ? "shell" : "monitor",
    description: `task ${i}`,
    startedAt,
  }));

const renderPanel = async (props: {
  handle?: string;
  status?: "waiting" | "working";
  crons?: number;
  rows: BackgroundRow[];
  allEnded?: boolean;
}) => {
  const agent = agentSummary({
    handle: props.handle ?? "dev",
    status: props.status ?? "working",
    background: { tasks: props.rows.map((r) => r.task), crons: props.crons ?? 0 },
  });
  const view = renderInRouter(
    <BackgroundTasksPanel agent={agent} rows={props.rows} allEnded={props.allEnded ?? false} />,
  );
  await waitFor(() => expect(view.container.querySelector("[data-task-row]")).not.toBeNull());
  return view;
};

test("a waiting agent's title names it", async () => {
  await renderPanel({ status: "waiting", rows: [row("t1")] });
  expect(screen.getByRole("heading", { name: "What @dev is waiting on" })).toBeInTheDocument();
});

test("a working agent's title is Running in background", async () => {
  await renderPanel({ status: "working", rows: [row("t1")] });
  expect(screen.getByRole("heading", { name: "Running in background" })).toBeInTheDocument();
});

test("all ended: the title is Nothing in flight now, the wakes sentence is gone, and the polite region says it once", async () => {
  const { container } = await renderPanel({
    rows: [row("t1", { ended: { outcome: "completed", at: startedAt } })],
    allEnded: true,
  });
  expect(screen.getByRole("heading", { name: "Nothing in flight now" })).toBeInTheDocument();
  expect(
    screen.queryByText("Each one wakes @dev when it finishes. They stop if the process stops."),
  ).not.toBeInTheDocument();
  const regions = container.querySelectorAll("[aria-live]");
  expect(regions).toHaveLength(1);
  expect(regions[0]).toHaveAttribute("aria-live", "polite");
  expect(regions[0]).toHaveTextContent("Nothing in flight now");
});

test("while rows are live the polite region is empty and the wakes sentence shows", async () => {
  const { container } = await renderPanel({ rows: [row("t1")] });
  expect(container.querySelector("[aria-live]")).toHaveTextContent("");
  expect(
    screen.getByText("Each one wakes @dev when it finishes. They stop if the process stops."),
  ).toBeInTheDocument();
});

test("12 tasks: the title repeats the counts and the body is the scroll container", async () => {
  const { container } = await renderPanel({
    rows: twelve().map((task) => ({ task, live: false })),
  });
  expect(
    screen.getByRole("heading", { name: "Running in background · 12 tasks" }),
  ).toBeInTheDocument();
  const body = container.querySelector(".overscroll-contain");
  expect(body).toHaveClass("max-h-[min(24rem,60svh)]");
  expect(body).toHaveClass("overflow-y-auto");
  expect(within(body as HTMLElement).getAllByText(/^task \d+$/)).toHaveLength(12);
});

test("crons add Also kept awake by 2 crons", async () => {
  await renderPanel({ rows: [row("t1")], crons: 2 });
  expect(screen.getByText("Also kept awake by 2 crons.")).toBeInTheDocument();
});

test("appended rows carry data-live, seeded rows don't", async () => {
  const { container } = await renderPanel({
    rows: [row("t1"), row("t2", { live: true })],
  });
  const rows = container.querySelectorAll("[data-bg-row]");
  expect(rows).toHaveLength(2);
  expect(rows[0]).not.toHaveAttribute("data-live");
  expect(rows[1]).toHaveAttribute("data-live");
});
