import type { AnyEvent, ServerMessage } from "@brownie/shared";
import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { json, mockApi } from "@/test/mock-api";
import { refFor } from "@/test/refs";
import { alice, renderApp } from "@/test/render-app";
import { agentSummary, detail, envelope, resetSeq, se, toolCallEv } from "@/test/session-fixtures";

vi.mock("@/lib/auth-client", () => ({ authClient: { getSession: vi.fn() } }));
vi.mock("@/lib/ws", () => ({
  connectWs: (o: { onMessage?: (m: ServerMessage) => void; onOpen?: () => void }) => {
    setTimeout(() => o.onOpen?.(), 0);
    return { close() {}, status: () => "open", send: () => true };
  },
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 19, 15, 0));
  resetSeq();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const SESSION_REF = refFor("of-cpo-pricing");
/** Opens /agents/lead with these events; `@of-cpo-pricing` is a live session of it. */
async function open(
  events: AnyEvent[],
  firstText: string | RegExp,
  session: Record<string, unknown> = {},
  others: Record<string, unknown>[] = [],
) {
  mockApi({
    [`GET /api/agents/${refFor("lead")}`]: () =>
      json(detail({ handle: "lead", displayName: "Lead" })),
    [`GET /api/agents/${refFor("lead")}/events?`]: () =>
      json({ hasMore: { before: false, after: false }, events: events.map((e) => se(e)) }),
    "GET /api/agents?ended=exclude": () =>
      json({
        agents: [agentSummary({ handle: "lead", displayName: "Lead" })],
        running: { count: 1 },
      }),
    "GET /api/agents?ended=only": () => json({ agents: [], more: false, running: { count: 1 } }),
    "GET /api/principals": () =>
      json({
        principals: [
          {
            id: "p-session",
            ref: SESSION_REF,
            kind: "agent",
            handle: "of-cpo-pricing",
            name: "Factory CPO · pricing",
            state: "live",
            avatar: null,
            ...session,
          },
          ...others,
        ],
      }),
  });
  renderApp(`/agents/${refFor("lead")}/session`, alice);
  await screen.findByText(firstText);
}

const BRIEF = "Work out the **pricing** tiers.\n\nReport back.";
const startSession = (over: Record<string, unknown> = {}, callId = "toolu_b"): AnyEvent =>
  toolCallEv({
    type: "tool_call",
    callId,
    name: "mcp__brownie__start_session",
    input: { name: "pricing", brief: BRIEF, ...over },
    args: {
      op: "mcp",
      server: "brownie",
      tool: "start_session",
      arguments: { name: "pricing", brief: BRIEF, ...over },
    },
  });
const result = (content: string, isError = false, callId = "toolu_b"): AnyEvent => ({
  type: "tool_result",
  callId,
  text: content,
  isError,
});
const ok = () => JSON.stringify({ session: `<@${SESSION_REF}|of-cpo-pricing>` });
/** The text a sighted reader sees: without the chips' screen-reader names. */
const textOf = (el: Element) => {
  const copy = el.cloneNode(true) as Element;
  for (const sr of copy.querySelectorAll(".sr-only")) sr.remove();
  return copy.textContent?.replace(/\s+/g, " ").trim();
};

test("the session block reads Started session @of-cpo-pricing with the MessageSquarePlus glyph", async () => {
  await open([{ type: "turn_started" }, startSession(), result(ok())], /Work out/);
  const block = screen.getByRole("article", { name: "Started session @of-cpo-pricing" });
  const sender = block.firstElementChild as HTMLElement;
  expect(textOf(sender.querySelector(":scope > span") as Element)).toBe(
    "Started session @of-cpo-pricing",
  );
  expect(sender.querySelector("svg.lucide-message-square-plus")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  expect(sender.querySelector("svg.lucide-git-branch")).toBeNull();
  expect(within(block).getByRole("link", { name: "Open @of-cpo-pricing's chat" })).toHaveAttribute(
    "href",
    `/agents/${SESSION_REF}/chat`,
  );
  expect(within(block).getByText("pricing", { selector: "strong" })).toBeInTheDocument();
});

test("the session block clamps a long brief at 40 lines", async () => {
  const long = Array.from({ length: 60 }, (_, i) => `Paragraph ${i + 1}`).join("\n\n");
  await open(
    [{ type: "turn_started" }, startSession({ brief: long }), result(ok())],
    "Paragraph 1",
  );
  const block = screen.getByRole("article", { name: "Started session @of-cpo-pricing" });
  expect(within(block).queryByText("Paragraph 60")).toBeNull();
  fireEvent.click(within(block).getByRole("button", { name: "Show all" }));
  expect(await within(block).findByText("Paragraph 60")).toBeInTheDocument();
});

test("before its result, the block is the call as given: the name in mono, no link to the session, no note", async () => {
  await open([{ type: "turn_started" }, startSession()], /Work out/);
  const pending = screen.getByRole("article", { name: "pricing" });
  const sender = pending.firstElementChild as HTMLElement;
  expect(textOf(sender.querySelector(":scope > span") as Element)).toBe("pricing");
  expect(within(sender).getByText("pricing")).toHaveClass("font-mono");
  expect(within(pending).queryByRole("link", { name: /of-cpo-pricing/ })).toBeNull();
  expect(textOf(pending)).not.toContain("Started session");
  // The brief shows as it will once started.
  expect(within(pending).getByText("pricing", { selector: "strong" })).toBeInTheDocument();
});

test("the result's note names agents as chips, never raw <@ref|handle> tokens", async () => {
  const CPO_REF = refFor("of-cpo");
  const note = `<@${SESSION_REF}|of-cpo-pricing> reports to <@${CPO_REF}|of-cpo>, like you.`;
  await open(
    [
      { type: "turn_started" },
      startSession(),
      result(JSON.stringify({ session: `<@${SESSION_REF}|of-cpo-pricing>`, note })),
    ],
    /Work out/,
    {},
    [
      {
        id: "p-cpo",
        ref: CPO_REF,
        kind: "agent",
        handle: "of-cpo",
        name: "Factory CPO",
        state: "live",
        avatar: null,
      },
    ],
  );
  const block = screen.getByRole("article", { name: "Started session @of-cpo-pricing" });
  await vi.waitFor(() =>
    expect(textOf(block)).toContain("@of-cpo-pricing reports to @of-cpo, like you."),
  );
  expect(block).not.toHaveTextContent("<@");
  expect(block.querySelector(`[data-bwn-mention="${CPO_REF}"]`)).not.toBeNull();
});

test("a failed start shows the tool's sentence, never Started session", async () => {
  await open(
    [
      { type: "turn_started" },
      startSession(),
      result("There's already a session called pricing.", true),
    ],
    /Work out/,
  );
  const block = screen.getByRole("article", { name: /pricing/ });
  expect(within(block).getByText("There's already a session called pricing.")).toBeInTheDocument();
  expect(textOf(block)).not.toContain("Started session");
});

test("a deleted session is its stored name, marked, in the title", async () => {
  await open([{ type: "turn_started" }, startSession(), result(ok())], /Work out/, {
    deleted: true,
  });
  await vi.waitFor(() =>
    expect(screen.getByRole("article", { name: /Started session/ })).toHaveTextContent(
      "Factory CPO · pricing (deleted)",
    ),
  );
});

test("a redirected message shows For @of-cpo-pricing (archived) in Session; an ordinary one none", async () => {
  const m = (id: string, body: string, extra: Record<string, unknown> = {}) =>
    envelope({
      id,
      from: "@or",
      fromKind: "human",
      kind: "message",
      urgent: false,
      body,
      ...extra,
    } as never);
  await open(
    [
      {
        type: "message_in",
        messages: [
          m("m1", "redirected one", { redirectedFrom: `<@${SESSION_REF}|of-cpo-pricing>` }),
          m("m2", "ordinary one"),
        ],
      },
    ],
    "redirected one",
  );
  const marks = await vi.waitFor(() => {
    const found = document.querySelectorAll("[data-redirect-mark]");
    expect(found).toHaveLength(1);
    return found;
  });
  expect(textOf(marks[0] as Element)).toContain("For @of-cpo-pricing (archived)");
  expect(marks[0]?.closest("[data-message-block]")).toHaveTextContent("redirected one");
});
