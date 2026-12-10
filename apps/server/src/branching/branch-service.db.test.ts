import { lstatSync, readdirSync, readFileSync, readlinkSync, statSync } from "node:fs";
import path from "node:path";
import { HARNESSES } from "@open-factory/shared";
import { mentionOf } from "@open-factory/shared/mentions";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ev, FakeDriver, type FakeProcess } from "../agents/testing/fake-driver.ts";
import type { AgentRecord } from "../principals/principal-store.ts";
import { agentRowOf, makeTestApp, runtimeOf } from "../test/helpers.ts";
import { agentConfigDir, agentWorkdir } from "../workspace/paths.ts";
import { COMPACT_THRESHOLD } from "./branch-service.ts";
import {
  claudeProjectDir,
  claudeSession,
  codexRollout,
  completeTurn,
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
async function parentRan(o: { anchor?: string; contextTokens?: number; recorded?: string } = {}) {
  await completeTurn(t, driver, {
    handle: "cpo",
    ref: t.seededRef("cpo"),
    cookie,
    sessionId: "sess-p",
    endEntryId: o.recorded ?? ANCHOR,
  });
  writeFile(
    path.join(claudeProjectDir(cfgOf(), workdir), "sess-p.jsonl"),
    claudeSession(o.anchor ?? ANCHOR, o.contextTokens),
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
/** Every file under `dir`, by relative path, with its bytes. */
function tree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of readdirSync(dir, { recursive: true }) as string[]) {
    const abs = path.join(dir, name);
    if (statSync(abs).isFile()) out[name] = readFileSync(abs, "base64");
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
  expect(fork.snapshotId).toMatch(/^[0-9a-f-]{36}$/);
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
  const config = tree(agentConfigDir(t.factoryHome, t.seededRef("cpo")));
  expect(Object.keys(own)).toContain("CLAUDE.md");
  await (await start()).started;
  const p = await procOf("cpo-pricing");
  p.emit(ev.session("sess-b"), ev.turn(), ev.usage(), ev.end());
  await (await runtimeOf(t.app, "cpo-pricing"))?.settled();
  expect(tree(cfgOf())).toEqual(own);
  expect(tree(agentConfigDir(t.factoryHome, t.seededRef("cpo")))).toEqual(config);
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

test("a missing anchor errors the branch with a clear reason and tells the parent (Claude)", async () => {
  await parentRan({ anchor: "something-else" });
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

test("an anchor on an unanswered tool call fails the start the same way", async () => {
  await completeTurn(t, driver, {
    handle: "cpo",
    ref: t.seededRef("cpo"),
    cookie,
    sessionId: "sess-p",
    endEntryId: ANCHOR,
  });
  writeFile(
    path.join(claudeProjectDir(cfgOf(), workdir), "sess-p.jsonl"),
    `${JSON.stringify({
      type: "assistant",
      uuid: ANCHOR,
      message: { content: [{ type: "tool_use", id: "tu-1", name: "Bash", input: {} }] },
    })}\n`,
  );
  await (await start()).started;
  expect(await agentRowOf(t.app, "cpo-pricing")).toMatchObject({
    status: "errored",
    lastError: MISSING,
  });
});

test("a closed turn without a recorded anchor is a missing anchor, not a refusal", async () => {
  await completeTurn(t, driver, {
    handle: "cpo",
    ref: t.seededRef("cpo"),
    cookie,
    sessionId: "sess-p",
  });
  await (await start()).started;
  expect(await agentRowOf(t.app, "cpo-pricing")).toMatchObject({
    status: "errored",
    lastError: MISSING,
  });
});

test("a large context starts with a compact around the brief; a small one doesn't", async () => {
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
  expect(COMPACT_THRESHOLD).toBe(100_000);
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
  const cxDir = agentWorkdir(t.factoryHome, cx.ref);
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

test("a missing anchor errors the branch with a clear reason and tells the parent (Codex)", async () => {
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
      agentWorkdir(t.factoryHome, cx.ref),
      ".codex-home",
      "sessions",
      "rollout-x-thread-1.jsonl",
    ),
    codexRollout("turn-2"),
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
