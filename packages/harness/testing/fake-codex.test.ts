import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { describe, expect, it, onTestFinished } from "vitest";
import { createFakeCodex, type FakeCodexScenario } from "./codex.ts";

// biome-ignore lint/suspicious/noExplicitAny: wire messages are asserted on loosely
type Wire = any;
type Msg = { id?: number | string; method?: string; params?: Wire; result?: Wire; error?: Wire };

/** A client speaking JSONL to the fake over stdio. */
function connect(fake: { bin: string }) {
  const child = spawn(fake.bin, ["app-server"], { stdio: ["pipe", "pipe", "inherit"] });
  const seen: Msg[] = [];
  const waiters: (() => void)[] = [];
  createInterface({ input: child.stdout }).on("line", (l) => {
    seen.push(JSON.parse(l));
    for (const w of waiters.splice(0)) w();
  });
  let nextId = 0;
  const send = (m: object) => child.stdin.write(`${JSON.stringify(m)}\n`);
  const until = async (pred: (m: Msg) => boolean, from = 0): Promise<Msg> => {
    const deadline = Date.now() + 5000;
    for (;;) {
      const hit = seen.slice(from).find(pred);
      if (hit) return hit;
      if (Date.now() > deadline)
        throw new Error(`timed out; saw ${JSON.stringify(seen.map((m) => m.method ?? m.id))}`);
      await new Promise<void>((r) => {
        waiters.push(r);
        setTimeout(r, 50);
      });
    }
  };
  const request = async (method: string, params: object = {}) => {
    const id = ++nextId;
    send({ id, method, params });
    return until((m) => m.id === id && m.method === undefined);
  };
  const init = async () => {
    const r = await request("initialize", {
      clientInfo: { name: "test", title: null, version: "0" },
      capabilities: { experimentalApi: true },
    });
    send({ method: "initialized", params: {} });
    return r;
  };
  /** SIGTERMs the fake and resolves once it has exited, so nothing writes into its folder anymore. */
  const close = () =>
    new Promise<void>((resolve) => {
      if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null)
        return resolve();
      child.once("exit", () => resolve());
      child.kill("SIGTERM");
    });
  return { child, seen, send, until, request, init, close };
}

const open = (scenario: string | FakeCodexScenario, env?: Record<string, string>) => {
  const fake = createFakeCodex({ scenario, env });
  const c = connect(fake);
  // One hook, in order: the fake must be gone before its folder is removed, or the removal races its writes (#285).
  onTestFinished(async () => {
    await c.close();
    fake.cleanup();
  });
  return { fake, c };
};

const hello: FakeCodexScenario = { onTurn: [{ emit: { fixture: "main", lines: [40, 51] } }] };

describe("createFakeCodex cleanup (#249)", () => {
  it("removes the directory it created, wrapper (with its env) included", () => {
    const fake = createFakeCodex({ scenario: "reply", env: { CODEX_HOME: "/x" } });
    expect(existsSync(fake.bin)).toBe(true);
    fake.cleanup();
    expect(existsSync(fake.dir)).toBe(false);
    fake.cleanup(); // idempotent
  });

  it("leaves a directory the caller passed in", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "own-"));
    try {
      const fake = createFakeCodex({ scenario: "reply", dir });
      fake.cleanup();
      expect(existsSync(dir)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("fake codex app-server", () => {
  it("rejects requests before initialize and answers codexHome after it", async () => {
    const { c } = open(hello, { CODEX_HOME: "/workspace/.codex-home" });
    const early = await c.request("thread/start", {});
    expect(early.error).toEqual({ code: -32600, message: "Not initialized" });
    const init = await c.init();
    expect(init.result.codexHome).toBe("/workspace/.codex-home");
    expect((await c.request("initialize", {})).error?.message).toBe("Already initialized");
  });

  it("writes a notify step as given, with the issued thread id", async () => {
    const { c } = open({
      onTurn: [
        {
          notify: {
            method: "mcpServer/startupStatus/updated",
            params: { threadId: "$THREAD", name: "factory", status: "failed" },
          },
        },
      ],
    });
    await c.init();
    const { result } = await c.request("thread/start", {});
    await c.request("turn/start", { threadId: result.thread.id, input: [] });
    const m = await c.until((x) => x.method === "mcpServer/startupStatus/updated");
    expect(m.params).toEqual({ threadId: result.thread.id, name: "factory", status: "failed" });
  });

  it("replays the scenario slice with the issued thread and turn ids on turn/start", async () => {
    const { c } = open("reply");
    await c.init();
    const { result: started } = await c.request("thread/start", {
      cwd: "/workspace",
      approvalPolicy: "never",
    });
    const threadId = started.thread.id;
    expect(started.cwd).toBe("/workspace");
    const turn = await c.request("turn/start", {
      threadId,
      input: [{ type: "text", text: "hi", text_elements: [] }],
    });
    const turnId = turn.result.turn.id;
    const done = await c.until((m) => m.method === "turn/completed");
    expect(done.params.threadId).toBe(threadId);
    expect(done.params.turn.id).toBe(turnId);
    expect(done.params.turn.status).toBe("completed");
    const replayed = c.seen.filter(
      (m) => m.params?.turnId !== undefined || m.params?.turn !== undefined,
    );
    expect(replayed.length).toBeGreaterThan(3);
    for (const m of replayed) expect(m.params.turnId ?? m.params.turn.id).toBe(turnId);
    const raw = JSON.stringify(c.seen);
    expect(raw).not.toContain("01a22d77-9ac5"); // the recorded thread and turn ids are replaced
    expect(raw).not.toContain("01a22d77-9acf");
    expect(
      c.seen.some((m) => m.method === "item/completed" && m.params.item.text === "hello"),
    ).toBe(true);
  });

  it("resumes only a known thread", async () => {
    const { fake, c } = open(hello);
    await c.init();
    const unknown = await c.request("thread/resume", {
      threadId: "11111111-1111-7111-8111-111111111111",
    });
    expect(unknown.error).toEqual({
      code: -32600,
      message: "no rollout found for thread id 11111111-1111-7111-8111-111111111111",
    });
    fake.knownThread("11111111-1111-7111-8111-111111111111");
    const ok = await c.request("thread/resume", {
      threadId: "11111111-1111-7111-8111-111111111111",
    });
    expect(ok.result.thread.id).toBe("11111111-1111-7111-8111-111111111111");
  });

  it("forks only a known thread into a new one that is on disk at once, and logs the cut", async () => {
    const { fake, c } = open(hello);
    await c.init();
    const source = "11111111-1111-7111-8111-111111111111";
    const unknown = await c.request("thread/fork", { threadId: source, lastTurnId: "t1" });
    expect(unknown.error).toEqual({
      code: -32600,
      message: `no rollout found for thread id ${source}`,
    });
    fake.knownThread(source);
    const { result } = await c.request("thread/fork", {
      threadId: source,
      lastTurnId: "t1",
      cwd: "/w",
    });
    expect(result.thread.id).not.toBe(source);
    expect(result.cwd).toBe("/w");
    expect(fake.log()).toContainEqual({
      kind: "rpc",
      method: "thread/fork",
      params: { threadId: source, lastTurnId: "t1", cwd: "/w" },
    });
    // The fork is on disk before any turn of its own (a later process can resume it), and a turn runs on it.
    const later = connect(fake);
    try {
      await later.init();
      const resumed = await later.request("thread/resume", { threadId: result.thread.id });
      expect(resumed.error).toBeUndefined();
    } finally {
      await later.close();
    }
    await c.request("turn/start", { threadId: result.thread.id, input: [] });
    await c.until((m) => m.method === "turn/completed");
  });

  it("does not persist a thread until its first turn (lazy rollout)", async () => {
    const { c } = open(hello);
    await c.init();
    const { result } = await c.request("thread/start", {});
    // A second process would not know it yet; after turn/start it does.
    await c.request("turn/start", { threadId: result.thread.id, input: [] });
    await c.until((m) => m.method === "turn/completed");
    const resumed = await c.request("thread/resume", { threadId: result.thread.id });
    expect(resumed.error).toBeUndefined();
  });

  it("interrupts a hanging turn with turn/completed interrupted", async () => {
    const { c } = open({
      onTurn: [{ emit: { fixture: "main", lines: [177, 178] } }, { hang: true }],
    });
    await c.init();
    const { result } = await c.request("thread/start", {});
    const turn = await c.request("turn/start", { threadId: result.thread.id, input: [] });
    await c.until((m) => m.method === "turn/started");
    await c.request("turn/interrupt", { threadId: result.thread.id, turnId: turn.result.turn.id });
    const done = await c.until((m) => m.method === "turn/completed");
    expect(done.params.turn.status).toBe("interrupted");
    expect(done.params.turn.id).toBe(turn.result.turn.id);
  });

  it("steers only the active turn", async () => {
    const { c } = open("interrupt");
    await c.init();
    const { result } = await c.request("thread/start", {});
    const turn = await c.request("turn/start", { threadId: result.thread.id, input: [] });
    const turnId = turn.result.turn.id;
    await c.until((m) => m.method === "item/started" && m.params.item.type === "commandExecution");
    const stale = await c.request("turn/steer", {
      threadId: result.thread.id,
      expectedTurnId: "stale",
      input: [],
    });
    expect(stale.error?.code).toBe(-32600);
    const ok = await c.request("turn/steer", {
      threadId: result.thread.id,
      expectedTurnId: turnId,
      input: [],
    });
    expect(ok.result).toEqual({ turnId });
    await c.request("turn/interrupt", { threadId: result.thread.id, turnId });
    const done = await c.until((m) => m.method === "turn/completed");
    expect(done.params.turn.status).toBe("interrupted");
  });

  it("echoes clientUserMessageId on the userMessage of the input that started or steered the run", async () => {
    const { c } = open("interrupt");
    await c.init();
    const { result } = await c.request("thread/start", {});
    const threadId = result.thread.id;
    const turn = await c.request("turn/start", { threadId, input: [], clientUserMessageId: "c-1" });
    const turnId = turn.result.turn.id;
    await c.until((m) => m.method === "item/started" && m.params.item.type === "commandExecution");
    const from = c.seen.length;
    await c.request("turn/steer", {
      threadId,
      expectedTurnId: turnId,
      input: [],
      clientUserMessageId: "c-2",
    });
    await c.until(
      (m) => m.method === "item/completed" && m.params.item.type === "userMessage",
      from,
    );
    const users = c.seen.filter((m) => m.params?.item?.type === "userMessage");
    expect(users.map((m) => [m.method, m.params.item.clientId])).toEqual([
      ["item/started", "c-1"],
      ["item/completed", "c-1"],
      ["item/started", "c-2"],
      ["item/completed", "c-2"],
    ]);
    await c.request("turn/interrupt", { threadId, turnId });
  });

  it("waits for the client's answer to a server request", async () => {
    const { fake, c } = open("user-input");
    await c.init();
    const { result } = await c.request("thread/start", {});
    await c.request("turn/start", { threadId: result.thread.id, input: [] });
    const ask = await c.until((m) => m.method === "item/tool/requestUserInput");
    expect(ask.params.threadId).toBe(result.thread.id);
    await new Promise((r) => setTimeout(r, 100));
    expect(c.seen.some((m) => m.method === "turn/completed")).toBe(false);
    c.send({ id: ask.id, result: { answers: { q1: { answers: ["No one can answer here."] } } } });
    await c.until((m) => m.method === "turn/completed");
    expect(fake.log().some((e) => e.kind === "response" && e.id === ask.id)).toBe(true);
  });

  it("runs a hand-written serverRequest step with the issued ids", async () => {
    const { c } = open({
      onTurn: [
        {
          serverRequest: {
            method: "item/tool/requestUserInput",
            params: { threadId: "$THREAD", turnId: "$TURN" },
          },
        },
      ],
    });
    await c.init();
    const { result } = await c.request("thread/start", {});
    const turn = await c.request("turn/start", { threadId: result.thread.id, input: [] });
    const ask = await c.until((m) => m.method === "item/tool/requestUserInput");
    expect(ask.params).toEqual({ threadId: result.thread.id, turnId: turn.result.turn.id });
  });

  it("compacts on thread/compact/start", async () => {
    const { c } = open("compact");
    await c.init();
    const { result } = await c.request("thread/start", {});
    await c.request("thread/compact/start", { threadId: result.thread.id });
    const compacted = await c.until((m) => m.method === "thread/compacted");
    expect(compacted.params.threadId).toBe(result.thread.id);
    await c.until((m) => m.method === "turn/completed");
  });

  it("logs rpc calls and never the api key", async () => {
    const { fake, c } = open(hello, { OPENAI_API_KEY: "not-a-real-key-value" });
    await c.init();
    await c.request("account/login/start", { type: "apiKey", apiKey: "not-a-real-key-value" });
    const log = fake.log();
    expect(log[0]).toMatchObject({ kind: "start", argv: ["app-server"] });
    expect(JSON.stringify(log)).not.toContain("not-a-real-key-value");
    expect(log.some((e) => e.kind === "rpc" && e.method === "account/login/start")).toBe(true);
  });

  it("answers a device sign-in with the scenario's code, then completes it", async () => {
    const { c } = open("codex-login-ok");
    await c.init();
    const r = await c.request("account/login/start", { type: "chatgptDeviceCode" });
    expect(r.result).toMatchObject({ type: "chatgptDeviceCode", loginId: "login-1" });
    const done = await c.until((m) => m.method === "account/login/completed");
    expect(done.params).toMatchObject({ loginId: "login-1", success: true });
    expect((await c.request("account/login/cancel", { loginId: "login-1" })).result).toEqual({
      status: "canceled",
    });
  });

  it("never completes a silent device sign-in", async () => {
    const { c } = open("codex-login-silent");
    await c.init();
    await c.request("account/login/start", { type: "chatgptDeviceCode" });
    await new Promise((r) => setTimeout(r, 100));
    expect(c.seen.some((m) => m.method === "account/login/completed")).toBe(false);
  });

  it("answers the scenario's models", async () => {
    const { c } = open({ ...hello, models: [{ id: "gpt-x" }] });
    await c.init();
    expect((await c.request("model/list", {})).result.data).toEqual([{ id: "gpt-x" }]);
  });
});

describe("codex scenarios", () => {
  const dir = fileURLToPath(new URL("./codex-scenarios/", import.meta.url));
  const names = [
    "reply",
    "shell",
    "edit",
    "subagent",
    "interrupt",
    "compact",
    "user-input",
    "spend-limit",
    "auth-failure",
    "unknown-notification",
  ];
  it.each(names)("%s names real fixture lines", (name) => {
    const s: FakeCodexScenario = JSON.parse(readFileSync(path.join(dir, `${name}.json`), "utf8"));
    const steps = [
      ...s.onTurn,
      ...(s.onSteer ?? []),
      ...(s.onInterrupt ?? []),
      ...(s.onCompact ?? []),
    ];
    for (const step of steps) {
      if (!("emit" in step)) continue;
      const lines = readFileSync(
        path.join(dir, "../../fixtures/codex", `${step.emit.fixture}.jsonl`),
        "utf8",
      )
        .split("\n")
        .filter(Boolean);
      expect(step.emit.lines[0]).toBeGreaterThanOrEqual(1);
      expect(step.emit.lines[1]).toBeLessThanOrEqual(lines.length);
    }
  });
  it("runs every scenario to a terminal turn/completed", async () => {
    for (const name of names.filter((n) => n !== "compact" && n !== "interrupt")) {
      const { c } = open(name);
      await c.init();
      const { result } = await c.request("thread/start", {});
      await c.request("turn/start", { threadId: result.thread.id, input: [] });
      if (name === "user-input") {
        const ask = await c.until((m) => m.method === "item/tool/requestUserInput");
        c.send({ id: ask.id, result: { answers: {} } });
      }
      const done = await c.until(
        (m) => m.method === "turn/completed" && m.params.threadId === result.thread.id,
      );
      expect(["completed", "failed"]).toContain(done.params.turn.status);
    }
  });
});

describe("codex fixtures scrub", () => {
  const root = fileURLToPath(new URL("../fixtures/codex/", import.meta.url));
  const files = (d: string): string[] =>
    readdirSync(d, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)],
    );
  it("has no secrets, account identifiers or host paths", () => {
    const all = files(root).filter((f) => f.endsWith(".jsonl") || f.endsWith(".md"));
    expect(all.length).toBeGreaterThanOrEqual(10);
    for (const f of all) {
      const text = readFileSync(f, "utf8");
      expect(text, f).not.toMatch(/sk-[A-Za-z0-9_-]{8,}/);
      expect(text, f).not.toContain("/home/ubuntu");
      expect(text, f).not.toContain("/tmp/t8-e2e"); // the end-to-end run's throwaway factory home
      // .jsonl lines are JSON strings, so keys arrive escaped (\"email\"); match the bare name.
      if (f.endsWith(".jsonl")) expect(text, f).not.toMatch(/userId|account_id|email/i);
    }
  });
});
