import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  mergePrincipals,
  type PrincipalsCache,
  principalsQueryOptions,
} from "@/features/principals/api";
import { principal } from "@/test/chat-fixtures";
import { refFor } from "@/test/refs";
import { renderInRouter } from "@/test/render-in-router";
import { toolCallEv } from "@/test/session-fixtures";
import { OutgoingMessage } from "./outgoing-message";
import { rowMenuItems } from "./row-menu";
import type { Row } from "./rows";
import { buildSpeakerIndex, SpeakerContext } from "./speaker-line";

const AT = "2026-11-23T10:00:00.000Z";
const index = buildSpeakerIndex({
  sessionAgent: {
    ref: refFor("ada"),
    handle: "ada",
    displayName: "Ada",
    avatarVersion: null,
  },
  live: [
    {
      ref: refFor("x"),
      handle: "x",
      displayName: "X",
      kind: "persistent",
      avatarVersion: null,
    },
  ],
  ended: [],
  users: [],
});

type OutgoingRow = Extract<Row, { kind: "outgoing" }>;
const row = (to: string[], results?: unknown, extra: Partial<OutgoingRow> = {}): OutgoingRow => ({
  kind: "outgoing",
  seq: 1,
  at: AT,
  call: toolCallEv({
    type: "tool_call",
    callId: "t1",
    name: "mcp__factory__send_message",
    input: { to, body: "hello all" },
    args: {
      op: "mcp",
      server: "factory",
      tool: "send_message",
      arguments: { to, body: "hello all" },
    },
  }),
  ...(results === undefined
    ? {}
    : {
        result: {
          type: "tool_result",
          callId: "t1",
          text: JSON.stringify({ results }),
          isError: false,
        },
      }),
  turnOpen: false,
  key: "1",
  ...extra,
});

async function show(r: OutgoingRow) {
  renderInRouter(
    <TooltipProvider>
      <SpeakerContext value={index}>
        <OutgoingMessage row={r} showCall={false} onToggleCall={() => {}} rowProps={{}} />
      </SpeakerContext>
    </TooltipProvider>,
  );
  await screen.findByRole("article");
}

const ten = Array.from({ length: 10 }, (_, i) => `@${"abcdefghij"[i]}`);

test("a send to ten people reads 'Ada → @a, @b +8'; the full list is the line's name and the menu's Recipients item", async () => {
  const results = ten.map((to) => ({
    to,
    kind: "agent",
    status: "queued",
    recipient_status: "idle",
    id: `m${to}`,
  }));
  const r = row(ten, results);
  await show(r);
  const line = document.querySelector("[data-speaker-line]") as HTMLElement;
  expect(line).toHaveTextContent(/^Ada.*@ada.*@a, @b \+8/);
  expect(line).toHaveAccessibleName(`To ${ten.join(", ")}`);
  expect(within(line).queryByText("All humans")).toBeNull();
  expect(rowMenuItems(r, "ada").find((i) => i.kind === "recipients")).toMatchObject({
    label: "Recipients",
    text: ten.join(", "),
  });
  // Plain deliveries say nothing more.
  expect(screen.getByRole("article").textContent).not.toMatch(/Not sent|Sent ·|Sending/);
});

test("a refused and a pending recipient each get one muted line", async () => {
  await show(
    row(
      ["@x", "@y", "@ok"],
      [
        { to: "@x", status: "refused", reason: "terminated", code: "terminated" },
        {
          to: "@y",
          kind: "agent",
          status: "pending",
          id: "m2",
          note: "@y is errored; delivered on restart.",
        },
        { to: "@ok", kind: "human", status: "inbox", id: "m3" },
      ],
    ),
  );
  const card = screen.getByRole("article");
  expect(within(card).getByText("Not sent to @x: terminated")).toBeInTheDocument();
  expect(within(card).getByText("@y is errored; delivered on restart.")).toBeInTheDocument();
  expect(card.textContent).not.toContain("@ok was");
});

test("a call without a result renders from its arguments: recipients, and Sending while the turn is open", async () => {
  await show(row(["@x", "@zed"], undefined, { turnOpen: true }));
  const card = screen.getByRole("article", { name: "Message from @ada to @x, @zed" });
  expect(card).toHaveTextContent("Sending…");
  expect(within(card).getByRole("group", { name: "To @x, @zed" })).toBeInTheDocument();
});

test("one recipient keeps the 'Name → Recipient' line, with its kind from the result", async () => {
  await show(row(["@zed"], [{ to: "@zed", kind: "human", status: "inbox", id: "m1" }]));
  const line = document.querySelector("[data-speaker-line]") as HTMLElement;
  expect(line).toHaveTextContent("@zed");
  expect(within(line).queryByRole("link")).toBeNull();
});

test("a pending recipient without a note still gets its line", async () => {
  await show(row(["@y"], [{ to: "@y", kind: "agent", status: "pending", id: "m2" }]));
  expect(screen.getByRole("article")).toHaveTextContent("Not delivered yet to @y");
});

test("a held recipient reads 'Held by the loop guard' in place of its note", async () => {
  await show(
    row(
      ["@b"],
      [
        {
          to: "@b",
          kind: "agent",
          status: "held",
          id: "m4",
          note: "Held: you and @b exchanged 22 messages in 3 minutes with no human in between.",
        },
      ],
    ),
  );
  const card = screen.getByRole("article");
  expect(within(card).getByText("Held by the loop guard:")).toBeInTheDocument();
  expect(within(card).getByText("@b", { selector: "span.font-mono" })).toBeInTheDocument();
  expect(card.textContent).not.toContain("exchanged 22 messages");
});

test("a result element the schema doesn't know drops only itself", async () => {
  await show(
    row(
      ["@x", "@y"],
      [
        { to: "@x", status: "refused", reason: "terminated", code: "terminated" },
        { to: "@y", surprise: true },
      ],
    ),
  );
  expect(screen.getByRole("article")).toHaveTextContent("Not sent to @x: terminated");
});

test("a note replaces the status text for that recipient", async () => {
  await show(
    row(
      ["@y"],
      [
        {
          to: "@y",
          kind: "agent",
          status: "queued",
          recipient_status: "hibernated",
          id: "m1",
          note: "Wakes @y.",
        },
      ],
    ),
  );
  const card = screen.getByRole("article");
  expect(card).toHaveTextContent("Wakes @y.");
  expect(card.textContent).not.toContain("was hibernated");
});

test("a status without a note says so for an agent", async () => {
  await show(
    row(
      ["@y"],
      [{ to: "@y", kind: "agent", status: "queued", recipient_status: "hibernated", id: "m1" }],
    ),
  );
  expect(screen.getByRole("article")).toHaveTextContent("Sent · @y was hibernated");
});

test("no result and no open turn says Not sent", async () => {
  await show(row(["@x"], undefined, { turnOpen: false }));
  expect(screen.getByRole("article")).toHaveTextContent("Not sent");
});

test("a failed call shows the tool's sentence, not per-recipient lines", async () => {
  await show(
    row(["@x"], undefined, {
      result: {
        type: "tool_result",
        callId: "t1",
        text: "No one to send to.",
        isError: true,
      },
    }),
  );
  expect(screen.getByRole("article")).toHaveTextContent("No one to send to.");
});

test("the result's kind is matched to the argument whatever its case", async () => {
  await show(row(["@Ada2"], [{ to: "@ada2", kind: "agent", status: "inbox", id: "m1" }]));
  const line = document.querySelector("[data-speaker-line]") as HTMLElement;
  // An agent by the result's word, so a chip (beside Ada's own), though the index doesn't know it.
  expect(line.querySelectorAll("[data-agent-avatar]")).toHaveLength(2);
});

test("a send written with a mention, a ref or a plain handle matches its mentioned result by ref", async () => {
  const bob = "<@b0b00001|bob>";
  await show(
    row(
      [bob, "<@a1ce0001>", "carol"],
      [
        { to: bob, kind: "agent", status: "held", id: "m1", note: "held" },
        { to: "<@a1ce0001|alice>", kind: "human", status: "inbox", id: "m2" },
        {
          to: "<@c4r01000|carol>",
          kind: "agent",
          status: "queued",
          recipient_status: "idle",
          id: "m3",
        },
      ],
    ),
  );
  const card = screen.getByRole("article");
  // A result's label is current; the call's stale label never shows.
  expect(card).toHaveAccessibleName("Message from @ada to @bob, @alice, @carol");
  expect(within(card).getByText("Held by the loop guard:")).toHaveTextContent("@bob");
  expect(card.textContent).not.toContain("<@");
  expect(
    rowMenuItems(
      row(
        ["carol"],
        [
          {
            to: "<@c4r01000|carol>",
            kind: "agent",
            status: "queued",
            recipient_status: "idle",
            id: "m3",
          },
        ],
      ),
      "ada",
    ).find((i) => i.kind === "session"),
  ).toMatchObject({ to: "c4r01000", label: "View in @carol's session" });
});

test("a recipient named by a result's mention shows its live handle after a rename", async () => {
  const qc = new QueryClient();
  qc.setQueryData<PrincipalsCache>(principalsQueryOptions.queryKey, {
    byRef: new Map([[refFor("bob"), principal(refFor("bob"), "bob")]]),
    unknown: new Set(),
  });
  renderInRouter(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <SpeakerContext value={index}>
          <OutgoingMessage
            row={row(
              ["bob"],
              [
                {
                  to: `<@${refFor("bob")}|bob>`,
                  kind: "agent",
                  status: "queued",
                  recipient_status: "idle",
                  id: "m1",
                },
              ],
            )}
            showCall={false}
            onToggleCall={() => {}}
            rowProps={{}}
          />
        </SpeakerContext>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  const line = (await screen.findByRole("article")).querySelector("[data-speaker-line]");
  expect(within(line as HTMLElement).getByText("@bob")).toBeInTheDocument();
  act(() => mergePrincipals(qc, [principal(refFor("bob"), "robert")]));
  expect(await within(line as HTMLElement).findByText("@robert")).toBeInTheDocument();
  expect(within(line as HTMLElement).queryByText("@bob")).toBeNull();
});
