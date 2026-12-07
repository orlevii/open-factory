import type { InboxItem } from "@open-factory/shared";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AgentChip } from "@/components/agent-chip";
import { Mention } from "@/components/mention/mention";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SpawnedNote } from "@/features/config/config-states";
import { InboxRow } from "@/features/inbox/inbox-row";
import { AgentLink } from "@/features/session/message-block";
import { SpeakerLine } from "@/features/session/speaker-line";
import { AssigneeMenu } from "@/features/tasks/assignee-menu";
import { CommentBlock } from "@/features/tasks/comment-block";
import { LinkList } from "@/features/tasks/link-list";
import { json, mockApi } from "@/test/mock-api";
import { renderInRouter } from "@/test/render-in-router";

/** Or's Chief of Staff, which this viewer can't see: the server answers its ref with the owner label alone (vis §5). */
const CHIEF = "c0s0c0s0";
const LABEL = "Or's Chief of Staff";

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => setTimeout(() => f(0), 0));
  mockApi({
    // Never in the list; only a by-ref lookup names it, redacted.
    "GET /api/principals": () => json({ principals: [] }),
    "GET /api/agents?": () => json({ agents: [], more: false, running: { count: 0 } }),
    "GET /api/principals?": () =>
      json({ principals: [{ ref: CHIEF, kind: "agent", private: { ownerLabel: LABEL } }] }),
  });
});
afterEach(() => vi.unstubAllGlobals());

const inboxItem: InboxItem = {
  id: "i1",
  messageId: "m1",
  kind: "mention",
  read: false,
  from: { kind: "agent", ref: CHIEF, private: { ownerLabel: LABEL } },
  to: "@sam",
  preview: "Can you take a look?",
  urgent: false,
  createdAt: new Date().toISOString(),
  task: { key: "T-4", title: "Review the plan" },
  link: { kind: "task", key: "T-4" },
};

const privateChief = { kind: "agent" as const, ref: CHIEF, private: { ownerLabel: LABEL } };

const FOCUSABLE = "a[href], button, input, select, textarea, [tabindex]";

test.each<{ where: string; ui: ReactNode; container?: (label: HTMLElement) => Element | null }>([
  { where: "a mention", ui: <Mention principalRef={CHIEF} /> },
  { where: "a timeline sender", ui: <SpeakerLine from={`<@${CHIEF}>`} fromKind="agent" /> },
  {
    where: "an Inbox row",
    ui: <InboxRow item={inboxItem} now={Date.now()} onOpen={() => {}} />,
    // The row itself is one link (to the task); the sender inside it is not a control of its own.
    container: (label) => label.closest("[data-inbox-id]"),
  },
  // An agent named by ref that no list holds (a manager, a terminator, a task's assignee chip).
  { where: "an agent chip by ref", ui: <AgentChip agentRef={CHIEF} link size={16} /> },
  {
    where: "a spawned agent's Configuration note",
    // The server's spawner handle field holds the owner label for a hidden Chief of Staff (A2.3).
    ui: <SpawnedNote spawner={{ kind: "agent", ref: CHIEF, handle: LABEL }} profile={null} />,
  },
  { where: "a task's links", ui: <LinkList links={[{ kind: "agent", agent: privateChief }]} /> },
  // Task history, a scheduled-by line, a spawn or update row: every agent link resolves through AgentLink.
  { where: "an agent link", ui: <AgentLink agentRef={CHIEF} name /> },
  {
    where: "a task comment",
    ui: (
      <CommentBlock
        taskKey="T-4"
        comment={{ type: "comment", id: "c1", author: privateChief, body: "Done.", at: "" }}
        now={new Date()}
        highlighted={false}
        onReply={() => {}}
      />
    ),
    // The comment is a programmatic focus target (tabindex -1, a deep link lands on it), never a tab stop.
    container: (label) => label.closest("article"),
  },
  {
    where: "the assignee picker",
    ui: <AssigneeMenu value={{ ref: CHIEF, private: { ownerLabel: LABEL } }} onCommit={() => {}} />,
    // The trigger is the one control; the sender inside it is not a stop of its own.
    container: (label) => label.closest('[role="combobox"]'),
  },
])(
  "a private principal renders 'Or's Chief of Staff' with no link and no focus stop, in $where",
  async ({ ui, container }) => {
    const { container: root } = renderInRouter(<TooltipProvider>{ui}</TooltipProvider>);
    const label = await screen.findByText(LABEL);
    // The full label stays readable when it truncates before the time.
    expect(label.closest("[title]")).toHaveAttribute("title", LABEL);
    // No link to it, anywhere: its pages are not found for this viewer.
    expect(root.querySelector(`a[href*="${CHIEF}"]`)).toBeNull();
    // Not a control: the nearest focusable ancestor is the row's own link, or nothing.
    expect(label.closest(FOCUSABLE)).toBe(container?.(label) ?? null);
    // Tabbing through never stops on it.
    const stops: Element[] = [];
    for (let i = 0; i < 4; i++) {
      await userEvent.tab();
      if (document.activeElement && document.activeElement !== document.body)
        stops.push(document.activeElement);
    }
    for (const el of stops) expect(el === container?.(label) || !el.contains(label)).toBe(true);
    // Never a handle or the generic unknown.
    expect(root).not.toHaveTextContent("@unknown");
    expect(root).not.toHaveTextContent("@…");
  },
);

test("a comment by a private principal offers no Reply: its ref is no mention the viewer may send", async () => {
  const onReply = vi.fn();
  renderInRouter(
    <TooltipProvider>
      <CommentBlock
        taskKey="T-4"
        comment={{ type: "comment", id: "c1", author: privateChief, body: "Done.", at: "" }}
        now={new Date()}
        highlighted={false}
        onReply={onReply}
      />
    </TooltipProvider>,
  );
  await screen.findByText(LABEL);
  expect(screen.queryByRole("button", { name: /Reply/ })).toBeNull();
  expect(onReply).not.toHaveBeenCalled();
});
