import path from "node:path";
import type { Actor } from "@open-factory/shared";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { OrgRefusedError } from "../agents/errors.ts";
import { ev, FakeDriver, type FakeProcess } from "../agents/testing/fake-driver.ts";
import { insertAgent } from "../agents/testing/rows.ts";
import { callTool, mcpCall } from "../mcp/testing/mcp-client.ts";
import { agentActor } from "../principals/agent-actor.ts";
import type { AgentRecord } from "../principals/principal-store.ts";
import { SYSTEM } from "../principals/viewer.ts";
import { agentRowOf, makeTestApp, runtimeOf } from "../test/helpers.ts";
import { claudeProjectDir, claudeSession, completeTurn, writeFile } from "./testing.ts";

// B3 §8.1: ending a branch (archive), the confirm protocol and the parent cascade, against real Postgres and the
// scripted harness driver.
let t: Awaited<ReturnType<typeof makeTestApp>>;
let driver: FakeDriver;
let cookie: string;
let or: { id: string; ref: string };
let cpo: AgentRecord;
let url: string;
let parentProc: FakeProcess;

beforeEach(async () => {
  driver = new FakeDriver();
  t = await makeTestApp({ harnesses: { claude: { driver }, codex: { driver } } });
  url = `http://127.0.0.1:${t.app.agentListener.port}`;
  const me = await t.signUpUser({ handle: "or", name: "Or" });
  cookie = me.cookie;
  const [p] = await t.sql<{ ref: string }[]>`select ref from principals where id = ${me.user.id}`;
  or = { id: me.user.id, ref: p?.ref ?? "" };
  await t.seedAgent({ handle: "cpo" });
  cpo = (await agentRowOf(t.app, "cpo")) as AgentRecord;
  parentProc = await completeTurn(t, driver, {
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

const human = (): Actor => ({ kind: "human", ref: or.ref, handle: "or" });
const tokenOf = (p: FakeProcess) => p.spec.env.OPEN_FACTORY_AGENT_TOKEN as string;
const procOf = async (handle: string) => {
  await vi.waitFor(() => {
    if (!driver.startsOf(handle).length) throw new Error(`${handle} not started`);
  });
  return driver.startsOf(handle).at(-1) as FakeProcess;
};
/** A branch of cpo started by Or, whose first turn (the brief) has ended. */
async function startBranch(name: string) {
  const { branch, started } = await t.app.branches.start({
    parent: cpo,
    source: cpo,
    starter: { kind: "human", id: or.id },
    name,
    brief: `Look into ${name}.`,
  });
  await started;
  const p = await procOf(branch.handle);
  await vi.waitFor(() => expect(p.sent.length).toBeGreaterThan(0));
  p.emit(ev.session(`sess-${name}`), ev.turn(), ev.usage(), ev.end({ endEntryId: `${name}-1` }));
  await (await runtimeOf(t.app, branch.handle))?.settled();
  return { branch, p };
}
/** `archived_at` as epoch milliseconds (null while live), `archived_by` and `archived_with_parent`. */
const archivedOf = async (id: string) => {
  const [r] = await t.sql<
    { archived_at: number | null; archived_by: string | null; archived_with_parent: boolean }[]
  >`select (extract(epoch from archived_at) * 1000)::float8 as archived_at, archived_by, archived_with_parent
    from agents where id = ${id}`;
  return r;
};
/** `terminated_at` as epoch milliseconds (null while live) and `terminated_by`. */
const terminatedOf = async (id: string) => {
  const [r] = await t.sql<{ terminated_at: number | null; terminated_by: string | null }[]>`
    select (extract(epoch from terminated_at) * 1000)::float8 as terminated_at, terminated_by
    from agents where id = ${id}`;
  return r;
};
/** A spawned agent of `spawnerId`, inserted as a row (it never starts). */
async function spawnedOf(spawnerId: string, handle: string) {
  const id = `id-${handle}`;
  await insertAgent(t.sql, { id, handle, kind: "ephemeral", reportsTo: spawnerId });
  return id;
}
/** The runtime says these agents work (they never started: their rows say hibernated). */
function working(...ids: string[]) {
  const real = t.app.runtimes.statusOf.bind(t.app.runtimes);
  vi.spyOn(t.app.runtimes, "statusOf").mockImplementation((a) =>
    ids.includes(a.id) ? "working" : real(a),
  );
}

test("a branch archives itself with archive_agent: archived, archived_by itself, its process stopped, the parent's process untouched", async () => {
  const { branch, p } = await startBranch("pricing");
  const r = await callTool(url, tokenOf(p), "archive_agent", { target: `<@${branch.ref}>` });
  expect(r.isError).not.toBe(true);
  expect(JSON.parse(r.content[0]?.text ?? "")).toMatchObject({ archived: true });
  expect(await archivedOf(branch.id)).toMatchObject({
    archived_at: expect.any(Number),
    archived_by: branch.id,
    archived_with_parent: false,
  });
  expect(p.stopped).toBe(true);
  expect(parentProc.stopped).toBe(false);
  const [s] = await t.app.agents.summaries([branch.ref], SYSTEM);
  expect(s?.branch).toMatchObject({ endedHow: "handed_back", parentArchived: false });
});

test("the parent archives its branch; another non-Chief-of-Staff agent can't, and can't archive any non-branch either", async () => {
  const { branch } = await startBranch("pricing");
  await t.seedAgent({ handle: "dev" });
  await t.seedAgent({ handle: "solo" });
  const dev = await agentActor(t.app.db, (await agentRowOf(t.app, "dev"))?.id ?? "");
  await expect(t.app.agents.archive(branch.ref, dev)).rejects.toBeInstanceOf(OrgRefusedError);
  await expect(t.app.agents.archive(t.seededRef("solo"), dev)).rejects.toBeInstanceOf(
    OrgRefusedError,
  );
  // The parent may not archive itself either: that is still a human's.
  const parent = await agentActor(t.app.db, cpo.id);
  await expect(t.app.agents.archive(cpo.ref, parent)).rejects.toThrow(
    new OrgRefusedError("Ask a human to archive you."),
  );
  expect((await archivedOf(branch.id))?.archived_at).toBeNull();
  expect((await archivedOf((await agentRowOf(t.app, "solo"))?.id ?? ""))?.archived_at).toBeNull();
  await t.app.agents.archive(branch.ref, parent);
  expect(await archivedOf(branch.id)).toMatchObject({ archived_by: cpo.id });
  const [s] = await t.app.agents.summaries([branch.ref], SYSTEM);
  expect(s?.branch).toMatchObject({ endedHow: "parent" });
  // A branch_ended row from the parent to Or, who started the branch; the parent acted.
  const rows = await t.sql<{ from_id: string; to_id: string; action: Record<string, unknown> }[]>`
    select from_id, to_id, action from messages where notice = 'chat_action' and action->>'verb' = 'branch_ended'`;
  expect(rows).toEqual([
    {
      from_id: cpo.id,
      to_id: or.id,
      action: expect.objectContaining({ subject: branch.ref, actor: { kind: "agent" } }),
    },
  ]);
});

test("a Chief of Staff ends a branch for its owner: the summary and the branch_ended row both read as the owner's", async () => {
  const { branch } = await startBranch("pricing");
  await t.seedAgent({ handle: "chief" });
  await t.sql`update agents set chief_of_staff = true, reports_to = ${or.id}
    where id = (select id from principals where handle = 'chief')`;
  const chief = await agentActor(t.app.db, (await agentRowOf(t.app, "chief"))?.id ?? "");
  await t.app.agents.archive(branch.ref, chief);
  const [s] = await t.app.agents.summaries([branch.ref], SYSTEM);
  expect(s?.branch).toMatchObject({ endedHow: "human", endedByName: "Or" });
  // One row, to Or (who is both the owner and the starter: no duplicate), with Or as the human actor.
  const rows = await t.sql<{ from_id: string; to_id: string; action: Record<string, unknown> }[]>`
    select from_id, to_id, action from messages where notice = 'chat_action' and action->>'verb' = 'branch_ended'`;
  expect(rows).toEqual([
    {
      from_id: cpo.id,
      to_id: or.id,
      action: expect.objectContaining({
        subject: branch.ref,
        actor: { kind: "human", name: "Or" },
      }),
    },
  ]);
});

test("a branch's open tasks move to the parent with the parent as actor; the parent gets task_assigned and doesn't owe it", async () => {
  const { branch } = await startBranch("pricing");
  const asOr = { kind: "human" as const, id: or.id, ref: or.ref, handle: "or" };
  const open = await t.app.tasks.create(asOr, { title: "Price it", assignee: branch.ref });
  const done = await t.app.tasks.create(asOr, { title: "Old", assignee: branch.ref });
  await t.app.tasks.update(asOr, done.task.key, { status: "done" });
  const since = new Date();
  await t.app.agents.archive(branch.ref, human());
  await vi.waitFor(async () => {
    const [task] = await t.sql<{ assignee_agent_id: string }[]>`
      select assignee_agent_id from tasks where number = ${Number(open.task.key.slice(2))}`;
    expect(task?.assignee_agent_id).toBe(cpo.id);
  });
  const [kept] = await t.sql<{ assignee_agent_id: string }[]>`
    select assignee_agent_id from tasks where number = ${Number(done.task.key.slice(2))}`;
  expect(kept?.assignee_agent_id).toBe(branch.id);
  const events = await t.sql<{ actor_id: string; from: unknown; to: unknown }[]>`
    select e.actor_id, e.from_value as "from", e.to_value as "to" from task_events e join tasks k on k.id = e.task_id
    where k.number = ${Number(open.task.key.slice(2))} and e.type = 'assignee' order by e.at`;
  expect(events.at(-1)).toEqual({ actor_id: cpo.id, from: branch.id, to: cpo.id });
  const assigned = await t.sql<{ id: string }[]>`
    select id from messages where to_id = ${cpo.id} and kind = 'task_assigned' and created_at >= ${since.toISOString()}::timestamptz`;
  expect(assigned).toHaveLength(1);
  await t.sql`update messages set delivered_at = coalesce(delivered_at, now()) where id = ${assigned[0]?.id ?? ""}`;
  const { owed } = await t.app.store.loopOutcome(cpo.id, since);
  expect(owed).not.toContain(cpo.id);
});

test("a branch with a working spawned agent: confirm_required for a human and an agent; with confirm the child is terminated and the branch archived", async () => {
  const { branch } = await startBranch("pricing");
  const kid = await spawnedOf(branch.id, "cpo-pricing-kid");
  working(kid);
  await expect(t.app.agents.archive(branch.ref, human())).rejects.toMatchObject({
    status: 409,
    code: "confirm_required",
    extra: { branches: [], working: ["cpo-pricing-kid"] },
  });
  await expect(
    t.app.agents.archive(branch.ref, await agentActor(t.app.db, cpo.id)),
  ).rejects.toThrow(
    new OrgRefusedError(
      "Archiving @cpo-pricing also ends: working spawned agents @cpo-pricing-kid. Call archive_agent again with confirm: true to archive them all.",
    ),
  );
  expect((await archivedOf(branch.id))?.archived_at).toBeNull();
  await t.app.agents.archive(branch.ref, human(), { confirm: true });
  const k = await terminatedOf(kid);
  expect(k).toEqual({ terminated_at: expect.any(Number), terminated_by: null });
  expect(await archivedOf(branch.id)).toMatchObject({
    archived_at: expect.any(Number),
    archived_by: or.id,
  });
  expect(k?.terminated_at).toBeLessThanOrEqual((await archivedOf(branch.id))?.archived_at ?? 0);
});

test("a branch whose spawned agents are idle is archived without confirm; they are terminated", async () => {
  const { branch } = await startBranch("pricing");
  const kid = await spawnedOf(branch.id, "cpo-pricing-idle");
  await t.app.agents.archive(branch.ref, human());
  const k = await terminatedOf(kid);
  expect(k?.terminated_at).toEqual(expect.any(Number));
  expect((await archivedOf(branch.id))?.archived_at).toEqual(expect.any(Number));
});

test("a parent with live branches: confirm_required lists them and their working children; with confirm each branch is archived (archived_by the actor), then the parent", async () => {
  const pricing = (await startBranch("pricing")).branch;
  const hiring = (await startBranch("hiring")).branch;
  const kid = await spawnedOf(pricing.id, "cpo-pricing-kid");
  working(kid);
  const archive = (payload?: object) =>
    t.app.inject({
      method: "POST",
      url: `/api/agents/${cpo.ref}/archive`,
      headers: { cookie },
      ...(payload ? { payload } : {}),
    });
  const refused = await archive();
  expect(refused.statusCode).toBe(409);
  expect(refused.json().error).toEqual({
    code: "confirm_required",
    message:
      "Archiving @cpo also ends: branches @cpo-hiring, @cpo-pricing; working spawned agents @cpo-pricing-kid. Call archive_agent again with confirm: true to archive them all.",
    branches: ["cpo-hiring", "cpo-pricing"],
    working: ["cpo-pricing-kid"],
  });
  for (const id of [cpo.id, pricing.id, hiring.id])
    expect((await archivedOf(id))?.archived_at).toBeNull();
  const ok = await archive({ confirm: true });
  expect(ok.statusCode).toBe(200);
  const parent = await archivedOf(cpo.id);
  expect(parent).toMatchObject({ archived_by: or.id, archived_with_parent: false });
  for (const b of [pricing, hiring]) {
    const r = await archivedOf(b.id);
    expect(r).toMatchObject({ archived_by: or.id, archived_with_parent: true });
    expect(r?.archived_at).toBeLessThanOrEqual(parent?.archived_at ?? 0);
  }
  const k = await terminatedOf(kid);
  expect(k?.terminated_at).toEqual(expect.any(Number));
  const [s] = await t.app.agents.summaries([pricing.ref], SYSTEM);
  expect(s?.branch).toMatchObject({ endedHow: "with_parent", parentArchived: true });
});

test("a parent with live branches and another live report is refused with has_reports, and nothing is archived", async () => {
  const { branch } = await startBranch("pricing");
  await insertAgent(t.sql, { id: "id-cpo-rep", handle: "cpo-rep", reportsTo: cpo.id });
  await expect(t.app.agents.archive(cpo.ref, human(), { confirm: true })).rejects.toMatchObject({
    code: "has_reports",
    extra: { reports: ["cpo-rep"] },
  });
  expect((await archivedOf(cpo.id))?.archived_at).toBeNull();
  expect((await archivedOf(branch.id))?.archived_at).toBeNull();
});

test("endedHow follows archived_by", async () => {
  const add = async (handle: string, set: { by: string | null; withParent?: boolean }) => {
    const id = `id-${handle}`;
    await insertAgent(t.sql, { id, handle, kind: "branch", reportsTo: cpo.id, archived: true });
    await t.sql`update agents set archived_by = ${set.by === "self" ? id : set.by},
      archived_with_parent = ${set.withParent ?? false} where id = ${id}`;
    return (await agentRowOf(t.app, handle))?.ref ?? "";
  };
  const refs = [
    await add("cpo-self", { by: "self" }),
    await add("cpo-byparent", { by: cpo.id }),
    await add("cpo-byhuman", { by: or.id }),
    await add("cpo-idle", { by: null }),
    await add("cpo-cascade", { by: or.id, withParent: true }),
  ];
  await insertAgent(t.sql, {
    id: "id-cpo-live",
    handle: "cpo-live",
    kind: "branch",
    reportsTo: cpo.id,
  });
  refs.push((await agentRowOf(t.app, "cpo-live"))?.ref ?? "");
  const out = (await t.app.agents.summaries(refs, SYSTEM)).map((s) => s.branch);
  expect(out).toEqual([
    expect.objectContaining({ endedHow: "handed_back", parentArchived: false }),
    expect.objectContaining({ endedHow: "parent" }),
    expect.objectContaining({ endedHow: "human", endedByName: "Or" }),
    expect.objectContaining({ endedHow: "idle" }),
    expect.objectContaining({ endedHow: "with_parent" }),
    expect.not.objectContaining({ endedHow: expect.anything() }),
  ]);
});

test("archive_agent and unarchive_agent are listed for a branch and a parent that may branch; the Chief of Staff's list is unchanged", async () => {
  const { p } = await startBranch("pricing");
  const list = async (token: string) =>
    (await mcpCall(url, token, "tools/list", {})).json.result.tools as {
      name: string;
      description: string;
      inputSchema: { properties: Record<string, unknown> };
    }[];
  for (const tools of [await list(tokenOf(p)), await list(tokenOf(parentProc))]) {
    const names = tools.map((x) => x.name);
    expect(names).toContain("archive_agent");
    expect(names).toContain("unarchive_agent");
    const archive = tools.find((x) => x.name === "archive_agent");
    expect(archive?.description).toBe(
      "Archive an agent; a branch may archive itself. Refused while it has reports; the refusal names them. Archiving an agent with branches, or a branch whose spawned agents work, needs confirm: true.",
    );
    expect(Object.keys(archive?.inputSchema.properties ?? {}).sort()).toEqual([
      "confirm",
      "target",
    ]);
  }
  // A Chief of Staff lists them once, with its org tools.
  await t.seedAgent({ handle: "chief" });
  await t.sql`update agents set chief_of_staff = true, reports_to = ${or.id}
    where id = (select id from principals where handle = 'chief')`;
  const chief = await completeTurn(t, driver, {
    handle: "chief",
    ref: t.seededRef("chief"),
    cookie,
    sessionId: "sess-c",
  });
  const names = (await list(tokenOf(chief))).map((x) => x.name);
  // The same list as before B3, in order: each of the two archive tools once, and no start_branch.
  expect(names).toEqual([
    "send_message",
    "reply",
    "send_command",
    "create_task",
    "update_task",
    "list_tasks",
    "get_task",
    "comment_task",
    "restart_agent",
    "schedule_message",
    "list_schedules",
    "cancel_schedule",
    "request_handoff",
    "request_form",
    "request_access",
    "list_peers",
    "read_session",
    "list_profiles",
    "get_profile",
    "create_profile",
    "write_profile_file",
    "delete_profile",
    "list_kits",
    "get_kit",
    "create_kit",
    "write_kit_file",
    "delete_kit",
    "get_agent",
    "create_agent",
    "update_agent",
    "write_agent_file",
    "archive_agent",
    "unarchive_agent",
    "list_library",
    "create_project",
    "update_project",
    "delete_project",
    "get_factory_settings",
    "update_factory_settings",
    "delete_credential",
    "add_skill_source",
    "update_skill_source",
    "remove_skill_source",
    "rename_secret",
    "delete_secret",
    "list_org_resources",
  ]);
});
