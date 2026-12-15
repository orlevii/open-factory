import { mentionOf } from "@brownie/shared/mentions";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { testRef } from "../test/principals.ts";
import { ev } from "./testing/fake-driver.ts";
import { RuntimeHarness } from "./testing/runtime-harness.ts";
import { RecordingSlots } from "./testing/slots.ts";

const h = new RuntimeHarness();
beforeAll(() => h.setup());
afterAll(() => h.close());
beforeEach(async () => {
  await h.makeRuntime();
  h.forwarded.length = 0;
});
afterEach(() => vi.useRealTimers());

async function idle() {
  await h.send("hi");
  h.driver.last.emit(...ev.fullTurn("sess-1"));
  await h.rt.settled();
  h.forwarded.length = 0;
}
const facts = () => h.forwarded.map((f) => f.fact ?? "text");

test("a report's text is not forwarded; its denial is", async () => {
  await idle();
  h.driver.last.emit(
    ev.turn(),
    ev.text("visible"),
    {
      type: "permission_denied",
      toolName: "Bash",
      callId: "t9",
      reasonType: "classifier",
      reason: "risky",
    },
    ev.usage(),
    ev.end(),
  );
  await h.rt.settled();
  expect(facts()).toEqual(["denied"]);
});

test("errors and denials are Brownie facts about the report", async () => {
  await idle();
  h.driver.last.emit(
    ev.turn(),
    { type: "error", source: "api", message: "overloaded" },
    {
      type: "permission_denied",
      toolName: "Bash",
      callId: "t9",
      reasonType: "classifier",
      reason: "risky",
    },
    ev.usage(),
    ev.end({ isError: true }),
  );
  await h.rt.settled();
  expect(facts()).toEqual(["turn_failed", "denied"]);
  const me = mentionOf(testRef(h.rt.agent.id));
  expect(h.forwarded[1]?.body).toBe(
    `Bash was denied for ${me}. The reason, reported by ${me}:\n> risky`,
  );
});

test("a fact from an appended event carries that event's seq; one with no source event carries none", async () => {
  await idle();
  h.driver.last.emit(
    ev.turn(),
    { type: "error", source: "api", message: "overloaded" },
    {
      type: "permission_denied",
      toolName: "Bash",
      callId: "t9",
      reasonType: "classifier",
      reason: "risky",
    },
    ev.usage(),
    ev.end({ isError: true }),
  );
  await h.rt.settled();
  const seqOf = async (type: string) =>
    (
      await h.t
        .sql`select seq from session_events where agent_id = ${h.rt.agent.id} and type = ${type}`
    ).map((r) => r.seq);
  expect(h.forwarded.map((f) => [f.fact, f.subjectSeq])).toEqual([
    ["turn_failed", (await seqOf("error"))[0]],
    ["denied", (await seqOf("permission_denied"))[0]],
  ]);
  h.forwarded.length = 0;
  h.driver.last.exit(1);
  await h.rt.settled();
  for (const f of h.forwarded) expect(f.subjectSeq).toBeUndefined();
});

test("an error that echoes an API key is stored and forwarded without it", async () => {
  await idle();
  const KEY = "sk-proj-AbC123dEf456GhI789jKl";
  h.driver.last.emit(
    ev.turn(),
    { type: "error", source: "api", message: `Incorrect API key ${KEY}`, detail: `key ${KEY}` },
    ev.usage(),
    ev.end({ isError: true }),
  );
  await h.rt.settled();
  expect(JSON.stringify(h.forwarded)).not.toContain("AbC123");
  const rows = await h.t.sql`select payload from session_events where type = 'error'`;
  expect(JSON.stringify(rows)).not.toContain("AbC123");
  expect(JSON.stringify(rows)).toContain("[redacted]");
});

test("a recoverable crash is crashed, never errored; errored is forwarded once per episode, not per failed attempt", async () => {
  await idle();
  h.driver.last.emit(ev.turn());
  h.driver.last.exit(137);
  await h.rt.settled();
  expect(facts()).toEqual(["crashed"]);
  h.driver.last.emit(ev.session(), ev.turn());
  h.driver.last.exit(1);
  await h.rt.settled();
  expect(facts()).toEqual(["crashed", "errored"]);
  const me = mentionOf(testRef(h.rt.agent.id));
  expect(h.forwarded[1]?.body).toBe(
    `${me} is errored and needs a human. Reported by ${me}:\n> Exited unexpectedly (code 1)`,
  );
  // A human message makes one more attempt (S5); its failure is the same episode: nothing new.
  await h.send("are you there");
  h.driver.last.emit(ev.session(), ev.turn());
  h.driver.last.exit(1);
  await h.rt.settled();
  expect(facts()).toEqual(["crashed", "errored"]);
});

test("R4: no errored fact for a crash the automatic attempt recovers; the next episode's errored once, then recovered", async () => {
  await idle();
  h.driver.last.emit(ev.turn());
  h.driver.last.exit(137);
  await h.rt.settled();
  h.driver.last.emit(ev.session(), ev.turn(), ev.end()); // the automatic attempt succeeds
  await h.rt.settled();
  // A new crash whose automatic attempt fails: errored, an episode starts.
  h.driver.last.emit(ev.turn());
  h.driver.last.exit(137);
  await h.rt.settled();
  h.driver.last.emit(ev.session(), ev.turn());
  h.driver.last.exit(1);
  await h.rt.settled();
  // A human retry fails inside the same episode; the next one succeeds and ends it.
  await h.send("retry");
  h.driver.last.emit(ev.session(), ev.turn());
  h.driver.last.exit(1);
  await h.rt.settled();
  await h.send("retry again");
  h.driver.last.emit(ev.session(), ev.turn(), ev.end());
  await h.rt.settled();
  expect(facts()).toEqual(["crashed", "recovered", "crashed", "errored", "recovered"]);
});

test("a successful attempt forwards recovered; Start a new session forwards recovered", async () => {
  await idle();
  h.driver.last.emit(ev.turn());
  h.driver.last.exit(137);
  await h.rt.settled();
  h.driver.last.emit(ev.session(), ev.turn(), ev.end());
  await h.rt.settled();
  expect(facts()).toEqual(["crashed", "recovered"]);

  await h.makeRuntime({
    status: "errored",
    sessionId: "sess-gone",
    errorKind: "resume_unrecoverable",
  });
  h.forwarded.length = 0;
  await h.rt.startOver({ by: "<@or>", byId: "u1" });
  await h.rt.settled();
  expect(facts()).toEqual(["recovered"]);
});

test("a start failure is errored, once per episode", async () => {
  h.startError = new Error("no credential");
  await h.send("hi").catch(() => {});
  await h.rt.settled();
  expect(facts()).toEqual(["errored"]);
  expect(h.forwarded[0]?.body).toContain(`Reported by ${mentionOf(testRef(h.rt.agent.id))}`);
  await h.send("again").catch(() => {}); // a human retry inside the episode
  await h.rt.settled();
  expect(facts()).toEqual(["errored"]);
});

test("a failed forwarding insert stops the report like a failed event write (spec §16)", async () => {
  await idle();
  const p = h.driver.last;
  h.forwardError = new Error("db down");
  p.emit(ev.turn(), {
    type: "permission_denied",
    toolName: "Bash",
    callId: "t9",
    reasonType: "classifier",
    reason: "risky",
  });
  await h.rt.settled();
  expect(p.stopped).toBe(true);
  expect(h.rt.live()).toMatchObject({ status: "errored", errorKind: "internal" });
});

test("lost background work is forwarded with its descriptions quoted", async () => {
  await idle();
  h.driver.last.emit(ev.background([{ taskId: "t1", description: "pnpm test" }]));
  await h.rt.settled();
  h.driver.last.exit(1);
  await h.rt.settled();
  expect(facts()).toContain("work_lost");
  expect(h.forwarded.find((f) => f.fact === "work_lost")?.body).toContain("> pnpm test");
});

test("a recoverable crash whose attempt can't begin (closing) is errored, not crashed", async () => {
  let closing = false;
  await h.makeRuntime({ slots: Object.assign(new RecordingSlots(), { closing: () => closing }) });
  await idle();
  closing = true;
  h.driver.last.emit(ev.turn());
  h.driver.last.exit(137);
  await h.rt.settled();
  expect(facts()).toEqual(["errored"]);
  expect(h.rt.live()).toMatchObject({ status: "errored", errorKind: "crash" });
});

test("a crash recovery whose wake is dropped ends its attempt errored, reported once", async () => {
  let wake: "granted" | "dropped" = "granted";
  await h.makeRuntime({ slots: Object.assign(new RecordingSlots(), { requestWake: () => wake }) });
  await idle();
  wake = "dropped";
  h.driver.last.emit(ev.turn());
  h.driver.last.exit(137);
  await h.rt.settled();
  expect(facts()).toEqual(["crashed", "errored"]);
  expect(h.rt.live().status).toBe("errored");
});

test("a failed errored insert reports nothing, so a later errored path in the episode retries it", async () => {
  await idle();
  h.driver.last.emit(ev.turn());
  h.driver.last.exit(137);
  await h.rt.settled();
  h.forwardError = new Error("db down");
  h.driver.last.emit(ev.session(), ev.turn());
  h.driver.last.exit(1); // the automatic attempt fails; its errored insert fails too
  await h.rt.settled();
  expect(facts()).toEqual(["crashed"]);
  h.forwardError = undefined;
  await h.send("are you there");
  h.driver.last.emit(ev.session(), ev.turn());
  h.driver.last.exit(1); // a human retry fails: the episode is reported now, once
  await h.rt.settled();
  expect(facts()).toEqual(["crashed", "errored"]);
});

test("Start a new session still makes its attempt when forwarding recovered fails", async () => {
  await h.makeRuntime({
    status: "errored",
    sessionId: "sess-gone",
    errorKind: "resume_unrecoverable",
    seed: async (id) => {
      await h.store.createMessage({
        from: { userId: "u1" },
        toAgentId: id,
        recipientIds: [id],
        body: "pending",
        urgent: false,
      });
    },
  });
  const starts = h.driver.starts.length;
  h.forwardError = new Error("db down");
  await h.rt.startOver({ by: "<@or>", byId: "u1" });
  await h.rt.settled();
  expect(h.driver.starts.length).toBe(starts + 1);
  expect(h.driver.last.sent.flat().map((m) => m.body)).toContain("pending");
});
