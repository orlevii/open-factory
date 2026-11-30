import type { AgentSummary, BackgroundTask } from "@open-factory/shared";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AgentHeader } from "@/features/agents/agent-header";
import { installInputModality } from "@/lib/input-modality";
import { fakeMatchMedia } from "@/test/fake-match-media";
import { renderInRouter } from "@/test/render-in-router";
import { agentSummary } from "@/test/session-fixtures";
import { useAgentDetailsPanel } from "./agent-details";
import { BackgroundTasksPanel, backgroundTitleId } from "./background-tasks";
import { useStopCrons } from "./stop-crons";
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
  // A flex column would shrink the rows below their content and overlap them.
  expect(body).not.toHaveClass("flex");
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

// The header with its two triggers (spec §5.2): one popover, anchored to whichever opened it.
let setAgent: (a: AgentSummary) => void = () => {};
function Harness({ initial }: { initial: AgentSummary }) {
  const [agent, set] = useState(initial);
  setAgent = set;
  const panel = useAgentDetailsPanel(agent.ref);
  const stop = useStopCrons(agent);
  return (
    <SidebarProvider>
      <TooltipProvider>
        <AgentHeader
          agent={agent}
          view="session"
          panel={panel}
          stop={stop}
          onPinOutcome={() => {}}
          onAgent={() => {}}
          onTerminateStart={() => {}}
          onTerminated={() => {}}
          onLifecycle={() => {}}
        />
      </TooltipProvider>
    </SidebarProvider>
  );
}
let off = () => {};
beforeEach(() => {
  off = installInputModality();
  fakeMatchMedia.install(false);
});
afterEach(() => off());

const waiting = (over: Partial<AgentSummary> = {}) =>
  agentSummary({
    status: "waiting",
    background: { tasks: [shell("t1"), shell("t2")], crons: 0 },
    ...over,
  });
const lineName = "Waiting on 2 shells: show details";
// The badge and the line share one accessible name; the badge comes first in the DOM.
const triggers = () => screen.findAllByRole("button", { name: lineName });
const badgeTrigger = async () => (await triggers())[0] as HTMLElement;
const lineTrigger = async () => (await triggers()).at(-1) as HTMLElement;

test("the header line opens the popover; focus moves in; Esc returns it", async () => {
  renderInRouter(<Harness initial={waiting()} />);
  const line = await lineTrigger();
  expect(await triggers()).toHaveLength(2);
  expect(line).toHaveAttribute("aria-haspopup", "dialog");
  line.focus();
  await userEvent.keyboard("{Enter}");
  const dialog = await screen.findByRole("dialog", { name: "What @dev is waiting on" });
  expect(dialog).toHaveAttribute("aria-labelledby", backgroundTitleId(agentSummary().ref));
  await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(line).toHaveFocus();
});

test("the status badge opens the same popover when the restart fact outranks tasks", async () => {
  renderInRouter(<Harness initial={waiting({ restartPending: true })} />);
  const badge = await badgeTrigger();
  expect(await triggers()).toHaveLength(1);
  await userEvent.click(badge);
  expect(
    await screen.findByRole("dialog", { name: "What @dev is waiting on" }),
  ).toBeInTheDocument();
  expect(badge).toHaveAttribute("aria-expanded", "true");
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(badge).toHaveFocus();
});

test("below md the badge opens a drawer", async () => {
  fakeMatchMedia.install(true);
  renderInRouter(<Harness initial={waiting()} />);
  await userEvent.click(await badgeTrigger());
  const dialog = await screen.findByRole("dialog", { name: "What @dev is waiting on" });
  expect(dialog).toHaveAttribute("data-slot", "drawer-content");
});

test("the popover stays open when the status turns idle while open, badge still mounted", async () => {
  renderInRouter(<Harness initial={waiting()} />);
  await userEvent.click(await badgeTrigger());
  await screen.findByRole("dialog");
  act(() => setAgent(waiting({ status: "idle", background: { tasks: [], crons: 0 } })));
  const dialog = await screen.findByRole("dialog", { name: "Nothing in flight now" });
  expect(within(dialog).getAllByText(/Finished|Stopped|Failed/).length).toBeGreaterThan(0);
  expect(screen.getByRole("button", { expanded: true })).toBeInTheDocument();
});

test("opened from the line, then the line stops being a trigger: the badge is the opener and closes in one click", async () => {
  renderInRouter(<Harness initial={waiting()} />);
  await userEvent.click(await lineTrigger());
  await screen.findByRole("dialog");
  act(() => setAgent(waiting({ status: "idle", background: { tasks: [], crons: 1 } })));
  await screen.findByRole("dialog", { name: "Nothing in flight now" });
  const badge = await waitFor(() => {
    const b = screen.getByRole("button", { expanded: true });
    expect(b).toHaveAttribute("aria-expanded", "true");
    return b;
  });
  await userEvent.click(badge);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

test("a terminated agent closes it and focus goes to the header", async () => {
  renderInRouter(<Harness initial={waiting()} />);
  await userEvent.click(await badgeTrigger());
  await screen.findByRole("dialog");
  act(() => setAgent(waiting({ status: "terminated", terminatedAt: new Date().toISOString() })));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(screen.getByRole("button", { name: "Agent details" })).toHaveFocus());
});

test("with no tasks the badge isn't a button", async () => {
  renderInRouter(<Harness initial={agentSummary({ status: "idle" })} />);
  await screen.findByRole("banner");
  expect(screen.queryByRole("button", { name: /show details/ })).toBeNull();
});
