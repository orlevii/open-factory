import type { BackgroundTask } from "@open-factory/shared";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { renderInRouter } from "@/test/render-in-router";
import { BackgroundTaskRow } from "./background-task-row";
import { formatTime } from "./format";

const startedAt = "2026-11-21T10:00:00.000Z";
const task = (over: Partial<BackgroundTask> & Pick<BackgroundTask, "kind">): BackgroundTask => ({
  taskId: "t1",
  description: "",
  startedAt,
  ...over,
});

// The router matches its routes asynchronously, so the row is mounted once its root is in the DOM.
const renderRow = async (ui: ReactElement) => {
  const view = renderInRouter(ui);
  await waitFor(() => expect(view.container.querySelector("[data-task-row]")).not.toBeNull());
  return view;
};

const openMenu = async () => {
  fireEvent.pointerDown(screen.getByRole("button", { name: "Task actions" }), {
    button: 0,
    pointerType: "mouse",
  });
  return screen.findByRole("menu");
};

let writeText: ReturnType<typeof vi.fn>;
beforeEach(() => {
  writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});
afterEach(() => {
  vi.restoreAllMocks();
});

test("a shell whose description equals its command is titled Shell, with the command in mono", async () => {
  await renderRow(
    <BackgroundTaskRow
      task={task({ kind: "shell", description: "npm test", command: "npm test" })}
      agentRef="a1"
    />,
  );
  expect(screen.getByText("Shell")).toBeInTheDocument();
  expect(screen.getByText("npm test")).toHaveClass("font-mono");
});

test("a monitor shows its command and Ends by", async () => {
  const endsBy = "2026-11-21T10:32:00.000Z";
  await renderRow(
    <BackgroundTaskRow
      task={task({
        kind: "monitor",
        description: "Watch deploy",
        command: "tail -f deploy.log",
        endsBy,
      })}
      agentRef="a1"
    />,
  );
  expect(screen.getByText("tail -f deploy.log")).toHaveClass("font-mono");
  expect(screen.getByText(`Ends by ${formatTime(endsBy)}`)).toBeInTheDocument();
});

test("a persistent monitor reads Runs until stopped", async () => {
  await renderRow(
    <BackgroundTaskRow
      task={task({
        kind: "monitor",
        description: "Watch feed",
        command: "tail -f feed.log",
        persistent: true,
      })}
      agentRef="a1"
    />,
  );
  expect(screen.getByText("Runs until stopped")).toBeInTheDocument();
});

test("a redacted ws URL says (query hidden)", async () => {
  await renderRow(
    <BackgroundTaskRow
      task={task({
        kind: "monitor",
        description: "Live prices",
        command: "wss://feeds.example.com/prices",
        commandRedacted: true,
      })}
      agentRef="a1"
    />,
  );
  expect(screen.getByText("(query hidden)")).toBeInTheDocument();
});

test("a subagent row shows its type and the progress line", async () => {
  await renderRow(
    <BackgroundTaskRow
      task={task({
        kind: "agent",
        description: "Draft the request",
        subagentType: "Explore",
        progress: { toolUses: 12, tokens: 41_000, lastTool: "Read" },
      })}
      agentRef="a1"
    />,
  );
  expect(screen.getByText("Explore")).toBeInTheDocument();
  expect(screen.getByText("12 tool calls", { exact: false })).toHaveTextContent(
    "12 tool calls · 41.0k tokens",
  );
});

test("a subagent row with no progress has no progress line", async () => {
  const { container } = await renderRow(
    <BackgroundTaskRow
      task={task({ kind: "agent", description: "Draft the request", subagentType: "Explore" })}
      agentRef="a1"
    />,
  );
  expect(container.querySelector("[data-subagent-live]")).toBeNull();
});

test("control and bidi characters show as visible tokens, and Copy command copies the original", async () => {
  const command = "ls ‮evil\u0007";
  await renderRow(
    <BackgroundTaskRow
      task={task({ kind: "shell", description: "list files", command })}
      agentRef="a1"
    />,
  );
  const shown = screen.getByText("ls ⟨U+202E⟩evil⟨U+0007⟩");
  expect(shown).toHaveClass("[unicode-bidi:isolate]");
  expect(shown).toHaveAttribute("dir", "ltr");
  const menu = await openMenu();
  fireEvent.click(within(menu).getByRole("menuitem", { name: "Copy command" }));
  expect(writeText).toHaveBeenCalledWith(command);
});

test("a failed Copy command says Couldn't copy beside the row", async () => {
  writeText.mockImplementationOnce(() => Promise.reject(new Error("denied")));
  await renderRow(
    <BackgroundTaskRow
      task={task({ kind: "shell", description: "list files", command: "ls" })}
      agentRef="a1"
    />,
  );
  const menu = await openMenu();
  fireEvent.click(within(menu).getByRole("menuitem", { name: "Copy command" }));
  expect(await screen.findByText("Couldn't copy")).toBeInTheDocument();
});

test("the ⋯ trigger is never hidden (display:none), and Tab reaches it", async () => {
  const user = userEvent.setup();
  await renderRow(
    <BackgroundTaskRow
      task={task({ kind: "shell", description: "list files", command: "ls" })}
      agentRef="a1"
    />,
  );
  const trigger = screen.getByRole("button", { name: "Task actions" });
  expect(trigger).not.toHaveClass("hidden");
  expect(trigger).toHaveClass(
    "opacity-0",
    "focus-visible:opacity-100",
    "pointer-coarse:opacity-100",
  );
  await user.tab();
  expect(trigger).toHaveFocus();
});

test("View in session links to ?event=<seq>", async () => {
  await renderRow(
    <BackgroundTaskRow
      task={task({ kind: "shell", description: "list files", command: "ls", eventSeq: 42 })}
      agentRef="a1"
    />,
  );
  const menu = await openMenu();
  expect(within(menu).getByRole("menuitem", { name: "View in session" })).toHaveAttribute(
    "href",
    "/agents/a1/session?event=42",
  );
});

test("a task with no eventSeq has no View in session", async () => {
  await renderRow(
    <BackgroundTaskRow
      task={task({ kind: "shell", description: "list files", command: "ls" })}
      agentRef="a1"
    />,
  );
  const menu = await openMenu();
  expect(within(menu).getByRole("menuitem", { name: "Copy command" })).toBeInTheDocument();
  expect(within(menu).queryByRole("menuitem", { name: "View in session" })).toBeNull();
});

test("an ended failed row reads Failed 14:07 with an alert glyph, dimmed", async () => {
  const at = "2026-11-21T14:07:00.000Z";
  const { container } = await renderRow(
    <BackgroundTaskRow
      task={task({ kind: "shell", description: "build", command: "make" })}
      agentRef="a1"
      ended={{ outcome: "failed", at }}
    />,
  );
  expect(screen.getByText(`Failed ${formatTime(at)}`)).toBeInTheDocument();
  const row = container.querySelector<HTMLElement>("[data-ended='failed']");
  expect(row).toHaveClass("text-muted-foreground");
  expect(row?.querySelector("svg.text-destructive")).not.toBeNull();
});

test("an ended completed row reads Finished 14:07, with no alert glyph", async () => {
  const at = "2026-11-21T14:07:00.000Z";
  const { container } = await renderRow(
    <BackgroundTaskRow
      task={task({ kind: "shell", description: "build", command: "make" })}
      agentRef="a1"
      ended={{ outcome: "completed", at }}
    />,
  );
  expect(screen.getByText(`Finished ${formatTime(at)}`)).toBeInTheDocument();
  expect(container.querySelector("[data-ended='completed']")).toHaveClass("text-muted-foreground");
  expect(container.querySelector("svg.text-destructive")).toBeNull();
});

test("an ended stopped row reads Stopped 14:07, with no alert glyph", async () => {
  const at = "2026-11-21T14:07:00.000Z";
  const { container } = await renderRow(
    <BackgroundTaskRow
      task={task({ kind: "shell", description: "build", command: "make" })}
      agentRef="a1"
      ended={{ outcome: "stopped", at }}
    />,
  );
  expect(screen.getByText(`Stopped ${formatTime(at)}`)).toBeInTheDocument();
  expect(container.querySelector("[data-ended='stopped']")).toHaveClass("text-muted-foreground");
  expect(container.querySelector("svg.text-destructive")).toBeNull();
});

test("a long command shows Show all, which reveals it", async () => {
  const command = `curl https://example.com/${"a".repeat(400)}; rm -rf ~`;
  const heights = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(80);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(40);
  await renderRow(
    <BackgroundTaskRow
      task={task({ kind: "shell", description: "fetch", command })}
      agentRef="a1"
    />,
  );
  const shown = screen.getByText(command);
  expect(shown).toHaveClass("line-clamp-2");
  // `block` would override the clamp's display:-webkit-box (a browser-only regression jsdom can't see).
  expect(shown).not.toHaveClass("block");
  fireEvent.click(screen.getByRole("button", { name: "Show all" }));
  expect(shown).not.toHaveClass("line-clamp-2");
  expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
  heights.mockRestore();
});

test("an ended monitor hides Ends by and Runs until stopped", async () => {
  const at = "2026-11-21T14:07:00.000Z";
  for (const t of [
    task({
      kind: "monitor",
      description: "w",
      command: "tail -f x",
      endsBy: "2026-11-21T10:32:00.000Z",
    }),
    task({ kind: "monitor", description: "w", command: "tail -f x", persistent: true }),
  ]) {
    const { unmount } = await renderRow(
      <BackgroundTaskRow task={t} agentRef="a1" ended={{ outcome: "stopped", at }} />,
    );
    expect(screen.queryByText(/^Ends by/)).toBeNull();
    expect(screen.queryByText("Runs until stopped")).toBeNull();
    expect(screen.getByText(`Stopped ${formatTime(at)}`)).toBeInTheDocument();
    unmount();
  }
});

test("the subagent type is untrusted: bidi and control characters show as tokens, isolated", async () => {
  await renderRow(
    <BackgroundTaskRow
      task={task({ kind: "agent", description: "d", subagentType: "Ex‮plore\u0007" })}
      agentRef="a1"
    />,
  );
  const shown = screen.getByText("Ex⟨U+202E⟩plore⟨U+0007⟩");
  expect(shown).toHaveClass("[unicode-bidi:isolate]");
});

test("the last tool is untrusted: bidi and control characters show as tokens, in an isolated LTR span", async () => {
  const { container } = await renderRow(
    <BackgroundTaskRow
      task={task({
        kind: "agent",
        description: "d",
        progress: { toolUses: 1, tokens: 10, lastTool: "Bash‮\u0007" },
      })}
      agentRef="a1"
    />,
  );
  const code = container.querySelector("[data-subagent-live] .font-mono");
  expect(code).toHaveTextContent("Bash⟨U+202E⟩⟨U+0007⟩");
  expect(code).toHaveAttribute("dir", "ltr");
  expect(code).toHaveClass("[unicode-bidi:isolate]");
});

test("View in session calls onNavigate; Copy command does not", async () => {
  const onNavigate = vi.fn();
  await renderRow(
    <BackgroundTaskRow
      task={task({ kind: "shell", description: "b", command: "make", eventSeq: 7 })}
      agentRef="a1"
      onNavigate={onNavigate}
    />,
  );
  const menu = await openMenu();
  fireEvent.click(within(menu).getByRole("menuitem", { name: "Copy command" }));
  expect(onNavigate).not.toHaveBeenCalled();
  const menu2 = await openMenu();
  fireEvent.click(within(menu2).getByRole("menuitem", { name: "View in session" }));
  expect(onNavigate).toHaveBeenCalledTimes(1);
});

test("the ⋯ and a failed glyph: touch hit area on the trigger, glyph hidden from the name", async () => {
  const at = "2026-11-21T14:07:00.000Z";
  const { container } = await renderRow(
    <BackgroundTaskRow
      task={task({ kind: "shell", description: "b", command: "make" })}
      agentRef="a1"
      ended={{ outcome: "failed", at }}
    />,
  );
  expect(screen.getByRole("button", { name: "Task actions" })).toHaveClass("hit-40");
  expect(container.querySelector("svg.text-destructive")).toHaveAttribute("aria-hidden", "true");
});

test("a long URL gets break opportunities after / . ? - without changing its text; (query hidden) is Geist", async () => {
  const url = "wss://feeds.example.com/live-prices";
  const { container } = await renderRow(
    <BackgroundTaskRow
      task={task({ kind: "monitor", description: "p", command: url, commandRedacted: true })}
      agentRef="a1"
    />,
  );
  const box = container.querySelector<HTMLElement>("span.font-mono");
  expect(box?.querySelectorAll("wbr")).toHaveLength(6);
  expect(box?.textContent).toBe(`${url} (query hidden)`);
  const hidden = screen.getByText("(query hidden)");
  expect(hidden).toHaveClass("font-sans", "whitespace-nowrap");
});
