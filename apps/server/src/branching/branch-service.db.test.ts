import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import path from "node:path";
import { HARNESSES } from "@brownie/shared";
import { mentionOf } from "@brownie/shared/mentions";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ev, FakeDriver, type FakeProcess } from "../agents/testing/fake-driver.ts";
import type { AgentRecord } from "../principals/principal-store.ts";
import { agentRowOf, makeTestApp, runtimeOf } from "../test/helpers.ts";
import { agentConfigDir, agentWorkdir } from "../workspace/paths.ts";
import { compactThreshold } from "./branch-service.ts";
import {
  branchSession,
  claudeProjectDir,
  claudeSession,
  codexRollout,
  compactedSession,
  completeTurn,
  unfinishedSession,
  writeFile,
} from "./testing.ts";

// B2 §7.3: BranchService.start, against real Postgres and the scripted harness driver.
let t: Awaited<ReturnType<typeof makeTestApp>>;
let driver: FakeDriver;
let cookie: string;
let or: { id: string; name: string };
let cpo: AgentRecord;
let workdir: string;

const ANCHOR = "a-1";
const MISSING = "Couldn't find the parent's last completed turn in its session file.";

beforeEach(async () => {
  driver = new FakeDriver();
  t = await makeTestApp({ harnesses: { claude: { driver }, codex: { driver } } });
  const me = await t.signUpUser({ handle: "or", name: "Or" });
  cookie = me.cookie;
  or = { id: me.user.id, name: me.user.name };
  await t.seedAgent({ handle: "cpo" });
  cpo = (await agentRowOf(t.app, "cpo")) as AgentRecord;
  workdir = t.seededWorkdir("cpo");
});
afterEach(() => t.close());

const cfgOf = (dir = ".claude-config") => path.join(workdir, dir);
/** The parent ran one completed turn on session `sess-p`, whose JSONL is on disk. */
async function parentRan(
  o: { anchor?: string; contextTokens?: number; recorded?: string; unfinished?: true } = {},
) {
  await completeTurn(t, driver, {
    handle: "cpo",
    ref: t.seededRef("cpo"),
    cookie,
    sessionId: "sess-p",
    endEntryId: o.recorded ?? ANCHOR,
  });
  writeFile(
    path.join(claudeProjectDir(cfgOf(), workdir), "sess-p.jsonl"),
    o.unfinished ? unfinishedSession() : claudeSession(o.anchor ?? ANCHOR, o.contextTokens),
  );
}
const human = () => ({ kind: "human" as const, id: or.id });
const start = (o: Partial<Parameters<typeof t.app.branches.start>[0]> = {}) =>
  t.app.branches.start({
    parent: cpo,
    source: cpo,
    starter: human(),
    name: "pricing",
    brief: "Work out the pricing.\nThen tell me.",
    ...o,
  });
const procOf = async (handle: string): Promise<FakeProcess> => {
  await vi.waitFor(() => {
    if (!driver.startsOf(handle).length) throw new Error(`${handle} not started`);
  });
  return driver.startsOf(handle).at(-1) as FakeProcess;
};
const rows = (sql: typeof t.sql, toId: string) =>
  sql<{ kind: string; notice: string | null; body: string; subject_agent_id: string | null }[]>`
    select kind, notice, body, subject_agent_id from messages where to_id = ${toId} order by created_at`;
/** Every entry under `dir`, by relative path: a file's bytes, a folder, or a link and its target (never followed). */
function tree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of readdirSync(dir, { recursive: true }) as string[]) {
    const abs = path.join(dir, name);
    const st = lstatSync(abs);
    out[name] = st.isFile()
      ? readFileSync(abs, "base64")
      : st.isDirectory()
        ? "<dir>"
        : st.isSymbolicLink()
          ? `<link ${readlinkSync(abs)}>`
          : "<other>";
  }
  return out;
}

test("a human's Branch request makes a branch forked at the parent's last completed turn and delivers the brief as that human's message", async () => {
  await parentRan();
  const { branch, started } = await start();
  await started;
  expect(branch).toMatchObject({
    kind: "branch",
    reportsTo: cpo.id,
    handle: "cpo-pricing",
    branchName: "pricing",
    brief: "Work out the pricing.\nThen tell me.",
    displayName: "Test agent · pricing",
  });
  const p = await procOf("cpo-pricing");
  const fork = p.opts.fork as { snapshotId: string };
  expect(fork.snapshotId).toBe(branch.id); // named by the branch, so a restart finds it (Q90)
  // The snapshot is the cut copy (bookkeeping after the anchor dropped), in the branch's own config dir.
  const branchCfg = cfgOf(`.claude-config-${branch.ref}`);
  expect(
    readFileSync(
      path.join(claudeProjectDir(branchCfg, workdir), `${fork.snapshotId}.jsonl`),
      "utf8",
    ),
  ).toBe(`${claudeSession(ANCHOR).split("\n").slice(0, 2).join("\n")}\n`);
  expect(p.spec.env.CLAUDE_CONFIG_DIR).toBe(branchCfg);
  p.emit(ev.session("sess-b"));
  await vi.waitFor(async () =>
    expect((await agentRowOf(t.app, "cpo-pricing"))?.sessionId).toBe("sess-b"),
  );
  // The brief is the first input, from the human.
  await vi.waitFor(() => expect(p.sent.length).toBe(1));
  expect(p.sent[0]?.[0]).toMatchObject({
    kind: "message",
    fromKind: "human",
    parts: [expect.objectContaining({ body: "Work out the pricing.\nThen tell me." })],
  });
  expect(p.controls).toEqual([]); // a small context: no compaction
});

test("the branch's runtime holds its fork before it is published; a failed publish doesn't lose the brief (M2)", async () => {
  await parentRan();
  // biome-ignore lint/suspicious/noExplicitAny: the service's deps are private; the test swaps one port
  const deps = (t.app.branches as any).d as { publishPrincipal: (id: string) => Promise<void> };
  const forkHeld: boolean[] = [];
  vi.spyOn(deps, "publishPrincipal").mockImplementation(async (id) => {
    // Anything that reaches the branch from here on finds its fork already set: never FORK_LOST.
    forkHeld.push(t.app.runtimes.byId(id)?.needsFork(null) === false);
    throw new Error("publish failed");
  });
  const { branch, started } = await start();
  await started;
  expect(forkHeld).toEqual([true]);
  const p = await procOf("cpo-pricing");
  expect(p.opts).toEqual({ fork: { snapshotId: branch.id } });
  p.emit(ev.session("sess-b"));
  await vi.waitFor(() => expect(p.sent.length).toBe(1));
  expect(JSON.stringify(p.sent[0])).toContain("Work out the pricing.");
});

test("a branch's brief from a human, unanswered at loop end, earns the branch a reminder", async () => {
  await parentRan();
  await (await start()).started;
  const p = await procOf("cpo-pricing");
  p.emit(ev.session("sess-b"), ev.turn(), ev.usage());
  await vi.waitFor(() => expect(p.sent.length).toBe(1));
  p.emit(ev.end());
  await vi.waitFor(() => expect(p.sent.length).toBe(2));
  expect(p.sent[1]?.[0]?.parts[0]?.body).toContain("Before you go idle:");
});

test("a branch start sends peer_joined to the parent only, and a branch_started action row to the human who started it", async () => {
  // Another report of the parent: a peer of the branch in the org tree, told nothing.
  await t.seedAgent({ handle: "dev", reportsTo: cpo.id });
  const dev = (await agentRowOf(t.app, "dev")) as AgentRecord;
  await parentRan();
  const { branch, started } = await start();
  await started;
  const notes = (await rows(t.sql, cpo.id)).filter((r) => r.kind === "peer_joined");
  expect(notes).toEqual([
    {
      kind: "peer_joined",
      notice: "report",
      subject_agent_id: branch.id,
      body: `${mentionOf(branch.ref)} joined as your branch, started by Or.`,
    },
  ]);
  expect((await rows(t.sql, dev.id)).filter((r) => r.kind.startsWith("peer_"))).toEqual([]);
  const actions = await t.sql<{ from_id: string; action: Record<string, unknown> }[]>`
    select from_id, action from messages where notice = 'chat_action' and to_id = ${or.id}`;
  expect(actions).toEqual([
    {
      from_id: cpo.id,
      action: expect.objectContaining({
        verb: "branch_started",
        subjectKind: "agent",
        subject: branch.ref,
        actor: { kind: "human", name: "Or" },
        failed: false,
      }),
    },
  ]);
});

test("the parent's instruction file and config dirs are unchanged by a branch start", async () => {
  await parentRan();
  const own = tree(cfgOf());
  const config = tree(agentConfigDir(t.brownieHome, t.seededRef("cpo")));
  expect(Object.keys(own)).toContain("CLAUDE.md");
  await (await start()).started;
  const p = await procOf("cpo-pricing");
  p.emit(ev.session("sess-b"), ev.turn(), ev.usage(), ev.end());
  await (await runtimeOf(t.app, "cpo-pricing"))?.settled();
  // The one addition: the shared memory folder the branch links to, created (empty) in the parent's project folder.
  const memory = path.relative(cfgOf(), path.join(claudeProjectDir(cfgOf(), workdir), "memory"));
  expect(own).not.toHaveProperty(memory);
  expect(tree(cfgOf())).toEqual({ ...own, [memory]: "<dir>" });
  expect(tree(agentConfigDir(t.brownieHome, t.seededRef("cpo")))).toEqual(config);
});

test("the branch shares the parent's memory folder, and gets a copy of the session's sidecar folder", async () => {
  await parentRan();
  const project = claudeProjectDir(cfgOf(), workdir);
  writeFile(path.join(project, "sess-p", "subagents", "agent-1.jsonl"), '{"uuid":"s"}\n');
  const { branch, started } = await start();
  await started;
  const branchProject = claudeProjectDir(cfgOf(`.claude-config-${branch.ref}`), workdir);
  const memory = path.join(branchProject, "memory");
  expect(lstatSync(memory).isSymbolicLink()).toBe(true);
  expect(path.resolve(branchProject, readlinkSync(memory))).toBe(path.join(project, "memory"));
  expect(statSync(path.join(project, "memory")).isDirectory()).toBe(true);
  const { snapshotId } = (await procOf("cpo-pricing")).opts.fork as { snapshotId: string };
  expect(
    readFileSync(path.join(branchProject, snapshotId, "subagents", "agent-1.jsonl"), "utf8"),
  ).toBe('{"uuid":"s"}\n');
});

test('a source with no completed turn is refused with "You can branch once this turn ends." and no row', async () => {
  await expect(start({ starter: { kind: "agent", id: cpo.id } })).rejects.toMatchObject({
    status: 409,
    code: "no_completed_turn",
    message: "You can branch once this turn ends.",
  });
  await expect(start()).rejects.toMatchObject({ code: "no_completed_turn" });
  expect(await t.sql`select id from agents where kind = 'branch'`).toEqual([]);
});

test("a session file with no finished turn errors the branch with a clear reason and tells the parent (Claude)", async () => {
  await parentRan({ unfinished: true });
  const { branch, started } = await start();
  await started;
  const row = await agentRowOf(t.app, "cpo-pricing");
  expect(row).toMatchObject({ status: "errored", lastError: MISSING });
  expect(driver.startsOf("cpo-pricing")).toEqual([]);
  await vi.waitFor(async () =>
    expect((await rows(t.sql, cpo.id)).filter((r) => r.notice === "errored")).toEqual([
      expect.objectContaining({ kind: "system", subject_agent_id: branch.id }),
    ]),
  );
});

test("a branch started right after a manual compact is cut at the compaction's summary, not at the turn before it (Claude)", async () => {
  // The compact's turn records no anchor: the last recorded one is the turn before the compaction.
  await parentRan();
  writeFile(
    path.join(claudeProjectDir(cfgOf(), workdir), "sess-p.jsonl"),
    compactedSession(ANCHOR, "summary-1"),
  );
  const { branch, started } = await start();
  await started;
  const p = await procOf("cpo-pricing");
  const fork = p.opts.fork as { snapshotId: string };
  const copy = readFileSync(path.join(branchProjectOf(branch), `${fork.snapshotId}.jsonl`), "utf8");
  // Up to and including the summary: the boundary is kept, the parent's running turn isn't.
  expect(copy).toBe(
    `${compactedSession(ANCHOR, "summary-1").split("\n").slice(0, 5).join("\n")}\n`,
  );
  expect(copy).not.toContain("tu-next");
});

test.each([
  [undefined, 100_000],
  [200_000, 100_000],
  [1_000_000, 500_000],
])("compactThreshold: a context window of %s compacts from %i tokens", (window, tokens) => {
  expect(compactThreshold(window)).toBe(tokens);
});

test("a large context starts with a compact around the brief; a small one doesn't", async () => {
  const COMPACT_THRESHOLD = compactThreshold();
  await parentRan({ contextTokens: COMPACT_THRESHOLD });
  const { branch, started } = await start();
  await started;
  const p = await procOf("cpo-pricing");
  await vi.waitFor(() => expect(p.controls.length).toBe(1));
  const mention = await t.app.store.agentMention(branch.id);
  const parent = await t.app.store.agentMention(cpo.id);
  expect(p.controls[0]).toEqual({
    kind: "control",
    cmd: "compact",
    arg: `Keep what this new topic needs and drop the rest. You are now ${mention}, an agent branch of ${parent}, for this topic: Work out the pricing.\nThen tell me.`,
  });
  // The brief waits for the compaction's turn to end.
  expect(p.sent).toEqual([]);
  p.emit(ev.session("sess-b"), ev.turn(), ev.end({ command: "compact" }));
  await vi.waitFor(() => expect(p.sent.length).toBe(1));
  expect(p.sent[0]?.[0]).toMatchObject({ fromKind: "human" });
  // Small: one token under the threshold, no compaction.
  writeFile(
    path.join(claudeProjectDir(cfgOf(), workdir), "sess-p.jsonl"),
    claudeSession(ANCHOR, COMPACT_THRESHOLD - 1),
  );
  await (await start({ name: "small" })).started;
  const q = await procOf("cpo-small");
  await vi.waitFor(() => expect(q.sent.length).toBe(1));
  expect(q.controls).toEqual([]);
});

test("a branch's start makes a sibling under the original, forked from the branch; the original gets one passive peer_joined naming both", async () => {
  await parentRan();
  const first = await start();
  await first.started;
  const p = await procOf("cpo-pricing");
  p.emit(ev.session("sess-b"), ev.turn(), ev.usage(), ev.end({ endEntryId: "b-1" }));
  await (await runtimeOf(t.app, "cpo-pricing"))?.settled();
  writeFile(
    path.join(
      claudeProjectDir(cfgOf(`.claude-config-${first.branch.ref}`), workdir),
      "sess-b.jsonl",
    ),
    claudeSession("b-1"),
  );
  const pricing = (await agentRowOf(t.app, "cpo-pricing")) as AgentRecord;
  const before = (await rows(t.sql, cpo.id)).length;
  const sib = await start({
    source: pricing,
    starter: { kind: "agent", id: pricing.id },
    name: "launch",
    brief: "Plan the launch.",
  });
  await sib.started;
  expect(sib.branch).toMatchObject({ handle: "cpo-launch", reportsTo: cpo.id });
  const q = await procOf("cpo-launch");
  const branchCfg = cfgOf(`.claude-config-${sib.branch.ref}`);
  const { snapshotId } = q.opts.fork as { snapshotId: string };
  expect(
    readFileSync(path.join(claudeProjectDir(branchCfg, workdir), `${snapshotId}.jsonl`), "utf8"),
  ).toContain('"uuid":"b-1"');
  const added = (await rows(t.sql, cpo.id)).slice(before);
  expect(added.filter((r) => r.kind === "peer_joined")).toEqual([
    expect.objectContaining({
      body: `${mentionOf(sib.branch.ref)} joined as your branch, started by ${mentionOf(pricing.ref)} from its session.`,
    }),
  ]);
  // The calling branch gets no note of its own; its brief came from it.
  expect((await rows(t.sql, pricing.id)).filter((r) => r.kind === "peer_joined")).toEqual([]);
  await vi.waitFor(() => expect(q.sent.length).toBe(1));
  expect(q.sent[0]?.[0]).toMatchObject({ fromKind: "agent" });
  // Its human starter (Or, who started pricing) gets the sibling's action row; the actor is an agent.
  const actions = await t.sql<{ action: { subject: string; actor: unknown } }[]>`
    select action from messages where notice = 'chat_action' and to_id = ${or.id} order by created_at`;
  expect(actions.at(-1)?.action).toMatchObject({
    subject: sib.branch.ref,
    actor: { kind: "agent" },
  });
});

test("a taken name is refused with its state and ref", async () => {
  await parentRan();
  const { branch, started } = await start();
  await started;
  await expect(start()).rejects.toMatchObject({
    status: 409,
    code: "handle_taken",
    extra: { state: "live", ref: branch.ref },
  });
  await expect(start({ name: "x".repeat(25) })).rejects.toMatchObject({
    status: 422,
    code: "name_too_long",
    extra: { nameLimit: 24 },
  });
  await expect(start({ name: "!!" })).rejects.toMatchObject({ status: 422, code: "name_unusable" });
});

test("a Chief of Staff, a spawned agent, or a Codex agent with branching off can't have branches", async () => {
  await parentRan();
  await t.sql`update agents set chief_of_staff = true where id = ${cpo.id}`;
  await expect(start()).rejects.toMatchObject({ status: 409, code: "branching_unavailable" });
  await t.sql`update agents set chief_of_staff = false, kind = 'ephemeral', reports_to = ${(await t.seedAgent({ handle: "boss" })).id} where id = ${cpo.id}`;
  await expect(start()).rejects.toMatchObject({ status: 409, code: "branching_unavailable" });
  expect(await t.sql`select id from agents where kind = 'branch'`).toEqual([]);
  await t.close();
  const off = new FakeDriver();
  t = await makeTestApp({
    harnesses: {
      claude: { driver: off },
      codex: {
        driver: off,
        harnessCapabilities: { ...HARNESSES.codex.capabilities, branches: false },
      },
    },
  });
  await t.signUpUser({ handle: "or2" });
  await t.seedAgent({ handle: "cx", harness: "codex" });
  const cx = (await agentRowOf(t.app, "cx")) as AgentRecord;
  await expect(
    t.app.branches.start({
      parent: cx,
      source: cx,
      starter: { kind: "agent", id: cx.id },
      name: "a",
      brief: "b",
    }),
  ).rejects.toMatchObject({
    status: 409,
    code: "branching_unavailable",
    message: "Branching isn't available for Codex agents yet.",
  });
});

test("a Codex branch copies the rollout into its own CODEX_HOME and forks the source thread at the cut turn", async () => {
  await t.seedAgent({ handle: "cx", harness: "codex" });
  const cx = (await agentRowOf(t.app, "cx")) as AgentRecord;
  const cxDir = agentWorkdir(t.brownieHome, cx.ref);
  await completeTurn(t, driver, {
    handle: "cx",
    ref: cx.ref,
    cookie,
    sessionId: "thread-1",
    endEntryId: "turn-1",
  });
  const rel = path.join(
    "sessions",
    "2026",
    "12",
    "10",
    "rollout-2026-12-10T10-00-00-thread-1.jsonl",
  );
  writeFile(path.join(cxDir, ".codex-home", rel), codexRollout("turn-1"));
  const run = await t.app.branches.start({
    parent: cx,
    source: cx,
    starter: human(),
    name: "pricing",
    brief: "Price it.",
  });
  await run.started;
  const p = await procOf("cx-pricing");
  expect(p.opts.fork).toEqual({ threadId: "thread-1", lastTurnId: "turn-1" });
  expect(readFileSync(path.join(cxDir, `.codex-home-${run.branch.ref}`, rel), "utf8")).toBe(
    codexRollout("turn-1"),
  );
});

test("a Codex branch started right after a compact forks at the compaction's turn, whatever turn was recorded last", async () => {
  await t.seedAgent({ handle: "cx", harness: "codex" });
  const cx = (await agentRowOf(t.app, "cx")) as AgentRecord;
  await completeTurn(t, driver, {
    handle: "cx",
    ref: cx.ref,
    cookie,
    sessionId: "thread-1",
    endEntryId: "turn-1",
  });
  // The rollout went on after the last recorded turn: a compaction (its own turn, completed) and a running turn.
  const line = (payload: object) => JSON.stringify({ type: "event_msg", payload });
  writeFile(
    path.join(
      agentWorkdir(t.brownieHome, cx.ref),
      ".codex-home",
      "sessions",
      "2026",
      "12",
      "10",
      "rollout-x-thread-1.jsonl",
    ),
    `${[
      codexRollout("turn-1").trimEnd(),
      line({ type: "task_started", turn_id: "turn-compact" }),
      JSON.stringify({ type: "compacted", payload: { message: "[summary]" } }),
      line({ type: "token_count", info: { last_token_usage: { total_tokens: 900 } } }),
      line({ type: "task_complete", turn_id: "turn-compact" }),
      line({ type: "task_started", turn_id: "turn-running" }),
    ].join("\n")}\n`,
  );
  const run = await t.app.branches.start({
    parent: cx,
    source: cx,
    starter: human(),
    name: "pricing",
    brief: "Price it.",
  });
  await run.started;
  expect((await procOf("cx-pricing")).opts.fork).toEqual({
    threadId: "thread-1",
    lastTurnId: "turn-compact",
  });
});

test("a rollout with no completed turn errors the branch with a clear reason and tells the parent (Codex)", async () => {
  await t.seedAgent({ handle: "cx", harness: "codex" });
  const cx = (await agentRowOf(t.app, "cx")) as AgentRecord;
  await completeTurn(t, driver, {
    handle: "cx",
    ref: cx.ref,
    cookie,
    sessionId: "thread-1",
    endEntryId: "turn-1",
  });
  writeFile(
    path.join(
      agentWorkdir(t.brownieHome, cx.ref),
      ".codex-home",
      "sessions",
      "2026",
      "12",
      "10",
      "rollout-x-thread-1.jsonl",
    ),
    codexRollout("turn-2").split("\n").slice(0, 3).join("\n"),
  );
  const run = await t.app.branches.start({
    parent: cx,
    source: cx,
    starter: human(),
    name: "pricing",
    brief: "Price it.",
  });
  await run.started;
  expect(await agentRowOf(t.app, "cx-pricing")).toMatchObject({
    status: "errored",
    lastError: MISSING,
  });
  await vi.waitFor(async () =>
    expect((await rows(t.sql, cx.id)).filter((r) => r.notice === "errored")).toHaveLength(1),
  );
});

test("a Codex rollout is found only through real folders: a sessions folder or level that is a link isn't listed (I1)", async () => {
  await t.seedAgent({ handle: "cx", harness: "codex" });
  const cx = (await agentRowOf(t.app, "cx")) as AgentRecord;
  const cxDir = agentWorkdir(t.brownieHome, cx.ref);
  await completeTurn(t, driver, {
    handle: "cx",
    ref: cx.ref,
    cookie,
    sessionId: "thread-1",
    endEntryId: "turn-1",
  });
  // The rollout sits in a tree outside the workdir; the agent links its sessions folder (then a level) to it.
  const outside = path.join(t.brownieHome, "planted");
  writeFile(
    path.join(outside, "2026", "12", "10", "rollout-2026-12-10T10-00-00-thread-1.jsonl"),
    codexRollout("turn-1"),
  );
  const sessions = path.join(cxDir, ".codex-home", "sessions");
  rmSync(sessions, { recursive: true, force: true });
  mkdirSync(path.dirname(sessions), { recursive: true });
  symlinkSync(outside, sessions);
  const go = (name: string) =>
    t.app.branches.start({ parent: cx, source: cx, starter: human(), name, brief: "Price it." });
  await (await go("one")).started;
  expect(await agentRowOf(t.app, "cx-one")).toMatchObject({
    status: "errored",
    lastError: MISSING,
  });
  unlinkSync(sessions);
  mkdirSync(sessions);
  symlinkSync(path.join(outside, "2026"), path.join(sessions, "2026"));
  await (await go("two")).started;
  expect(await agentRowOf(t.app, "cx-two")).toMatchObject({
    status: "errored",
    lastError: MISSING,
  });
  expect(driver.startsOf("cx-one")).toEqual([]);
  expect(driver.startsOf("cx-two")).toEqual([]);
});

const branchProjectOf = (branch: AgentRecord) =>
  claudeProjectDir(cfgOf(`.claude-config-${branch.ref}`), workdir);
const messageBranch = (branch: AgentRecord, body = "anything?") =>
  t.app.inject({
    method: "POST",
    url: "/api/messages",
    headers: { cookie },
    payload: { to: [branch.ref], body, urgent: false },
  });
const restart = (branch: AgentRecord) =>
  t.app.inject({ method: "POST", url: `/api/agents/${branch.ref}/restart`, headers: { cookie } });
const pendingTo = async (id: string) =>
  (
    await t.sql<{ body: string }[]>`
      select body from messages where to_id = ${id} and kind = 'message' and state = 'pending' order by created_at`
  ).map((r) => r.body);

test("a fork failure is not retried, and a message doesn't start a blank session", async () => {
  await parentRan({ unfinished: true });
  const { branch, started } = await start();
  await started;
  const rt = await runtimeOf(t.app, "cpo-pricing");
  expect(rt?.live()).toMatchObject({
    status: "errored",
    errorKind: "fork_failed",
    lastError: MISSING,
  });
  // The brief waits for a fork, queued like any message to an errored agent.
  expect(await pendingTo(branch.id)).toEqual(["Work out the pricing.\nThen tell me."]);
  // A human's message queues too: nothing starts, so no session without the parent's context.
  expect((await messageBranch(branch)).statusCode).toBeLessThan(300);
  await rt?.settled();
  expect(driver.startsOf("cpo-pricing")).toEqual([]);
  expect(await pendingTo(branch.id)).toHaveLength(2);
  expect(rt?.live()).toMatchObject({ status: "errored", errorKind: "fork_failed" });
});

test("a branch with no session and no fork to take refuses to start: errored fork_failed, never a blank session", async () => {
  // A branch whose pending fork was lost (it lives in memory only: a server restart before its first start).
  const lost = await t.seedAgent({ handle: "cpo-lost", reportsTo: cpo.id });
  await t.sql`update agents set kind = 'branch' where id = ${lost.id}`;
  const branch = (await agentRowOf(t.app, "cpo-lost")) as AgentRecord;
  await messageBranch(branch);
  const rt = await runtimeOf(t.app, "cpo-lost");
  await rt?.settled();
  expect(driver.startsOf("cpo-lost")).toEqual([]);
  expect(rt?.live()).toMatchObject({ status: "errored", errorKind: "fork_failed" });
  expect(await pendingTo(branch.id)).toEqual(["anything?"]);
});

test("a restart after a fork failure forks again, cut at the parent's current last completed turn", async () => {
  await parentRan({ unfinished: true });
  const { branch, started } = await start();
  await started;
  // The parent's session file now has a finished turn to cut at.
  writeFile(path.join(claudeProjectDir(cfgOf(), workdir), "sess-p.jsonl"), claudeSession(ANCHOR));
  expect((await restart(branch)).statusCode).toBe(202);
  const p = await procOf("cpo-pricing");
  expect(p.opts).toEqual({ fork: { snapshotId: branch.id } });
  expect(readFileSync(path.join(branchProjectOf(branch), `${branch.id}.jsonl`), "utf8")).toBe(
    `${claudeSession(ANCHOR).split("\n").slice(0, 2).join("\n")}\n`,
  );
  p.emit(ev.session("sess-b"));
  await vi.waitFor(async () =>
    expect((await agentRowOf(t.app, "cpo-pricing"))?.sessionId).toBe("sess-b"),
  );
  // The queued brief is its first input.
  await vi.waitFor(() => expect(p.sent.length).toBe(1));
  expect(p.sent[0]?.map((e) => e.kind)).toContain("message");
  expect(JSON.stringify(p.sent[0])).toContain("Work out the pricing.");
});

test("a restart whose fork still fails keeps the branch errored fork_failed and starts nothing", async () => {
  await parentRan({ unfinished: true });
  const { branch, started } = await start();
  await started;
  const res = await restart(branch);
  expect(res.statusCode).toBe(409);
  expect(res.json().error).toMatchObject({ code: "fork_failed", message: MISSING });
  expect(driver.startsOf("cpo-pricing")).toEqual([]);
  expect((await runtimeOf(t.app, "cpo-pricing"))?.live()).toMatchObject({
    status: "errored",
    errorKind: "fork_failed",
  });
});

/** The parent closed another turn, anchored at `anchor`, and its session file now ends there. */
let moved = 0;
async function parentMovedOn(anchor: string) {
  moved += 1;
  await t.sql`
    insert into turns (id, agent_id, started_at, ended_at, end_entry_id)
    values (${`turn-${anchor}`}, ${cpo.id}, now() + ${`${moved} minutes`}::interval, now() + ${`${moved} minutes`}::interval, ${anchor})`;
  writeFile(path.join(claudeProjectDir(cfgOf(), workdir), "sess-p.jsonl"), claudeSession(anchor));
}
const BRIEF = "Work out the pricing.\nThen tell me.";
const CARRIED = "The fork carried the parent's in-flight turn.";
const briefsTo = async (id: string) =>
  (
    await t.sql<{ from_id: string }[]>`
      select from_id from messages where to_id = ${id} and kind = 'message' and body = ${BRIEF}`
  ).map((r) => r.from_id);

test("a fork that carried the parent's in-flight turn errors the branch after its first turn, stops it and drops its session; a restart cuts again at the parent's current turn and resends the brief from its starter", async () => {
  await parentRan();
  const { branch, started } = await start();
  await started;
  const p = await procOf("cpo-pricing");
  const project = branchProjectOf(branch);
  writeFile(path.join(project, "sess-b.jsonl"), branchSession(ANCHOR, "sess-b", { foreign: true }));
  p.emit(ev.session("sess-b"), ev.turn(), ev.usage(), ev.end());
  const rt = await runtimeOf(t.app, "cpo-pricing");
  await vi.waitFor(() =>
    expect(rt?.live()).toMatchObject({
      status: "errored",
      errorKind: "fork_failed",
      lastError: CARRIED,
    }),
  );
  expect(p.stopped).toBe(true);
  await rt?.settled();
  // D62: the failure drops the bad session, so the Restart forks again instead of resuming it.
  expect((await agentRowOf(t.app, "cpo-pricing"))?.sessionId).toBeNull();
  // M1: the kept snapshot is the copy that carried the turn, so the Restart cuts again at the parent's current turn.
  await parentMovedOn("a-2");
  expect((await restart(branch)).statusCode).toBe(202);
  await vi.waitFor(() => expect(driver.startsOf("cpo-pricing")).toHaveLength(2));
  const q = driver.startsOf("cpo-pricing").at(-1) as FakeProcess;
  expect(q.opts).toEqual({ fork: { snapshotId: branch.id } });
  expect(readFileSync(path.join(project, `${branch.id}.jsonl`), "utf8")).toContain('"uuid":"a-2"');
  // D59: the brief went to the dropped session, so the re-fork sends it again, once, from the human who started it.
  q.emit(ev.session("sess-b2"));
  await vi.waitFor(() => expect(q.sent.length).toBe(1));
  expect(q.sent[0]?.filter((e) => e.kind === "message")).toEqual([
    expect.objectContaining({
      kind: "message",
      fromKind: "human",
      parts: [expect.objectContaining({ body: BRIEF })],
    }),
  ]);
  expect(await briefsTo(branch.id)).toEqual([or.id, or.id]);
});

test("each successful re-fork resends the brief once; a re-fork whose brief still waits sends none", async () => {
  await parentRan();
  const { branch, started } = await start({ starter: { kind: "agent", id: cpo.id } });
  await started;
  const rt = await runtimeOf(t.app, "cpo-pricing");
  for (const n of [1, 2]) {
    const p = await procOf("cpo-pricing");
    writeFile(
      path.join(branchProjectOf(branch), `sess-b${n}.jsonl`),
      branchSession(n === 1 ? ANCHOR : "a-2", `sess-b${n}`, { foreign: true }),
    );
    p.emit(ev.session(`sess-b${n}`));
    await vi.waitFor(() => expect(p.sent.length).toBeGreaterThan(0)); // the brief was taken
    p.emit(ev.turn(), ev.usage(), ev.end());
    await vi.waitFor(() => expect(rt?.live()).toMatchObject({ errorKind: "fork_failed" }));
    await rt?.settled();
    if (n === 1) await parentMovedOn("a-2");
    expect((await restart(branch)).statusCode).toBe(202);
    await vi.waitFor(() => expect(driver.startsOf("cpo-pricing")).toHaveLength(n + 1));
  }
  // From the agent that started it, once per re-fork: the first plus two.
  expect(await briefsTo(branch.id)).toEqual([cpo.id, cpo.id, cpo.id]);
  // A fork that failed before its brief was taken: the Restart delivers the waiting brief, and adds none.
  writeFile(path.join(claudeProjectDir(cfgOf(), workdir), "sess-p.jsonl"), unfinishedSession());
  const second = await start({ name: "second" });
  await second.started;
  await parentMovedOn("a-3");
  expect((await restart(second.branch)).statusCode).toBe(202);
  expect(await briefsTo(second.branch.id)).toEqual([or.id]);
});

test("a carried turn whose lines took the branch's own session id is caught by their uuids (D61)", async () => {
  await parentRan();
  const { branch, started } = await start();
  await started;
  const p = await procOf("cpo-pricing");
  // The parent kept going after the cut: its in-flight prompt `p-2` follows the anchor in its own file.
  writeFile(
    path.join(claudeProjectDir(cfgOf(), workdir), "sess-p.jsonl"),
    `${claudeSession(ANCHOR)}${JSON.stringify({ type: "user", uuid: "p-2", sessionId: "sess-p" })}\n`,
  );
  writeFile(
    path.join(branchProjectOf(branch), "sess-b.jsonl"),
    branchSession(ANCHOR, "sess-b", { foreign: "rewritten" }),
  );
  p.emit(ev.session("sess-b"), ev.turn(), ev.usage(), ev.end());
  const rt = await runtimeOf(t.app, "cpo-pricing");
  await vi.waitFor(() =>
    expect(rt?.live()).toMatchObject({ errorKind: "fork_failed", lastError: CARRIED }),
  );
});

test("after a compact, the fork check still reads the source's own file: a carried line with the branch's session id is caught (D61)", async () => {
  await parentRan();
  const compacted = compactedSession(ANCHOR, "summary-1");
  writeFile(path.join(claudeProjectDir(cfgOf(), workdir), "sess-p.jsonl"), compacted);
  const { branch, started } = await start();
  await started;
  const p = await procOf("cpo-pricing");
  // The copy up to the summary, then the parent's running prompt carried in under the branch's own session id.
  const copy = compacted.split("\n").slice(0, 5);
  writeFile(
    path.join(branchProjectOf(branch), "sess-b.jsonl"),
    `${[
      ...copy,
      JSON.stringify({
        type: "user",
        uuid: "p-next",
        sessionId: "sess-b",
        message: { content: "next" },
      }),
      JSON.stringify({
        type: "user",
        uuid: "b-u1",
        sessionId: "sess-b",
        message: { content: "brief" },
      }),
    ].join("\n")}\n`,
  );
  p.emit(ev.session("sess-b"), ev.turn(), ev.usage(), ev.end());
  const rt = await runtimeOf(t.app, "cpo-pricing");
  await vi.waitFor(() =>
    expect(rt?.live()).toMatchObject({ errorKind: "fork_failed", lastError: CARRIED }),
  );
});

test("a fork from a sibling is checked against the sibling's own file: a carried line with the new branch's session id is caught (D61)", async () => {
  await parentRan();
  const first = await start();
  await first.started;
  const p = await procOf("cpo-pricing");
  p.emit(ev.session("sess-b"), ev.turn(), ev.usage(), ev.end());
  await (await runtimeOf(t.app, "cpo-pricing"))?.settled();
  // The sibling's own file: a finished turn `b-1`, then its next prompt `s-2`, still running when the cut is taken.
  const siblingFile = path.join(branchProjectOf(first.branch), "sess-b.jsonl");
  writeFile(siblingFile, claudeSession("b-1"));
  const pricing = (await agentRowOf(t.app, "cpo-pricing")) as AgentRecord;
  const sib = await start({
    source: pricing,
    starter: { kind: "agent", id: pricing.id },
    name: "launch",
    brief: "Plan the launch.",
  });
  await sib.started;
  const q = await procOf("cpo-launch");
  writeFile(
    siblingFile,
    `${claudeSession("b-1")}${JSON.stringify({ type: "user", uuid: "s-2", sessionId: "sess-b" })}\n`,
  );
  // The new branch's file carried `s-2` under its own session id: only the sibling's file names it.
  writeFile(
    path.join(branchProjectOf(sib.branch), "sess-l.jsonl"),
    `${[
      ...claudeSession("b-1").split("\n").slice(0, 2),
      JSON.stringify({
        type: "user",
        uuid: "s-2",
        sessionId: "sess-l",
        message: { content: "next" },
      }),
      JSON.stringify({
        type: "user",
        uuid: "l-u1",
        sessionId: "sess-l",
        message: { content: "brief" },
      }),
    ].join("\n")}\n`,
  );
  q.emit(ev.session("sess-l"), ev.turn(), ev.usage(), ev.end());
  const rt = await runtimeOf(t.app, "cpo-launch");
  await vi.waitFor(() =>
    expect(rt?.live()).toMatchObject({ errorKind: "fork_failed", lastError: CARRIED }),
  );
});

test("a restart of a branch with a session of its own resumes it and never forks again (D62)", async () => {
  await parentRan();
  const { branch, started } = await start();
  await started;
  const p = await procOf("cpo-pricing");
  const snapshot = path.join(branchProjectOf(branch), `${branch.id}.jsonl`);
  writeFile(path.join(branchProjectOf(branch), "sess-b.jsonl"), branchSession(ANCHOR, "sess-b"));
  p.emit(ev.session("sess-b"), ev.turn(), ev.usage(), ev.end());
  const rt = await runtimeOf(t.app, "cpo-pricing");
  await rt?.settled();
  const kept = readFileSync(snapshot, "utf8");
  await parentMovedOn("a-2");
  // An idle branch's Restart hibernates it; the next message starts it again.
  expect((await restart(branch)).statusCode).toBe(202);
  await rt?.settled();
  await messageBranch(branch);
  await vi.waitFor(() => expect(driver.startsOf("cpo-pricing")).toHaveLength(2));
  expect((driver.startsOf("cpo-pricing").at(-1) as FakeProcess).opts).toEqual({
    resumeSessionId: "sess-b",
  });
  expect(readFileSync(snapshot, "utf8")).toBe(kept);
  expect(await briefsTo(branch.id)).toEqual([or.id]);
});

test('"Start a new session" on a branch is refused (D60)', async () => {
  await parentRan();
  const { branch, started } = await start();
  await started;
  const res = await t.app.inject({
    method: "POST",
    url: `/api/agents/${branch.ref}/reset-session`,
    headers: { cookie },
  });
  expect(res.statusCode).toBe(409);
  expect(res.json().error).toMatchObject({
    code: "reset_not_allowed",
    message: "A branch can't start a new session. To start fresh, end it and start a new branch.",
  });
});

test("a clean first turn passes the fork check", async () => {
  await parentRan();
  const { branch, started } = await start();
  await started;
  const p = await procOf("cpo-pricing");
  writeFile(path.join(branchProjectOf(branch), "sess-b.jsonl"), branchSession(ANCHOR, "sess-b"));
  p.emit(ev.session("sess-b"), ev.turn(), ev.usage(), ev.end());
  const rt = await runtimeOf(t.app, "cpo-pricing");
  await rt?.settled();
  expect(rt?.live().status).not.toBe("errored");
  expect(p.stopped).toBe(false);
});

/** The carried fork of the branch's first turn: it errors, stops and drops its session; the parent then moves on. */
async function forkCarried(branch: AgentRecord) {
  const p = await procOf(branch.handle);
  writeFile(
    path.join(branchProjectOf(branch), "sess-b.jsonl"),
    branchSession(ANCHOR, "sess-b", { foreign: true }),
  );
  p.emit(ev.session("sess-b"), ev.turn(), ev.usage(), ev.end());
  const rt = await runtimeOf(t.app, branch.handle);
  await vi.waitFor(() => expect(rt?.live()).toMatchObject({ lastError: CARRIED }));
  await rt?.settled();
  await parentMovedOn("a-2");
  return rt;
}
const branchInfo = async (branch: AgentRecord) =>
  (
    await t.app.inject({
      method: "GET",
      url: `/api/agents/${branch.ref}/branch-info`,
      headers: { cookie },
    })
  ).json();
/** A message from `fromId` that reached the branch before anything else (it was delivered). */
async function earlierMessage(branch: AgentRecord, fromId: string, body: string) {
  await t.sql`
    insert into messages (id, kind, from_id, to_id, recipient_ids, body, state, created_at)
    values (${`m-${body}`}, 'message', ${fromId}, ${branch.id}, ${[branch.id]}, ${body}, 'delivered', ${new Date(branch.createdAt.getTime() - 1000).toISOString()})`;
}
const bodiesTo = async (id: string) =>
  (
    await t.sql<{ body: string }[]>`
      select body from messages where to_id = ${id} and kind = 'message' order by created_at`
  ).map((r) => r.body);

test("a peer message that reaches a new branch before its brief: a re-fork resends the brief from its starter, and branch-info names the starter", async () => {
  const dev = await t.seedAgent({ handle: "dev" });
  await parentRan();
  const { branch, started } = await start();
  await started;
  await earlierMessage(branch, dev.id, "Hi from dev.");
  const [brief] = await t.sql<{ id: string }[]>`
    select id from messages where to_id = ${branch.id} and body = ${BRIEF}`;
  expect(await branchInfo(branch)).toMatchObject({
    startedBy: { kind: "human", name: "Or" },
    firstMessageId: brief?.id,
  });
  await forkCarried(branch);
  expect((await restart(branch)).statusCode).toBe(202);
  expect(await briefsTo(branch.id)).toEqual([or.id, or.id]);
  expect(await bodiesTo(branch.id)).toEqual(["Hi from dev.", BRIEF, BRIEF]);
});

test("a refused brief: no resend, and branch-info has startedBy null", async () => {
  // The starter is archived by the time the brief goes: the router refuses its send.
  const gone = await t.seedAgent({ handle: "gone" });
  await t.sql`update agents set archived_at = now() where id = ${gone.id}`;
  const dev = await t.seedAgent({ handle: "dev" });
  await parentRan({ unfinished: true });
  const { branch, started } = await start({ starter: { kind: "agent", id: gone.id } });
  await started;
  expect(await bodiesTo(branch.id)).toEqual([]);
  await earlierMessage(branch, dev.id, "Hi from dev.");
  expect(await branchInfo(branch)).toMatchObject({ startedBy: null, firstMessageId: null });
  // The Restart forks again and sends nothing: dev's message never stands in for the brief.
  writeFile(path.join(claudeProjectDir(cfgOf(), workdir), "sess-p.jsonl"), claudeSession(ANCHOR));
  expect((await restart(branch)).statusCode).toBe(202);
  await procOf("cpo-pricing");
  expect(await bodiesTo(branch.id)).toEqual(["Hi from dev."]);
});

test("a carried fork that later fails with FORK_LOST still cuts again on Restart", async () => {
  await parentRan();
  const { branch, started } = await start();
  await started;
  const rt = await forkCarried(branch);
  // A start with no fork to take (a Restart that didn't fork again first) fails FORK_LOST.
  await rt
    ?.restartNow({ by: "@or", force: false, changes: null, runtimeAllowed: true })
    .catch(() => undefined);
  await rt?.settled();
  expect(rt?.live()).toMatchObject({ errorKind: "fork_failed", lastError: CARRIED });
  expect(driver.startsOf("cpo-pricing")).toHaveLength(1);
  expect((await restart(branch)).statusCode).toBe(202);
  await vi.waitFor(() => expect(driver.startsOf("cpo-pricing")).toHaveLength(2));
  // Cut again at the parent's current turn, not the kept snapshot that carried its turn.
  expect(readFileSync(path.join(branchProjectOf(branch), `${branch.id}.jsonl`), "utf8")).toContain(
    '"uuid":"a-2"',
  );
});

test("two Restarts at once send the brief once", async () => {
  await parentRan();
  const { branch, started } = await start();
  await started;
  await forkCarried(branch);
  const codes = (await Promise.all([restart(branch), restart(branch)])).map((r) => r.statusCode);
  expect(codes).toContain(202);
  await vi.waitFor(() => expect(driver.startsOf("cpo-pricing")).toHaveLength(2));
  expect(await briefsTo(branch.id)).toEqual([or.id, or.id]);
});

test("a parent archived between the start's checks and its insert refuses the start: no live branch under an archived parent", async () => {
  await parentRan();
  const { resolver } = (
    t.app.branches as unknown as { d: { resolver: { harnessOf: () => unknown } } }
  ).d;
  const real = resolver.harnessOf.bind(resolver);
  vi.spyOn(resolver, "harnessOf").mockImplementationOnce(async (...a: unknown[]) => {
    // The archive commits after the parent check, before the branch's row is written.
    const [me] = await t.sql<{ ref: string }[]>`select ref from principals where id = ${or.id}`;
    await t.app.agents.archive(cpo.ref, { kind: "human", ref: me?.ref ?? "", handle: "or" });
    return (real as (...x: unknown[]) => unknown)(...a);
  });
  await expect(start()).rejects.toMatchObject({ status: 409, code: "branching_unavailable" });
  expect(
    await t.sql`select a.id from agents a join agents p on p.id = a.reports_to
      where a.kind = 'branch' and a.archived_at is null and p.archived_at is not null`,
  ).toEqual([]);
});
