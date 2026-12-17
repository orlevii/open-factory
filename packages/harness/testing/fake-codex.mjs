#!/usr/bin/env node
// Test double for `codex app-server` (JSONL over stdio, Codex 0.172.0). Replays slices of
// packages/harness/fixtures/codex/*.jsonl. Config comes from env (set by the wrapper script that
// createFakeCodex writes): FAKE_CODEX_SCENARIO (path), FAKE_CODEX_DIR (log + state). It needs no network and no key.
// A slice is `{ fixture, lines: [from, to] }` (1-based, inclusive). Only `dir: "<<"` records replay; responses are skipped
// (the fake answers requests itself), and `threadId` / `turnId` / `rootTurnId` are rewritten to the ids the fake issued.
// A record with both `id` and `method` is a server request: the fake gives it a fresh id and waits for the client's answer.
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

process.title = "codex";

const VERSION = "0.172.0";
const argv = process.argv.slice(2);
if (argv[0] === "--version") {
  process.stdout.write(`codex-cli ${VERSION}\n`);
  process.exit(0);
}

const FIXTURES = new URL("../fixtures/codex/", import.meta.url);
const scenario = JSON.parse(readFileSync(process.env.FAKE_CODEX_SCENARIO, "utf8"));
const dir = process.env.FAKE_CODEX_DIR;
const threadsDir = `${dir}/threads`;
// Never recreate a folder the test already removed (cleanup(), #249): createFakeCodex made it, threads included.
if (existsSync(dir)) mkdirSync(threadsDir, { recursive: true });
const codexHome = process.env.CODEX_HOME ?? `${dir}/codex-home`;

const log = (entry) => {
  try {
    appendFileSync(`${dir}/log.jsonl`, `${JSON.stringify(entry)}\n`);
  } catch (err) {
    // The test already removed this fake's folder (cleanup(), #249) before a stop's exit line: nothing reads it.
    if (err?.code !== "ENOENT") throw err;
  }
};
const SECRET_ENV = /KEY|TOKEN|SECRET|PASSWORD/i;
const logEnv = Object.fromEntries(
  Object.entries(process.env).map(([k, v]) => [
    k,
    SECRET_ENV.test(k) ? `<redacted:${v.length}>` : v,
  ]),
);
const exit = (code) => {
  log({ kind: "exit", code });
  process.exit(code);
};
process.on("SIGTERM", () => exit(143));
log({ kind: "start", argv, env: logEnv });

const fixtureCache = new Map();
const fixtureLines = (name) => {
  if (!fixtureCache.has(name)) {
    fixtureCache.set(
      name,
      readFileSync(new URL(`${name}.jsonl`, FIXTURES), "utf8")
        .split("\n")
        .filter((l) => l.trim())
        .map((l) => JSON.parse(l)),
    );
  }
  return fixtureCache.get(name);
};
const out = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);
const respond = (id, result) => out({ id, result });
const fail = (id, code, message) => out({ id, error: { code, message } });
const notify = (method, params) => out({ method, params });
// A line of a fixture's JSON payload, by 1-based line number.
const fixtureMessage = (name, n) => JSON.parse(fixtureLines(name)[n - 1].line);

// Templates from the spike for what the fake answers itself: `thread/start` (main.jsonl:14, also the answer to
// `thread/fork`) and `thread/resume` (resume.jsonl:10).
const TEMPLATE_THREAD_ID = fixtureMessage("main", 14).result.thread.id;
const startResult = (id, params) => {
  const r = JSON.parse(
    JSON.stringify(fixtureMessage("main", 14).result).replaceAll(TEMPLATE_THREAD_ID, id),
  );
  if (params.cwd) {
    r.cwd = params.cwd;
    r.runtimeWorkspaceRoots = [params.cwd];
    r.thread.cwd = params.cwd;
    r.thread.environments = [
      { environmentId: "local", cwd: params.cwd, runtimeWorkspaceRoots: [params.cwd] },
    ];
  }
  if (params.model) {
    r.model = params.model;
    r.thread.model = params.model;
  }
  return r;
};
const resumeResult = (id) => {
  const template = fixtureMessage("resume", 10).result;
  return JSON.parse(JSON.stringify(template).replaceAll(template.thread.id, id));
};

// ---- state -----------------------------------------------------------------
let initialized = false;
let nextServerId = 0;
const threads = new Set(); // thread ids this process knows
let active; // { threadId, turnId, run } while a turn runs
const serverReplies = new Map(); // server request id -> resolver
// #425: the scenario's `brownie` MCP server, by thread: a promise that resolves once it is ready.
const mcpReady = new Map();
const startMcp = (threadId) => {
  if (!scenario.brownieMcp || mcpReady.has(threadId)) return;
  const status = (s) =>
    notify("mcpServer/startupStatus/updated", {
      threadId,
      name: "brownie",
      environmentId: null,
      status: s,
      error: null,
      failureReason: null,
    });
  status("starting");
  mcpReady.set(
    threadId,
    new Promise((resolve) =>
      setTimeout(() => {
        log({ kind: "mcp_connected" });
        status("ready");
        resolve();
      }, scenario.brownieMcp.connectAfterMs),
    ),
  );
};

const persisted = (id) => existsSync(`${threadsDir}/${id}`);
// A thread is only on disk once its first turn was accepted (a rollout is written lazily).
const persist = (id) => {
  try {
    writeFileSync(`${threadsDir}/${id}`, "");
  } catch (err) {
    if (err?.code !== "ENOENT") throw err; // the folder is gone: the test is over
  }
};

function newRun() {
  const run = { aborted: false, wake: undefined };
  run.abort = () => {
    run.aborted = true;
    run.wake?.();
  };
  return run;
}
// Resolves with `true` when the run is aborted first.
const abortable = (run, promise) =>
  Promise.race([
    promise.then(() => false),
    new Promise((r) => {
      const prev = run.wake;
      run.wake = () => {
        prev?.();
        r(true);
      };
      if (run.aborted) r(true);
    }),
  ]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const turnObject = (id, status) => ({
  id,
  rootTurnId: id,
  items: [],
  itemsView: "notLoaded",
  status,
  error: null,
  startedAt: null,
  completedAt: null,
  durationMs: null,
});

async function emit(slice, run, ctx) {
  const records = fixtureLines(slice.fixture)
    .slice(slice.lines[0] - 1, slice.lines[1])
    .filter((r) => r.dir === "<<")
    .map((r) => ({ raw: r.line, msg: JSON.parse(r.line) }))
    .filter((r) => !("id" in r.msg && !("method" in r.msg))); // drop responses
  const first = records.find((r) => /"threadId":"/.test(r.raw));
  const oldThread = first?.raw.match(/"threadId":"([^"]+)"/)?.[1];
  const started = records.find((r) => r.msg.method === "turn/started");
  const oldTurn =
    started?.msg.params.turn.id ??
    records.map((r) => r.raw.match(/"turnId":"([^"]+)"/)?.[1]).find(Boolean);
  for (const { raw } of records) {
    if (run.aborted) return;
    let line = raw;
    if (oldThread) line = line.replaceAll(oldThread, ctx.threadId);
    if (oldTurn) line = line.replaceAll(oldTurn, ctx.turnId);
    const msg = JSON.parse(line);
    echoClientId(msg, ctx);
    if ("id" in msg) {
      if (await sendServerRequest(msg.method, msg.params, run)) return;
    } else out(msg);
    if (msg.method === "turn/completed" && msg.params.threadId === ctx.threadId)
      endTurn(ctx.turnId);
  }
}

// The input's `userMessage` names the client's `clientUserMessageId`. Codex echoing it is assumed, not verified: the first one a run replays
// (both its started and completed) gets the id of the request that started or steered the run.
function echoClientId(msg, ctx) {
  const item = msg.params?.item;
  if (!ctx.clientId || item?.type !== "userMessage" || item.clientId !== null) return;
  if (!/^item\/(started|completed)$/.test(msg.method)) return;
  ctx.userItem ??= item.id;
  if (item.id === ctx.userItem) item.clientId = ctx.clientId;
}

// Returns true when the run was aborted while waiting for the client's answer.
async function sendServerRequest(method, params, run) {
  const id = `fake-req-${++nextServerId}`;
  const answered = new Promise((r) => serverReplies.set(id, r));
  out({ id, method, params });
  const aborted = await abortable(run, answered);
  serverReplies.delete(id);
  return aborted;
}

function endTurn(turnId) {
  if (active?.turnId === turnId) active = undefined;
}

async function runSteps(steps, run, ctx) {
  for (const step of steps ?? []) {
    if (run.aborted) return;
    if (step.emit) await emit(step.emit, run, ctx);
    else if (step.sleep) await abortable(run, sleep(step.sleep));
    else if (step.serverRequest)
      await sendServerRequest(
        step.serverRequest.method,
        rewrite(step.serverRequest.params, ctx),
        run,
      );
    else if (step.notify)
      out({ method: step.notify.method, params: rewrite(step.notify.params, ctx) });
    else if (step.hang) await abortable(run, new Promise(() => {}));
  }
}
// Fills the issued ids into a hand-written step's params (`threadId` / `turnId` placeholders).
const rewrite = (params, ctx) =>
  JSON.parse(
    JSON.stringify(params ?? {})
      .replaceAll("$THREAD", ctx.threadId)
      .replaceAll("$TURN", ctx.turnId),
  );

function startTurn(threadId, steps, clientId) {
  const turnId = randomUUID();
  const run = newRun();
  active = { threadId, turnId, run };
  setImmediate(() => void runSteps(steps, run, { threadId, turnId, clientId }));
  return turnId;
}

// What a real agent does with the end-of-loop reminder: it ends the turn with no text and no tool calls.
const REMINDER_PREFIX = "Before you go idle:";
function startReminderTurn(threadId, params) {
  const turnId = randomUUID();
  const run = newRun();
  active = { threadId, turnId, run };
  const text = params.input?.map((i) => i.text ?? "").join("") ?? "";
  const userItem = {
    type: "userMessage",
    id: randomUUID(),
    clientId: params.clientUserMessageId ?? null,
    content: [{ type: "text", text, text_elements: [] }],
    startedAtMs: null,
    completedAtMs: null,
  };
  setImmediate(() => {
    if (run.aborted) return;
    notify("thread/status/changed", { threadId, status: { type: "active", activeFlags: [] } });
    notify("turn/started", { threadId, turn: turnObject(turnId, "inProgress") });
    notify("item/started", { item: userItem, threadId, turnId });
    notify("item/completed", { item: userItem, threadId, turnId });
    notify("thread/status/changed", { threadId, status: { type: "idle" } });
    notify("turn/completed", { threadId, turn: turnObject(turnId, "completed") });
    endTurn(turnId);
  });
  return turnId;
}

// ---- requests ----------------------------------------------------------------
function handle(msg) {
  const { id, method, params = {} } = msg;
  log({
    kind: "rpc",
    method,
    params: method === "account/login/start" ? { ...params, apiKey: "<redacted>" } : params,
  });
  if (method === "initialize") {
    if (initialized) return fail(id, -32600, "Already initialized");
    initialized = true;
    return respond(id, {
      userAgent: `fake-codex/${VERSION}`,
      codexHome,
      platformFamily: "unix",
      platformOs: "linux",
    });
  }
  if (!initialized) return fail(id, -32600, "Not initialized");
  switch (method) {
    case "account/login/start":
      if (params.type === "chatgptDeviceCode" && scenario.login) {
        respond(id, scenario.login.start);
        if (scenario.login.completed)
          setTimeout(
            () =>
              notify("account/login/completed", {
                loginId: scenario.login.start.loginId,
                onboardingEntrypoint: null,
                ...scenario.login.completed,
              }),
            scenario.login.completedAfterMs ?? 20,
          );
        return;
      }
      respond(id, { type: "apiKey" });
      notify("account/login/completed", {
        loginId: null,
        success: true,
        error: null,
        onboardingEntrypoint: null,
      });
      notify("account/updated", { authMode: "apikey", planType: null, reason: null });
      return;
    case "account/login/cancel":
      return respond(id, { status: "canceled" });
    case "account/rateLimits/read":
      return fail(id, -32600, "chatgpt authentication required to read rate limits");
    case "model/list":
      return respond(id, { data: scenario.models ?? [], nextCursor: null });
    case "thread/start": {
      const threadId = randomUUID();
      threads.add(threadId);
      respond(id, startResult(threadId, params));
      notify("thread/started", { thread: startResult(threadId, params).thread });
      startMcp(threadId);
      return;
    }
    case "thread/resume": {
      const threadId = params.threadId;
      if (!threads.has(threadId) && !persisted(threadId)) {
        return fail(id, -32600, `no rollout found for thread id ${threadId}`);
      }
      threads.add(threadId);
      startMcp(threadId);
      notify("thread/status/changed", { threadId, status: { type: "idle" } });
      return respond(id, resumeResult(threadId));
    }
    case "thread/fork": {
      // Spec §7.5: a new thread holding the source's turns up to `lastTurnId`; unlike a new thread it is written to
      // disk at once (the fork copies the source's rollout), so it is resumable before a turn of its own.
      if (!threads.has(params.threadId) && !persisted(params.threadId)) {
        return fail(id, -32600, `no rollout found for thread id ${params.threadId}`);
      }
      const threadId = randomUUID();
      threads.add(threadId);
      persist(threadId);
      respond(id, startResult(threadId, params));
      notify("thread/started", { thread: startResult(threadId, params).thread });
      startMcp(threadId);
      return;
    }
    case "turn/start": {
      if (!threads.has(params.threadId))
        return fail(id, -32600, `thread not found: ${params.threadId}`);
      persist(params.threadId);
      if (active) return respond(id, { turn: turnObject(active.turnId, "inProgress") }); // adds input to the active turn
      const isReminder = params.input?.some((i) => String(i.text ?? "").includes(REMINDER_PREFIX));
      const turnId = isReminder
        ? startReminderTurn(params.threadId, params)
        : startTurn(params.threadId, scenario.onTurn, params.clientUserMessageId);
      return respond(id, { turn: turnObject(turnId, "inProgress") });
    }
    case "turn/steer": {
      if (!active || active.threadId !== params.threadId)
        return fail(id, -32600, "no active turn to steer");
      if (params.expectedTurnId !== active.turnId) {
        return fail(
          id,
          -32600,
          `expected active turn id \`${params.expectedTurnId}\` but found \`${active.turnId}\``,
        );
      }
      respond(id, { turnId: active.turnId });
      const { run, threadId, turnId } = active;
      void runSteps(scenario.onSteer, run, {
        threadId,
        turnId,
        clientId: params.clientUserMessageId,
      });
      return;
    }
    case "turn/interrupt": {
      respond(id, {});
      if (!active || active.threadId !== params.threadId) return;
      const { run, threadId, turnId } = active;
      run.abort();
      const next = newRun();
      active = { threadId, turnId, run: next };
      setImmediate(async () => {
        if (scenario.onInterrupt) await runSteps(scenario.onInterrupt, next, { threadId, turnId });
        else {
          notify("thread/status/changed", { threadId, status: { type: "idle" } });
          notify("turn/completed", { threadId, turn: turnObject(turnId, "interrupted") });
        }
        endTurn(turnId);
      });
      return;
    }
    case "thread/compact/start": {
      if (!threads.has(params.threadId))
        return fail(id, -32600, `thread not found: ${params.threadId}`);
      respond(id, {});
      startTurn(params.threadId, scenario.onCompact);
      return;
    }
    case "mcpServerStatus/list": {
      // With a thread and a server name, Codex answers once that thread's connection is up (#425).
      const ready = params.serverName === "brownie" && mcpReady.get(params.threadId);
      if (!ready) return respond(id, { data: [], nextCursor: null });
      void ready.then(() =>
        respond(id, {
          data: [{ name: "brownie", runtimeStatus: "connected", tools: {} }],
          nextCursor: null,
        }),
      );
      return;
    }
    default:
      return fail(id, -32601, `Method not found: ${method}`);
  }
}

const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return out({ id: null, error: { code: -32700, message: "Parse error" } });
  }
  if (msg.method === undefined) {
    // The client's answer to a server request.
    log({ kind: "response", id: msg.id, result: msg.result, error: msg.error });
    serverReplies.get(msg.id)?.(msg);
    return;
  }
  if (msg.id === undefined) {
    log({ kind: "rpc", method: msg.method, params: msg.params });
    return;
  }
  handle(msg);
});
rl.on("close", () => exit(0));
