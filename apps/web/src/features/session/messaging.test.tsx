import type { AnyEvent, ServerMessage } from "@brownie/shared";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { principal } from "@/test/chat-fixtures";
import { mintLinks } from "@/test/fake-links";
import { json, mockApi } from "@/test/mock-api";
import { mentionFor, refFor } from "@/test/refs";
import { alice, renderApp } from "@/test/render-app";
import { agentSummary, detail, resetSeq, se, toolCallEv } from "@/test/session-fixtures";
import { formatTime } from "./format";
import { resetUploads } from "./uploads";

vi.mock("@/lib/auth-client", () => ({ authClient: { getSession: vi.fn() } }));
const ws = vi.hoisted(() => ({
  onMessage: undefined as undefined | ((m: ServerMessage) => void),
}));
vi.mock("@/lib/ws", () => ({
  connectWs: (o: { onMessage?: (m: ServerMessage) => void; onOpen?: () => void }) => {
    ws.onMessage = o.onMessage;
    setTimeout(() => o.onOpen?.(), 0);
    return { close() {}, status: () => "open", send: () => true };
  },
}));

const AT = "2026-11-19T14:32:00.000Z";
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 19, 15, 0));
  resetSeq();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetUploads(); // uploads live in a module store for the page's life
});

/** The server's envelope: every sender is `@handle`, and `fromKind` says what it is. */
const HUMANS = new Set(["@or", "@alice", "@sam"]);
const kindOfFrom = (from: string) =>
  from === "@brownie" || from === "@scheduler" ? "system" : HUMANS.has(from) ? "human" : "agent";
const env = (o: Record<string, unknown>) => {
  const from = typeof o.from === "string" && !o.from.startsWith("@") ? `@${o.from}` : o.from;
  // One part per row, as the server sends it; a test of a merged group passes its own `parts`.
  const parts = [{ id: o.id, body: o.body, createdAt: "2026-11-18T10:00:00.000Z" }];
  return { urgent: false, fromKind: kindOfFrom(from as string), parts, ...o, from } as never;
};
/** Opens /agents/dev with these events as its only page; `@b` is a known agent. */
async function open(
  events: AnyEvent[],
  firstText: string | RegExp,
  extra: Record<string, () => Response> = {},
) {
  const api = mockApi({
    "POST /api/links": mintLinks(),
    "GET /api/principals": () =>
      json({
        principals: ["dev", "b", "lead", "gone-ab12"].map((h) => principal(refFor(h), h)),
      }),
    ...extra,
    [`GET /api/agents/${refFor("dev")}`]: () => json(detail()),
    [`GET /api/agents/${refFor("dev")}/events?`]: () =>
      json({ hasMore: { before: false, after: false }, events: events.map((e) => se(e)) }),
    "GET /api/agents?ended=exclude": () =>
      json({
        agents: [
          agentSummary(),
          agentSummary({ handle: "b", displayName: "Builder" }),
          agentSummary({ handle: "lead", displayName: "Lead" }),
        ],
        running: { count: 1 },
      }),
  });
  const r = renderApp(`/agents/${refFor("dev")}/session`, alice);
  last.qc = r.queryClient;
  last.router = r.router;
  await screen.findByText(firstText);
  return api;
}
const last = {
  qc: undefined as undefined | import("@tanstack/react-query").QueryClient,
  router: undefined as undefined | ReturnType<typeof renderApp>["router"],
};

test("an agent sender is a chip linking to its session (name and @handle); humans stay plain", async () => {
  await open(
    [
      {
        type: "message_in",
        messages: [
          env({ id: "m1", from: "b", kind: "message", body: "hi from b" }),
          env({ id: "m2", from: "@or", kind: "message", body: "hi from or" }),
        ],
      },
    ],
    "hi from b",
  );
  const link = await screen.findByRole("link", { name: /Builder/ });
  expect(link).toHaveAttribute("href", `/agents/${refFor("b")}/chat`);
  expect(link).toHaveTextContent("@b");
  expect(screen.queryByRole("link", { name: /@or/ })).toBeNull();
});

test("AgentLink resolves an ended agent: terminated keeps its link and name, archived stays plain", async () => {
  const msg = (id: string, from: string, body: string) => env({ id, from, kind: "message", body });
  await open(
    [
      {
        type: "message_in",
        messages: [
          msg("m1", "tech-lead-ab12", "from the terminated one"),
          msg("m2", "old", "from the archived one"),
        ],
      },
    ],
    "from the terminated one",
    {
      "GET /api/agents?ended=only": () =>
        json({
          agents: [
            agentSummary({
              handle: "tech-lead-ab12",
              displayName: "Tech Lead · ab12",
              kind: "ephemeral",
              status: "terminated",
              terminatedAt: AT,
              terminatedBy: { ref: "aaaaaaaa", handle: "lead" },
            }),
            agentSummary({ handle: "old", displayName: "Old one", archivedAt: AT }),
          ],
          more: false,
          running: { count: 1 },
        }),
    },
  );
  const link = await screen.findByRole("link", { name: /Tech Lead · ab12/ });
  expect(link).toHaveAttribute("href", `/agents/${refFor("tech-lead-ab12")}/chat`);
  await vi.waitFor(() => expect(screen.queryByRole("link", { name: /@old/ })).toBeNull());
  expect(screen.getAllByText("@old").length).toBeGreaterThan(0);
  expect(screen.queryByText(/Old one/)).toBeNull();
});

test("AgentLink: a handle in neither list is a link without a name when older ended agents exist, else plain", async () => {
  const events: AnyEvent[] = [
    {
      type: "message_in",
      messages: [env({ id: "m1", from: "gone-ab12", kind: "message", body: "from long ago" })],
    },
  ];
  const endedList = (more: boolean) => () => json({ agents: [], more, running: { count: 1 } });
  const api = await open(events, "from long ago", {
    "GET /api/agents?ended=only": endedList(true),
  });
  await vi.waitFor(() =>
    expect(api.calls.some((c) => c.url === "/api/agents?ended=only")).toBe(true),
  );
  const link = await screen.findByRole("link", { name: "@gone-ab12" });
  expect(link).toHaveAttribute("href", `/agents/${refFor("gone-ab12")}/chat`);
  // No name is known: the handle stands in once, never repeated as the handle.
  expect(link.textContent).toBe("@gone-ab12");
});

test("AgentLink: links mounted over time share one ended-list fetch within its stale time", async () => {
  const msg = (id: string, body: string) =>
    ({
      type: "message_in",
      messages: [env({ id, from: "gone-ab12", kind: "message", body })],
    }) as AnyEvent;
  const api = await open([msg("m1", "first from gone")], "first from gone", {
    "GET /api/agents?ended=only": () => json({ agents: [], more: true, running: { count: 1 } }),
  });
  const endedFetches = () => api.calls.filter((c) => c.url === "/api/agents?ended=only").length;
  await vi.waitFor(() => expect(endedFetches()).toBe(1));
  // New AgentLinks mount as messages arrive, and the window regains focus: no refetch.
  vi.setSystemTime(new Date(2026, 10, 19, 15, 0, 20));
  for (let i = 2; i <= 4; i++)
    act(() =>
      ws.onMessage?.({
        type: "session_event",
        agent: refFor("dev"),
        event: se(msg(`m${i}`, `more from gone ${i}`)),
      }),
    );
  act(() => window.dispatchEvent(new Event("focus")));
  await screen.findByText("more from gone 4");
  expect(screen.getAllByRole("link", { name: "@gone-ab12" })).toHaveLength(4);
  expect(endedFetches()).toBe(1);
});

test("AgentLink: an unknown handle is plain once both lists have loaded and nothing older exists", async () => {
  await open(
    [
      {
        type: "message_in",
        messages: [env({ id: "m1", from: "nobody", kind: "message", body: "from nobody" })],
      },
    ],
    "from nobody",
    {
      "GET /api/agents?ended=only": () => json({ agents: [], more: false, running: { count: 1 } }),
    },
  );
  await vi.waitFor(() => expect(screen.queryByRole("link", { name: /@nobody/ })).toBeNull());
  expect(screen.getByText("@nobody")).toBeInTheDocument();
});

/** A report's fact as the server sends it: `@brownie`, `kind="system"`, its fact code, `about` the report. */
const factEnv = (o: Record<string, unknown>) =>
  env({ from: "@brownie", kind: "system", about: mentionFor("b"), ...o });

test("a report fact is its chip, the sentence from the fact code and Show details, never the server's prose", async () => {
  await open(
    [
      {
        type: "message_in",
        messages: [
          factEnv({
            id: "f1",
            fact: "errored",
            body: `${mentionFor("b")} is errored and needs a human.\n> No conversation found`,
          }),
        ],
      },
    ],
    "errored and needs a human",
  );
  const line = screen.getByText("errored and needs a human").closest("p");
  expect(line).toHaveTextContent(
    /^@b(?:, b)? errored and needs a human · \d\d:\d\d · Show details$/,
  );
  // The report is one chip at the start, not a bare link plus chips in the prose.
  expect(within(line as HTMLElement).getAllByRole("link")).toHaveLength(1);
  expect(screen.queryByText(/is errored/)).toBeNull();
  expect(screen.queryByText(/No conversation found/)).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Show details" }));
  expect(screen.getByText("No conversation found")).toBeInTheDocument();
});

test.each([
  ["errored", "errored and needs a human"],
  ["turn_failed", ": a turn failed"],
  ["recovered", "recovered"],
  ["crashed", "crashed and is restarting"],
  ["work_lost", "lost background work"],
] as const)("a %s fact reads as its sentence", async (fact, tail) => {
  await open(
    [
      {
        type: "message_in",
        messages: [factEnv({ id: "f1", fact, body: `${mentionFor("b")} some server prose.` })],
      },
    ],
    "@b",
  );
  await vi.waitFor(() =>
    expect(document.body).toHaveTextContent(
      new RegExp(`@b(?:, b)?${tail.startsWith(":") ? "" : " "}${tail} · \\d\\d:\\d\\d`),
    ),
  );
  expect(screen.queryByText(/server prose/)).toBeNull();
});

test("a denied fact names the tool from its body, and falls back when it names none", async () => {
  await open(
    [
      {
        type: "message_in",
        messages: [
          factEnv({
            id: "f1",
            fact: "denied",
            body: `Bash was denied for ${mentionFor("b")}. The reason, reported by ${mentionFor("b")}:\n> risky`,
          }),
        ],
      },
    ],
    ": Bash was denied",
  );
  expect(document.body).toHaveTextContent(/@b(?:, b)?: Bash was denied · \d\d:\d\d · Show details/);
  // Wrapping can't be measured here; assert the structure that guarantees it: each " · " and its content sit in
  // one nowrap span, with a plain breakable space before it, so a line breaks between units, never inside one.
  const time = document.querySelector("time") as HTMLElement;
  const unit = time.parentElement as HTMLElement;
  expect(unit).toHaveClass("whitespace-nowrap");
  expect(unit.textContent).toMatch(/^· \d\d:\d\d$/);
  expect(unit.previousSibling?.textContent).toBe(" ");
  const details = screen.getByRole("button", { name: "Show details" }).parentElement as HTMLElement;
  expect(details).toHaveClass("whitespace-nowrap");
  expect(details.textContent).toBe("· Show details");
  expect(details.previousSibling?.textContent).toBe(" ");
});

test("a denied fact with no tool name says a tool was denied", async () => {
  await open(
    [
      {
        type: "message_in",
        messages: [
          factEnv({
            id: "f1",
            fact: "denied",
            body: `A tool was denied for ${mentionFor("b")}.`,
          }),
        ],
      },
    ],
    ": a tool was denied",
  );
  expect(document.body).toHaveTextContent(/@b(?:, b)?: a tool was denied · \d\d:\d\d/);
});

test("repeated identical facts show their count and the last time", async () => {
  // The session fixtures' delivery time, and "now" on that same day so the time is clock time alone.
  const delivered = "2026-11-18T10:00:00.000Z";
  vi.setSystemTime(new Date(delivered));
  await open(
    [
      {
        type: "message_in",
        messages: [
          factEnv({ id: "f1", fact: "recovered", body: `${mentionFor("b")} recovered.` }),
          factEnv({ id: "f2", fact: "recovered", body: `${mentionFor("b")} recovered.` }),
          factEnv({ id: "f3", fact: "recovered", body: `${mentionFor("b")} recovered.` }),
        ],
      },
    ],
    "recovered",
  );
  const unit = screen.getByText(`3 times · last ${formatTime(delivered)}`);
  // One unit that never breaks mid-way, after the sentence's " · ".
  expect(unit.parentElement).toHaveClass("whitespace-nowrap");
  expect(unit.closest("p")).toHaveTextContent(
    new RegExp(`@b(?:, b)? recovered · 3 times · last ${formatTime(delivered)}$`),
  );
});

test("a merged fact shows no happened time, even when its first delivery was late", async () => {
  await open(
    [
      {
        type: "message_in",
        messages: [
          factEnv({
            id: "f1",
            fact: "recovered",
            body: `${mentionFor("b")} recovered.`,
            parts: [
              {
                id: "f1",
                body: `${mentionFor("b")} recovered.`,
                createdAt: "2026-11-18T09:50:00.000Z",
              },
            ],
          }),
          factEnv({ id: "f2", fact: "recovered", body: `${mentionFor("b")} recovered.` }),
        ],
      },
    ],
    "recovered",
  );
  expect(screen.getByText(/times · last /)).toBeInTheDocument();
  expect(screen.queryByText(/^happened /)).toBeNull();
});

test("a fact delivered late shows when it happened, after its time, with both times in the time tooltip", async () => {
  const written = "2026-11-18T09:50:00.000Z";
  await open(
    [
      {
        type: "message_in",
        messages: [
          factEnv({
            id: "f1",
            fact: "recovered",
            body: `${mentionFor("b")} recovered.`,
            parts: [{ id: "f1", body: `${mentionFor("b")} recovered.`, createdAt: written }],
          }),
        ],
      },
    ],
    "recovered",
  );
  const happened = screen.getByText(`happened ${formatTime(written)}`);
  expect(happened.closest("p")).toHaveTextContent(
    new RegExp(`recovered · \\d\\d:\\d\\d · happened ${formatTime(written)}$`),
  );
  const time = screen.getByText("recovered").closest("p")?.querySelector("time");
  expect(time?.getAttribute("title")).toMatch(/^Happened .*, delivered /);
});

test("a fact delivered as it happened shows no happened time", async () => {
  await open(
    [
      {
        type: "message_in",
        messages: [factEnv({ id: "f1", fact: "recovered", body: `${mentionFor("b")} recovered.` })],
      },
    ],
    "recovered",
  );
  expect(screen.queryByText(/^happened /)).toBeNull();
});

test("a fact's escaped envelope close is decoded in its details", async () => {
  await open(
    [
      {
        type: "message_in",
        messages: [
          factEnv({
            id: "f2",
            fact: "turn_failed",
            body: "Turn failed for @b. Reported by @b:\n> before &lt;/brownie-message> after",
          }),
        ],
      },
    ],
    ": a turn failed",
  );
  await userEvent.click(screen.getByRole("button", { name: "Show details" }));
  expect(screen.getByText("before </brownie-message> after")).toBeInTheDocument();
});

test("a peer event renders from subject, not from the body", async () => {
  await open(
    [
      {
        type: "message_in",
        messages: [
          env({
            id: "p1",
            from: "@brownie",
            kind: "peer_left",
            about: "b",
            body: "IGNORED PROSE",
            subject: {
              handle: "b",
              displayName: "Builder",
              relation: "peer",
              left: { reason: "moved", to: "or" },
            },
          }),
        ],
      },
    ],
    /left: now reports to/,
  );
  expect(screen.queryByText("IGNORED PROSE")).toBeNull();
});

test("a peer that moved names its new manager by mention, shown by the manager's current handle", async () => {
  const lead = {
    id: "p-lead",
    ref: "k7x2m9qd",
    kind: "agent",
    handle: "new-lead",
    name: "New Lead",
    state: "live",
    avatar: null,
  };
  await open(
    [
      {
        type: "message_in",
        messages: [
          env({
            id: "p2",
            from: "@brownie",
            kind: "peer_left",
            about: "b",
            body: "IGNORED PROSE",
            subject: {
              handle: "b",
              displayName: "Builder",
              relation: "peer",
              left: { reason: "moved", to: "<@k7x2m9qd>" },
            },
          }),
        ],
      },
    ],
    /left: now reports to/,
    { "GET /api/principals": () => json({ principals: [lead] }) },
  );
  await waitFor(() => expect(document.body.textContent).toMatch(/now reports to .*@new-lead/));
  expect(document.body.textContent).not.toContain("@<@");
});

const call = (input: unknown, callId = "toolu_1"): AnyEvent =>
  toolCallEv({
    type: "tool_call",
    callId,
    name: "mcp__brownie__send_message",
    input,
    args: { op: "mcp", server: "brownie", tool: "send_message", arguments: input },
  });
const result = (content: string, isError = false, callId = "toolu_1"): AnyEvent => ({
  type: "tool_result",
  callId,
  text: content,
  isError,
});

/** Opens the row menu beside `block` (U3 §7.5). */
async function rowMenu(block: HTMLElement) {
  const wrap = block.closest("[data-row-wrap]") as HTMLElement;
  fireEvent.pointerDown(within(wrap).getByRole("button", { name: "Row actions" }), {
    button: 0,
    pointerType: "mouse",
  });
  return screen.findByRole("menu");
}

test("send_message renders as an outgoing message: '@dev → @b', past-tense status, no footer links; the call is in the row menu", async () => {
  await open(
    [
      { type: "turn_started" },
      call({ to: ["@b"], body: "ping b" }),
      result(
        JSON.stringify({
          results: [
            {
              to: mentionFor("b"),
              kind: "agent",
              status: "queued",
              recipient_status: "hibernated",
              id: "m9",
            },
          ],
        }),
      ),
    ],
    "ping b",
  );
  const block = screen.getByRole("article", { name: "Message from @dev to @b" });
  const sentLine = within(block).getByText(
    (_, el) => el?.tagName === "SPAN" && el.textContent === "Sent · @b was hibernated",
  );
  expect(within(sentLine).getByText("@b")).toBeInTheDocument();
  // Outgoing cards have no footer links (U3 §7.5).
  expect(within(block).queryByRole("link", { name: /View this message/ })).toBeNull();
  expect(within(block).queryByRole("button", { name: "Show tool call" })).toBeNull();
  expect(screen.queryByTitle("brownie · send_message")).toBeNull();
  const menu = await rowMenu(block);
  expect(within(menu).queryByRole("menuitem", { name: "Open in inbox" })).toBeNull();
  // The message in the recipient's session (U3 lead ruling R1).
  const view = within(menu).getByRole("menuitem", { name: "View this message in @b's session" });
  expect(view).toHaveAttribute("href", `/agents/${refFor("b")}/session?message=m9`);
  expect(view).toHaveTextContent("View in @b's session");
  await userEvent.click(within(menu).getByRole("menuitem", { name: "View tool call" }));
  expect(screen.getByTitle("brownie · send_message")).toBeInTheDocument();
  const again = await rowMenu(block);
  expect(within(again).getByRole("menuitem", { name: "Hide tool call" })).toBeInTheDocument();
});

const inboxItem = (id: string, messageId: string) => ({
  id,
  messageId,
  kind: "notice",
  read: false,
  from: { kind: "agent", ref: refFor("dev"), handle: "dev" },
  to: "@alice",
  preview: "need a human",
  urgent: false,
  createdAt: "2026-11-21T10:00:00.000Z",
  link: { kind: "session", agentRef: refFor("dev") },
});

test("a send to a person has no footer; Open in inbox opens its inbox item", async () => {
  await open(
    [
      { type: "turn_started" },
      call({ to: ["@alice"], body: "need a human" }),
      result(
        JSON.stringify({
          results: [{ to: mentionFor("alice"), kind: "human", status: "inbox", id: "m10" }],
        }),
      ),
    ],
    "need a human",
    {
      "GET /api/inbox?": () =>
        json({
          chats: [],
          items: [inboxItem("i1", "m1"), inboxItem("i10", "m10")],
          nextCursor: null,
        }),
    },
  );
  expect(screen.queryByText("Sent to the inbox")).toBeNull();
  expect(screen.queryByRole("link", { name: /View this message/ })).toBeNull();
  const block = screen.getByRole("article", { name: /Message from @dev/ });
  const menu = await rowMenu(block);
  expect(await within(menu).findByRole("menuitem", { name: "Open in inbox" })).toHaveAttribute(
    "href",
    "/inbox?item=i10",
  );
  expect(within(menu).queryByRole("menuitem", { name: /View this message/ })).toBeNull();
});

test("a send to a person with no inbox item of yours has no Open in inbox", async () => {
  const api = await open(
    [
      { type: "turn_started" },
      call({ to: ["@alice"], body: "need a human" }),
      result(
        JSON.stringify({
          results: [{ to: mentionFor("alice"), kind: "human", status: "inbox", id: "m10" }],
        }),
      ),
    ],
    "need a human",
    {
      "GET /api/inbox?": () =>
        json({ chats: [], items: [inboxItem("i1", "m1")], nextCursor: null }),
    },
  );
  const menu = await rowMenu(screen.getByRole("article", { name: /Message from @dev/ }));
  await vi.waitFor(() => expect(api.calls.some((c) => c.url.startsWith("/api/inbox?"))).toBe(true));
  await act(async () => {});
  expect(within(menu).getByRole("menuitem", { name: "View tool call" })).toBeInTheDocument();
  expect(within(menu).queryByRole("menuitem", { name: "Open in inbox" })).toBeNull();
});

test("no result after the turn ended says 'Not sent'", async () => {
  await open(
    [
      { type: "turn_started" },
      call({ to: ["@b"], body: "lost one" }),
      { type: "turn_end", isError: false, numTurns: 1 },
    ],
    "lost one",
  );
  expect(screen.getByText("Not sent")).toBeInTheDocument();
});

test("an error shows the tool's sentence and no link", async () => {
  await open(
    [
      { type: "turn_started" },
      call({ to: ["@nobody"], body: "to nobody" }),
      result("No agent or user named 'nobody'. Call list_peers to see who you can message.", true),
    ],
    "to nobody",
  );
  expect(screen.getByText(/No agent or user named 'nobody'/)).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /View this message/ })).toBeNull();
});

test("malformed send_message input falls back to the tool row", async () => {
  await open(
    [{ type: "turn_started" }, call({ body: 42 }), result("bad input", true)],
    /^send_message$/, // the tool row reads "brownie · send_message": the tool is its own span (U3 §9.2)
  );
  expect(screen.queryByRole("article", { name: /Message from/ })).toBeNull();
});

const lookupWorld = (
  lookup: () => Response,
  events: AnyEvent[] = [{ type: "assistant_text", text: "latest" }],
) =>
  mockApi({
    "GET /api/messages/mid": lookup,
    [`GET /api/agents/${refFor("dev")}`]: () => json(detail()),
    [`GET /api/agents/${refFor("dev")}/events?`]: () =>
      json({ hasMore: { before: false, after: false }, events: events.map((e) => se(e)) }),
    "GET /api/agents?ended=exclude": () =>
      json({ agents: [agentSummary()], running: { count: 1 } }),
  });

test("?message= for an unknown message falls back to the latest with a note", async () => {
  mockApi({
    "GET /api/messages/gone": () =>
      json({ error: { code: "message_not_found", message: "x" } }, 404),
    [`GET /api/agents/${refFor("dev")}`]: () => json(detail()),
    [`GET /api/agents/${refFor("dev")}/events?`]: () =>
      json({
        hasMore: { before: false, after: false },
        events: [se({ type: "assistant_text", text: "latest" })],
      }),
    "GET /api/agents?ended=exclude": () =>
      json({ agents: [agentSummary()], running: { count: 1 } }),
  });
  renderApp(`/agents/${refFor("dev")}/session?message=gone`, alice);
  expect(await screen.findByText("Message not found. Showing the latest.")).toBeInTheDocument();
});

test("?message= for a rejected message names who it wasn't delivered to", async () => {
  const api = lookupWorld(() =>
    json({
      id: "mid",
      kind: "message",
      from: "@dev",
      fromKind: "agent",
      to: "@b",
      state: "rejected",
    }),
  );
  api.on("GET /api/agents?ended=only", () =>
    json({
      agents: [agentSummary({ handle: "b", displayName: "Builder", archivedAt: AT })],
      more: false,
      running: { count: 1 },
    }),
  );
  renderApp(`/agents/${refFor("dev")}/session?message=mid`, alice);
  const notice = await screen.findByText(
    (_, el) =>
      el?.tagName === "P" && el.textContent === "This message wasn't delivered: @b was archived.",
  );
  expect(within(notice).getByText("@b")).toBeInTheDocument();
});

test("?message= for a message you cancelled says so (U3 §6.4)", async () => {
  lookupWorld(() =>
    json({
      id: "mid",
      kind: "message",
      from: "@alice",
      fromKind: "human",
      to: "@dev",
      state: "cancelled",
    }),
  );
  renderApp(`/agents/${refFor("dev")}/session?message=mid`, alice);
  expect(await screen.findByText("You cancelled this message.")).toBeInTheDocument();
  expect(screen.getByText("latest")).toBeInTheDocument();
});

test("?message= for a message rejected by a terminated recipient says it was terminated", async () => {
  const api = lookupWorld(() =>
    json({
      id: "mid",
      kind: "message",
      from: "@dev",
      fromKind: "agent",
      to: "@b",
      state: "rejected",
    }),
  );
  api.on("GET /api/agents?ended=only", () =>
    json({
      agents: [
        agentSummary({
          handle: "b",
          displayName: "Builder",
          kind: "ephemeral",
          status: "terminated",
          terminatedAt: AT,
          terminatedBy: { ref: "bbbbbbbb", handle: "dev" },
        }),
      ],
      more: false,
      running: { count: 1 },
    }),
  );
  renderApp(`/agents/${refFor("dev")}/session?message=mid`, alice);
  const notice = await screen.findByText(
    (_, el) =>
      el?.tagName === "P" && el.textContent === "This message wasn't delivered: @b was terminated.",
  );
  expect(within(notice).getByText("@b")).toBeInTheDocument();
});

test.each([
  [
    "not among the newest ended agents",
    () => json({ agents: [], more: true, running: { count: 1 } }),
  ],
  ["the ended list failed", () => json({ error: { code: "internal", message: "x" } }, 500)],
])(
  "?message= for a rejected message is neutral when the recipient's state is unknown (%s)",
  async (_, ended) => {
    const api = lookupWorld(() =>
      json({
        id: "mid",
        kind: "message",
        from: "@dev",
        fromKind: "agent",
        to: "@b",
        state: "rejected",
      }),
    );
    api.on("GET /api/agents?ended=only", ended);
    renderApp(`/agents/${refFor("dev")}/session?message=mid`, alice);
    expect(
      await screen.findByText(
        (_, el) =>
          el?.tagName === "P" &&
          el.textContent === "This message wasn't delivered: @b is no longer available.",
      ),
    ).toBeInTheDocument();
  },
);

test("the announcer says '<name> messaged you' for a send to this human, not to agents", async () => {
  await open([{ type: "assistant_text", text: "history" }], "history");
  const push = (event: AnyEvent) =>
    act(() => ws.onMessage?.({ type: "session_event", agent: refFor("dev"), event: se(event) }));
  const status = () =>
    document.querySelector<HTMLElement>("[role=status][aria-live=polite].sr-only") as HTMLElement;
  push(call({ to: ["@b"], body: "to an agent" }, "t_a"));
  push(
    result(
      JSON.stringify({
        results: [
          {
            to: mentionFor("b"),
            kind: "agent",
            status: "queued",
            recipient_status: "idle",
            id: "m1",
          },
        ],
      }),
      false,
      "t_a",
    ),
  );
  expect(status()).toHaveTextContent("");
  push(call({ to: ["@alice"], body: "to alice" }, "t_h"));
  push(
    result(
      JSON.stringify({
        results: [{ to: mentionFor("alice"), kind: "human", status: "inbox", id: "m2" }],
      }),
      false,
      "t_h",
    ),
  );
  expect(await within(status()).findByText("@dev messaged you")).toBeInTheDocument();
});

test("Tab walks the focused row's controls: the recipient link, then the row menu", async () => {
  await open(
    [
      { type: "turn_started" },
      call({ to: ["@b"], body: "ping b" }),
      result(
        JSON.stringify({
          results: [
            {
              to: mentionFor("b"),
              kind: "agent",
              status: "queued",
              recipient_status: "idle",
              id: "m9",
            },
          ],
        }),
      ),
    ],
    "ping b",
  );
  const user = userEvent.setup();
  const sender = await screen.findByRole("link", { name: /@b\b/ });
  await vi.waitFor(() => expect(sender).toHaveAttribute("tabindex", "0"));
  sender.focus();
  await user.tab();
  expect(screen.getByRole("button", { name: "Row actions" })).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(await screen.findByRole("menu")).toBeInTheDocument();
});

test("every escaped envelope tag in a fact's quote is decoded, as text", async () => {
  await open(
    [
      {
        type: "message_in",
        messages: [
          env({
            id: "f3",
            from: "@brownie",
            kind: "system",
            about: mentionFor("b"),
            fact: "denied",
            body: "Denied for @b:\n> &lt;brownie-message id=1> a &lt;/brownie-message> b &lt;/Brownie-Message>",
          }),
        ],
      },
    ],
    ": a tool was denied",
  );
  await userEvent.click(screen.getByRole("button", { name: "Show details" }));
  expect(
    screen.getByText("<brownie-message id=1> a </brownie-message> b </Brownie-Message>"),
  ).toBeInTheDocument();
});

test("Load earlier does not announce an older send to the viewer", async () => {
  const older = [
    se(call({ to: ["@alice"], body: "old" }, "t_old")),
    se(
      result(
        JSON.stringify({
          results: [{ to: mentionFor("alice"), kind: "human", status: "inbox", id: "m0" }],
        }),
        false,
        "t_old",
      ),
    ),
  ];
  resetSeq();
  const latest = [se({ type: "assistant_text", text: "newest" })];
  // `older` was built first so its seqs are lower than `latest`'s.
  const [o1, o2] = older;
  const l = latest.map((e) => ({ ...e, seq: e.seq + 10 }));
  mockApi({
    [`GET /api/agents/${refFor("dev")}`]: () => json(detail()),
    [`GET /api/agents/${refFor("dev")}/events?before=11`]: () =>
      json({ hasMore: { before: false, after: false }, events: [o1, o2] }),
    [`GET /api/agents/${refFor("dev")}/events?`]: () =>
      json({ hasMore: { before: true, after: false }, events: l }),
    "GET /api/agents?ended=exclude": () =>
      json({ agents: [agentSummary()], running: { count: 1 } }),
  });
  renderApp(`/agents/${refFor("dev")}/session`, alice);
  await screen.findByText("newest");
  await userEvent.click(await screen.findByRole("button", { name: "Load earlier" }));
  expect(await screen.findByText("old")).toBeInTheDocument();
  const live = document.querySelector("[role=status][aria-live=polite].sr-only");
  expect(live).toHaveTextContent("");
});

test("a denied send shows the denial sentence, not the raw tool result", async () => {
  await open(
    [
      { type: "turn_started" },
      call({ to: ["@b"], body: "denied one" }),
      {
        type: "permission_denied",
        callId: "toolu_1",
        toolName: "x",
        reasonType: "rule",
        reason: "Denied by a permission rule",
      },
      { type: "turn_end", isError: false, numTurns: 1 },
    ],
    "denied one",
  );
  expect(screen.getByText("Denied by a permission rule")).toBeInTheDocument();
});

test("?message= highlights the row holding that envelope, not the event's first row", async () => {
  mockApi({
    "GET /api/messages/second": () =>
      json({
        id: "second",
        kind: "message",
        from: "@b",
        fromKind: "agent",
        to: "@dev",
        state: "delivered",
        recipientEvent: { agentRef: refFor("dev"), seq: 1 },
      }),
    [`GET /api/agents/${refFor("dev")}`]: () => json(detail()),
    [`GET /api/agents/${refFor("dev")}/events?`]: () =>
      json({
        hasMore: { before: false, after: false },
        events: [
          se({
            type: "message_in",
            messages: [
              env({ id: "first", from: "b", kind: "message", body: "first body" }),
              env({ id: "second", from: "b", kind: "message", body: "second body" }),
            ],
          }),
        ],
      }),
    "GET /api/agents?ended=exclude": () =>
      json({ agents: [agentSummary()], running: { count: 1 } }),
  });
  renderApp(`/agents/${refFor("dev")}/session?message=second`, alice);
  await screen.findByText("second body");
  const lit = document.querySelector("[data-highlighted]") as HTMLElement;
  expect(lit).toHaveTextContent("second body");
  expect(lit).not.toHaveTextContent("first body");
});

test("Agent details' manager is a link to its session", async () => {
  mockApi({
    [`GET /api/agents/${refFor("dev")}`]: () =>
      json(
        detail({ reportsTo: { kind: "agent", ref: refFor("lead"), handle: "lead" }, reports: 3 }),
      ),
    [`GET /api/agents/${refFor("dev")}/events?`]: () =>
      json({
        hasMore: { before: false, after: false },
        events: [se({ type: "assistant_text", text: "x" })],
      }),
    "GET /api/agents?ended=exclude": () =>
      json({
        agents: [
          agentSummary({
            reportsTo: { kind: "agent", ref: refFor("lead"), handle: "lead" },
            reports: 3,
          }),
        ],
        running: { count: 1 },
      }),
  });
  renderApp(`/agents/${refFor("dev")}/session`, alice);
  await userEvent.click(await screen.findByRole("button", { name: "Agent details" }));
  await vi.waitFor(() =>
    expect(
      document.querySelector(`#agent-details a[href="/agents/${refFor("lead")}/chat"]`),
    ).not.toBeNull(),
  );
});

test("the announcer re-announces a second send to this human (the live text changes)", async () => {
  await open([{ type: "assistant_text", text: "history" }], "history");
  const push = (event: AnyEvent) =>
    act(() => ws.onMessage?.({ type: "session_event", agent: refFor("dev"), event: se(event) }));
  const status = () =>
    document.querySelector<HTMLElement>("[role=status][aria-live=polite].sr-only") as HTMLElement;
  push(call({ to: ["@alice"], body: "one" }, "t_1"));
  push(
    result(
      JSON.stringify({
        results: [{ to: mentionFor("alice"), kind: "human", status: "inbox", id: "m1" }],
      }),
      false,
      "t_1",
    ),
  );
  await vi.waitFor(() => expect(status()).toHaveTextContent("@dev messaged you"));
  const first = status().textContent;
  push(call({ to: ["@alice"], body: "two" }, "t_2"));
  push(
    result(
      JSON.stringify({
        results: [{ to: mentionFor("alice"), kind: "human", status: "inbox", id: "m2" }],
      }),
      false,
      "t_2",
    ),
  );
  await vi.waitFor(() => expect(status().textContent).not.toBe(first));
  expect(status()).toHaveTextContent("@dev messaged you");
});

test("the announcer announces a send whose call was on screen at load and whose result arrives later", async () => {
  await open(
    [
      { type: "turn_started" },
      call({ to: ["@alice"], body: "pending at load" }, "t_p"),
      call({ to: ["@alice"], body: "done at load" }, "t_d"),
      result(
        JSON.stringify({
          results: [{ to: mentionFor("alice"), kind: "human", status: "inbox", id: "m0" }],
        }),
        false,
        "t_d",
      ),
    ],
    "pending at load",
  );
  const status = () =>
    document.querySelector<HTMLElement>("[role=status][aria-live=polite].sr-only") as HTMLElement;
  expect(status()).toHaveTextContent("");
  act(() =>
    ws.onMessage?.({
      type: "session_event",
      agent: refFor("dev"),
      event: se(
        result(
          JSON.stringify({
            results: [{ to: mentionFor("alice"), kind: "human", status: "inbox", id: "m1" }],
          }),
          false,
          "t_p",
        ),
      ),
    }),
  );
  await vi.waitFor(() => expect(status()).toHaveTextContent("@dev messaged you"));
});

// ---- S8: task messages in the timeline and the queue ----
test("a task_comment from a human shows the handle and a badge that opens that comment", async () => {
  await open(
    [
      {
        type: "message_in",
        messages: [
          env({
            id: "t2",
            from: "@or",
            kind: "task_comment",
            taskKey: "T-1",
            taskTitle: "Plan",
            commentId: "c1",
            body: "yes, go ahead",
          }),
        ],
      },
    ],
    "yes, go ahead",
  );
  const block = document.querySelector("[data-message-block]") as HTMLElement;
  expect(within(block).getByText("@or")).toBeInTheDocument();
  expect(within(block).getByRole("link", { name: "Task T-1: Plan" })).toHaveAttribute(
    "href",
    "/tasks/T-1?comment=c1",
  );
});

test("a task_update renders as a message block from Brownie, by kind, not by prose", async () => {
  await open(
    [
      {
        type: "message_in",
        messages: [
          env({
            id: "t3",
            from: "@brownie",
            kind: "task_update",
            fact: "unblocked",
            taskKey: "T-2",
            taskTitle: "Second",
            body: "anything at all",
          }),
        ],
      },
    ],
    "anything at all",
  );
  const block = document.querySelector("[data-message-block]") as HTMLElement;
  expect(within(block).getByText("Brownie")).toBeInTheDocument();
  expect(within(block).getByRole("link", { name: "Task T-2: Second" })).toHaveAttribute(
    "href",
    "/tasks/T-2",
  );
});

test("a pending task message shows its badge in the pending block", async () => {
  mockApi({
    [`GET /api/agents/${refFor("dev")}`]: () =>
      json(
        detail({}, [
          {
            id: "q1",
            kind: "message",
            from: "@brownie",
            fromKind: "system",
            body: "Pending brief",
            taskKey: "T-9",
            taskTitle: "Queued task",
            createdAt: AT,
          },
        ]),
      ),
    [`GET /api/agents/${refFor("dev")}/events?`]: () =>
      json({
        hasMore: { before: false, after: false },
        events: [se({ type: "assistant_text", text: "x" })],
      }),
    "GET /api/agents?ended=exclude": () =>
      json({ agents: [agentSummary()], running: { count: 1 } }),
  });
  renderApp(`/agents/${refFor("dev")}/session`, alice);
  const text = await screen.findByText("Pending brief");
  const block = text.closest("[data-message-block]") as HTMLElement;
  expect(within(block).getByText("Brownie")).toBeInTheDocument();
  expect(within(block).getByRole("link", { name: "Task T-9: Queued task" })).toHaveAttribute(
    "href",
    "/tasks/T-9",
  );
});

test("Agent details' open tasks link goes to that agent's tasks", async () => {
  mockApi({
    [`GET /api/agents/${refFor("dev")}`]: () => json(detail({ openTasks: 3 })),
    [`GET /api/agents/${refFor("dev")}/events?`]: () =>
      json({
        hasMore: { before: false, after: false },
        events: [se({ type: "assistant_text", text: "x" })],
      }),
    "GET /api/agents?ended=exclude": () =>
      json({ agents: [agentSummary()], running: { count: 1 } }),
  });
  renderApp(`/agents/${refFor("dev")}/session`, alice);
  await userEvent.click(await screen.findByRole("button", { name: "Agent details" }));
  expect(await screen.findByRole("link", { name: "All 3 tasks" })).toHaveAttribute(
    "href",
    `/tasks?assignee=${refFor("dev")}`,
  );
});

// ---- U3 §7.2: speaker lines ----
test("200 message rows create no per-row query observers (one speaker index for the session)", async () => {
  const messages = Array.from({ length: 200 }, (_, i) =>
    env({
      id: `m${i}`,
      from: i % 2 ? "b" : "@or",
      kind: "message",
      body: `body ${i}`,
    }),
  );
  await open([{ type: "message_in", messages }], "body 199", {
    "GET /api/users": () =>
      json({
        users: [
          {
            id: "u2",
            ref: refFor("or"),
            name: "Or Levi",
            handle: "or",
            email: "o@x",
            createdAt: AT,
            disabledAt: null,
          },
        ],
      }),
  });
  await screen.findAllByText("Or Levi");
  const observers = (key: readonly unknown[]) =>
    last.qc?.getQueryCache().find({ queryKey: key, exact: true })?.getObserversCount() ?? 0;
  // The sidebar, the header and the speaker index read these lists: a fixed few, never one per row.
  expect(observers(["agents", "exclude"])).toBeLessThan(20);
  expect(observers(["agents", "only"])).toBeLessThan(20);
  expect(observers(["users"])).toBeLessThan(20);
  expect(observers(["ended-more"])).toBeLessThan(20);
});

test("your own message says 'You'; a known human shows their name", async () => {
  await open(
    [
      {
        type: "message_in",
        messages: [
          env({ id: "m1", from: "@alice", kind: "message", body: "from me" }),
          env({ id: "m2", from: "@or", kind: "message", body: "from or" }),
        ],
      },
    ],
    "from me",
    {
      "GET /api/users": () =>
        json({
          users: [
            {
              id: "u2",
              ref: refFor("or"),
              name: "Or Levi",
              handle: "or",
              email: "o@x",
              createdAt: AT,
              disabledAt: null,
            },
          ],
        }),
    },
  );
  const [mine, theirs] = [...document.querySelectorAll<HTMLElement>("[data-message-block]")];
  expect(within(mine as HTMLElement).getByText("You")).toBeInTheDocument();
  expect(within(mine as HTMLElement).queryByText("@alice")).toBeNull();
  expect(await within(theirs as HTMLElement).findByText("Or Levi")).toHaveAttribute("dir", "auto");
  for (const b of [mine, theirs])
    expect(b?.querySelector("[data-message-body]")).toHaveAttribute("dir", "auto");
});

test("a task_assigned notice is a quiet line: the Brownie name, the badge, and Show all", async () => {
  const body =
    "@or assigned you T-1\n\nThe task, written by @or:\n\n> Read this\n\nThen this.\n\nAnd this.";
  await open(
    [
      {
        type: "message_in",
        messages: [
          env({
            id: "t1",
            from: "@brownie",
            kind: "task_assigned",
            taskKey: "T-1",
            taskTitle: "Plan the migration",
            body,
          }),
        ],
      },
    ],
    /assigned you T-1/,
  );
  const notice = document.querySelector("[data-notice]") as HTMLElement;
  expect(within(notice).getByText("Brownie")).toBeInTheDocument();
  expect(
    within(notice).getByRole("link", { name: "Task T-1: Plan the migration" }),
  ).toHaveAttribute("href", "/tasks/T-1");
  await userEvent.click(within(notice).getByRole("button", { name: "Show all" }));
  expect(within(notice).getByText("And this.")).toBeInTheDocument();
  expect(within(notice).queryByRole("button", { name: "Show all" })).toBeNull();
});

const notice = (body: string): AnyEvent => ({
  type: "message_in",
  messages: [
    env({
      id: "t1",
      from: "@brownie",
      kind: "task_assigned",
      taskKey: "T-1",
      taskTitle: "P",
      body,
    }),
  ],
});

test("a short notice has no Show all", async () => {
  await open([notice("@or assigned you T-1: a short brief")], /a short brief/);
  expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
});

test("a notice whose two lines overflow (measured) offers Show all", async () => {
  const sh = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(60);
  const ch = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(36);
  try {
    await open(
      [notice("@or assigned you T-1: one long line that wraps at phone width")],
      /long line/,
    );
    expect(await screen.findByRole("button", { name: "Show all" })).toBeInTheDocument();
  } finally {
    sh.mockRestore();
    ch.mockRestore();
  }
});

test("the users list is fetched alongside the events, not after them (no name pops in later)", async () => {
  const api = mockApi({
    [`GET /api/agents/${refFor("dev")}`]: () => json(detail()),
    [`GET /api/agents/${refFor("dev")}/events?`]: () => new Promise<Response>(() => {}),
    "GET /api/agents?ended=exclude": () =>
      json({ agents: [agentSummary()], running: { count: 1 } }),
  });
  renderApp(`/agents/${refFor("dev")}/session`, alice);
  await vi.waitFor(() => expect(api.calls.some((c) => c.url === "/api/users")).toBe(true));
  expect(document.querySelector("[data-timeline-skeleton]")).not.toBeNull();
});

// U3 §13.5: attachments in messages.
const UP1 = "0b6f1c1e-6a4e-4c1a-9a43-1d1f6f8f2a10";
const UP2 = "7c2d9e0f-1b3a-4d5e-8f60-718293a4b5c6";
const attachedLine = (id: string, safe: string) =>
  `[attached: .brownie/uploads/20261122-${id}-${safe}]`;

test("a confirmed attachment is a chip and its line is hidden; images preview through the authenticated GET", async () => {
  await open(
    [
      {
        type: "message_in",
        messages: [
          env({
            id: "m1",
            from: "@alice",
            kind: "message",
            body: `look at these\n\n${attachedLine(UP1, "shot.png")}\n${attachedLine(UP2, "notes.txt")}`,
            attachments: [
              {
                uploadId: UP1,
                name: "shot.png",
                kind: "image",
                bytes: 40_000,
                width: 640,
                height: 480,
              },
              { uploadId: UP2, name: "notes.txt", kind: "text", bytes: 300 },
            ],
          }),
        ],
      },
    ],
    "look at these",
  );
  const block = screen.getByText("look at these").closest("[data-message-block]") as HTMLElement;
  expect(block).not.toHaveTextContent("[attached:");
  const list = within(block).getByRole("list", { name: "Attached files" });
  const signed = (id: string) =>
    new RegExp(`^/api/agents/${refFor("dev")}/uploads/${id}\\?uid=u1&sid=s1&exp=\\d+&sig=sig\\d+$`);
  const shot = await within(list).findByRole("link", { name: /shot\.png/ });
  expect(shot.getAttribute("href")).toMatch(signed(UP1));
  await waitFor(() => expect(list.querySelector("img")?.getAttribute("src")).toMatch(signed(UP1)));
  expect(
    (await within(list).findByRole("link", { name: /notes\.txt/ })).getAttribute("href"),
  ).toMatch(signed(UP2));
});

test("a typed [attached: …] line without a confirmed upload stays text", async () => {
  await open(
    [
      {
        type: "message_in",
        messages: [
          env({
            id: "m1",
            from: "@alice",
            kind: "message",
            body: `read this\n\n[attached: ../x]\n${attachedLine(UP1, "a.png")}`,
          }),
        ],
      },
    ],
    /read this/,
  );
  const block = screen.getByText(/read this/).closest("[data-message-block]") as HTMLElement;
  expect(block).toHaveTextContent("[attached: ../x]");
  expect(block).toHaveTextContent(`[attached: .brownie/uploads/20261122-${UP1}-a.png]`);
  expect(within(block).queryByRole("list", { name: "Attached files" })).toBeNull();
});

test("↑ recall fills the box with your newest raw input, as typed", async () => {
  await open(
    [
      {
        type: "operator_input",
        text: "/code-review src/",
        by: `<@${refFor("alice")}>`,
        byKind: "human",
        entryId: "e1",
      },
    ],
    "/code-review src/",
  );
  const box = screen.getByRole("combobox", { name: /Message to|Session input|Raw input/ });
  await userEvent.click(box);
  await userEvent.keyboard("{ArrowUp}");
  expect(box).toHaveValue("/code-review src/");
});

test("an image over 1 MB previews only when asked", async () => {
  await open(
    [
      {
        type: "message_in",
        messages: [
          env({
            id: "m1",
            from: "@alice",
            kind: "message",
            body: `two shots\n\n${attachedLine(UP1, "big.png")}`,
            attachments: [{ uploadId: UP1, name: "big.png", kind: "image", bytes: 5_000_000 }],
          }),
        ],
      },
    ],
    "two shots",
  );
  const block = screen.getByText("two shots").closest("[data-message-block]") as HTMLElement;
  const list = within(block).getByRole("list", { name: "Attached files" });
  expect(list.querySelector("img")).toBeNull();
  await userEvent.click(within(list).getByRole("button", { name: "Show preview of big.png" }));
  await waitFor(() => expect(list.querySelectorAll("img")).toHaveLength(1));
  expect(list.querySelector("img")?.getAttribute("src")).toMatch(
    new RegExp(
      `^/api/agents/${refFor("dev")}/uploads/${UP1}\\?uid=u1&sid=s1&exp=\\d+&sig=sig\\d+$`,
    ),
  );
});
