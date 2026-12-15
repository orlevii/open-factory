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
import { compactThreshold } from "./session-service.ts";
import {
  claudeProjectDir,
  claudeSession,
  codexRollout,
  compactedSession,
  completeTurn,
  sessionTranscript,
  unfinishedSession,
  writeFile,
} from "./testing.ts";

// B2 §7.3: SessionService.start, against real Postgres and the scripted harness driver.
let t: Awaited<ReturnType<typeof makeTestApp>>;
let driver: FakeDriver;
let cookie: string;
let or: { id: string; name: string };
let cpo: AgentRecord;
let workdir: string;

const ANCHOR = "a-1";
const missing = (handle: string) => `Couldn't find @${handle}'s last completed turn.`;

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
  });
  writeFile(
    path.join(claudeProjectDir(cfgOf(), workdir), "sess-p.jsonl"),
    o.unfinished ? unfinishedSession() : claudeSession(o.anchor ?? ANCHOR, o.contextTokens),
  );
}
const human = () => ({ kind: "human" as const, id: or.id });
const start = (o: Partial<Parameters<typeof t.app.sessions.start>[0]> = {}) =>
  t.app.sessions.start({
    parent: cpo,
    source: cpo,
    starter: human(),
    name: "pricing",
    brief: "Work out the pricing.\nThen tell me.",
    ...o,
  });
/** The handle a session named `name` got: its suffix is random, so a test finds the session by its name. */
const handleNamed = async (name: string): Promise<string> => {
  const [r] = await t.sql<{ handle: string }[]>`
    select p.handle from agents a join principals p on p.id = a.id
    where a.session_name = ${name} order by a.created_at desc limit 1`;
  if (!r) throw new Error(`no session named ${name}`);
  return r.handle;
};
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

test("a human's Session request makes a session forked at the parent's last completed turn and delivers the brief as that human's message", async () => {
  await parentRan();
  const { session, started } = await start();
  await started;
  expect(session).toMatchObject({
    kind: "session",
    reportsTo: cpo.id,
    handle: expect.stringMatching(/^cpo-pricing-/),
    sessionName: "pricing",
    brief: "Work out the pricing.\nThen tell me.",
    displayName: "Test agent · pricing",
  });
  const p = await procOf(await handleNamed("pricing"));
  const fork = p.opts.fork as { snapshotId: string };
  expect(fork.snapshotId).toBe(session.id); // named by the session, so a restart finds it (Q90)
  // The snapshot is the cut copy (bookkeeping after the anchor dropped), in the session's own config dir.
  const sessionCfg = cfgOf(`.claude-config-${session.ref}`);
  expect(
    readFileSync(
      path.join(claudeProjectDir(sessionCfg, workdir), `${fork.snapshotId}.jsonl`),
      "utf8",
    ),
  ).toBe(`${claudeSession(ANCHOR).split("\n").slice(0, 2).join("\n")}\n`);
  expect(p.spec.env.CLAUDE_CONFIG_DIR).toBe(sessionCfg);
  p.emit(ev.session("sess-b"));
  await vi.waitFor(async () =>
    expect((await agentRowOf(t.app, await handleNamed("pricing")))?.sessionId).toBe("sess-b"),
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

test("the session's runtime holds its fork before it is published; a failed publish doesn't lose the brief (M2)", async () => {
  await parentRan();
  // biome-ignore lint/suspicious/noExplicitAny: the service's deps are private; the test swaps one port
  const deps = (t.app.sessions as any).d as { publishPrincipal: (id: string) => Promise<void> };
  const forkHeld: boolean[] = [];
  vi.spyOn(deps, "publishPrincipal").mockImplementation(async (id) => {
    // Anything that reaches the session from here on finds its fork already set: never FORK_LOST.
    forkHeld.push(t.app.runtimes.byId(id)?.needsFork(null) === false);
    throw new Error("publish failed");
  });
  const { session, started } = await start();
  await started;
  expect(forkHeld).toEqual([true]);
  const p = await procOf(await handleNamed("pricing"));
  expect(p.opts).toEqual({ fork: { snapshotId: session.id } });
  p.emit(ev.session("sess-b"));
  await vi.waitFor(() => expect(p.sent.length).toBe(1));
  expect(JSON.stringify(p.sent[0])).toContain("Work out the pricing.");
});

test("a session's brief from a human, unanswered at loop end, earns the session a reminder", async () => {
  await parentRan();
  await (await start()).started;
  const p = await procOf(await handleNamed("pricing"));
  p.emit(ev.session("sess-b"), ev.turn(), ev.usage());
  await vi.waitFor(() => expect(p.sent.length).toBe(1));
  p.emit(ev.end());
  await vi.waitFor(() => expect(p.sent.length).toBe(2));
  expect(p.sent[1]?.[0]?.parts[0]?.body).toContain("Before you go idle:");
});

test("a session start sends peer_joined to the parent only, and a session_started action row to the human who started it", async () => {
  // Another report of the parent: a peer of the session in the org tree, told nothing.
  await t.seedAgent({ handle: "dev", reportsTo: cpo.id });
  const dev = (await agentRowOf(t.app, "dev")) as AgentRecord;
  await parentRan();
  const { session, started } = await start();
  await started;
  const notes = (await rows(t.sql, cpo.id)).filter((r) => r.kind === "peer_joined");
  expect(notes).toEqual([
    {
      kind: "peer_joined",
      notice: "report",
      subject_agent_id: session.id,
      body: `${mentionOf(session.ref)} joined as one of your sessions, started by Or.`,
    },
  ]);
  expect((await rows(t.sql, dev.id)).filter((r) => r.kind.startsWith("peer_"))).toEqual([]);
  const actions = await t.sql<{ from_id: string; action: Record<string, unknown> }[]>`
    select from_id, action from messages where notice = 'chat_action' and to_id = ${or.id}`;
  expect(actions).toEqual([
    {
      from_id: cpo.id,
      action: expect.objectContaining({
        verb: "session_started",
        subjectKind: "agent",
        subject: session.ref,
        actor: { kind: "human", name: "Or" },
        failed: false,
      }),
    },
  ]);
});

test("the parent's instruction file and config dirs are unchanged by a session start", async () => {
  await parentRan();
  const own = tree(cfgOf());
  const config = tree(agentConfigDir(t.brownieHome, t.seededRef("cpo")));
  expect(Object.keys(own)).toContain("CLAUDE.md");
  await (await start()).started;
  const p = await procOf(await handleNamed("pricing"));
  p.emit(ev.session("sess-b"), ev.turn(), ev.usage(), ev.end());
  await (await runtimeOf(t.app, await handleNamed("pricing")))?.settled();
  // The one addition: the shared memory folder the session links to, created (empty) in the parent's project folder.
  const memory = path.relative(cfgOf(), path.join(claudeProjectDir(cfgOf(), workdir), "memory"));
  expect(own).not.toHaveProperty(memory);
  expect(tree(cfgOf())).toEqual({ ...own, [memory]: "<dir>" });
  expect(tree(agentConfigDir(t.brownieHome, t.seededRef("cpo")))).toEqual(config);
});

test("the session shares the parent's memory folder, and gets a copy of the session's sidecar folder", async () => {
  await parentRan();
  const project = claudeProjectDir(cfgOf(), workdir);
  writeFile(path.join(project, "sess-p", "subagents", "agent-1.jsonl"), '{"uuid":"s"}\n');
  const { session, started } = await start();
  await started;
  const sessionProject = claudeProjectDir(cfgOf(`.claude-config-${session.ref}`), workdir);
  const memory = path.join(sessionProject, "memory");
  expect(lstatSync(memory).isSymbolicLink()).toBe(true);
  expect(path.resolve(sessionProject, readlinkSync(memory))).toBe(path.join(project, "memory"));
  expect(statSync(path.join(project, "memory")).isDirectory()).toBe(true);
  const { snapshotId } = (await procOf(await handleNamed("pricing"))).opts.fork as {
    snapshotId: string;
  };
  expect(
    readFileSync(path.join(sessionProject, snapshotId, "subagents", "agent-1.jsonl"), "utf8"),
  ).toBe('{"uuid":"s"}\n');
});

test('a source with no completed turn is refused with "You can start a session once this turn ends." and no row', async () => {
  await expect(start({ starter: { kind: "agent", id: cpo.id } })).rejects.toMatchObject({
    status: 409,
    code: "no_completed_turn",
    message: "You can start a session once this turn ends.",
  });
  await expect(start()).rejects.toMatchObject({ code: "no_completed_turn" });
  expect(await t.sql`select id from agents where kind = 'session'`).toEqual([]);
});

test("a session file with no finished turn errors the session with a clear reason and tells the parent (Claude)", async () => {
  await parentRan({ unfinished: true });
  const { session, started } = await start();
  await started;
  const row = await agentRowOf(t.app, await handleNamed("pricing"));
  expect(row).toMatchObject({ status: "errored", lastError: missing("cpo") });
  expect(driver.startsOf(await handleNamed("pricing"))).toEqual([]);
  await vi.waitFor(async () =>
    expect((await rows(t.sql, cpo.id)).filter((r) => r.notice === "errored")).toEqual([
      expect.objectContaining({ kind: "system", subject_agent_id: session.id }),
    ]),
  );
});

test("a session started right after a manual compact is cut at the compaction's summary, not at the turn before it (Claude)", async () => {
  // The compact's turn records no anchor: the last recorded one is the turn before the compaction.
  await parentRan();
  writeFile(
    path.join(claudeProjectDir(cfgOf(), workdir), "sess-p.jsonl"),
    compactedSession(ANCHOR, "summary-1"),
  );
  const { session, started } = await start();
  await started;
  const p = await procOf(await handleNamed("pricing"));
  const fork = p.opts.fork as { snapshotId: string };
  const copy = readFileSync(
    path.join(sessionProjectOf(session), `${fork.snapshotId}.jsonl`),
    "utf8",
  );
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
  const { session, started } = await start();
  await started;
  const p = await procOf(await handleNamed("pricing"));
  await vi.waitFor(() => expect(p.controls.length).toBe(1));
  const mention = await t.app.store.agentMention(session.id);
  const parent = await t.app.store.agentMention(cpo.id);
  expect(p.controls[0]).toEqual({
    kind: "control",
    cmd: "compact",
    arg: `Keep what this new topic needs and drop the rest. You are now ${mention}, an agent session of ${parent}, for this topic: Work out the pricing.\nThen tell me.`,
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
  const q = await procOf(await handleNamed("small"));
  await vi.waitFor(() => expect(q.sent.length).toBe(1));
  expect(q.controls).toEqual([]);
});

test("a session's start makes a sibling under the original, forked from the session; the original gets one passive peer_joined naming both", async () => {
  await parentRan();
  const first = await start();
  await first.started;
  const p = await procOf(await handleNamed("pricing"));
  p.emit(ev.session("sess-b"), ev.turn(), ev.usage(), ev.end());
  await (await runtimeOf(t.app, await handleNamed("pricing")))?.settled();
  writeFile(
    path.join(
      claudeProjectDir(cfgOf(`.claude-config-${first.session.ref}`), workdir),
      "sess-b.jsonl",
    ),
    claudeSession("b-1"),
  );
  const pricing = (await agentRowOf(t.app, await handleNamed("pricing"))) as AgentRecord;
  const before = (await rows(t.sql, cpo.id)).length;
  const sib = await start({
    source: pricing,
    starter: { kind: "agent", id: pricing.id },
    name: "launch",
    brief: "Plan the launch.",
  });
  await sib.started;
  expect(sib.session).toMatchObject({
    handle: expect.stringMatching(/^cpo-launch-/),
    reportsTo: cpo.id,
  });
  const q = await procOf(await handleNamed("launch"));
  const sessionCfg = cfgOf(`.claude-config-${sib.session.ref}`);
  const { snapshotId } = q.opts.fork as { snapshotId: string };
  expect(
    readFileSync(path.join(claudeProjectDir(sessionCfg, workdir), `${snapshotId}.jsonl`), "utf8"),
  ).toContain('"uuid":"b-1"');
  const added = (await rows(t.sql, cpo.id)).slice(before);
  expect(added.filter((r) => r.kind === "peer_joined")).toEqual([
    expect.objectContaining({
      body: `${mentionOf(sib.session.ref)} joined as your session, started by ${mentionOf(pricing.ref)} from its session.`,
    }),
  ]);
  // The calling session gets no note of its own; its brief came from it.
  expect((await rows(t.sql, pricing.id)).filter((r) => r.kind === "peer_joined")).toEqual([]);
  await vi.waitFor(() => expect(q.sent.length).toBe(1));
  expect(q.sent[0]?.[0]).toMatchObject({ fromKind: "agent" });
  // Its human starter (Or, who started pricing) gets the sibling's action row; the actor is an agent.
  const actions = await t.sql<{ action: { subject: string; actor: unknown } }[]>`
    select action from messages where notice = 'chat_action' and to_id = ${or.id} order by created_at`;
  expect(actions.at(-1)?.action).toMatchObject({
    subject: sib.session.ref,
    actor: { kind: "agent" },
  });
});

test("two sessions named pricing get different handles", async () => {
  await parentRan();
  const a = await start();
  await a.started;
  const b = await start();
  await b.started;
  expect(a.session.handle).toMatch(/^cpo-pricing-[a-z0-9]{5}$/);
  expect(b.session.handle).toMatch(/^cpo-pricing-[a-z0-9]{5}$/);
  expect(b.session.handle).not.toBe(a.session.handle);
  expect(b.session.sessionName).toBe("pricing");
  await expect(start({ name: "x".repeat(25) })).rejects.toMatchObject({
    status: 422,
    code: "name_too_long",
    extra: { nameLimit: 24 },
  });
});

test("a name with no usable slug keeps its display name and gets the agent-id handle", async () => {
  await parentRan();
  const { session, started } = await start({ name: "🙂🙂" });
  await started;
  expect(session.handle).toMatch(/^cpo-[a-z0-9]{5}$/);
  expect(session.sessionName).toBe("🙂🙂");
  expect(session.displayName).toBe(`${cpo.displayName} · 🙂🙂`);
});

test("a Chief of Staff, a spawned agent, or a Codex agent with sessions off can't have sessions", async () => {
  await parentRan();
  await t.sql`update agents set chief_of_staff = true where id = ${cpo.id}`;
  await expect(start()).rejects.toMatchObject({ status: 409, code: "sessions_unavailable" });
  await t.sql`update agents set chief_of_staff = false, kind = 'ephemeral', reports_to = ${(await t.seedAgent({ handle: "boss" })).id} where id = ${cpo.id}`;
  await expect(start()).rejects.toMatchObject({ status: 409, code: "sessions_unavailable" });
  expect(await t.sql`select id from agents where kind = 'session'`).toEqual([]);
  await t.close();
  const off = new FakeDriver();
  t = await makeTestApp({
    harnesses: {
      claude: { driver: off },
      codex: {
        driver: off,
        harnessCapabilities: { ...HARNESSES.codex.capabilities, sessions: false },
      },
    },
  });
  await t.signUpUser({ handle: "or2" });
  await t.seedAgent({ handle: "cx", harness: "codex" });
  const cx = (await agentRowOf(t.app, "cx")) as AgentRecord;
  await expect(
    t.app.sessions.start({
      parent: cx,
      source: cx,
      starter: { kind: "agent", id: cx.id },
      name: "a",
      brief: "b",
    }),
  ).rejects.toMatchObject({
    status: 409,
    code: "sessions_unavailable",
    message: "@cx can't have sessions.",
  });
});

test("a Codex session copies the rollout into its own CODEX_HOME and forks the source thread at the cut turn", async () => {
  await t.seedAgent({ handle: "cx", harness: "codex" });
  const cx = (await agentRowOf(t.app, "cx")) as AgentRecord;
  const cxDir = agentWorkdir(t.brownieHome, cx.ref);
  await completeTurn(t, driver, {
    handle: "cx",
    ref: cx.ref,
    cookie,
    sessionId: "thread-1",
  });
  const rel = path.join(
    "sessions",
    "2026",
    "12",
    "10",
    "rollout-2026-12-10T10-00-00-thread-1.jsonl",
  );
  writeFile(path.join(cxDir, ".codex-home", rel), codexRollout("turn-1"));
  const run = await t.app.sessions.start({
    parent: cx,
    source: cx,
    starter: human(),
    name: "pricing",
    brief: "Price it.",
  });
  await run.started;
  const p = await procOf(await handleNamed("pricing"));
  expect(p.opts.fork).toEqual({ threadId: "thread-1", lastTurnId: "turn-1" });
  expect(readFileSync(path.join(cxDir, `.codex-home-${run.session.ref}`, rel), "utf8")).toBe(
    codexRollout("turn-1"),
  );
});

test("a Codex session started right after a compact forks at the compaction's turn, whatever turn was recorded last", async () => {
  await t.seedAgent({ handle: "cx", harness: "codex" });
  const cx = (await agentRowOf(t.app, "cx")) as AgentRecord;
  await completeTurn(t, driver, {
    handle: "cx",
    ref: cx.ref,
    cookie,
    sessionId: "thread-1",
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
  const run = await t.app.sessions.start({
    parent: cx,
    source: cx,
    starter: human(),
    name: "pricing",
    brief: "Price it.",
  });
  await run.started;
  expect((await procOf(await handleNamed("pricing"))).opts.fork).toEqual({
    threadId: "thread-1",
    lastTurnId: "turn-compact",
  });
});

test("a rollout with no completed turn errors the session with a clear reason and tells the parent (Codex)", async () => {
  await t.seedAgent({ handle: "cx", harness: "codex" });
  const cx = (await agentRowOf(t.app, "cx")) as AgentRecord;
  await completeTurn(t, driver, {
    handle: "cx",
    ref: cx.ref,
    cookie,
    sessionId: "thread-1",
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
  const run = await t.app.sessions.start({
    parent: cx,
    source: cx,
    starter: human(),
    name: "pricing",
    brief: "Price it.",
  });
  await run.started;
  expect(await agentRowOf(t.app, await handleNamed("pricing"))).toMatchObject({
    status: "errored",
    lastError: missing("cx"),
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
    t.app.sessions.start({ parent: cx, source: cx, starter: human(), name, brief: "Price it." });
  await (await go("one")).started;
  expect(await agentRowOf(t.app, await handleNamed("one"))).toMatchObject({
    status: "errored",
    lastError: missing("cx"),
  });
  unlinkSync(sessions);
  mkdirSync(sessions);
  symlinkSync(path.join(outside, "2026"), path.join(sessions, "2026"));
  await (await go("two")).started;
  expect(await agentRowOf(t.app, await handleNamed("two"))).toMatchObject({
    status: "errored",
    lastError: missing("cx"),
  });
  expect(driver.startsOf(await handleNamed("one"))).toEqual([]);
  expect(driver.startsOf(await handleNamed("two"))).toEqual([]);
});

const sessionProjectOf = (session: AgentRecord) =>
  claudeProjectDir(cfgOf(`.claude-config-${session.ref}`), workdir);
const messageSession = (session: AgentRecord, body = "anything?") =>
  t.app.inject({
    method: "POST",
    url: "/api/messages",
    headers: { cookie },
    payload: { to: [session.ref], body, urgent: false },
  });
const restart = (session: AgentRecord) =>
  t.app.inject({ method: "POST", url: `/api/agents/${session.ref}/restart`, headers: { cookie } });
const pendingTo = async (id: string) =>
  (
    await t.sql<{ body: string }[]>`
      select body from messages where to_id = ${id} and kind = 'message' and state = 'pending' order by created_at`
  ).map((r) => r.body);

test("a fork failure is not retried, and a message doesn't start a blank session", async () => {
  await parentRan({ unfinished: true });
  const { session, started } = await start();
  await started;
  const rt = await runtimeOf(t.app, await handleNamed("pricing"));
  expect(rt?.live()).toMatchObject({
    status: "errored",
    errorKind: "fork_failed",
    lastError: missing("cpo"),
  });
  // The brief waits for a fork, queued like any message to an errored agent.
  expect(await pendingTo(session.id)).toEqual(["Work out the pricing.\nThen tell me."]);
  // A human's message queues too: nothing starts, so no session without the parent's context.
  expect((await messageSession(session)).statusCode).toBeLessThan(300);
  await rt?.settled();
  expect(driver.startsOf(await handleNamed("pricing"))).toEqual([]);
  expect(await pendingTo(session.id)).toHaveLength(2);
  expect(rt?.live()).toMatchObject({ status: "errored", errorKind: "fork_failed" });
});

test("a session with no session and no fork to take refuses to start: errored fork_failed, never a blank session", async () => {
  // A session whose pending fork was lost (it lives in memory only: a server restart before its first start).
  const lost = await t.seedAgent({ handle: "cpo-lost", reportsTo: cpo.id });
  await t.sql`update agents set kind = 'session', started_by = ${cpo.id}, started_from = 'main' where id = ${lost.id}`;
  const session = (await agentRowOf(t.app, "cpo-lost")) as AgentRecord;
  await messageSession(session);
  const rt = await runtimeOf(t.app, "cpo-lost");
  await rt?.settled();
  expect(driver.startsOf("cpo-lost")).toEqual([]);
  expect(rt?.live()).toMatchObject({ status: "errored", errorKind: "fork_failed" });
  expect(await pendingTo(session.id)).toEqual(["anything?"]);
});

test("a restart after a fork failure forks again, cut at the parent's current last completed turn", async () => {
  await parentRan({ unfinished: true });
  const { session, started } = await start();
  await started;
  // The parent's session file now has a finished turn to cut at.
  writeFile(path.join(claudeProjectDir(cfgOf(), workdir), "sess-p.jsonl"), claudeSession(ANCHOR));
  expect((await restart(session)).statusCode).toBe(202);
  const p = await procOf(await handleNamed("pricing"));
  expect(p.opts).toEqual({ fork: { snapshotId: session.id } });
  expect(readFileSync(path.join(sessionProjectOf(session), `${session.id}.jsonl`), "utf8")).toBe(
    `${claudeSession(ANCHOR).split("\n").slice(0, 2).join("\n")}\n`,
  );
  p.emit(ev.session("sess-b"));
  await vi.waitFor(async () =>
    expect((await agentRowOf(t.app, await handleNamed("pricing")))?.sessionId).toBe("sess-b"),
  );
  // The queued brief is its first input.
  await vi.waitFor(() => expect(p.sent.length).toBe(1));
  expect(p.sent[0]?.map((e) => e.kind)).toContain("message");
  expect(JSON.stringify(p.sent[0])).toContain("Work out the pricing.");
});

test("a restart whose fork still fails keeps the session errored fork_failed and starts nothing", async () => {
  await parentRan({ unfinished: true });
  const { session, started } = await start();
  await started;
  const res = await restart(session);
  expect(res.statusCode).toBe(409);
  expect(res.json().error).toMatchObject({ code: "fork_failed", message: missing("cpo") });
  expect(driver.startsOf(await handleNamed("pricing"))).toEqual([]);
  expect((await runtimeOf(t.app, await handleNamed("pricing")))?.live()).toMatchObject({
    status: "errored",
    errorKind: "fork_failed",
  });
});

/** The parent closed another turn, anchored at `anchor`, and its session file now ends there. */
let moved = 0;
async function parentMovedOn(anchor: string) {
  moved += 1;
  await t.sql`
    insert into turns (id, agent_id, started_at, ended_at)
    values (${`turn-${anchor}`}, ${cpo.id}, now() + ${`${moved} minutes`}::interval, now() + ${`${moved} minutes`}::interval)`;
  writeFile(path.join(claudeProjectDir(cfgOf(), workdir), "sess-p.jsonl"), claudeSession(anchor));
}
const BRIEF = "Work out the pricing.\nThen tell me.";
const CARRIED = "The fork carried the parent's in-flight turn.";
const briefsTo = async (id: string) =>
  (
    await t.sql<{ from_id: string }[]>`
      select from_id from messages where to_id = ${id} and kind = 'message' and body = ${BRIEF}`
  ).map((r) => r.from_id);

test("a fork that carried the parent's in-flight turn errors the session after its first turn, stops it and drops its session; a restart cuts again at the parent's current turn and resends the brief from its starter", async () => {
  await parentRan();
  const { session, started } = await start();
  await started;
  const p = await procOf(await handleNamed("pricing"));
  const project = sessionProjectOf(session);
  writeFile(
    path.join(project, "sess-b.jsonl"),
    sessionTranscript(ANCHOR, "sess-b", { foreign: true }),
  );
  p.emit(ev.session("sess-b"), ev.turn(), ev.usage(), ev.end());
  const rt = await runtimeOf(t.app, await handleNamed("pricing"));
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
  expect((await agentRowOf(t.app, await handleNamed("pricing")))?.sessionId).toBeNull();
  // M1: the kept snapshot is the copy that carried the turn, so the Restart cuts again at the parent's current turn.
  await parentMovedOn("a-2");
  expect((await restart(session)).statusCode).toBe(202);
  const pricingHandle = await handleNamed("pricing");
  await vi.waitFor(() => expect(driver.startsOf(pricingHandle)).toHaveLength(2));
  const q = driver.startsOf(await handleNamed("pricing")).at(-1) as FakeProcess;
  expect(q.opts).toEqual({ fork: { snapshotId: session.id } });
  expect(readFileSync(path.join(project, `${session.id}.jsonl`), "utf8")).toContain('"uuid":"a-2"');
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
  expect(await briefsTo(session.id)).toEqual([or.id, or.id]);
});

test("each successful re-fork resends the brief once; a re-fork whose brief still waits sends none", async () => {
  await parentRan();
  const { session, started } = await start({ starter: { kind: "agent", id: cpo.id } });
  await started;
  const rt = await runtimeOf(t.app, await handleNamed("pricing"));
  for (const n of [1, 2]) {
    const p = await procOf(await handleNamed("pricing"));
    writeFile(
      path.join(sessionProjectOf(session), `sess-b${n}.jsonl`),
      sessionTranscript(n === 1 ? ANCHOR : "a-2", `sess-b${n}`, { foreign: true }),
    );
    p.emit(ev.session(`sess-b${n}`));
    await vi.waitFor(() => expect(p.sent.length).toBeGreaterThan(0)); // the brief was taken
    p.emit(ev.turn(), ev.usage(), ev.end());
    await vi.waitFor(() => expect(rt?.live()).toMatchObject({ errorKind: "fork_failed" }));
    await rt?.settled();
    if (n === 1) await parentMovedOn("a-2");
    expect((await restart(session)).statusCode).toBe(202);
    const pricingHandle = await handleNamed("pricing");
    await vi.waitFor(() => expect(driver.startsOf(pricingHandle)).toHaveLength(n + 1));
  }
  // From the agent that started it, once per re-fork: the first plus two.
  expect(await briefsTo(session.id)).toEqual([cpo.id, cpo.id, cpo.id]);
  // A fork that failed before its brief was taken: the Restart delivers the waiting brief, and adds none.
  writeFile(path.join(claudeProjectDir(cfgOf(), workdir), "sess-p.jsonl"), unfinishedSession());
  const second = await start({ name: "second" });
  await second.started;
  await parentMovedOn("a-3");
  expect((await restart(second.session)).statusCode).toBe(202);
  expect(await briefsTo(second.session.id)).toEqual([or.id]);
});

test("a carried turn whose lines took the session's own session id is caught by their uuids (D61)", async () => {
  await parentRan();
  const { session, started } = await start();
  await started;
  const p = await procOf(await handleNamed("pricing"));
  // The parent kept going after the cut: its in-flight prompt `p-2` follows the anchor in its own file.
  writeFile(
    path.join(claudeProjectDir(cfgOf(), workdir), "sess-p.jsonl"),
    `${claudeSession(ANCHOR)}${JSON.stringify({ type: "user", uuid: "p-2", sessionId: "sess-p" })}\n`,
  );
  writeFile(
    path.join(sessionProjectOf(session), "sess-b.jsonl"),
    sessionTranscript(ANCHOR, "sess-b", { foreign: "rewritten" }),
  );
  p.emit(ev.session("sess-b"), ev.turn(), ev.usage(), ev.end());
  const rt = await runtimeOf(t.app, await handleNamed("pricing"));
  await vi.waitFor(() =>
    expect(rt?.live()).toMatchObject({ errorKind: "fork_failed", lastError: CARRIED }),
  );
});

test("after a compact, the fork check still reads the source's own file: a carried line with the session's session id is caught (D61)", async () => {
  await parentRan();
  const compacted = compactedSession(ANCHOR, "summary-1");
  writeFile(path.join(claudeProjectDir(cfgOf(), workdir), "sess-p.jsonl"), compacted);
  const { session, started } = await start();
  await started;
  const p = await procOf(await handleNamed("pricing"));
  // The copy up to the summary, then the parent's running prompt carried in under the session's own session id.
  const copy = compacted.split("\n").slice(0, 5);
  writeFile(
    path.join(sessionProjectOf(session), "sess-b.jsonl"),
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
  const rt = await runtimeOf(t.app, await handleNamed("pricing"));
  await vi.waitFor(() =>
    expect(rt?.live()).toMatchObject({ errorKind: "fork_failed", lastError: CARRIED }),
  );
});

test("a fork from a sibling is checked against the sibling's own file: a carried line with the new session's session id is caught (D61)", async () => {
  await parentRan();
  const first = await start();
  await first.started;
  const p = await procOf(await handleNamed("pricing"));
  p.emit(ev.session("sess-b"), ev.turn(), ev.usage(), ev.end());
  await (await runtimeOf(t.app, await handleNamed("pricing")))?.settled();
  // The sibling's own file: a finished turn `b-1`, then its next prompt `s-2`, still running when the cut is taken.
  const siblingFile = path.join(sessionProjectOf(first.session), "sess-b.jsonl");
  writeFile(siblingFile, claudeSession("b-1"));
  const pricing = (await agentRowOf(t.app, await handleNamed("pricing"))) as AgentRecord;
  const sib = await start({
    source: pricing,
    starter: { kind: "agent", id: pricing.id },
    name: "launch",
    brief: "Plan the launch.",
  });
  await sib.started;
  const q = await procOf(await handleNamed("launch"));
  writeFile(
    siblingFile,
    `${claudeSession("b-1")}${JSON.stringify({ type: "user", uuid: "s-2", sessionId: "sess-b" })}\n`,
  );
  // The new session's file carried `s-2` under its own session id: only the sibling's file names it.
  writeFile(
    path.join(sessionProjectOf(sib.session), "sess-l.jsonl"),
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
  const rt = await runtimeOf(t.app, await handleNamed("launch"));
  await vi.waitFor(() =>
    expect(rt?.live()).toMatchObject({ errorKind: "fork_failed", lastError: CARRIED }),
  );
});

test("a restart of a session with a session of its own resumes it and never forks again (D62)", async () => {
  await parentRan();
  const { session, started } = await start();
  await started;
  const p = await procOf(await handleNamed("pricing"));
  const snapshot = path.join(sessionProjectOf(session), `${session.id}.jsonl`);
  writeFile(
    path.join(sessionProjectOf(session), "sess-b.jsonl"),
    sessionTranscript(ANCHOR, "sess-b"),
  );
  p.emit(ev.session("sess-b"), ev.turn(), ev.usage(), ev.end());
  const rt = await runtimeOf(t.app, await handleNamed("pricing"));
  await rt?.settled();
  const kept = readFileSync(snapshot, "utf8");
  await parentMovedOn("a-2");
  // An idle session's Restart hibernates it; the next message starts it again.
  expect((await restart(session)).statusCode).toBe(202);
  await rt?.settled();
  await messageSession(session);
  const pricingHandle = await handleNamed("pricing");
  await vi.waitFor(() => expect(driver.startsOf(pricingHandle)).toHaveLength(2));
  expect((driver.startsOf(await handleNamed("pricing")).at(-1) as FakeProcess).opts).toEqual({
    resumeSessionId: "sess-b",
  });
  expect(readFileSync(snapshot, "utf8")).toBe(kept);
  expect(await briefsTo(session.id)).toEqual([or.id]);
});

test('"Start a new session" on a session is refused (D60)', async () => {
  await parentRan();
  const { session, started } = await start();
  await started;
  const res = await t.app.inject({
    method: "POST",
    url: `/api/agents/${session.ref}/reset-session`,
    headers: { cookie },
  });
  expect(res.statusCode).toBe(409);
  expect(res.json().error).toMatchObject({
    code: "reset_not_allowed",
    message: "A session can't start a new session. To start fresh, end it and start a new session.",
  });
});

test("a clean first turn passes the fork check", async () => {
  await parentRan();
  const { session, started } = await start();
  await started;
  const p = await procOf(await handleNamed("pricing"));
  writeFile(
    path.join(sessionProjectOf(session), "sess-b.jsonl"),
    sessionTranscript(ANCHOR, "sess-b"),
  );
  p.emit(ev.session("sess-b"), ev.turn(), ev.usage(), ev.end());
  const rt = await runtimeOf(t.app, await handleNamed("pricing"));
  await rt?.settled();
  expect(rt?.live().status).not.toBe("errored");
  expect(p.stopped).toBe(false);
});

/** The carried fork of the session's first turn: it errors, stops and drops its session; the parent then moves on. */
async function forkCarried(session: AgentRecord) {
  const p = await procOf(session.handle);
  writeFile(
    path.join(sessionProjectOf(session), "sess-b.jsonl"),
    sessionTranscript(ANCHOR, "sess-b", { foreign: true }),
  );
  p.emit(ev.session("sess-b"), ev.turn(), ev.usage(), ev.end());
  const rt = await runtimeOf(t.app, session.handle);
  await vi.waitFor(() => expect(rt?.live()).toMatchObject({ lastError: CARRIED }));
  await rt?.settled();
  await parentMovedOn("a-2");
  return rt;
}
const sessionInfo = async (session: AgentRecord) =>
  (
    await t.app.inject({
      method: "GET",
      url: `/api/agents/${session.ref}/session-info`,
      headers: { cookie },
    })
  ).json();
/** A message from `fromId` that reached the session before anything else (it was delivered). */
async function earlierMessage(session: AgentRecord, fromId: string, body: string) {
  await t.sql`
    insert into messages (id, kind, from_id, to_id, recipient_ids, body, state, created_at)
    values (${`m-${body}`}, 'message', ${fromId}, ${session.id}, ${[session.id]}, ${body}, 'delivered', ${new Date(session.createdAt.getTime() - 1000).toISOString()})`;
}
const bodiesTo = async (id: string) =>
  (
    await t.sql<{ body: string }[]>`
      select body from messages where to_id = ${id} and kind = 'message' order by created_at`
  ).map((r) => r.body);

test("a peer message that reaches a new session before its brief: a re-fork resends the brief from its starter, and session-info names the starter", async () => {
  const dev = await t.seedAgent({ handle: "dev" });
  await parentRan();
  const { session, started } = await start();
  await started;
  await earlierMessage(session, dev.id, "Hi from dev.");
  const [brief] = await t.sql<{ id: string }[]>`
    select id from messages where to_id = ${session.id} and body = ${BRIEF}`;
  expect(await sessionInfo(session)).toMatchObject({
    startedBy: { kind: "human", name: "Or" },
    firstMessageId: brief?.id,
  });
  await forkCarried(session);
  expect((await restart(session)).statusCode).toBe(202);
  expect(await briefsTo(session.id)).toEqual([or.id, or.id]);
  expect(await bodiesTo(session.id)).toEqual(["Hi from dev.", BRIEF, BRIEF]);
});

test("a refused brief: no resend, and session-info has startedBy null", async () => {
  // The starter is archived by the time the brief goes: the router refuses its send.
  const gone = await t.seedAgent({ handle: "gone" });
  await t.sql`update agents set archived_at = now() where id = ${gone.id}`;
  const dev = await t.seedAgent({ handle: "dev" });
  await parentRan({ unfinished: true });
  const { session, started } = await start({ starter: { kind: "agent", id: gone.id } });
  await started;
  expect(await bodiesTo(session.id)).toEqual([]);
  await earlierMessage(session, dev.id, "Hi from dev.");
  expect(await sessionInfo(session)).toMatchObject({ startedBy: null, firstMessageId: null });
  // The Restart forks again and sends nothing: dev's message never stands in for the brief.
  writeFile(path.join(claudeProjectDir(cfgOf(), workdir), "sess-p.jsonl"), claudeSession(ANCHOR));
  expect((await restart(session)).statusCode).toBe(202);
  await procOf(await handleNamed("pricing"));
  expect(await bodiesTo(session.id)).toEqual(["Hi from dev."]);
});

test("a carried fork that later fails with FORK_LOST still cuts again on Restart", async () => {
  await parentRan();
  const { session, started } = await start();
  await started;
  const rt = await forkCarried(session);
  // A start with no fork to take (a Restart that didn't fork again first) fails FORK_LOST.
  await rt
    ?.restartNow({ by: "@or", force: false, changes: null, runtimeAllowed: true })
    .catch(() => undefined);
  await rt?.settled();
  expect(rt?.live()).toMatchObject({ errorKind: "fork_failed", lastError: CARRIED });
  expect(driver.startsOf(await handleNamed("pricing"))).toHaveLength(1);
  expect((await restart(session)).statusCode).toBe(202);
  const pricingHandle = await handleNamed("pricing");
  await vi.waitFor(() => expect(driver.startsOf(pricingHandle)).toHaveLength(2));
  // Cut again at the parent's current turn, not the kept snapshot that carried its turn.
  expect(
    readFileSync(path.join(sessionProjectOf(session), `${session.id}.jsonl`), "utf8"),
  ).toContain('"uuid":"a-2"');
});

test("two Restarts at once send the brief once", async () => {
  await parentRan();
  const { session, started } = await start();
  await started;
  await forkCarried(session);
  const codes = (await Promise.all([restart(session), restart(session)])).map((r) => r.statusCode);
  expect(codes).toContain(202);
  const pricingHandle = await handleNamed("pricing");
  await vi.waitFor(() => expect(driver.startsOf(pricingHandle)).toHaveLength(2));
  expect(await briefsTo(session.id)).toEqual([or.id, or.id]);
});

test("a parent archived between the start's checks and its insert refuses the start: no live session under an archived parent", async () => {
  await parentRan();
  const { resolver } = (
    t.app.sessions as unknown as { d: { resolver: { harnessOf: () => unknown } } }
  ).d;
  const real = resolver.harnessOf.bind(resolver);
  vi.spyOn(resolver, "harnessOf").mockImplementationOnce(async (...a: unknown[]) => {
    // The archive commits after the parent check, before the session's row is written.
    const [me] = await t.sql<{ ref: string }[]>`select ref from principals where id = ${or.id}`;
    await t.app.agents.archive(cpo.ref, { kind: "human", ref: me?.ref ?? "", handle: "or" });
    return (real as (...x: unknown[]) => unknown)(...a);
  });
  await expect(start()).rejects.toMatchObject({ status: 409, code: "sessions_unavailable" });
  expect(
    await t.sql`select a.id from agents a join agents p on p.id = a.reports_to
      where a.kind = 'session' and a.archived_at is null and p.archived_at is not null`,
  ).toEqual([]);
});
