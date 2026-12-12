import path from "node:path";
import { HARNESSES } from "@open-factory/shared";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ev, FakeDriver, type FakeProcess } from "../../agents/testing/fake-driver.ts";
import {
  claudeProjectDir,
  claudeSession,
  completeTurn,
  writeFile,
} from "../../branching/testing.ts";
import { agentRowOf, makeTestApp, runtimeOf } from "../../test/helpers.ts";
import { callTool, mcpCall } from "../testing/mcp-client.ts";

// B2 §7.2: start_branch(name, brief) for a live persistent agent (not a Chief of Staff) and for a branch.
let t: Awaited<ReturnType<typeof makeTestApp>>;
let driver: FakeDriver;
let cookie: string;
let url: string;
let lead: FakeProcess;

beforeEach(async () => {
  driver = new FakeDriver();
  t = await makeTestApp({ harnesses: { claude: { driver }, codex: { driver } } });
  url = `http://127.0.0.1:${t.app.agentListener.port}`;
  cookie = (await t.signUpUser({ handle: "or", name: "Or" })).cookie;
  await t.seedAgent({ handle: "cpo" });
  lead = await completeTurn(t, driver, {
    handle: "cpo",
    ref: t.seededRef("cpo"),
    cookie,
    sessionId: "sess-p",
    endEntryId: "a-1",
  });
  const workdir = t.seededWorkdir("cpo");
  writeFile(
    path.join(claudeProjectDir(path.join(workdir, ".claude-config"), workdir), "sess-p.jsonl"),
    claudeSession("a-1"),
  );
});
afterEach(() => t.close());

const tokenOf = (p: FakeProcess) => p.spec.env.OPEN_FACTORY_AGENT_TOKEN as string;
const toolNames = async (token: string) =>
  ((await mcpCall(url, token, "tools/list", {})).json.result.tools as { name: string }[]).map(
    (x) => x.name,
  );
const startBranch = async (token: string, args: object) => {
  const r = await callTool(url, token, "start_branch", args);
  const text = r.content[0]?.text ?? "";
  return { err: r.isError === true, text, json: r.isError ? undefined : JSON.parse(text) };
};
const procOf = async (handle: string) => {
  await vi.waitFor(() => {
    if (!driver.startsOf(handle).length) throw new Error(`${handle} not started`);
  });
  return driver.startsOf(handle).at(-1) as FakeProcess;
};

test("start_branch creates a branch under the caller, forked at its last completed turn, and returns at once while the caller's turn continues", async () => {
  // The caller is mid-turn: a second message opened a turn that is still running.
  await t.app.inject({
    method: "POST",
    url: "/api/messages",
    headers: { cookie },
    payload: { to: [t.seededRef("cpo")], body: "branch it", urgent: false },
  });
  await vi.waitFor(() => expect(lead.sent.length).toBeGreaterThan(1));
  lead.emit(ev.turn());
  const rt = await runtimeOf(t.app, "cpo");
  await rt?.settled();
  const r = await startBranch(tokenOf(lead), { name: "pricing", brief: "Price it." });
  expect(r.err).toBe(false);
  const branch = await agentRowOf(t.app, "cpo-pricing");
  expect(r.json).toEqual({ branch: `<@${branch?.ref}|cpo-pricing>` });
  expect(rt?.live().turnOpen).toBe(true);
  expect(branch).toMatchObject({ kind: "branch", reportsTo: lead.spec.agentId });
  // Q79: the parent acted, so the row goes to every human whose message it got in this loop (Or), in this turn.
  const actions = await t.sql<{ from_id: string; action: Record<string, unknown> }[]>`
    select from_id, action from messages where notice = 'chat_action'`;
  expect(actions).toEqual([
    {
      from_id: lead.spec.agentId,
      action: expect.objectContaining({
        verb: "branch_started",
        subject: branch?.ref,
        actor: { kind: "agent" },
        turnId: expect.any(String),
      }),
    },
  ]);
  const p = await procOf("cpo-pricing");
  expect(p.opts.fork).toEqual({ snapshotId: expect.any(String) });
  p.emit(ev.session("sess-b"));
  await vi.waitFor(async () =>
    expect((await agentRowOf(t.app, "cpo-pricing"))?.sessionId).toBe("sess-b"),
  );
  await vi.waitFor(() => expect(p.sent.length).toBe(1));
  expect(p.sent[0]?.[0]).toMatchObject({
    kind: "message",
    fromKind: "agent",
    from: expect.stringMatching(/\|cpo>$/),
    parts: [expect.objectContaining({ body: "Price it." })],
  });
});

test("a branch's start_branch makes a sibling under the original and says so", async () => {
  await startBranch(tokenOf(lead), { name: "pricing", brief: "Price it." });
  const p = await procOf("cpo-pricing");
  p.emit(ev.session("sess-b"), ev.turn(), ev.usage(), ev.end({ endEntryId: "b-1" }));
  await (await runtimeOf(t.app, "cpo-pricing"))?.settled();
  const pricing = await agentRowOf(t.app, "cpo-pricing");
  const workdir = t.seededWorkdir("cpo");
  writeFile(
    path.join(
      claudeProjectDir(path.join(workdir, `.claude-config-${pricing?.ref}`), workdir),
      "sess-b.jsonl",
    ),
    claudeSession("b-1"),
  );
  const r = await startBranch(tokenOf(p), { name: "launch", brief: "Launch it." });
  const launch = await agentRowOf(t.app, "cpo-launch");
  expect(launch).toMatchObject({ kind: "branch", reportsTo: lead.spec.agentId });
  const cpoRef = t.seededRef("cpo");
  expect(r.json).toEqual({
    branch: `<@${launch?.ref}|cpo-launch>`,
    note: `<@${launch?.ref}|cpo-launch> reports to <@${cpoRef}|cpo>, like you.`,
  });
});

test("a branch lists restart_agent and the schedule tools like a persistent agent (Q68), and start_branch", async () => {
  await startBranch(tokenOf(lead), { name: "pricing", brief: "Price it." });
  const p = await procOf("cpo-pricing");
  const names = await toolNames(tokenOf(p));
  for (const name of [
    "restart_agent",
    "schedule_message",
    "list_schedules",
    "cancel_schedule",
    "start_branch",
  ])
    expect(names, name).toContain(name);
});

test("refusals: no completed turn, a taken name", async () => {
  await startBranch(tokenOf(lead), { name: "pricing", brief: "Price it." });
  // The new branch runs; it has finished no turn of its own yet.
  const p = await procOf("cpo-pricing");
  expect(await startBranch(tokenOf(lead), { name: "pricing", brief: "Again." })).toMatchObject({
    err: true,
    text: "There's already a branch called pricing: @cpo-pricing.",
  });
  expect(await startBranch(tokenOf(p), { name: "x", brief: "y" })).toMatchObject({
    err: true,
    text: "You can branch once this turn ends.",
  });
});

test("handle_taken for an archived non-branch has no Restore tail; for an archived branch it has it", async () => {
  // An archived persistent agent holds the handle a branch named "ops" would take.
  const ops = await t.seedAgent({ handle: "cpo-ops" });
  await t.sql`update agents set archived_at = now() where id = ${ops.id}`;
  expect(await startBranch(tokenOf(lead), { name: "ops", brief: "Run it." })).toMatchObject({
    err: true,
    text: "@cpo-ops belongs to an archived agent. Choose another name.",
  });
  await t.sql`update agents set archived_at = null where id = ${ops.id}`;
  expect(await startBranch(tokenOf(lead), { name: "ops", brief: "Run it." })).toMatchObject({
    err: true,
    text: "@cpo-ops is already taken. Choose another name.",
  });
  await startBranch(tokenOf(lead), { name: "pricing", brief: "Price it." });
  await t.sql`update agents set archived_at = now() where kind = 'branch'`;
  expect(await startBranch(tokenOf(lead), { name: "pricing", brief: "Again." })).toMatchObject({
    err: true,
    text: "There's an archived branch called pricing: @cpo-pricing. Restore it with unarchive_agent, or pick another name.",
  });
});

test("a Chief of Staff, a spawned agent, or a Codex agent with branching off doesn't see start_branch", async () => {
  const token = tokenOf(lead);
  expect(await toolNames(token)).toContain("start_branch");
  await t.sql`update agents set chief_of_staff = true where id = ${lead.spec.agentId}`;
  expect(await toolNames(token)).not.toContain("start_branch");
  const boss = await t.seedAgent({ handle: "boss" });
  await t.sql`update agents set chief_of_staff = false, kind = 'ephemeral', reports_to = ${boss.id} where id = ${lead.spec.agentId}`;
  expect(await toolNames(token)).not.toContain("start_branch");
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
  url = `http://127.0.0.1:${t.app.agentListener.port}`;
  const me = await t.signUpUser({ handle: "or2" });
  await t.seedAgent({ handle: "cx", harness: "codex" });
  const cx = await completeTurn(t, off, {
    handle: "cx",
    ref: t.seededRef("cx"),
    cookie: me.cookie,
    sessionId: "thread-1",
    endEntryId: "turn-1",
  });
  expect(await toolNames(tokenOf(cx))).not.toContain("start_branch");
});
