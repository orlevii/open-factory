import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { type FactoryMessage, renderEnvelopes } from "@open-factory/harness";
import type { Actor, ChatPage } from "@open-factory/shared";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { OrgRefusedError } from "../agents/errors.ts";
import { notices } from "../agents/notices.ts";
import { ev, FakeDriver, type FakeProcess } from "../agents/testing/fake-driver.ts";
import { insertAgent } from "../agents/testing/rows.ts";
import { callTool, mcpCall } from "../mcp/testing/mcp-client.ts";
import { agentActor } from "../principals/agent-actor.ts";
import type { AgentRecord } from "../principals/principal-store.ts";
import { SYSTEM } from "../principals/viewer.ts";
import { agentRowOf, makeTestApp, runtimeOf } from "../test/helpers.ts";
import { workspaceKeysDir } from "../workspace/paths.ts";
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

test("the parent's Chat carries each branch row's actor: Or's start reads as Or's, the parent's end as an agent's", async () => {
  const { branch } = await startBranch("pricing");
  await t.app.agents.archive(branch.ref, await agentActor(t.app.db, cpo.id));
  const chat = await t.app.inject({
    method: "GET",
    url: `/api/agents/${cpo.ref}/chat`,
    headers: { cookie },
  });
  expect(chat.statusCode).toBe(200);
  const rows = (chat.json() as ChatPage).entries.flatMap((e) =>
    e.kind === "action" && e.subject === branch.ref ? [[e.verb, e.actor]] : [],
  );
  expect(rows).toEqual([
    ["branch_started", { kind: "human", name: "Or" }],
    ["branch_ended", { kind: "agent" }],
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

test("a confirmed archive whose retry finds a branch the confirm didn't cover asks again; the branches already archived stay so", async () => {
  const { branch: pricing } = await startBranch("pricing");
  const refresh = t.app.runtimes.refresh.bind(t.app.runtimes);
  vi.spyOn(t.app.runtimes, "refresh").mockImplementationOnce(async (id) => {
    // A branch started while the cascade archived pricing.
    await insertAgent(t.sql, {
      id: "id-cpo-legal",
      handle: "cpo-legal",
      kind: "branch",
      reportsTo: cpo.id,
    });
    return refresh(id);
  });
  await expect(t.app.agents.archive(cpo.ref, human(), { confirm: true })).rejects.toMatchObject({
    code: "confirm_required",
    extra: { branches: ["cpo-legal"], working: [] },
  });
  expect((await archivedOf(cpo.id))?.archived_at).toBeNull();
  expect((await archivedOf("id-cpo-legal"))?.archived_at).toBeNull();
  expect((await archivedOf(pricing.id))?.archived_at).toEqual(expect.any(Number));
});

test("the factory's idle archive skips a branch whose spawned agent works, and ends nothing", async () => {
  const { branch } = await startBranch("pricing");
  const kid = await spawnedOf(branch.id, "cpo-pricing-kid");
  working(kid);
  expect(await t.app.agents.archiveByFactory(branch.id)).toBe(false);
  expect((await archivedOf(branch.id))?.archived_at).toBeNull();
  expect((await terminatedOf(kid))?.terminated_at).toBeNull();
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

test("archive_agent and unarchive_agent are listed for a branch and a parent that may branch, and once for a Chief of Staff", async () => {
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
    expect(Object.keys(archive?.inputSchema.properties ?? {}).sort()).toEqual([
      "confirm",
      "target",
    ]);
    // Branches never have branches: the restore is an agent's own branches'.
    expect(tools.find((x) => x.name === "unarchive_agent")?.description).toContain(
      "An agent can unarchive only its own branches",
    );
  }
  // A Chief of Staff lists them once, with its org tools, and can't branch.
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
  expect(names.filter((n) => n === "archive_agent")).toHaveLength(1);
  expect(names.filter((n) => n === "unarchive_agent")).toHaveLength(1);
  expect(names).not.toContain("start_branch");
});

// B3 §8.3: what is meant for an archived branch goes to its live parent, marked; with the parent archived too, nothing
// is redirected (Q74).
/** A branch of cpo, archived by Or (its parent stays live). */
async function archivedBranch(name = "pricing") {
  const started = await startBranch(name);
  await t.app.agents.archive(started.branch.ref, human());
  return started;
}
/** The parent's newest process once it has been handed a message matching `pred`, and that message. */
async function parentGot(pred: (m: FactoryMessage) => boolean) {
  return vi.waitFor(() => {
    for (const p of [...driver.startsOf("cpo")].reverse()) {
      const m = p.sent.flat().find(pred);
      if (m) return { p, m };
    }
    throw new Error("the parent wasn't handed it");
  });
}
const mentionOfAgent = (a: { ref: string; handle: string }) => `<@${a.ref}|${a.handle}>`;
const redirectedRows = () =>
  t.sql<{ kind: string; to_id: string; redirected_from: string }[]>`
    select kind, to_id, redirected_from from messages where redirected_from is not null order by created_at`;

test("a message to an archived branch is delivered to its parent, marked, and the sender is told", async () => {
  const { branch } = await archivedBranch();
  const res = await t.app.inject({
    method: "POST",
    url: "/api/messages",
    headers: { cookie },
    payload: { to: [branch.ref], body: "Is the price final?", urgent: false },
  });
  expect(res.statusCode).toBe(202);
  const b = mentionOfAgent(branch);
  const p = mentionOfAgent(cpo);
  expect(res.json().results).toEqual([
    expect.objectContaining({
      to: b,
      status: "queued",
      deliveredTo: [p],
      note: `${b} is archived; delivered to ${p}.`,
    }),
  ]);
  expect(await redirectedRows()).toEqual([
    { kind: "message", to_id: cpo.id, redirected_from: branch.id },
  ]);
  const { m } = await parentGot((x) => x.kind === "message" && x.redirectedFrom !== undefined);
  expect(m.redirectedFrom).toBe(b);
  const text = renderEnvelopes([m]);
  expect(text).toContain(` for="${b}"`);
  expect(text).toContain(`\n(for ${b}, archived) Is the price final?\n`);
  // An agent sender is told the same.
  await t.seedAgent({ handle: "dev" });
  const dev = (await agentRowOf(t.app, "dev")) as AgentRecord;
  const sent = await t.app.router.send(
    { agentId: dev.id },
    [`<@${branch.ref}>`],
    "Numbers attached.",
    false,
  );
  expect(sent.results).toEqual([
    expect.objectContaining({
      to: b,
      delivered_to: [p],
      note: `${b} is archived; delivered to ${p}.`,
    }),
  ]);
});

test("a send naming an archived branch and its parent writes the parent one row and a line for each, in either order", async () => {
  const { branch } = await archivedBranch();
  await t.seedAgent({ handle: "dev" });
  const dev = (await agentRowOf(t.app, "dev")) as AgentRecord;
  const b = mentionOfAgent(branch);
  const p = mentionOfAgent(cpo);
  for (const [order, body] of [
    [[branch.ref, cpo.ref], "branch first"],
    [[cpo.ref, branch.ref], "parent first"],
  ] as const) {
    const sent = await t.app.router.send(
      { agentId: dev.id },
      order.map((r) => `<@${r}>`),
      body,
      false,
    );
    const lines = sent.results.map((r) => [r.to, "note" in r ? r.note : undefined]);
    const branchLine = [b, `${b} is archived; delivered to ${p}.`];
    const parentLine = [p, undefined];
    expect(lines).toEqual(
      order[0] === branch.ref ? [branchLine, parentLine] : [parentLine, branchLine],
    );
    const rows = await t.sql<{ to_id: string; recipient_ids: string[] }[]>`
      select to_id, recipient_ids from messages where body = ${body}`;
    expect(rows).toEqual([{ to_id: cpo.id, recipient_ids: [cpo.id] }]);
  }
});

test("a redirected start_failed says the redirect once, in note", async () => {
  const { branch } = await archivedBranch();
  const spy = vi.spyOn(t.app.runtimes, "deliver").mockRejectedValue(new Error("boom"));
  try {
    const res = await t.app.inject({
      method: "POST",
      url: "/api/messages",
      headers: { cookie },
      payload: { to: [branch.ref], body: "Fails to start", urgent: false },
    });
    const b = mentionOfAgent(branch);
    const p = mentionOfAgent(cpo);
    expect(res.json().results).toEqual([
      {
        to: b,
        status: "start_failed",
        id: expect.any(String),
        reason: "boom",
        deliveredTo: [p],
        note: `${b} is archived; delivered to ${p}.`,
      },
    ]);
  } finally {
    spy.mockRestore();
  }
});

test("the archived branch isn't woken", async () => {
  const { branch } = await archivedBranch();
  const starts = driver.startsOf(branch.handle).length;
  await t.app.inject({
    method: "POST",
    url: "/api/messages",
    headers: { cookie },
    payload: { to: [branch.ref], body: "Still there?", urgent: false },
  });
  await parentGot((x) => x.parts.some((part) => part.body === "Still there?"));
  await (await runtimeOf(t.app, branch.handle))?.settled();
  expect(driver.startsOf(branch.handle)).toHaveLength(starts);
  const [n] = await t.sql<{ n: number }[]>`
    select count(*)::int as n from messages where to_id = ${branch.id} and body = 'Still there?'`;
  expect(n?.n).toBe(0);
});

test("a human's message redirected to the parent, unanswered at loop end, earns the parent a reminder naming that human; an agent's doesn't", async () => {
  const { branch } = await archivedBranch();
  const reminders = (since: Date) =>
    t.sql<{ body: string }[]>`select body from messages where to_id = ${cpo.id}
      and notice = 'reminder' and created_at >= ${since.toISOString()}::timestamptz`;
  // An agent's redirected message: the parent's loop ends with no reply, and no reminder.
  await t.seedAgent({ handle: "dev" });
  const dev = (await agentRowOf(t.app, "dev")) as AgentRecord;
  const before = new Date();
  await t.app.router.send({ agentId: dev.id }, [`<@${branch.ref}>`], "FYI: numbers in.", false);
  const first = await parentGot((x) => x.parts.some((part) => part.body === "FYI: numbers in."));
  first.p.emit(ev.turn(), ev.usage(), ev.end());
  await (await runtimeOf(t.app, "cpo"))?.settled();
  expect(await reminders(before)).toEqual([]);
  // A human's: the reminder names Or.
  const since = new Date();
  await t.app.inject({
    method: "POST",
    url: "/api/messages",
    headers: { cookie },
    payload: { to: [branch.ref], body: "Is the price final?", urgent: false },
  });
  const second = await parentGot((x) =>
    x.parts.some((part) => part.body === "Is the price final?"),
  );
  second.p.emit(ev.turn(), ev.usage(), ev.end());
  await (await runtimeOf(t.app, "cpo"))?.settled();
  await vi.waitFor(async () =>
    expect((await reminders(since)).map((r) => r.body)).toEqual([
      notices.reminderText({ untold: false, owed: [await t.app.store.principalMention(or.id)] }),
    ]),
  );
});

test("a comment mentioning the archived branch on its task reaches the parent, marked, and is owed", async () => {
  const { branch } = await startBranch("pricing");
  const asOr = { kind: "human" as const, id: or.id, ref: or.ref, handle: "or" };
  const made = await t.app.tasks.create(await agentActor(t.app.db, branch.id), {
    title: "Check the price",
  });
  await t.app.agents.archive(branch.ref, human());
  const since = new Date();
  const r = await t.app.tasks.comment(asOr, made.task.key, `<@${branch.ref}> did you check it?`);
  expect(r.notReached).toEqual([]);
  expect(r.deliveredTo.map((d) => d.ref)).toEqual([cpo.ref]);
  expect(await redirectedRows()).toEqual([
    { kind: "task_comment", to_id: cpo.id, redirected_from: branch.id },
  ]);
  const { m } = await parentGot((x) => x.kind === "task_comment");
  expect(m.redirectedFrom).toBe(mentionOfAgent(branch));
  // Delivered in the parent's loop, it is owed to Or (it mentions the branch, not the parent).
  expect((await t.app.store.loopOutcome(cpo.id, since)).owed).toEqual([or.id]);
});

test("a task the archived branch created: its done notice reaches the parent, marked", async () => {
  const { branch } = await startBranch("pricing");
  const asOr = { kind: "human" as const, id: or.id, ref: or.ref, handle: "or" };
  const made = await t.app.tasks.create(await agentActor(t.app.db, branch.id), {
    title: "Check the price",
  });
  await t.app.agents.archive(branch.ref, human());
  await t.app.tasks.update(asOr, made.task.key, { status: "done" });
  expect(await redirectedRows()).toEqual([
    { kind: "task_update", to_id: cpo.id, redirected_from: branch.id },
  ]);
});

test("a schedule aimed at an archived branch fires to the parent, marked", async () => {
  const { branch } = await startBranch("pricing");
  const { item } = await t.app.schedules.create(
    { kind: "human", id: or.id },
    { target: branch.ref, cron: "0 9 * * *", timezone: "UTC", body: "Daily price check." },
  );
  await t.app.agents.archive(branch.ref, human());
  // It fires to the parent, so it reads as active (aimed at the branch still).
  expect(await t.app.schedules.get(SYSTEM, item.key)).toMatchObject({
    state: "active",
    target: { ref: branch.ref, archived: true },
  });
  await t.sql`update schedules set next_run_at = now() - interval '1 minute'
    where number = ${Number(item.key.slice(2))}`;
  await t.app.scheduler.tick();
  await t.app.scheduler.idle();
  expect(await redirectedRows()).toEqual([
    { kind: "scheduled", to_id: cpo.id, redirected_from: branch.id },
  ]);
  const { m } = await parentGot((x) => x.kind === "scheduled");
  expect(m).toMatchObject({ scheduleKey: item.key, redirectedFrom: mentionOfAgent(branch) });
});

test("when the parent is archived too, a message to the branch is refused as archived and nothing is redirected", async () => {
  const { branch } = await startBranch("pricing");
  const made = await t.app.tasks.create(await agentActor(t.app.db, branch.id), {
    title: "Check the price",
  });
  const { item } = await t.app.schedules.create(
    { kind: "human", id: or.id },
    { target: branch.ref, cron: "0 9 * * *", timezone: "UTC", body: "Daily price check." },
  );
  await t.app.agents.archive(cpo.ref, human(), { confirm: true });
  expect((await t.app.schedules.get(SYSTEM, item.key))?.state).toBe("skipped_archived");
  const res = await t.app.inject({
    method: "POST",
    url: "/api/messages",
    headers: { cookie },
    payload: { to: [branch.ref], body: "Is the price final?", urgent: false },
  });
  expect(res.json().results).toEqual([
    expect.objectContaining({
      status: "refused",
      code: "archived",
      reason: "@cpo-pricing is archived and can't receive messages.",
    }),
  ]);
  const asOr = { kind: "human" as const, id: or.id, ref: or.ref, handle: "or" };
  const r = await t.app.tasks.comment(asOr, made.task.key, `<@${branch.ref}> did you check it?`);
  expect(r.notReached).toEqual([{ name: "cpo-pricing", reason: "archived" }]);
  await t.sql`update schedules set next_run_at = now() - interval '1 minute'
    where number = ${Number(item.key.slice(2))}`;
  await t.app.scheduler.tick();
  await t.app.scheduler.idle();
  expect(await redirectedRows()).toEqual([]);
  const [n] = await t.sql<{ n: number }[]>`
    select count(*)::int as n from messages where kind = 'scheduled'`;
  expect(n?.n).toBe(0);
});

// B3 §8.2: restoring a branch (unarchive).
const restoredRows = () =>
  t.sql<{ from_id: string; to_id: string; action: Record<string, unknown> }[]>`
    select from_id, to_id, action from messages where notice = 'chat_action' and action->>'verb' = 'branch_restored'`;
const wakeReasons = async (agentId: string) =>
  (await t.app.store.after(agentId, 0, 500))
    .map((e) => e.event)
    .filter((e) => e.type === "process_started")
    .map((e) => (e as { reason?: string }).reason);

test("unarchive resumes the same session and its first input says how long it was archived", async () => {
  const { branch } = await archivedBranch();
  const starts = driver.startsOf(branch.handle).length;
  await t.sql`update agents set archived_at = now() - interval '3 days 5 hours' where id = ${branch.id}`;
  await t.app.agents.unarchive(branch.ref, human());
  expect(await archivedOf(branch.id)).toEqual({
    archived_at: null,
    archived_by: null,
    archived_with_parent: false,
  });
  await vi.waitFor(() => expect(driver.startsOf(branch.handle).length).toBe(starts + 1));
  const p = driver.startsOf(branch.handle).at(-1) as FakeProcess;
  expect(p.opts.resumeSessionId).toBe("sess-pricing");
  await vi.waitFor(() => expect(p.sent.length).toBeGreaterThan(0));
  expect(p.sent[0]).toEqual([
    expect.objectContaining({
      kind: "system",
      fromKind: "factory",
      body: "You were archived for 3 days. Files and tasks may have changed since: re-read the files before you decide.",
    }),
  ]);
  expect((await wakeReasons(branch.id)).at(-1)).toBe("unarchived");
  const [row] = await t.sql<{ notice: string }[]>`
    select notice from messages where to_id = ${branch.id} and kind = 'system' order by created_at desc limit 1`;
  expect(row?.notice).toBe("branch_restored");
  // A branch_restored row from the parent to Or, who acted (and started the branch): one, no duplicate.
  expect(await restoredRows()).toEqual([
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

/** The parent's passive `peer_joined` notes about `subjectId`, oldest first. */
const joinedNotes = (subjectId: string) =>
  t.sql<{ body: string }[]>`
    select body from messages where kind = 'peer_joined' and to_id = ${cpo.id}
      and subject_agent_id = ${subjectId} order by created_at`;

test("restoring a branch notes its parent: is back as your branch, restored by the human's name", async () => {
  const { branch } = await archivedBranch();
  await t.app.agents.unarchive(branch.ref, human());
  const bodies = (await joinedNotes(branch.id)).map((r) => r.body);
  expect(bodies.at(-1)).toBe(`<@${branch.ref}> is back as your branch, restored by Or.`);
  expect(bodies).toHaveLength(2);
});

test("a person with an empty name is restored by 'a person'", async () => {
  const { branch } = await archivedBranch();
  await t.sql`update users set name = '' where id = ${or.id}`;
  await t.app.agents.unarchive(branch.ref, human());
  expect((await joinedNotes(branch.id)).at(-1)?.body).toBe(
    `<@${branch.ref}> is back as your branch, restored by a person.`,
  );
});

test("a failed lookup of who restored still unarchives the branch, its note naming nobody", async () => {
  const { branch } = await archivedBranch();
  const svc = t.app.agents as unknown as { restorerOf(): Promise<unknown> };
  vi.spyOn(svc, "restorerOf").mockRejectedValue(new Error("db down"));
  const summary = await t.app.agents.unarchive(branch.ref, human());
  expect(summary.archivedAt).toBeNull();
  expect((await joinedNotes(branch.id)).at(-1)?.body).toBe(
    `<@${branch.ref}> is back as your branch.`,
  );
});

test("a Chief of Staff restoring a branch is named by mention in the parent's note", async () => {
  const { branch } = await archivedBranch();
  await t.seedAgent({ handle: "chief" });
  await t.sql`update agents set chief_of_staff = true, reports_to = ${or.id}
    where id = (select id from principals where handle = 'chief')`;
  const chiefRow = await agentRowOf(t.app, "chief");
  const chief = await agentActor(t.app.db, chiefRow?.id ?? "");
  await t.app.agents.unarchive(branch.ref, chief);
  const bodies = (await joinedNotes(branch.id)).map((r) => r.body);
  expect(bodies.at(-1)).toBe(
    `<@${branch.ref}> is back as your branch, restored by <@${t.seededRef("chief")}>.`,
  );
});

test("a parent restoring its own branch is told no name; a non-branch agent keeps 'joined as your report'", async () => {
  const { branch } = await archivedBranch();
  await t.app.agents.unarchive(branch.ref, await agentActor(t.app.db, cpo.id));
  expect((await joinedNotes(branch.id)).at(-1)?.body).toBe(
    `<@${branch.ref}> is back as your branch.`,
  );
  await t.seedAgent({ handle: "dev", reportsTo: cpo.id });
  const dev = (await agentRowOf(t.app, "dev")) as AgentRecord;
  await t.app.agents.archive(t.seededRef("dev"), human());
  await t.app.agents.unarchive(t.seededRef("dev"), human());
  const bodies = (await joinedNotes(dev.id)).map((r) => r.body);
  expect(bodies.at(-1)).toBe(`<@${t.seededRef("dev")}> (Test agent) joined as your report.`);
});

test("the restore notice leads its batch, ahead of an older notice left pending at archive time", async () => {
  const { branch } = await archivedBranch();
  const starts = driver.startsOf(branch.handle).length;
  const rt = await runtimeOf(t.app, branch.handle);
  await rt?.postNotice("crash", "Left over from before the archive.");
  await t.sql`update messages set created_at = now() - interval '1 hour'
    where to_id = ${branch.id} and notice = 'crash'`;
  await t.app.agents.unarchive(branch.ref, human());
  await vi.waitFor(() => expect(driver.startsOf(branch.handle).length).toBe(starts + 1));
  const p = driver.startsOf(branch.handle).at(-1) as FakeProcess;
  await vi.waitFor(() => expect(p.sent.flat().length).toBeGreaterThan(1));
  expect(p.sent.flat().map((m) => m.body)).toEqual([
    expect.stringMatching(/^You were archived for/),
    "Left over from before the archive.",
  ]);
});

test("restoring an errored branch doesn't wake it; the notice waits and rides ahead of a human's next message", async () => {
  const { branch } = await archivedBranch();
  const starts = driver.startsOf(branch.handle).length;
  const rt = await runtimeOf(t.app, branch.handle);
  // The runtime outlives the archive, so the error is set on it (and the row), as a failed start would.
  await (rt as unknown as { setErrored(m: string, k: string): Promise<void> }).setErrored(
    "boom",
    "start",
  );
  await t.app.agents.unarchive(branch.ref, human());
  await rt?.settled();
  // `unarchived` isn't one of ERRORED_WAKES: no start, and the notice stays queued.
  expect(driver.startsOf(branch.handle)).toHaveLength(starts);
  const [queued] = await t.sql<{ n: number }[]>`
    select count(*)::int as n from messages
    where to_id = ${branch.id} and notice = 'branch_restored' and delivered_at is null`;
  expect(queued?.n).toBe(1);
  const res = await t.app.inject({
    method: "POST",
    url: "/api/messages",
    headers: { cookie },
    payload: { to: [branch.ref], body: "Try again.", urgent: false },
  });
  expect(res.statusCode).toBe(202);
  await vi.waitFor(() => expect(driver.startsOf(branch.handle).length).toBe(starts + 1));
  const p = driver.startsOf(branch.handle).at(-1) as FakeProcess;
  await vi.waitFor(() => expect(p.sent.flat().length).toBeGreaterThan(1));
  const bodies = p.sent.flat().map((m) => m.body ?? m.parts?.map((x) => x.body).join(""));
  const at = (re: RegExp) => bodies.findIndex((b) => re.test(String(b)));
  expect(at(/You were archived for/)).toBeGreaterThanOrEqual(0);
  expect(at(/You were archived for/)).toBeLessThan(at(/Try again\./));
});

test("the restore notice names the largest whole unit", () => {
  const min = 60_000;
  expect(notices.branchRestored(40 * min + 59_000)).toBe(
    "You were archived for 40 minutes. Files and tasks may have changed since: re-read the files before you decide.",
  );
  expect(notices.branchRestored(5 * 60 * min + 59 * min)).toContain("archived for 5 hours.");
  expect(notices.branchRestored(3 * 24 * 60 * min + 23 * 60 * min)).toContain(
    "archived for 3 days.",
  );
  expect(notices.branchRestored(24 * 60 * min)).toContain("archived for 1 day.");
  expect(notices.branchRestored(60 * min)).toContain("archived for 1 hour.");
  expect(notices.branchRestored(10_000)).toContain("archived for 1 minute.");
});

test("the parent can restore its branch with unarchive_agent; another non-Chief-of-Staff agent can't", async () => {
  const { branch } = await archivedBranch();
  await t.seedAgent({ handle: "dev" });
  await t.seedAgent({ handle: "solo" });
  await t.app.agents.archive(t.seededRef("solo"), human());
  const dev = await agentActor(t.app.db, (await agentRowOf(t.app, "dev"))?.id ?? "");
  await expect(t.app.agents.unarchive(branch.ref, dev)).rejects.toBeInstanceOf(OrgRefusedError);
  await expect(t.app.agents.unarchive(t.seededRef("solo"), dev)).rejects.toBeInstanceOf(
    OrgRefusedError,
  );
  // The parent can't restore an agent that isn't its branch either.
  await expect(
    t.app.agents.unarchive(t.seededRef("solo"), await agentActor(t.app.db, cpo.id)),
  ).rejects.toBeInstanceOf(OrgRefusedError);
  expect((await archivedOf(branch.id))?.archived_at).toEqual(expect.any(Number));
  const r = await callTool(url, tokenOf(parentProc), "unarchive_agent", {
    target: `<@${branch.ref}>`,
  });
  expect(r.isError).not.toBe(true);
  expect(JSON.parse(r.content[0]?.text ?? "")).toMatchObject({ archived: false });
  expect(await archivedOf(branch.id)).toMatchObject({ archived_at: null, archived_by: null });
  // The parent acted: the row goes to Or, who started the branch, worded as the parent's.
  expect(await restoredRows()).toEqual([
    {
      from_id: cpo.id,
      to_id: or.id,
      action: expect.objectContaining({ subject: branch.ref, actor: { kind: "agent" } }),
    },
  ]);
});

test("a branch whose parent is archived can't be restored: parent_archived", async () => {
  const { branch } = await startBranch("pricing");
  await t.app.agents.archive(cpo.ref, human(), { confirm: true });
  const res = await t.app.inject({
    method: "POST",
    url: `/api/agents/${branch.ref}/unarchive`,
    headers: { cookie },
  });
  expect(res.statusCode).toBe(409);
  expect(res.json().error).toEqual({
    code: "parent_archived",
    message: `Restore ${mentionOfAgent(cpo)} first.`,
    parentRef: cpo.ref,
  });
  expect((await archivedOf(branch.id))?.archived_at).toEqual(expect.any(Number));
});

test("a branch's restore waits on its parent's archive in flight and is then refused: parent_archived", async () => {
  const { branch } = await archivedBranch();
  // The parent's archive, holding its row lock (as `archiveRow` does) and not yet committed.
  let commit = () => {};
  const held = new Promise<void>((r) => {
    commit = r;
  });
  let locked = () => {};
  const isLocked = new Promise<void>((r) => {
    locked = r;
  });
  const archive = t.sql.begin(async (sql) => {
    await sql`select id from agents where id = ${cpo.id} for no key update`;
    await sql`update agents set archived_at = now() where id = ${cpo.id}`;
    locked();
    await held;
  });
  await isLocked;
  const restore = t.app.agents.unarchive(branch.ref, human()).then(
    () => "restored",
    (e: { code?: string }) => e.code,
  );
  // Proof that the restore is blocked on the parent's row lock: a backend waiting on a lock, running its `for share`.
  await vi.waitFor(async () => {
    const waiting = await t.sql`
      select 1 from pg_stat_activity
      where wait_event_type = 'Lock' and query ilike '%for share%'`;
    expect(waiting.length).toBeGreaterThan(0);
  });
  commit();
  await archive;
  expect(await restore).toBe("parent_archived");
  expect((await archivedOf(branch.id))?.archived_at).toEqual(expect.any(Number));
});

test("restoring a parent doesn't restore its branches", async () => {
  const { branch } = await startBranch("pricing");
  await t.app.agents.archive(cpo.ref, human(), { confirm: true });
  const starts = driver.startsOf(branch.handle).length;
  await t.app.agents.unarchive(cpo.ref, human());
  expect((await archivedOf(cpo.id))?.archived_at).toBeNull();
  expect(await archivedOf(branch.id)).toMatchObject({
    archived_at: expect.any(Number),
    archived_with_parent: true,
  });
  expect(driver.startsOf(branch.handle)).toHaveLength(starts);
  expect(await restoredRows()).toEqual([]);
  // Now the branch itself can be restored.
  await t.app.agents.unarchive(branch.ref, human());
  expect(await archivedOf(branch.id)).toEqual({
    archived_at: null,
    archived_by: null,
    archived_with_parent: false,
  });
});

test("after unarchive, messages reach the branch again", async () => {
  const { branch } = await archivedBranch();
  await t.app.agents.unarchive(branch.ref, human());
  const p = await procOf(branch.handle);
  await vi.waitFor(() => expect(p.sent.length).toBeGreaterThan(0));
  p.emit(ev.turn(), ev.usage(), ev.end());
  await (await runtimeOf(t.app, branch.handle))?.settled();
  const res = await t.app.inject({
    method: "POST",
    url: "/api/messages",
    headers: { cookie },
    payload: { to: [branch.ref], body: "Back on it?", urgent: false },
  });
  expect(res.json().results).toEqual([
    expect.not.objectContaining({ deliveredTo: expect.anything() }),
  ]);
  const [row] = await t.sql<{ to_id: string; redirected_from: string | null }[]>`
    select to_id, redirected_from from messages where body = 'Back on it?'`;
  expect(row).toEqual({ to_id: branch.id, redirected_from: null });
  await vi.waitFor(() => {
    const got = driver
      .startsOf(branch.handle)
      .flatMap((x) => x.sent.flat())
      .some((m) => m.parts.some((part) => part.body === "Back on it?"));
    if (!got) throw new Error("the branch wasn't handed it");
  });
});

// B3 §8.5 (Q112): only a human deletes an archived branch; its own data goes, the tombstone stays, the workspace stays.
const del = (ref: string, headers: Record<string, string> = { cookie }) =>
  t.app.inject({ method: "DELETE", url: `/api/agents/${ref}`, headers });
const tombstoneOf = async (id: string) => {
  const [r] = await t.sql<
    { handle: string; ref: string; deleted: boolean; archived: boolean }[]
  >`select p.handle, p.ref, a.deleted_at is not null as deleted, a.archived_at is not null as archived
    from principals p join agents a on a.id = p.id where p.id = ${id}`;
  return r;
};
/** cpo renamed "Factory CPO" first, so its branch's stored display name is "Factory CPO · <name>" (Q64). */
async function renamedParent() {
  await t.sql`update agents set display_name = 'Factory CPO' where id = ${cpo.id}`;
  cpo = (await agentRowOf(t.app, "cpo")) as AgentRecord;
}

test("a human deletes an archived branch: its own data and config dir go, every workspace file stays, and the tasks and messages it wrote still show it as 'Factory CPO · pricing' with deleted: true; the agent envelope still says '(deleted)'", async () => {
  await renamedParent();
  const { branch } = await startBranch("pricing");
  // Q117: the web reads the stored name bare and a `deleted` flag; an agent reads the name marked " (deleted)".
  const name = "Factory CPO · pricing";
  const label = "Factory CPO · pricing (deleted)";
  const asBranch = await agentActor(t.app.db, branch.id);
  // What others hold: a message it sent to Or, a task it created and a comment it wrote.
  await t.app.router.send({ agentId: branch.id }, [`<@${or.ref}>`], "Prices are in.", false);
  const made = await t.app.tasks.create(asBranch, { title: "Check the price" });
  await t.app.tasks.comment(asBranch, made.task.key, `Started on it, <@${or.ref}>.`);
  // Its own: a loop hold with its parent, and a key file next to the owner's.
  const [lo, hi] = [branch.id, cpo.id].sort();
  await t.sql`insert into loop_holds (id, agent_a, agent_b, opened_at) values ('hold-1', ${lo ?? ""}, ${hi ?? ""}, now())`;
  const keys = workspaceKeysDir(t.factoryHome, cpo.ref);
  writeFile(path.join(keys, `${branch.ref}.json`), "{}");
  writeFile(path.join(keys, `${cpo.ref}.json`), "{}");
  const workdir = t.seededWorkdir("cpo");
  writeFile(path.join(workdir, "notes.md"), "shared work");
  const branchCfg = path.join(workdir, `.claude-config-${branch.ref}`);
  const ownerSession = path.join(
    claudeProjectDir(path.join(workdir, ".claude-config"), workdir),
    "sess-p.jsonl",
  );
  expect(existsSync(branchCfg)).toBe(true); // its snapshot lives there
  // Its `memory` entry is a link into the owner's memory folder; a file written there is the owner's.
  const ownerMemory = path.join(path.dirname(ownerSession), "memory");
  const branchMemory = path.join(claudeProjectDir(branchCfg, workdir), "memory");
  expect(lstatSync(branchMemory).isSymbolicLink()).toBe(true);
  expect(realpathSync(branchMemory)).toBe(realpathSync(ownerMemory));
  writeFile(path.join(ownerMemory, "kept.md"), "owner memory");
  const counts = async () => {
    const [c] = await t.sql<
      { turns: number; events: number; to_it: number; holds: number; from_it: number }[]
    >`select
        (select count(*)::int from turns where agent_id = ${branch.id}) as turns,
        (select count(*)::int from session_events where agent_id = ${branch.id}) as events,
        (select count(*)::int from messages where to_id = ${branch.id}) as to_it,
        (select count(*)::int from loop_holds where agent_a = ${branch.id} or agent_b = ${branch.id}) as holds,
        (select count(*)::int from messages where from_id = ${branch.id}) as from_it`;
    return c;
  };
  const before = await counts();
  expect(before).toMatchObject({
    turns: expect.any(Number),
    to_it: expect.any(Number),
    holds: 1,
  });
  expect(before?.turns).toBeGreaterThan(0);
  expect(before?.events).toBeGreaterThan(0);
  expect(before?.to_it).toBeGreaterThan(0);
  await t.app.agents.archive(branch.ref, human());
  const inboxOf = () => t.app.inject({ method: "GET", url: "/api/inbox", headers: { cookie } });
  expect((await inboxOf()).json().chats).toEqual([
    expect.objectContaining({ agent: expect.objectContaining({ ref: branch.ref }) }),
  ]);

  const res = await del(branch.ref);
  expect(res.statusCode).toBe(204);
  expect(await counts()).toEqual({
    turns: 0,
    events: 0,
    to_it: 0,
    holds: 0,
    from_it: before?.from_it,
  });
  expect(existsSync(branchCfg)).toBe(false);
  expect(existsSync(path.join(keys, `${branch.ref}.json`))).toBe(false);
  expect(existsSync(path.join(keys, `${cpo.ref}.json`))).toBe(true);
  expect(readFileSync(path.join(workdir, "notes.md"), "utf8")).toBe("shared work");
  expect(readFileSync(ownerSession, "utf8")).toBe(claudeSession("a-1"));
  // The owner's memory folder, which the branch's project linked to, is untouched.
  expect(existsSync(ownerMemory)).toBe(true);
  expect(readFileSync(path.join(ownerMemory, "kept.md"), "utf8")).toBe("owner memory");
  expect(await tombstoneOf(branch.id)).toEqual({
    handle: `~${branch.ref}`,
    ref: branch.ref,
    deleted: true,
    archived: true,
  });
  // The Chat (and Session) name a sender through the principals list: the stored name, flagged.
  const principals = await t.app.inject({
    method: "GET",
    url: `/api/principals?refs=${branch.ref}`,
    headers: { cookie },
  });
  expect(principals.json().principals).toEqual([
    expect.objectContaining({ ref: branch.ref, handle: name, name, deleted: true }),
  ]);
  // The task thread: its creator and its comment's author.
  const task = await t.app.inject({
    method: "GET",
    url: `/api/tasks/${made.task.key}`,
    headers: { cookie },
  });
  const shown = { kind: "agent", ref: branch.ref, handle: name, deleted: true };
  expect(task.json().createdBy).toEqual(shown);
  // The task list's creator too.
  const list = await t.app.inject({ method: "GET", url: "/api/tasks", headers: { cookie } });
  expect(
    list.json().tasks.find((i: { key: string }) => i.key === made.task.key)?.createdBy,
  ).toEqual(shown);
  expect(
    task
      .json()
      .activity.map((a: { type: string; author?: unknown; actor?: unknown }) => [
        a.type,
        a.author ?? a.actor,
      ]),
  ).toEqual([
    ["event", shown],
    ["comment", shown],
  ]);
  // A message row it sent: the joined row (what an envelope's from= and the Chat's sender name read) shows the
  // stored name, marked, never `~<ref>`.
  const [sent] = await t.sql<
    { id: string }[]
  >`select id from messages where from_id = ${branch.id}`;
  const joined = await t.app.store.pendingRow(sent?.id ?? "");
  expect(joined.fromHandle).toBe(label);
  // An agent reading the task gets the marked name, bare: tool results keep " (deleted)".
  const read = await callTool(url, tokenOf(parentProc), "get_task", { id: made.task.key });
  const got = JSON.parse(read.content[0]?.text ?? "");
  expect(got.created_by).toBe(label);
  expect(got.comments.map((c: { author: string }) => c.author)).toEqual([label]);
  // Or's Inbox (Q132): the comment's mention of Or is still from it, flagged, with its parent to open; its chat with
  // Or is gone, so no chat row opens nothing.
  const inbox = await inboxOf();
  expect(inbox.statusCode).toBe(200);
  expect(inbox.json().items).toContainEqual(
    expect.objectContaining({ kind: "mention", from: shown, deleted: true, parentRef: cpo.ref }),
  );
  expect(inbox.json().chats).toEqual([]);
  // Gone from every reader of the agent itself.
  expect(
    (await t.app.inject({ method: "GET", url: `/api/agents/${branch.ref}`, headers: { cookie } }))
      .statusCode,
  ).toBe(404);
  expect(
    (
      await t.app.inject({
        method: "POST",
        url: `/api/agents/${branch.ref}/unarchive`,
        headers: { cookie },
      })
    ).statusCode,
  ).toBe(404);
  expect((await del(branch.ref)).statusCode).toBe(404);
});

test("after delete, a new branch can take the same name, and the old mentions still resolve to the deleted one", async () => {
  await renamedParent();
  const { branch: old } = await archivedBranch("pricing");
  expect((await del(old.ref)).statusCode).toBe(204);
  const { branch: fresh } = await startBranch("pricing");
  expect(fresh.handle).toBe(old.handle);
  expect(fresh.ref).not.toBe(old.ref);
  const facing = await t.app.store.facing(
    { texts: [`<@${old.ref}> and <@${fresh.ref}>`] },
    await t.app.store.viewerOfAgent(cpo.id),
  );
  // An agent reads the deleted one by its stored name, bare (never `~<ref>`), and the new one as a mention.
  expect(facing.render(`<@${old.ref}> and <@${fresh.ref}>`)).toBe(
    `Factory CPO · pricing (deleted) and <@${fresh.ref}|${fresh.handle}>`,
  );
});

test("a deleted branch gets nothing redirected: a message to it is refused, a comment doesn't reach it and its schedule is skipped", async () => {
  const { branch } = await startBranch("pricing");
  const made = await t.app.tasks.create(await agentActor(t.app.db, branch.id), {
    title: "Check the price",
  });
  const { item } = await t.app.schedules.create(
    { kind: "human", id: or.id },
    { target: branch.ref, cron: "0 9 * * *", timezone: "UTC", body: "Daily price check." },
  );
  await t.app.agents.archive(branch.ref, human());
  expect((await del(branch.ref)).statusCode).toBe(204);
  const res = await t.app.inject({
    method: "POST",
    url: "/api/messages",
    headers: { cookie },
    payload: { to: [branch.ref], body: "Is the price final?", urgent: false },
  });
  expect(res.json().results).toEqual([
    expect.objectContaining({ status: "refused", code: "archived" }),
  ]);
  const asOr = { kind: "human" as const, id: or.id, ref: or.ref, handle: "or" };
  const r = await t.app.tasks.comment(asOr, made.task.key, `<@${branch.ref}> did you check it?`);
  expect(r.notReached).toEqual([expect.objectContaining({ reason: "archived" })]);
  await t.sql`update schedules set next_run_at = now() - interval '1 minute'
    where number = ${Number(item.key.slice(2))}`;
  await t.app.scheduler.tick();
  await t.app.scheduler.idle();
  expect(await redirectedRows()).toEqual([]);
  const [n] = await t.sql<{ n: number }[]>`
    select count(*)::int as n from messages where kind = 'scheduled'`;
  expect(n?.n).toBe(0);
});

test("an agent can't delete a branch", async () => {
  const { branch, p } = await archivedBranch();
  // The REST API never reads an agent's token, and the service refuses an agent actor.
  expect((await del(branch.ref, { authorization: `Bearer ${tokenOf(p)}` })).statusCode).toBe(401);
  expect(
    (await del(branch.ref, { authorization: `Bearer ${tokenOf(parentProc)}` })).statusCode,
  ).toBe(401);
  await expect(
    t.app.agents.deleteBranch(branch.ref, await agentActor(t.app.db, cpo.id)),
  ).rejects.toMatchObject({ status: 409, code: "human_only" });
  expect(await tombstoneOf(branch.id)).toMatchObject({ handle: branch.handle, deleted: false });
});

test("a live branch can't be deleted, nor an archived agent that isn't a branch", async () => {
  const { branch } = await startBranch("pricing");
  const live = await del(branch.ref);
  expect(live.statusCode).toBe(409);
  expect(live.json().error.code).toBe("not_archived");
  expect(await tombstoneOf(branch.id)).toMatchObject({ handle: branch.handle, deleted: false });
  await t.seedAgent({ handle: "solo" });
  const solo = (await agentRowOf(t.app, "solo")) as AgentRecord;
  await t.app.agents.archive(solo.ref, human());
  const other = await del(solo.ref);
  expect(other.statusCode).toBe(409);
  expect(other.json().error.code).toBe("not_a_branch");
  expect(await tombstoneOf(solo.id)).toMatchObject({ handle: "solo", deleted: false });
});

test("the Ended list has no branches; ended=branches lists the archived ones, not deleted or live", async () => {
  const { branch: kept } = await archivedBranch("pricing");
  const { branch: gone } = await archivedBranch("legal");
  await startBranch("live");
  await t.seedAgent({ handle: "solo" });
  await t.app.agents.archive(t.seededRef("solo"), human());
  expect((await del(gone.ref)).statusCode).toBe(204);
  const list = async (ended: string) =>
    (await t.app.inject({ method: "GET", url: `/api/agents?ended=${ended}`, headers: { cookie } }))
      .json()
      .agents.map((a: { ref: string }) => a.ref);
  expect(await list("only")).toEqual([t.seededRef("solo")]);
  expect(await list("branches")).toEqual([kept.ref]);
});
