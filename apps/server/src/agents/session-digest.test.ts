import type { AnyEvent, Envelope, SessionEvent } from "@open-factory/shared";
import { expect, test } from "vitest";
import { digest, readDigestPage, toolLine } from "./session-digest.ts";

const AT = "2026-12-10T10:00:00.000Z";
const se = (seq: number, event: AnyEvent): SessionEvent => ({
  seq,
  agentRef: "agt_dev",
  turnId: null,
  at: AT,
  event,
});
const env = (over: Partial<Envelope>): Envelope => ({
  id: "m1",
  from: "@or",
  fromKind: "human",
  kind: "message",
  urgent: false,
  body: "",
  parts: [],
  ...over,
});
const call = (callId: string, args: Extract<AnyEvent, { type: "tool_call" }>["args"]) =>
  ({ type: "tool_call", callId, name: "X", input: {}, args }) as const;

test("text, one line per tool call and turn boundaries, newest first; subagent text and tool results are not entries", () => {
  const events = [
    se(1, { type: "turn_started" }),
    se(2, { type: "message_in", messages: [env({ body: "hi" })] }),
    se(3, { type: "assistant_text", text: "Looking." }),
    se(4, {
      type: "tool_call",
      callId: "c1",
      name: "Bash",
      input: {},
      args: { op: "shell", command: "ls" },
    }),
    se(5, { type: "tool_result", callId: "c1", isError: false, text: "" }),
    se(6, {
      type: "tool_call",
      callId: "c2",
      name: "Task",
      input: {},
      args: { op: "subagent", description: "scan" },
    }),
    se(7, { type: "assistant_text", text: "inner", parentCallId: "c2" }),
    se(8, {
      type: "tool_call",
      callId: "c3",
      name: "Read",
      input: {},
      args: { op: "read", path: "a.ts" },
      parentCallId: "c2",
    }),
    se(9, { type: "tool_result", callId: "c2", isError: true, text: "boom" }),
    se(10, { type: "turn_end", isError: true, terminalReason: "max_turns" }),
  ];
  expect(digest(events)).toEqual([
    { seq: 10, at: AT, type: "turn", line: "turn ended (error: max_turns)" },
    { seq: 6, at: AT, type: "tool", callId: "c2", line: "subagent: scan", outcome: "error" },
    { seq: 4, at: AT, type: "tool", callId: "c1", line: "shell: ls", outcome: "ok" },
    { seq: 3, at: AT, type: "text", text: "Looking." },
    { seq: 2, at: AT, type: "input", line: "message from @or: hi" },
    { seq: 1, at: AT, type: "turn", line: "turn started" },
  ]);
});

test("a tool call with no result in the window is pending", () => {
  const events = [
    se(1, {
      type: "tool_call",
      callId: "c1",
      name: "Bash",
      input: {},
      args: { op: "shell", command: "sleep 9" },
    }),
  ];
  expect(digest(events)).toEqual([
    { seq: 1, at: AT, type: "tool", callId: "c1", line: "shell: sleep 9", outcome: "pending" },
  ]);
});

test("a tool line names the operation and its target, capped at 200 characters", () => {
  expect(toolLine(call("c", { op: "shell", command: "x".repeat(500) })).length).toBe(200);
  expect(toolLine(call("c", { op: "shell", command: "a\nb" }))).toBe("shell: a b");
  expect(
    toolLine(
      call("c", {
        op: "edit",
        files: [
          { path: "a.ts", change: "update" },
          { path: "b.ts", change: "update" },
          { path: "c.ts", change: "create" },
        ],
      }),
    ),
  ).toBe("edit: a.ts +2 more");
  expect(toolLine(call("c", { op: "read", path: "src/x.ts" }))).toBe("read: src/x.ts");
  expect(toolLine(call("c", { op: "search", pattern: "foo", path: "src", mode: "content" }))).toBe(
    'search: "foo" in src',
  );
  expect(toolLine(call("c", { op: "web", url: "https://e.x" }))).toBe("web: https://e.x");
  expect(toolLine(call("c", { op: "plan", steps: [{ text: "a", status: "pending" }] }))).toBe(
    "plan: 1 steps",
  );
  expect(toolLine(call("c", { op: "other" }))).toBe("other: X");
  expect(
    toolLine(
      call("c", {
        op: "mcp",
        server: "factory",
        tool: "send_message",
        arguments: { to: "<@r|x>" },
      }),
    ),
  ).toBe("mcp: factory.send_message → <@r|x>");
});

test("an input line shows the sender, kind and the first 120 characters", () => {
  const events = [
    se(1, { type: "message_in", messages: [env({ body: "y".repeat(200) })] }),
    se(2, {
      type: "operator_input",
      text: "z".repeat(150),
      by: "@or",
      byKind: "human",
      entryId: "e",
    }),
    se(3, {
      type: "message_in",
      messages: [
        env({
          id: "f1",
          from: "@factory",
          fromKind: "factory",
          kind: "system",
          fact: "errored",
          about: "@dev",
          body: "ignored",
        }),
      ],
    }),
  ];
  expect(digest(events)).toEqual([
    { seq: 3, at: AT, type: "input", line: "fact from @factory: @dev errored" },
    { seq: 2, at: AT, type: "input", line: `operator input: ${"z".repeat(120)}` },
    { seq: 1, at: AT, type: "input", line: `message from @or: ${"y".repeat(120)}` },
  ]);
});

test("a text entry over 4 KB is cut", () => {
  const [long] = digest([se(1, { type: "assistant_text", text: "é".repeat(3000) })]);
  expect(long?.type).toBe("text");
  const text = long?.type === "text" ? long.text : "";
  expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(4096);
  expect(text.endsWith("…")).toBe(true);
  const [short] = digest([se(1, { type: "assistant_text", text: "short" })]);
  expect(short).toMatchObject({ type: "text", text: "short" });
});

test("a page reads further back until it has limit entries", async () => {
  const events: SessionEvent[] = [];
  for (let s = 1; s <= 10; s++) events.push(se(s, { type: "assistant_text", text: `t${s}` }));
  for (let s = 11; s <= 210; s++)
    events.push(se(s, { type: "tool_result", callId: `r${s}`, isError: false, text: "" }));
  const asked: Array<{ before?: number; limit: number }> = [];
  const store = {
    toolOutcomes: async () => new Map<string, boolean>(),
    page: async (_agent: string, q: { before?: number; limit: number }) => {
      asked.push(q);
      const hi = q.before ?? Number.POSITIVE_INFINITY;
      const window = events.filter((e) => e.seq < hi).slice(-q.limit);
      return {
        events: window,
        hasMore: { before: (window[0]?.seq ?? 0) > 1, after: false },
      };
    },
  };
  const page = await readDigestPage(store, "a1", { limit: 5 });
  expect(page.entries.map((e) => e.seq)).toEqual([10, 9, 8, 7, 6]);
  expect(page.next).toBe(6);
  expect(asked.every((q) => q.limit === 200)).toBe(true);
  expect(asked.length).toBe(2);
});

test("a page with no older entries returns no next cursor", async () => {
  const events = [se(1, { type: "assistant_text", text: "only" })];
  const store = {
    toolOutcomes: async () => new Map<string, boolean>(),
    page: async () => ({ events, hasMore: { before: false, after: false } }),
  };
  const page = await readDigestPage(store, "a1", { limit: 50 });
  expect(page).toEqual({
    entries: [{ seq: 1, at: AT, type: "text", text: "only" }],
    next: undefined,
  });
});

test("a call whose result is not in the window takes its outcome from toolOutcomes", async () => {
  const events = [
    se(1, {
      type: "tool_call",
      callId: "a",
      name: "Bash",
      input: {},
      args: { op: "shell", command: "x" },
    }),
    se(2, {
      type: "tool_call",
      callId: "b",
      name: "Bash",
      input: {},
      args: { op: "shell", command: "y" },
    }),
    se(3, {
      type: "tool_call",
      callId: "c",
      name: "Bash",
      input: {},
      args: { op: "shell", command: "z" },
    }),
  ];
  const asked: Array<[string[], number]> = [];
  const store = {
    toolOutcomes: async (_a: string, ids: string[], after: number) => {
      asked.push([ids, after]);
      return new Map([
        ["a", false],
        ["b", true],
      ]);
    },
    page: async () => ({ events, hasMore: { before: false, after: false } }),
  };
  const page = await readDigestPage(store, "a1", { limit: 10 });
  const outcome = (id: string) => page.entries.find((e) => e.type === "tool" && e.callId === id);
  expect(outcome("a")).toMatchObject({ outcome: "ok" });
  expect(outcome("b")).toMatchObject({ outcome: "error" });
  expect(outcome("c")).toMatchObject({ outcome: "pending" });
  expect(asked).toEqual([[["c", "b", "a"], 1]]);
});

/** A store over fixed events that answers like EventStore.page, `from` included. */
function fakeStore(events: SessionEvent[], lastSeq?: number) {
  const asked: Array<{ before?: number; limit: number }> = [];
  const last = lastSeq ?? events.at(-1)?.seq ?? 0;
  return {
    asked,
    toolOutcomes: async () => new Map<string, boolean>(),
    page: async (_a: string, q: { before?: number; limit: number }) => {
      asked.push(q);
      const end = (q.before ?? last + 1) - 1;
      const from = Math.max(1, end - q.limit + 1);
      const window = events.filter((e) => e.seq >= from && e.seq <= end);
      return {
        events: window,
        from,
        hasMore: { before: (window[0]?.seq ?? from) > 1, after: false },
      };
    },
  };
}
const dropped = (s: number) =>
  se(s, { type: "tool_result", callId: `r${s}`, isError: false, text: "" });

test("a fact line is clipped to 120 characters like an input line", () => {
  const [e] = digest([
    se(1, {
      type: "message_in",
      messages: [
        env({ from: "@factory", kind: "system", about: `@${"d".repeat(300)}`, fact: "errored" }),
      ],
    }),
  ]);
  expect(e).toMatchObject({
    line: `fact from @factory: @${"d".repeat(119)}`,
  });
});

test("newest window of rows the store drops: the older text is still reached", async () => {
  // Rows 2..250 are of a kind the store never returns, so the newest window comes back empty.
  const events: SessionEvent[] = [se(1, { type: "assistant_text", text: "old" })];
  const page = await readDigestPage(fakeStore(events, 250), "a1", { limit: 5 });
  expect(page.entries.map((e) => e.seq)).toEqual([1]);
});

test("an event with more entries than limit is returned whole, and nothing is lost", async () => {
  const events = [
    se(1, { type: "assistant_text", text: "older" }),
    se(2, {
      type: "message_in",
      messages: [1, 2, 3, 4, 5].map((i) => env({ id: `m${i}`, body: `b${i}` })),
    }),
  ];
  const store = fakeStore(events);
  const first = await readDigestPage(store, "a1", { limit: 2 });
  expect(first.entries.map((e) => e.seq)).toEqual([2, 2, 2, 2, 2]);
  expect(first.next).toBe(2);
  const second = await readDigestPage(store, "a1", { limit: 2, before: first.next });
  expect(second.entries.map((e) => e.seq)).toEqual([1]);
});

test("the walk back is capped: a long run of dropped rows returns next at the cursor", async () => {
  const events: SessionEvent[] = [se(1, { type: "assistant_text", text: "ancient" })];
  for (let s = 2; s <= 200 * 60 + 1; s++) events.push(dropped(s));
  const store = fakeStore(events);
  const page = await readDigestPage(store, "a1", { limit: 5 });
  expect(store.asked.length).toBe(50);
  expect(page.entries).toEqual([]);
  expect(page.next).toBe(200 * 60 + 2 - 200 * 50);
  const rest = await readDigestPage(store, "a1", { limit: 5, before: page.next });
  expect(rest.entries.map((e) => e.seq)).toEqual([1]);
});
