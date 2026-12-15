import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { schema } from "@brownie/db";
import { HARNESSES, MAX_FOCUS_CHARS } from "@brownie/shared";
import { drizzle } from "drizzle-orm/postgres-js";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { AgentService, endedAgentsQuery } from "../agents/agent-service.ts";
import { CompactingError } from "../agents/errors.ts";
import { AgentEndedError } from "../agents/message-cancel.ts";
import { PolicyInputs } from "../agents/policy-inputs.ts";
import { ev, FakeDriver } from "../agents/testing/fake-driver.ts";
import { insertAgent } from "../agents/testing/rows.ts";
import { principalsByHandles } from "../principals/principal-store.ts";
import { SYSTEM } from "../principals/viewer.ts";
import { FakeDockerClient } from "../runtime/docker/testing/fake-docker.ts";
import { claudeProjectDir, claudeSession, completeTurn, writeFile } from "../sessions/testing.ts";
import { WORKSPACE_GRACE_MS } from "../spawning/lifecycle.ts";
import { makeTestApp, runtimeOf } from "../test/helpers.ts";
import { principalSql, seedTestUser, UNKNOWN_REF } from "../test/principals.ts";
import { png, zip } from "../uploads/fixtures.ts";
import { agentConfigDir, dockerDataDir, toolsDir } from "../workspace/paths.ts";

let t: Awaited<ReturnType<typeof makeTestApp>>;
let cookie: string;
const driver = new FakeDriver();
beforeAll(async () => {
  t = await makeTestApp({ harnesses: { claude: { driver } } });
  await t.seedAgent();
  cookie = (await t.signUpUser({ handle: "or" })).cookie;
});
afterAll(() => t.close());

const req = (method: "GET" | "POST" | "PUT", url: string, payload?: Record<string, unknown>) =>
  t.app.inject({
    method,
    url,
    headers: { cookie },
    ...(payload ? { payload } : {}),
  });

test("requires a signed-in user", async () => {
  expect((await t.app.inject({ method: "GET", url: "/api/agents" })).statusCode).toBe(401);
});

test("auth runs before validation: signed-out bad input is 401, not 400", async () => {
  const post = await t.app.inject({
    method: "POST",
    url: "/api/messages",
    payload: { to: [t.seededRef("dev")], body: 42 },
  });
  expect(post.statusCode).toBe(401);
  expect(post.json().error.code).toBe("unauthorized");
  const get = await t.app.inject({
    method: "GET",
    url: `/api/agents/${await t.refOf("dev")}/events?limit=abc`,
  });
  expect(get.statusCode).toBe(401);
  expect(get.json().error.code).toBe("unauthorized");
});

test("list and detail", async () => {
  const list = await req("GET", "/api/agents");
  expect(list.json()).toEqual({
    agents: [
      expect.objectContaining({
        ref: await t.refOf("dev"),
        handle: "dev",
        status: "hibernated",
        runtime: "local",
      }),
    ],
    more: false,
    running: { count: 0 },
  });
  expect((await req("GET", `/api/agents/${await t.refOf("dev")}`)).json()).toEqual({
    agent: expect.objectContaining({ ref: await t.refOf("dev"), handle: "dev" }),
    queue: [],
    lastSeq: 0,
  });
  expect((await req("GET", `/api/agents/${UNKNOWN_REF}`)).json()).toEqual({
    error: { code: "agent_not_found", message: "No agent at this ref" },
  });
});

test("GET /api/agents/:ref returns the agent with its ref and handle", async () => {
  const ref = await t.refOf("dev");
  const res = await req("GET", `/api/agents/${ref}`);
  expect(res.statusCode).toBe(200);
  expect(res.json().agent).toMatchObject({ ref, handle: "dev" });
});

test("an unloaded agent with the Browser setting on lists a sleeping browser", async () => {
  const web = await t.seedAgent({ handle: "web-list", yaml: { browser: { enabled: true } } });
  expect(await t.app.runtimes.get(web.id)).toBeUndefined();
  const listed = (await req("GET", "/api/agents")).json().agents as {
    ref: string;
    handle: string;
  }[];
  expect(listed.find((a) => a.ref === web.ref)).toMatchObject({ browser: { state: "sleeping" } });
  expect(listed.find((a) => a.handle === "dev")).toMatchObject({ browser: null });
});

describe("GET /api/agents/:ref/sessions/handle", () => {
  const check = async (ref: string, name?: string) => {
    const res = await req(
      "GET",
      `/api/agents/${ref}/sessions/handle${name === undefined ? "" : `?name=${encodeURIComponent(name)}`}`,
    );
    return { status: res.statusCode, body: res.json() };
  };

  test("gives the handle, the real name limit and no conflict for a free name", async () => {
    expect(await check(await t.refOf("dev"), "Pricing page")).toEqual({
      status: 200,
      body: { handle: "dev-pricing-page", nameLimit: 24 },
    });
  });

  test("a blank or unusable name shows the bare prefix, and a name over the limit its uncut handle", async () => {
    const ref = await t.refOf("dev");
    expect((await check(ref)).body).toEqual({ handle: "dev-", nameLimit: 24 });
    expect((await check(ref, "!!!")).body).toEqual({ handle: "dev-", nameLimit: 24 });
    expect((await check(ref, "n".repeat(30))).body).toEqual({
      handle: `dev-${"n".repeat(30)}`,
      nameLimit: 24,
    });
  });

  test("names the live or archived agent that holds the handle, with its ref", async () => {
    const dev = (await principalsByHandles(t.db, ["dev"], SYSTEM)).get("dev");
    if (!dev) throw new Error("no dev");
    await insertAgent(t.sql, {
      id: "id-dev-live",
      handle: "dev-live",
      kind: "session",
      reportsTo: dev.id,
    });
    await insertAgent(t.sql, {
      id: "id-dev-gone",
      handle: "dev-gone",
      kind: "session",
      reportsTo: dev.id,
      archived: true,
    });
    const live = await check(await t.refOf("dev"), "live");
    expect(live.body).toEqual({
      handle: "dev-live",
      nameLimit: 24,
      conflict: { state: "live", ref: await t.refOf("dev-live") },
    });
    expect((await check(await t.refOf("dev"), "GONE")).body.conflict).toEqual({
      state: "archived",
      ref: await t.refOf("dev-gone"),
    });
  });

  test("asked of a session, it checks the session's owner's handle; an unknown ref is 404", async () => {
    expect((await check(await t.refOf("dev-live"), "pricing")).body.handle).toBe("dev-pricing");
    expect((await check(UNKNOWN_REF, "x")).status).toBe(404);
  });

  test("a long parent handle lowers the limit", async () => {
    const long = await t.seedAgent({ handle: "p".repeat(30) });
    expect((await check(await t.refOf(long.handle), "x")).body).toEqual({
      handle: `${"p".repeat(30)}-x`,
      nameLimit: 9,
    });
  });
});

test("a session has no config: reading it or configuring it answers 409 session_config", async () => {
  const dev = (await principalsByHandles(t.db, ["dev"], SYSTEM)).get("dev");
  if (!dev) throw new Error("no dev");
  await insertAgent(t.sql, {
    id: "id-dev-cfg",
    handle: "dev-cfg",
    kind: "session",
    reportsTo: dev.id,
  });
  const ref = await t.refOf("dev-cfg");
  for (const [m, url, payload] of [
    ["GET", "/config", undefined],
    ["PUT", "/configure", { identity: { description: "x", version: "v" } }],
  ] as const) {
    const res = await req(m, `/api/agents/${ref}${url}`, payload);
    expect(res.statusCode, `${m} ${url}`).toBe(409);
    expect(res.json().error.code, `${m} ${url}`).toBe("session_config");
  }
});

describe("POST /api/agents/:ref/sessions and GET /api/agents/:ref/session-info", () => {
  let leadRef: string;
  beforeAll(async () => {
    await t.seedAgent({ handle: "lead-b" });
    leadRef = await t.refOf("lead-b");
    await completeTurn(t, driver, {
      handle: "lead-b",
      ref: leadRef,
      cookie,
      sessionId: "sess-lead",
      endEntryId: "a-1",
    });
    const workdir = t.seededWorkdir("lead-b");
    writeFile(
      path.join(claudeProjectDir(path.join(workdir, ".claude-config"), workdir), "sess-lead.jsonl"),
      claudeSession("a-1"),
    );
  });
  const session = (ref: string, payload: Record<string, unknown>) =>
    req("POST", `/api/agents/${ref}/sessions`, payload);

  test("starts a session from the parent's session and returns its summary; the brief is the human's message", async () => {
    const res = await session(leadRef, { name: "pricing", brief: "Price it.\nAll of it." });
    expect(res.statusCode).toBe(201);
    expect(res.json().agent).toMatchObject({
      handle: "lead-b-pricing",
      kind: "session",
      session: { name: "pricing", firstLine: "Price it.", parentRef: leadRef },
    });
    await vi.waitFor(() => expect(driver.startsOf("lead-b-pricing").length).toBe(1));
    const p = driver.startsOf("lead-b-pricing")[0];
    p?.emit(ev.session("sess-lb"));
    await vi.waitFor(() => expect(p?.sent.length).toBe(1));
    expect(p?.sent[0]?.[0]).toMatchObject({
      fromKind: "human",
      from: expect.stringMatching(/\|or>$/),
    });
    const me = (await req("GET", "/api/me")).json();
    const info = await req("GET", `/api/agents/${res.json().agent.ref}/session-info`);
    expect(info.statusCode).toBe(200);
    expect(info.json()).toEqual({
      brief: "Price it.\nAll of it.",
      startedBy: { kind: "human", name: me.name },
      startedAt: res.json().agent.session.startedAt,
      firstMessageId: p?.sent[0]?.[0]?.id,
    });
    // Asked of an agent that isn't a session.
    expect((await req("GET", `/api/agents/${leadRef}/session-info`)).statusCode).toBe(409);
  });

  test("an unnamed session gets the parent's handle and a suffix", async () => {
    const res = await session(leadRef, { brief: "Look into it." });
    expect(res.statusCode).toBe(201);
    expect(res.json().agent.handle).toMatch(/^lead-b-[a-z0-9]{5}$/);
    expect(res.json().agent.session.name).toBeNull();
  });

  test("the error contract: handle_taken, name_too_long, name_unusable, no_completed_turn, sessions_unavailable", async () => {
    await vi.waitFor(async () =>
      expect((await session(leadRef, { name: "pricing", brief: "Again." })).statusCode).toBe(409),
    );
    const taken = await session(leadRef, { name: "pricing", brief: "Again." });
    expect(taken.json().error).toMatchObject({
      code: "handle_taken",
      state: "live",
      ref: await t.refOf("lead-b-pricing"),
    });
    const long = await session(leadRef, { name: "n".repeat(25), brief: "x" });
    expect(long.statusCode).toBe(422);
    expect(long.json().error).toMatchObject({ code: "name_too_long", nameLimit: 24 });
    const bad = await session(leadRef, { name: "!!", brief: "x" });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error.code).toBe("name_unusable");
    expect((await session(leadRef, { brief: "" })).statusCode).toBe(400);
    await t.seedAgent({ handle: "fresh-b" });
    const fresh = await session(await t.refOf("fresh-b"), { brief: "x" });
    expect(fresh.statusCode).toBe(409);
    expect(fresh.json().error).toMatchObject({
      code: "no_completed_turn",
      message: "@fresh-b can start a session once it finishes a turn.",
    });
    // Or's own Chief of Staff (another human's would be hidden from Or: 404).
    const me = (await req("GET", "/api/me")).json();
    await t.sql`update agents set chief_of_staff = true, reports_to = ${me.id} where id = (select id from principals where handle = 'fresh-b')`;
    const chief = await session(await t.refOf("fresh-b"), { brief: "x" });
    expect(chief.statusCode).toBe(409);
    expect(chief.json().error.code).toBe("sessions_unavailable");
    expect((await session(UNKNOWN_REF, { brief: "x" })).statusCode).toBe(404);
  });
});

test("a handle is not an address: GET /api/agents/dev is 404", async () => {
  const res = await req("GET", "/api/agents/dev");
  expect(res.statusCode).toBe(404);
  expect(res.json().error).toEqual({ code: "agent_not_found", message: "No agent at this ref" });
});

test.each([
  ["a well-formed ref nobody holds", UNKNOWN_REF],
  ["something that isn't a ref at all", "..%2F..%2Fetc"],
])("%s is 404", async (_name, ref) => {
  const res = await req("GET", `/api/agents/${ref}/events`);
  expect(res.statusCode).toBe(404);
  expect(res.json().error).toEqual({ code: "agent_not_found", message: "No agent at this ref" });
});

test("an uppercase ref resolves to the same agent", async () => {
  const ref = await t.refOf("dev");
  const res = await req("GET", `/api/agents/${ref.toUpperCase()}`);
  expect(res.statusCode).toBe(200);
  expect(res.json().agent.ref).toBe(ref);
});

test("POST /api/messages takes refs", async () => {
  const t2 = await makeTestApp({ harnesses: { claude: { driver: new FakeDriver() } } });
  try {
    await t2.seedAgent();
    const { cookie: c2 } = await t2.signUpUser({ handle: "or-ref" });
    const ref = await t2.refOf("dev");
    const res = await t2.app.inject({
      method: "POST",
      url: "/api/messages",
      headers: { cookie: c2 },
      payload: { to: [ref], body: "by ref", urgent: false },
    });
    expect(res.statusCode).toBe(202);
    const [result] = res.json().results;
    expect(result.status).not.toBe("refused");
    expect(result.item).toMatchObject({ kind: "message", body: "by ref" });
    expect(await t2.sql`select to_id from messages where id = ${result.item.id}`).toEqual([
      { to_id: (await t2.sql`select id from principals where ref = ${ref}`)[0]?.id },
    ]);
  } finally {
    await t2.close();
  }
});

test("send, then read events back; interrupt 409 while idle, 202 with an open turn", async () => {
  const sent = await req("POST", "/api/messages", {
    to: [t.seededRef("dev")],
    body: "hello",
    urgent: false,
  });
  expect(sent.statusCode).toBe(202);
  expect(sent.json().results[0].item).toMatchObject({
    kind: "message",
    body: "hello",
    from: `<@${await t.refOf("or")}>`,
    fromKind: "human",
  });
  driver.last.emit(ev.session(), ev.turn(), ev.text("hi"), ev.usage(), ev.end());
  const rt = await runtimeOf(t.app, "dev");
  await rt?.settled();
  const page = (await req("GET", `/api/agents/${await t.refOf("dev")}/events`)).json();
  expect(page.events.map((e: { event: { type: string } }) => e.event.type)).toEqual([
    "process_started",
    "message_in",
    "session_started",
    "turn_started",
    "assistant_text",
    "usage",
    "turn_end",
    "message_in", // the end-of-loop reminder (the turn ended without an answer to the human) and its turn
    "turn_started",
    "turn_end",
  ]);
  expect(page.hasMore).toEqual({ before: false, after: false });
  expect(
    (await req("GET", `/api/agents/${await t.refOf("dev")}/events?around=3&limit=3`))
      .json()
      .events.map((e: { seq: number }) => e.seq),
  ).toEqual([2, 3, 4]);
  expect(
    (await req("GET", `/api/agents/${await t.refOf("dev")}/events?around=999`)).statusCode,
  ).toBe(404);
  const idle = await req("POST", `/api/agents/${await t.refOf("dev")}/interrupt`);
  expect(idle.statusCode).toBe(409);
  expect(idle.json().error.code).toBe("no_open_turn");
  driver.last.emit(ev.turn());
  await rt?.settled();
  expect((await req("POST", `/api/agents/${await t.refOf("dev")}/interrupt`)).statusCode).toBe(202);
});

test("interrupt during a compaction is 409 compacting", async () => {
  const rt = await runtimeOf(t.app, "dev");
  if (!rt) throw new Error("no runtime");
  const spy = vi.spyOn(rt, "interrupt").mockRejectedValueOnce(new CompactingError());
  const res = await req("POST", `/api/agents/${await t.refOf("dev")}/interrupt`);
  spy.mockRestore();
  expect(res.statusCode).toBe(409);
  expect(res.json().error).toEqual({ code: "compacting", message: "A compaction is running" });
});

test("history query edge cases", async () => {
  const both = await req("GET", `/api/agents/${await t.refOf("dev")}/events?before=3&around=3`);
  expect(both.statusCode).toBe(400);
  expect(both.json().error.code).toBe("validation_error");
  const last = (await req("GET", `/api/agents/${await t.refOf("dev")}`)).json().lastSeq as number;
  const far = (
    await req("GET", `/api/agents/${await t.refOf("dev")}/events?before=${last + 1000}&limit=2`)
  ).json();
  expect(far.events.map((e: { seq: number }) => e.seq)).toEqual([last - 1, last]);
  expect(far.hasMore).toEqual({ before: true, after: false });
  expect(
    (await req("GET", `/api/agents/${await t.refOf("dev")}/events?limit=501`)).statusCode,
  ).toBe(400);
  expect(
    (await req("GET", `/api/agents/${await t.refOf("dev")}/events?before=3&limit=2`)).json().events,
  ).toHaveLength(2);
});

test("compact is accepted and queued; a focus over the limit is 400 and queues nothing", async () => {
  const c = await req("POST", `/api/agents/${await t.refOf("dev")}/compact`, {
    focus: "keep the API",
  });
  expect(c.statusCode).toBe(202);
  expect(c.json().item).toMatchObject({ kind: "compact", focus: "keep the API" });
  expect((await req("POST", `/api/agents/${await t.refOf("dev")}/compact`, {})).statusCode).toBe(
    202,
  );
  const queued = async () =>
    ((await req("GET", `/api/agents/${await t.refOf("dev")}`)).json().queue as unknown[]).length;
  const before = await queued();
  const tooLong = await req("POST", `/api/agents/${await t.refOf("dev")}/compact`, {
    focus: "x".repeat(MAX_FOCUS_CHARS + 1),
  });
  expect(tooLong.statusCode).toBe(400);
  expect(tooLong.json().error.code).toBe("validation_error");
  expect(await queued()).toBe(before);
});

test("an archived agent refuses messages (as a result), compact and interrupt (409 agent_archived)", async () => {
  const t2 = await makeTestApp({ harnesses: { claude: { driver: new FakeDriver() } } });
  try {
    await t2.seedAgent();
    await t2.sql`update agents set archived_at = now() where id = (select id from principals where handle = 'dev')`;
    const c2 = (await t2.signUpUser({ handle: "or3" })).cookie;
    const sent = await t2.app.inject({
      method: "POST",
      url: "/api/messages",
      headers: { cookie: c2 },
      payload: { to: [t2.seededRef("dev")], body: "hi", urgent: false },
    });
    expect(sent.json().results).toEqual([
      {
        to: expect.stringMatching(/^<@[0-9a-z]{8}\|dev>$/),
        status: "refused",
        reason: "@dev is archived and can't receive messages.",
        code: "archived",
      },
    ]);
    for (const [url, payload] of [
      [`/api/agents/${await t2.refOf("dev")}/compact`, {}],
      [`/api/agents/${await t2.refOf("dev")}/interrupt`, undefined],
    ] as const) {
      const res = await t2.app.inject({
        method: "POST",
        url,
        headers: { cookie: c2 },
        ...(payload ? { payload } : {}),
      });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe("agent_archived");
    }
    const stored = await t2.sql`select count(*)::int as n from messages`;
    expect(stored[0]?.n).toBe(0);
  } finally {
    await t2.close();
  }
});

test("create takes a model and an effort into agent.yaml, and refuses an effort the harness lacks", async () => {
  const credId = randomUUID();
  await t.db.insert(schema.credentials).values({
    id: credId,
    name: "model-key",
    harness: "claude",
    kind: "oauth_token",
    valueEnc: t.app.vault.seal("tok", `credentials:${credId}`),
  });
  const body = {
    harness: "claude",
    runtime: "local",
    credential: "model-key",
    reportsTo: await t.refOf("or"),
  };
  const bad = await req("POST", "/api/agents", {
    ...body,
    handle: "tuned0",
    model: "opus",
    effort: "ultra",
  });
  expect(bad.statusCode).toBe(400);
  expect(JSON.stringify(bad.json())).toContain("doesn't support effort ultra");
  const ok = await req("POST", "/api/agents", {
    ...body,
    handle: "tuned",
    model: "opus",
    effort: "high",
  });
  expect(ok.statusCode).toBe(201);
  const yaml = readFileSync(
    path.join(agentConfigDir(t.brownieHome, ok.json().agent.ref), "agent.yaml"),
    "utf8",
  );
  expect(yaml).toMatch(/^model: opus$/m);
  expect(yaml).toMatch(/^effort: high$/m);
});

/** A Claude credential under a name the calling test owns, for the create tests that write an image or a profile. */
const addClaudeCredential = async (name: string) => {
  const id = randomUUID();
  await t.db.insert(schema.credentials).values({
    id,
    name,
    harness: "claude",
    kind: "oauth_token",
    valueEnc: t.app.vault.seal("tok", `credentials:${id}`),
  });
  return name;
};
/** A profile that sets its own model, effort, image and description, written where the profiles are read. */
const seedTunedProfile = () => {
  const dir = path.join(t.brownieHome, "profiles/tuned");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, "profile.yaml"),
    "description: Tuned.\nharness: claude\nmodel: opus\neffort: high\nimage: ghcr.io/x/y:1\n",
  );
  writeFileSync(path.join(dir, "AGENTS.md"), "# Tuned\n");
};
const agentYamlOf = (ref: string) =>
  readFileSync(path.join(agentConfigDir(t.brownieHome, ref), "agent.yaml"), "utf8");

test("create writes the image into agent.yaml", async () => {
  const credential = await addClaudeCredential("image-key");
  const ok = await req("POST", "/api/agents", {
    harness: "claude",
    runtime: "docker",
    credential,
    reportsTo: await t.refOf("or"),
    handle: "imgok",
    image: "ghcr.io/acme/agent:1",
  });
  expect(ok.statusCode).toBe(201);
  expect(agentYamlOf(ok.json().agent.ref)).toMatch(/^image: ghcr\.io\/acme\/agent:1$/m);
});

test("create refuses a malformed image on the image field", async () => {
  const credential = await addClaudeCredential("bad-image-key");
  const bad = await req("POST", "/api/agents", {
    harness: "claude",
    runtime: "docker",
    credential,
    reportsTo: await t.refOf("or"),
    handle: "imgbad",
    image: "Not An Image",
  });
  expect(bad.statusCode).toBe(400);
  expect(bad.json().error.fields.image).toBe("Not a valid image reference.");
  expect((await principalsByHandles(t.db, ["imgbad"], SYSTEM)).size).toBe(0);
});

test("create refuses an image with the local runtime", async () => {
  const credential = await addClaudeCredential("local-image-key");
  const bad = await req("POST", "/api/agents", {
    harness: "claude",
    runtime: "local",
    credential,
    reportsTo: await t.refOf("or"),
    handle: "imglocal",
    image: "ghcr.io/a/b:1",
  });
  expect(bad.statusCode).toBe(400);
  expect(bad.json().error.fields.image).toBe("Only Docker uses an image.");
});

test("null model, effort and image remove a profile's own", async () => {
  seedTunedProfile();
  const credential = await addClaudeCredential("null-key");
  const ok = await req("POST", "/api/agents", {
    profile: "tuned",
    harness: "claude",
    runtime: "docker",
    credential,
    reportsTo: await t.refOf("or"),
    handle: "nullset",
    model: null,
    effort: null,
    image: null,
  });
  expect(ok.statusCode).toBe(201);
  const yaml = agentYamlOf(ok.json().agent.ref);
  expect(yaml).not.toMatch(/^model:/m);
  expect(yaml).not.toMatch(/^effort:/m);
  expect(yaml).not.toMatch(/^image:/m);
});

test("an empty description is kept over the profile's", async () => {
  seedTunedProfile();
  const credential = await addClaudeCredential("empty-desc-key");
  const ok = await req("POST", "/api/agents", {
    profile: "tuned",
    harness: "claude",
    runtime: "docker",
    credential,
    reportsTo: await t.refOf("or"),
    handle: "emptydesc",
    description: "",
  });
  expect(ok.statusCode).toBe(201);
  const got = await req("GET", `/api/agents/${ok.json().agent.ref}`);
  expect(got.json().agent.description).toBe("");
});

test("agent management routes: create, patch, archive, unarchive, list filter, bad handles", async () => {
  const t2 = await makeTestApp({ harnesses: { claude: { driver: new FakeDriver() } } });
  try {
    const c2 = (await t2.signUpUser({ handle: "or4" })).cookie;
    const call = (method: "GET" | "POST" | "PUT" | "PATCH", url: string, payload?: object) =>
      t2.app.inject({ method, url, headers: { cookie: c2 }, ...(payload ? { payload } : {}) });
    /** An identity change through Configure's one save, at the version the page would have read. */
    const configure = async (handle: string, identity: object) => {
      const ref = await t2.refOf(handle);
      const version = (await call("GET", `/api/agents/${ref}/config`)).json().identity.version;
      return call("PUT", `/api/agents/${ref}/configure`, { identity: { ...identity, version } });
    };
    const tdir = path.join(t2.brownieHome, "profiles/lead");
    mkdirSync(tdir, { recursive: true });
    writeFileSync(
      path.join(tdir, "profile.yaml"),
      "display_name: Lead\ndescription: Leads.\nharness: claude\nruntime: local\n",
    );
    writeFileSync(path.join(tdir, "AGENTS.md"), "# Lead\n");
    const credId = randomUUID();
    await t2.db.insert(schema.credentials).values({
      id: credId,
      name: "work",
      harness: "claude",
      kind: "oauth_token",
      valueEnc: t2.app.vault.seal("tok", `credentials:${credId}`),
    });
    const or4 = await t2.refOf("or4");
    const body = {
      profile: "lead",
      handle: "boss",
      displayName: "Boss",
      description: "",
      reportsTo: or4,
      credential: "work",
    };

    const created = await call("POST", "/api/agents", body);
    expect(created.statusCode).toBe(201);
    expect(created.json().agent).toMatchObject({
      ref: await t2.refOf("boss"),
      handle: "boss",
      credential: "work",
      reportsTo: { kind: "human", ref: expect.any(String), handle: "or4" },
    });
    // The manager is required, and has to be the ref of an agent or a person who exists: a 400 on the field, nothing created.
    for (const reportsTo of [null, "", "ghost", UNKNOWN_REF]) {
      const refused = await call("POST", "/api/agents", { ...body, handle: "nobody", reportsTo });
      expect(refused.statusCode).toBe(400);
      expect(refused.json().error.fields).toHaveProperty("reportsTo");
    }
    expect((await call("GET", `/api/agents/${UNKNOWN_REF}`)).statusCode).toBe(404);
    // A disabled person and a spawned agent are not managers either: 400 on the field.
    await seedTestUser(t2.db, "off");
    await t2.sql`update users set disabled_at = now() where id = (select id from principals where handle = 'off')`;
    await t2.sql.unsafe(principalSql("boss-kid1-id", "agent", "boss-kid1"));
    await t2.sql`insert into agents (id, display_name, kind, reports_to)
      select 'boss-kid1-id', 'Kid', 'ephemeral', id
      from agents where id = (select id from principals where handle = 'boss')`;
    for (const reportsTo of [await t2.refOf("off"), await t2.refOf("boss-kid1")]) {
      const refused = await call("POST", "/api/agents", { ...body, handle: "nobody", reportsTo });
      expect(refused.statusCode).toBe(400);
      expect(refused.json().error.fields).toHaveProperty("reportsTo");
      const changed = await configure("boss", { reportsTo });
      expect(changed.statusCode).toBe(400);
      expect(changed.json().error.fields).toHaveProperty("reportsTo");
    }
    expect((await configure("boss", { reportsTo: await t2.refOf("boss") })).statusCode).toBe(400);
    await t2.sql`delete from agents where id = 'boss-kid1-id'`;
    // An uppercase ref is fine on an edit too.
    const moved = await configure("boss", { reportsTo: or4.toUpperCase() });
    expect(moved.json().agent.reportsTo).toEqual({
      kind: "human",
      ref: expect.any(String),
      handle: "or4",
    });
    const bad = await call("POST", "/api/agents", { ...body, handle: "Bad Handle" });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.fields).toHaveProperty("handle");
    expect((await call("POST", "/api/agents", body)).json().error.code).toBe("handle_taken");

    const described = await configure("boss", { description: "the boss" });
    expect(described.statusCode).toBe(200);
    expect(described.json().agent.description).toBe("the boss");
    for (const extra of [{ profile: "lead" }, { id: "other" }]) {
      const rejected = await configure("boss", { description: "x", ...extra });
      expect(rejected.statusCode).toBe(400);
      expect(rejected.json().error.code).toBe("validation_error");
    }
    // There is no PATCH of an agent: identity saves through Configure (ADR 0028, no alias).
    const gone = await call("PATCH", `/api/agents/${await t2.refOf("boss")}`, { description: "x" });
    expect(gone.statusCode).toBe(404);
    expect(
      (await call("GET", `/api/agents/${await t2.refOf("boss")}`)).json().agent.description,
    ).toBe("the boss");
    expect((await call("POST", `/api/agents/${await t2.refOf("boss")}/archive`)).statusCode).toBe(
      200,
    );
    expect(
      (await call("GET", "/api/agents?ended=only"))
        .json()
        .agents.map((a: { handle: string }) => a.handle),
    ).toEqual(["boss"]);
    expect((await call("GET", "/api/agents")).json().agents).toEqual([]);
    // The renamed parameter is a clear 400, not a silently different list.
    expect((await call("GET", "/api/agents?archived=only")).statusCode).toBe(400);
    expect(
      (await call("POST", `/api/agents/${await t2.refOf("boss")}/unarchive`)).json().agent
        .archivedAt,
    ).toBeNull();

    for (const [m, url] of [
      ["GET", "/api/agents/..%2F..%2Fetc"],
      ["GET", "/api/agents/..%2F..%2Fetc/events"],
      ["PUT", "/api/agents/..%2F..%2Fetc/configure"],
      ["POST", "/api/agents/..%2F..%2Fetc/archive"],
      ["POST", "/api/agents/..%2F..%2Fetc/unarchive"],
      ["POST", "/api/agents/..%2F..%2Fetc/compact"],
      ["POST", "/api/agents/..%2F..%2Fetc/interrupt"],
    ] as const) {
      const res = await call(
        m,
        url,
        m === "PUT"
          ? { identity: { description: "x", version: "v" } }
          : m === "POST"
            ? {}
            : undefined,
      );
      expect(res.statusCode, `${m} ${url}`).toBe(404);
      expect(res.json().error.code).toBe("agent_not_found");
    }
  } finally {
    await t2.close();
  }
});

describe("S7: terminate, workspace pin, the ended list, summary fields", () => {
  let s: Awaited<ReturnType<typeof makeTestApp>>;
  let c: string;
  let bossId: string;
  beforeAll(async () => {
    s = await makeTestApp({ harnesses: { claude: { driver: new FakeDriver() } } });
    bossId = (await s.seedAgent({ handle: "boss" })).id;
    c = (await s.signUpUser({ handle: "or7" })).cookie;
  });
  afterAll(() => s.close());

  const call = (
    method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH",
    url: string,
    payload?: object,
  ) => s.app.inject({ method, url, headers: { cookie: c }, ...(payload ? { payload } : {}) });
  /** A live spawned agent of boss, with a workdir of its own. */
  const child = async (handle: string) => {
    const id = randomUUID();
    await s.sql.unsafe(principalSql(id, "agent", handle));
    await s.sql`insert into agents (id, display_name, kind, reports_to)
      select ${id}, 'Kid', 'ephemeral', id
      from agents where id = ${bossId}`;
    mkdirSync(path.join(s.brownieHome, "agents", handle), { recursive: true });
  };

  test("terminate: 200 with the terminated summary, idempotent; 409 not_ephemeral; 404", async () => {
    await child("boss-aa11");
    const res = await call("POST", `/api/agents/${await s.refOf("boss-aa11")}/terminate`);
    expect(res.statusCode).toBe(200);
    const a = res.json().agent;
    expect(a).toMatchObject({
      handle: "boss-aa11",
      kind: "ephemeral",
      status: "terminated",
      workspacePinned: false,
      depth: 0,
    });
    expect(a.workspaceGraceEndsAt).toBe(
      new Date(Date.parse(a.terminatedAt) + WORKSPACE_GRACE_MS).toISOString(),
    );
    expect(a.workspaceDeletedAt).toBeUndefined();
    expect(a.stuck).toBeUndefined();
    const again = await call("POST", `/api/agents/${await s.refOf("boss-aa11")}/terminate`);
    expect(again.statusCode).toBe(200);
    expect(again.json().agent.terminatedAt).toBe(a.terminatedAt);

    const persistent = await call("POST", `/api/agents/${await s.refOf("boss")}/terminate`);
    expect(persistent.statusCode).toBe(409);
    expect(persistent.json().error.code).toBe("not_ephemeral");
    expect((await call("POST", `/api/agents/${UNKNOWN_REF}/terminate`)).statusCode).toBe(404);

    // Live agents only by default; the ended list holds it, flat.
    const live = (await call("GET", "/api/agents")).json();
    expect(live.agents.map((x: { handle: string }) => x.handle)).toEqual(["boss"]);
    expect(live.more).toBe(false);
    const ended = (await call("GET", "/api/agents?ended=only")).json();
    expect(ended.agents).toEqual([
      expect.objectContaining({
        handle: "boss-aa11",
        status: "terminated",
        depth: 0,
        reportsTo: { kind: "agent", ref: expect.any(String), handle: "boss" },
      }),
    ]);
    expect(ended.more).toBe(false);
  });

  test("terminating from the UI records the human", async () => {
    await child("boss-uu01");
    const res = await call("POST", `/api/agents/${await s.refOf("boss-uu01")}/terminate`);
    expect(res.statusCode).toBe(200);
    const [or7] = [...(await principalsByHandles(s.db, ["or7"], SYSTEM)).values()];
    expect(res.json().agent.terminatedBy).toEqual({ ref: or7?.ref, handle: "or7" });
    const [row] =
      await s.sql`select terminated_by from agents where id = (select id from principals where handle = 'boss-uu01')`;
    expect(row?.terminated_by).toBe(or7?.id);
  });

  test("the idle TTL records no terminator", async () => {
    await child("boss-uu02");
    const [row] =
      await s.sql`select id from agents where id = (select id from principals where handle = 'boss-uu02')`;
    await s.app.terminator.terminate(String(row?.id), null);
    const got = await call("GET", `/api/agents/${await s.refOf("boss-uu02")}`);
    expect(got.json().agent).toMatchObject({ status: "terminated", terminatedBy: null });
    const [after] =
      await s.sql`select terminated_by from agents where id = (select id from principals where handle = 'boss-uu02')`;
    expect(after?.terminated_by).toBeNull();
  });

  test("a terminated agent answers 409 agent_terminated to compact, interrupt, restart, reset-session", async () => {
    await child("boss-bb22");
    expect(
      (await call("POST", `/api/agents/${await s.refOf("boss-bb22")}/terminate`)).statusCode,
    ).toBe(200);
    for (const [url, payload] of [
      ["compact", {}],
      ["interrupt", undefined],
      ["restart", undefined],
      ["reset-session", undefined],
    ] as const) {
      const res = await call("POST", `/api/agents/${await s.refOf("boss-bb22")}/${url}`, payload);
      expect(res.statusCode, url).toBe(409);
      expect(res.json().error.code, url).toBe("agent_terminated");
    }
  });

  test("a spawned agent answers 409 ephemeral_agent to a configure, archive, unarchive", async () => {
    await child("boss-cc33");
    for (const [m, url, payload] of [
      ["PUT", "/configure", { identity: { description: "x", version: "v" } }],
      ["POST", "/archive", undefined],
      ["POST", "/unarchive", undefined],
    ] as const) {
      const res = await call(m, `/api/agents/${await s.refOf("boss-cc33")}${url}`, payload);
      expect(res.statusCode, `${m} ${url}`).toBe(409);
      expect(res.json().error.code, `${m} ${url}`).toBe("ephemeral_agent");
    }
  });

  test("workspace pin: 409 not_terminated, pin and unpin, 409 workspace_deleted", async () => {
    await child("boss-dd44");
    for (const handle of ["boss", "boss-dd44"]) {
      const res = await call("PUT", `/api/agents/${await s.refOf(handle)}/workspace-pin`);
      expect(res.statusCode, handle).toBe(409);
      expect(res.json().error.code, handle).toBe("not_terminated");
    }
    await call("POST", `/api/agents/${await s.refOf("boss-dd44")}/terminate`);
    const pinned = await call("PUT", `/api/agents/${await s.refOf("boss-dd44")}/workspace-pin`);
    expect(pinned.statusCode).toBe(200);
    expect(pinned.json().agent).toMatchObject({ workspacePinned: true });
    expect(pinned.json().agent.workspaceGraceEndsAt).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
    const unpinned = await call(
      "DELETE",
      `/api/agents/${await s.refOf("boss-dd44")}/workspace-pin`,
    );
    expect(unpinned.statusCode).toBe(200);
    expect(unpinned.json().agent).toMatchObject({ workspacePinned: false });

    await s.sql`update agents set workspace_deleted_at = now() where id = (select id from principals where handle = 'boss-dd44')`;
    for (const m of ["PUT", "DELETE"] as const) {
      const res = await call(m, `/api/agents/${await s.refOf("boss-dd44")}/workspace-pin`);
      expect(res.statusCode, m).toBe(409);
      expect(res.json().error.code, m).toBe("workspace_deleted");
    }
    const a = (await call("GET", `/api/agents/${await s.refOf("boss-dd44")}`)).json().agent;
    expect(a.workspaceDeletedAt).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
    expect(a.workspaceGraceEndsAt).toBeUndefined();
    expect((await call("PUT", `/api/agents/${UNKNOWN_REF}/workspace-pin`)).statusCode).toBe(404);
  });

  test("the pin waits for a deletion in progress (the workspace lock), then answers 409 workspace_deleted", async () => {
    await child("boss-ee55");
    await call("POST", `/api/agents/${await s.refOf("boss-ee55")}/terminate`);
    const [row] =
      await s.sql`select id from agents where id = (select id from principals where handle = 'boss-ee55')`;
    const id = row?.id as string;
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let checked!: () => void;
    const reached = new Promise<void>((r) => {
      checked = r;
    });
    const order: string[] = [];
    // The check reads the pin, then waits at the gate while holding the lock: a pin that didn't take the lock would
    // commit here and still lose its workspace.
    const deletion = s.app.workspace.deleteWorkspace(
      await s.refOf("boss-ee55"),
      async () => {
        const [r] = await s.sql`select workspace_pinned from agents where id = ${id}`;
        checked();
        await gate;
        return r?.workspace_pinned === false;
      },
      async () => {
        await s.sql`update agents set workspace_deleted_at = now() where id = ${id}`;
        order.push("deleted");
      },
    );
    await reached;
    const pin = call("PUT", `/api/agents/${await s.refOf("boss-ee55")}/workspace-pin`).then((r) => {
      order.push("pin");
      return r;
    });
    // The pin route is waiting on the lock: give it every chance to run ahead.
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    expect(order).toEqual([]);
    release();
    expect(await deletion).toBe(true);
    const res = await pin;
    expect(order).toEqual(["deleted", "pin"]);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("workspace_deleted");
    const [after] = await s.sql`select workspace_pinned from agents where id = ${id}`;
    expect(after?.workspace_pinned).toBe(false);
  });

  test("a terminated agent whose stop failed is stuck, loaded or not", async () => {
    const ffId = randomUUID();
    await s.sql.unsafe(principalSql(ffId, "agent", "boss-ff66"));
    await s.sql`insert into agents (id, display_name, kind, reports_to,
        terminated_at, terminated_by, status, error_kind, last_error)
      select ${ffId}, 'Kid', 'ephemeral', id,
        now(), null, 'errored', 'stop_failed', 'x'
      from agents where id = ${bossId}`;
    const listed = (await call("GET", "/api/agents?ended=only")).json().agents;
    expect(listed.find((a: { handle: string }) => a.handle === "boss-ff66")).toMatchObject({
      status: "terminated",
      stuck: true,
    });
    // The detail loads its runtime: no process, no stop under way, so still stuck.
    expect(
      (await call("GET", `/api/agents/${await s.refOf("boss-ff66")}`)).json().agent,
    ).toMatchObject({
      status: "terminated",
      stuck: true,
    });
  });
});

describe("S7: the ended list is bounded", () => {
  let s: Awaited<ReturnType<typeof makeTestApp>>;
  let c: string;
  beforeAll(async () => {
    s = await makeTestApp({ harnesses: { claude: { driver: new FakeDriver() } } });
    await s.seedAgent({ handle: "boss" });
    c = (await s.signUpUser({ handle: "or8" })).cookie;
  });
  afterAll(() => s.close());
  const get = (url: string) => s.app.inject({ method: "GET", url, headers: { cookie: c } });
  /** `n` archived agents, `old-<i>`, the higher `i` the older. */
  const archived = async (n: number, from = 0) => {
    return s.sql`with ids as (
        select gen_random_uuid()::text as id, i from generate_series(${from}::int, ${from + n - 1}::int) i
      ), p as (
        insert into principals (id, kind, handle, ref)
        select id, 'agent', 'old-' || i, substr(md5(id), 1, 8) from ids
      )
      insert into agents (id, display_name, reports_to, archived_at)
      select ids.id, 'Old', reports_to,
             now() - make_interval(hours => 1 + ids.i)
      from agents, ids where agents.id = (select id from principals where handle = 'boss')`;
  };

  test("newest end first, archived and terminated together; at most 200 with more", async () => {
    await archived(199);
    const newId = randomUUID();
    await s.sql.unsafe(principalSql(newId, "agent", "boss-new1"));
    await s.sql`insert into agents (id, display_name, kind, reports_to, terminated_at, terminated_by)
      select ${newId}, 'Kid', 'ephemeral', id, now(), null
      from agents where id = (select id from principals where handle = 'boss')`;
    let r = (await get("/api/agents?ended=only")).json();
    expect(r.agents).toHaveLength(200);
    expect(r.more).toBe(false);
    expect(r.agents[0]).toMatchObject({ handle: "boss-new1", status: "terminated", depth: 0 });
    expect(r.agents[1].handle).toBe("old-0");
    expect(r.agents[199].handle).toBe("old-198");
    await archived(1, 199);
    r = (await get("/api/agents?ended=only")).json();
    expect(r.agents).toHaveLength(200);
    expect(r.more).toBe(true);
    expect(r.agents[199].handle).toBe("old-198");
    expect(
      (await get("/api/agents")).json().agents.map((a: { handle: string }) => a.handle),
    ).toEqual(["boss"]);
  });

  test("the ended query is served by agents_ended_idx", async () => {
    const q = endedAgentsQuery(s.db, SYSTEM).toSQL();
    const plan = await s.sql.begin(async (tx) => {
      // A near-empty table would otherwise pick a seq scan (or a bitmap scan plus a sort); with both off, a plan
      // without a Sort shows the index serves the ORDER BY too, not just the WHERE.
      await tx`set local enable_seqscan = off`;
      await tx`set local enable_bitmapscan = off`;
      return tx.unsafe(`explain ${q.sql}`, q.params as never[]);
    });
    const text = plan.map((p) => String(p["QUERY PLAN"])).join("\n");
    expect(text).toContain("Index Scan using agents_ended_idx");
    expect(text).not.toMatch(/\bSort\b/);
  });

  test("list() reads only the rows it shows, their managers and live reports", async () => {
    const queries: string[] = [];
    const db = drizzle(s.sql, { schema, logger: { logQuery: (q) => queries.push(q) } });
    const svc = new AgentService({
      db,
      profiles: s.app.profiles,
      kits: s.app.kits,
      workspace: s.app.workspace,
      lock: s.app.workspaceLock,
      runtimes: s.app.runtimes,
      log: s.app.log,
      router: s.app.router,
      bus: s.app.bus,
      configs: s.app.configStore,
      localRuntimeAllowed: () => true,
      harnesses: {
        get: () =>
          ({ label: "Claude Code", harnessCapabilities: HARNESSES.claude.capabilities }) as never,
        installed: () => true,
      },
      policy: new PolicyInputs({ db }),
      publishPrincipal: s.app.publishPrincipal,
    });
    for (const ended of ["exclude", "only"] as const) {
      queries.length = 0;
      await svc.list(ended, SYSTEM);
      const unscoped = queries.filter((q) => /from "agents"/.test(q) && !/ where /.test(q));
      expect(unscoped, ended).toEqual([]);
    }
    queries.length = 0;
    await svc.summary(await s.refOf("old-5"), SYSTEM);
    expect(queries.filter((q) => /from "agents"/.test(q) && !/ where /.test(q))).toEqual([]);
  });
});

describe("U3 §6.4: cancel and restore a held message", () => {
  let s: Awaited<ReturnType<typeof makeTestApp>>;
  const drv = new FakeDriver();
  let or: { cookie: string; id: string };
  let sam: { cookie: string; id: string };
  beforeAll(async () => {
    s = await makeTestApp({ harnesses: { claude: { driver: drv } } });
    await s.seedAgent();
    const a = await s.signUpUser({ handle: "or6" });
    const b = await s.signUpUser({ handle: "sam6" });
    or = { cookie: a.cookie, id: a.user.id };
    sam = { cookie: b.cookie, id: b.user.id };
  });
  afterAll(() => s.close());

  const call = (
    who: { cookie: string },
    method: "GET" | "POST" | "DELETE",
    url: string,
    payload?: object,
  ) =>
    s.app.inject({ method, url, headers: { cookie: who.cookie }, ...(payload ? { payload } : {}) });
  const settled = async () => (await runtimeOf(s.app, "dev"))?.settled();

  /** A message sent while a Stop's hold is on: queued, unwritten. */
  async function held(body: string): Promise<string> {
    if (!drv.starts.length) {
      await call(or, "POST", "/api/messages", {
        to: [s.seededRef("dev")],
        body: "work",
        urgent: false,
      });
      drv.last.emit(ev.session(), ev.turn());
      await settled();
      expect(
        (await call(or, "POST", `/api/agents/${await s.refOf("dev")}/interrupt`)).statusCode,
      ).toBe(202);
    }
    const res = await call(or, "POST", "/api/messages", {
      to: [s.seededRef("dev")],
      body,
      urgent: false,
    });
    expect(res.json().results[0].item).toMatchObject({ body, waitReason: "stopping" });
    return res.json().results[0].item.id;
  }

  test("the sender cancels (200 with the item); another user gets 403; the lookup reports cancelled", async () => {
    const id = await held("hold me");
    const other = await call(sam, "DELETE", `/api/agents/${await s.refOf("dev")}/queue/${id}`);
    expect(other.statusCode).toBe(403);
    expect(other.json().error.code).toBe("not_sender");
    const res = await call(or, "DELETE", `/api/agents/${await s.refOf("dev")}/queue/${id}`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      item: expect.objectContaining({ id, body: "hold me", from: `<@${await s.refOf("or6")}>` }),
    });
    // A second DELETE (another tab, a retry) is idempotent: 200 with the same item, never "already delivered".
    const again = await call(or, "DELETE", `/api/agents/${await s.refOf("dev")}/queue/${id}`);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({ item: expect.objectContaining({ id, body: "hold me" }) });
    expect((await call(or, "GET", `/api/messages/${id}`)).json()).toMatchObject({
      id,
      state: "cancelled",
    });
    expect((await call(or, "GET", `/api/agents/${await s.refOf("dev")}`)).json().queue).toEqual([]);
  });

  test("restore is 204 and puts it back; another user's restore is 403; unknown agent is 404", async () => {
    const id = await held("undo me");
    expect(
      (await call(or, "DELETE", `/api/agents/${await s.refOf("dev")}/queue/${id}`)).statusCode,
    ).toBe(200);
    const other = await call(
      sam,
      "POST",
      `/api/agents/${await s.refOf("dev")}/queue/${id}/restore`,
    );
    expect(other.statusCode).toBe(403);
    expect(other.json().error.code).toBe("not_sender");
    const res = await call(or, "POST", `/api/agents/${await s.refOf("dev")}/queue/${id}/restore`);
    expect(res.statusCode).toBe(204);
    expect((await call(or, "GET", `/api/agents/${await s.refOf("dev")}`)).json().queue).toEqual([
      expect.objectContaining({ id, body: "undo me" }),
    ]);
    expect((await call(or, "GET", `/api/messages/${id}`)).json().state).toBe("pending");
    expect((await call(or, "DELETE", `/api/agents/${UNKNOWN_REF}/queue/${id}`)).statusCode).toBe(
      404,
    );
    // Cleanup for the next test: cancel it again.
    expect(
      (await call(or, "DELETE", `/api/agents/${await s.refOf("dev")}/queue/${id}`)).statusCode,
    ).toBe(200);
  });

  test("restore on an ended agent is 409 agent_ended", async () => {
    const rt = await runtimeOf(s.app, "dev");
    if (!rt) throw new Error("no runtime");
    const spy = vi.spyOn(rt, "restoreQueued").mockRejectedValueOnce(new AgentEndedError("dev"));
    const res = await call(or, "POST", `/api/agents/${await s.refOf("dev")}/queue/x/restore`);
    spy.mockRestore();
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("agent_ended");
  });

  test("both routes log an audit line with the user, the agent and the message", async () => {
    const id = await held("audit me");
    const info = vi.spyOn(s.app.log, "info");
    try {
      await call(sam, "DELETE", `/api/agents/${await s.refOf("dev")}/queue/${id}`);
      await call(or, "DELETE", `/api/agents/${await s.refOf("dev")}/queue/${id}`);
      await call(or, "POST", `/api/agents/${await s.refOf("dev")}/queue/${id}/restore`);
      const lines = info.mock.calls.map(([obj, msg]) => [obj, msg]);
      expect(lines).toContainEqual([
        { user: sam.id, agent: s.seededRef("dev"), messageId: id, refused: "not_sender" },
        "queued message cancel refused",
      ]);
      expect(lines).toContainEqual([
        { user: or.id, agent: s.seededRef("dev"), messageId: id },
        "queued message cancel",
      ]);
      expect(lines).toContainEqual([
        { user: or.id, agent: s.seededRef("dev"), messageId: id },
        "queued message restore",
      ]);
    } finally {
      info.mockRestore();
    }
  });
});

describe("U3 §13.2: clientMessageId dedupe on POST /messages", () => {
  let s: Awaited<ReturnType<typeof makeTestApp>>;
  const drv = new FakeDriver();
  let or: string;
  let sam: string;
  beforeAll(async () => {
    s = await makeTestApp({ harnesses: { claude: { driver: drv } } });
    await s.seedAgent();
    or = (await s.signUpUser({ handle: "or8" })).cookie;
    sam = (await s.signUpUser({ handle: "sam8" })).cookie;
  });
  afterAll(() => s.close());

  const post = (cookie: string, payload: object) =>
    s.app.inject({
      method: "POST",
      url: "/api/messages",
      headers: { cookie },
      payload: { to: [s.seededRef("dev")], urgent: false, ...payload },
    });
  const rows = async (cid: string) =>
    s.sql`select id, from_id from messages where client_message_id = ${cid}`;
  const sends = () => drv.starts.flatMap((p) => p.writes.filter((w) => w.kind === "send"));
  const settled = async () => (await runtimeOf(s.app, "dev"))?.settled();

  test("the same id twice: one row per recipient, the same 202 body, echoed on the item", async () => {
    const cid = randomUUID();
    const first = await post(or, { body: "once", clientMessageId: cid });
    expect(first.statusCode).toBe(202);
    expect(first.json().results[0].item).toMatchObject({ body: "once", clientMessageId: cid });
    const before = sends().length;
    const second = await post(or, { body: "once", clientMessageId: cid });
    expect(second.statusCode).toBe(202);
    expect(second.json()).toEqual(first.json());
    expect(await rows(cid)).toHaveLength(1);
    expect(sends()).toHaveLength(before); // nothing queued or delivered again
  });

  test("the same id twice to two recipients: one row each, the same 202 body, nothing written twice", async () => {
    // Its own app: a second agent's process would become the driver's last one.
    const t2 = await makeTestApp({ harnesses: { claude: { driver: new FakeDriver() } } });
    try {
      await t2.seedAgent();
      await t2.seedAgent({ handle: "ops" });
      const c2 = (await t2.signUpUser({ handle: "or9" })).cookie;
      const send = () =>
        t2.app.inject({
          method: "POST",
          url: "/api/messages",
          headers: { cookie: c2 },
          payload: {
            to: [t2.seededRef("dev"), t2.seededRef("ops")],
            body: "twice",
            clientMessageId: cid,
          },
        });
      const cid = randomUUID();
      const first = await send();
      expect(first.json().results).toHaveLength(2);
      const again = await send();
      expect(again.statusCode).toBe(202);
      expect(again.json()).toEqual(first.json());
      expect(
        await t2.sql`select to_id from messages where client_message_id = ${cid}`,
      ).toHaveLength(2);
    } finally {
      await t2.close();
    }
  });

  test("the same id much later (written, its turn over) still answers the original 202, no new row", async () => {
    const cid = randomUUID();
    const first = await post(or, { body: "later", clientMessageId: cid });
    drv.last.emit(ev.session(), ev.turn(), ev.usage(), ev.end());
    await settled();
    const before = sends().length;
    const again = await post(or, { body: "a retry with other text", clientMessageId: cid });
    expect(again.statusCode).toBe(202);
    expect(again.json().results[0].item).toEqual(first.json().results[0].item);
    expect(await rows(cid)).toHaveLength(1);
    expect(sends()).toHaveLength(before);
  });

  test("the same id from a different sender is a new row", async () => {
    const cid = randomUUID();
    const a = await post(or, { body: "mine", clientMessageId: cid });
    const b = await post(sam, { body: "theirs", clientMessageId: cid });
    expect(b.statusCode).toBe(202);
    expect(b.json().results[0].item.id).not.toBe(a.json().results[0].item.id);
    expect(b.json().results[0].item).toMatchObject({
      body: "theirs",
      from: `<@${await s.refOf("sam8")}>`,
      clientMessageId: cid,
    });
    expect(await rows(cid)).toHaveLength(2);
  });

  test("concurrency: two simultaneous POSTs with the same id make one row and one delivery", async () => {
    await settled();
    const cid = randomUUID();
    const before = sends().length;
    const [x, y] = await Promise.all([
      post(or, { body: "race", clientMessageId: cid }),
      post(or, { body: "race", clientMessageId: cid }),
    ]);
    await settled();
    expect([x.statusCode, y.statusCode]).toEqual([202, 202]);
    expect(x.json()).toEqual(y.json());
    expect(await rows(cid)).toHaveLength(1);
    const written = sends()
      .slice(before)
      .flatMap((w) => (w.kind === "send" ? w.messages : []))
      .filter((m) => m.clientMessageId === cid);
    expect(written).toHaveLength(1);
  });

  test("without an id nothing is deduped", async () => {
    await post(or, { body: "plain" });
    await post(or, { body: "plain" });
    const n = await s.sql`select count(*)::int as n from messages where body = 'plain'`;
    expect(n[0]?.n).toBe(2);
  });
});

describe("U3 §13.3: stored commands and GET /api/agents/:ref/commands", () => {
  let s: Awaited<ReturnType<typeof makeTestApp>>;
  const drv = new FakeDriver();
  let cookie: string;
  beforeAll(async () => {
    s = await makeTestApp({ harnesses: { claude: { driver: drv } } });
    // A Library skill is a host skill folder, which a start links into the workdir.
    const skill = path.join(s.hostSkillsDir, "research");
    mkdirSync(skill, { recursive: true });
    writeFileSync(path.join(skill, "SKILL.md"), "---\nname: research\ndescription: x\n---\n");
    await s.seedAgent({ yaml: { skills: ["research"] } });
    cookie = (await s.signUpUser({ handle: "or13" })).cookie;
  });
  afterAll(() => s.close());
  const get = (signedIn = true) =>
    s.app.inject({
      method: "GET",
      url: `/api/agents/${s.seededRef("dev")}/commands`,
      ...(signedIn ? { headers: { cookie } } : {}),
    });
  const list = [
    { name: "research", description: "Research a topic (project)", argumentHint: "[topic]" },
    { name: "model", description: "Set the AI model", argumentHint: "<model>", builtin: true },
    {
      name: "usage",
      description: "Show session cost",
      argumentHint: "",
      builtin: true,
      aliases: ["cost", "stats"],
    },
    { name: "batch", description: "Plan a large change", argumentHint: "", builtin: true },
  ];

  test("signed out is 401; an unknown agent is 404", async () => {
    expect((await get(false)).statusCode).toBe(401);
    const res = await s.app.inject({
      method: "GET",
      url: `/api/agents/${UNKNOWN_REF}/commands`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("agent_not_found");
  });

  test("a never-started Codex agent lists only its own compact command, not Claude's built-ins", async () => {
    await s.seedAgent({ handle: "cdx", harness: "codex" });
    const res = await s.app.inject({
      method: "GET",
      url: `/api/agents/${s.seededRef("cdx")}/commands`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ source: "profile" });
    expect(res.json().commands.map((c: { name: string }) => c.name)).toEqual(["compact"]);
  });

  test("before the first start: the agent's skills, source profile", async () => {
    const res = await get();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ source: "profile", at: null, stale: false });
    const commands = res.json().commands as { name: string; denied?: string }[];
    expect(commands.map((c) => c.name)).toContain("context");
    expect(commands.find((c) => c.name === "research")).toEqual({
      name: "research",
      description: "",
      argumentHint: "",
    });
    expect(commands.find((c) => c.name === "clear")?.denied).toMatch(/isn't available/);
  });

  test("after a start: the session's allowed list, stored apart from the agent row", async () => {
    drv.commandList = list;
    const sent = await s.app.inject({
      method: "POST",
      url: "/api/messages",
      headers: { cookie },
      payload: { to: [s.seededRef("dev")], body: "hi", urgent: false },
    });
    expect(sent.statusCode).toBe(202);
    await expect.poll(async () => (await get()).json().source, { timeout: 5000 }).toBe("session");
    const body = (await get()).json();
    expect(body.commands.map((c: { name: string }) => c.name)).toEqual([
      "research",
      "model",
      "usage",
      "batch",
    ]);
    expect(body.stale).toBe(false);
    expect(Number.isNaN(Date.parse(body.at))).toBe(false);
    const [row] = await s.db.select().from(schema.agentCommands);
    expect(row).toMatchObject({ commands: list, harnessVersion: "2.1.327" });
    // Never on agent reads: not a column of agents, never in a summary.
    expect(Object.keys(schema.agents)).not.toContain("commands");
    const detail = await s.app.inject({
      method: "GET",
      url: `/api/agents/${await s.refOf("dev")}`,
      headers: { cookie },
    });
    expect(Object.keys(detail.json().agent)).not.toContain("commands");
    expect(detail.body).not.toContain("Research a topic");
    const all = await s.app.inject({ method: "GET", url: "/api/agents", headers: { cookie } });
    expect(all.body).not.toContain("Research a topic");
  });

  test("the stored list keeps only well-formed entries, at most 500, and a plain version", async () => {
    const [agent] = await s.db.select().from(schema.agents);
    if (!agent) throw new Error("no agent");
    const many = Array.from({ length: 520 }, (_, i) => ({
      name: `s${i}`,
      description: "",
      argumentHint: "",
    }));
    const bad = { name: "x\nmodel", description: "", argumentHint: "" };
    const r = await s.app.store.saveCommands(agent.id, [bad, ...many], "v".repeat(65));
    expect(r.dropped).toBe(21);
    const row = await s.app.store.agentCommands(agent.id);
    expect(row?.commands).toHaveLength(500);
    expect(row?.commands[0]?.name).toBe("s0");
    expect(row?.harnessVersion).toBeNull();
    // Put the session's list back for the next test.
    await s.app.store.saveCommands(agent.id, list, "2.1.327");
  });

  test("stale when agent.yaml's skills changed after the list was stored", async () => {
    // A hand edit of agent.yaml (seeded as JSON, which is YAML) adds a skill.
    const file = path.join(agentConfigDir(s.brownieHome, s.seededRef("dev")), "agent.yaml");
    const yaml = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    writeFileSync(file, JSON.stringify({ ...yaml, skills: ["research", "triage"] }));
    const body = (await get()).json();
    expect(body).toMatchObject({ source: "session", stale: true });
    // The session's list stays what the menu shows until the next start.
    expect(body.commands.map((c: { name: string }) => c.name)).toEqual([
      "research",
      "model",
      "usage",
      "batch",
    ]);
  });
});

describe("U3 §13.5: attachments on POST /messages", () => {
  let s: Awaited<ReturnType<typeof makeTestApp>>;
  const drv = new FakeDriver();
  let or: string;
  let sam: string;
  beforeAll(async () => {
    s = await makeTestApp({ harnesses: { claude: { driver: drv } } });
    await s.seedAgent({ handle: "dev" });
    await s.seedAgent({ handle: "ops" });
    or = (await s.signUpUser({ handle: "or9" })).cookie;
    sam = (await s.signUpUser({ handle: "sam9" })).cookie;
  });
  afterAll(() => s.close());

  const upload = async (handle: string, data: Buffer, name: string, cookie = or) => {
    const res = await s.app.inject({
      method: "POST",
      url: `/api/agents/${await s.refOf(handle)}/uploads`,
      headers: {
        cookie,
        "content-type": "application/octet-stream",
        "x-upload-name": encodeURIComponent(name),
      },
      payload: data,
    });
    expect(res.statusCode).toBe(201);
    return res.json().uploadId as string;
  };
  const post = (payload: object, cookie = or, handle = "dev") =>
    s.app.inject({
      method: "POST",
      url: `/api/messages`,
      headers: { cookie },
      payload: { to: [s.seededRef(handle)], urgent: false, ...payload },
    });
  const uploadRow = async (id: string) =>
    (await s.db.select().from(schema.uploads)).find((r) => r.id === id);
  const settled = async () => (await runtimeOf(s.app, "dev"))?.settled();

  test("each file adds one [attached: …] line, sets message_id, and the envelope carries the list", async () => {
    const img = await upload("dev", png(64, 32), "screen shot.png");
    const txt = await upload("dev", Buffer.from("log line\n"), "run.log");
    const zipId = await upload("dev", zip(), "bundle.zip");
    const res = await post({ body: "look at these", attachments: [img, txt, zipId] });
    expect(res.statusCode).toBe(202);
    const messageId = res.json().results[0].item.id as string;
    const imgRow = await uploadRow(img);
    const txtRow = await uploadRow(txt);
    const zipRow = await uploadRow(zipId);
    expect(imgRow?.messageId).toBe(messageId);
    expect(txtRow?.messageId).toBe(messageId);
    const [msg] = await s.sql`select body, attachments from messages where id = ${messageId}`;
    expect(msg?.body).toBe(
      `look at these\n\n[attached: ${imgRow?.storedPath}]\n[attached: ${txtRow?.storedPath}]\n[attached: ${zipRow?.storedPath}]`,
    );
    const attachments = [
      {
        uploadId: img,
        name: "screen shot.png",
        kind: "image",
        bytes: imgRow?.bytes,
        width: 64,
        height: 32,
      },
      { uploadId: txt, name: "run.log", kind: "text", bytes: txtRow?.bytes },
      { uploadId: zipId, name: "bundle.zip", kind: "file", bytes: zipRow?.bytes },
    ];
    expect(msg?.attachments).toEqual(attachments);

    // The process gets the envelope with the UI list; the model's text is the body with the lines.
    const sent = drv.last.sent.flat().find((m) => m.id === messageId);
    expect(sent?.attachments).toEqual(attachments);
    expect(sent?.body).toContain(`[attached: ${imgRow?.storedPath}]`);
    // §22 (R3): the path is relative to the cwd the fake process was started with, and names the uploaded file.
    const rel = /\[attached: ([^\]]+)\]/.exec(sent?.body ?? "")?.[1] ?? "";
    expect(path.isAbsolute(rel)).toBe(false);
    const abs = path.resolve(drv.last.spec.cwd, rel);
    expect(readFileSync(abs)).toEqual(png(64, 32));
    expect(statSync(abs).mode & 0o004).toBe(0o004);
    const zipRel = /\[attached: ([^\]]+)\]$/.exec(sent?.body ?? "")?.[1] ?? "";
    expect(readFileSync(path.resolve(drv.last.spec.cwd, zipRel))).toEqual(zip());

    // The stored message_in event carries the list for the UI.
    drv.last.emit(ev.session(), ev.turn(), ev.usage(), ev.end());
    await settled();
    const page = (
      await s.app.inject({
        method: "GET",
        url: `/api/agents/${await s.refOf("dev")}/events`,
        headers: { cookie: or },
      })
    ).json();
    const msgIn = page.events
      .map((e: { event: { type: string; messages?: { id: string }[] } }) => e.event)
      .find(
        (e: { type: string; messages?: { id: string }[] }) =>
          e.type === "message_in" && e.messages?.some((m) => m.id === messageId),
      );
    expect(msgIn.messages.find((m: { id: string }) => m.id === messageId).attachments).toEqual(
      attachments,
    );
  });

  test("the clientMessageId dedupe runs first: a retry with now-used attachments gets the original 202", async () => {
    const a = await upload("dev", Buffer.from("a\n"), "a.txt");
    const cid = randomUUID();
    const first = await post({ body: "once", clientMessageId: cid, attachments: [a] });
    expect(first.statusCode).toBe(202);
    const again = await post({ body: "once", clientMessageId: cid, attachments: [a] });
    expect(again.statusCode).toBe(202);
    expect(again.json()).toEqual(first.json());
  });

  test("an upload of another agent, another sender, already used or unknown is 422, and nothing is sent", async () => {
    const forOps = await upload("ops", Buffer.from("x\n"), "ops.txt");
    const samUpload = await upload("dev", Buffer.from("y\n"), "sam.txt", sam);
    const used = await upload("dev", Buffer.from("z\n"), "used.txt");
    expect((await post({ body: "first", attachments: [used] })).statusCode).toBe(202);
    const fresh = await upload("dev", Buffer.from("w\n"), "fresh.txt");
    // Finding D15: a repeated id has its own copy.
    const twice = await post({ body: "twice", attachments: [fresh, fresh] });
    expect(twice.statusCode).toBe(422);
    expect(twice.json().error).toEqual({
      code: "invalid_attachment",
      message: "The same file is attached twice.",
    });
    for (const bad of [[forOps], [samUpload], [used], ["no-such-upload"], [fresh, fresh]]) {
      const before = await s.sql`select count(*)::int as n from messages`;
      const res = await post({ body: "with a bad file", attachments: bad });
      expect(res.statusCode, JSON.stringify(bad)).toBe(422);
      expect(res.json().error.code).toBe("invalid_attachment");
      const after = await s.sql`select count(*)::int as n from messages`;
      expect(after[0]?.n).toBe(before[0]?.n);
    }
    // Nothing was claimed by the refused sends.
    expect((await uploadRow(fresh))?.messageId).toBeNull();
    expect((await uploadRow(forOps))?.messageId).toBeNull();
    expect((await uploadRow(samUpload))?.messageId).toBeNull();
  });

  test("two concurrent sends with the same upload: one 202, one 422, one message row", async () => {
    const a = await upload("dev", Buffer.from("race\n"), "race.txt");
    const before = await s.sql`select count(*)::int as n from messages`;
    const [x, y] = await Promise.all([
      post({ body: "first", attachments: [a] }),
      post({ body: "second", attachments: [a] }),
    ]);
    expect([x.statusCode, y.statusCode].sort()).toEqual([202, 422]);
    const after = await s.sql`select count(*)::int as n from messages`;
    expect((after[0]?.n ?? 0) - (before[0]?.n ?? 0)).toBe(1);
    const winner = x.statusCode === 202 ? x : y;
    expect((await uploadRow(a))?.messageId).toBe(winner.json().results[0].item.id);
  });

  test("the attached lines count in the 64 KB limit", async () => {
    const a = await upload("dev", Buffer.from("q\n"), "q.txt");
    const res = await post({ body: "x".repeat(64 * 1024 - 20), attachments: [a] });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatchObject({
      code: "validation_error",
      message: "Message is larger than 64 KB",
    });
    expect((await uploadRow(a))?.messageId).toBeNull();
    // Without the file the same body fits.
    expect((await post({ body: "x".repeat(64 * 1024 - 20) })).statusCode).toBe(202);
  });

  test("at most 10 attachments", async () => {
    const res = await post({
      body: "many",
      attachments: Array.from({ length: 11 }, (_, i) => `u${i}`),
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("GET /api/agents/:ref/docker-usage (T-11 spec §6.6)", () => {
  let d: Awaited<ReturnType<typeof makeTestApp>>;
  let dockerCookie: string;
  let dockerClient: FakeDockerClient;
  beforeAll(async () => {
    dockerClient = new FakeDockerClient();
    d = await makeTestApp({ docker: dockerClient });
    await d.seedAgent();
    dockerCookie = (await d.signUpUser({ handle: "or" })).cookie;
  });
  afterAll(() => d.close());

  const usage = (ref: string, headers: Record<string, string> = { cookie: dockerCookie }) =>
    d.app.inject({ method: "GET", url: `/api/agents/${ref}/docker-usage`, headers });

  test("an agent without a Docker data folder is {folder: false}", async () => {
    const res = await usage(d.seededRef("dev"));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ folder: false });
  });

  test("an agent with a Docker data folder gets the bytes the helper measured", async () => {
    const ref = d.seededRef("dev");
    const dir = dockerDataDir(d.brownieHome, ref);
    mkdirSync(dir, { recursive: true });
    dockerClient.helperRun = () => ({ stdout: "4096\t/d\n" });

    const res = await usage(ref);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ bytes: 4096 });
  });

  test("an agent that isn't there is 404", async () => {
    const res = await usage(UNKNOWN_REF);
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("agent_not_found");
  });

  test("tools-usage: no tools folder is {folder: false}, a folder gets the measured bytes, an unknown agent is 404", async () => {
    const ref = d.seededRef("dev");
    const tools = (r: string, headers: Record<string, string> = { cookie: dockerCookie }) =>
      d.app.inject({ method: "GET", url: `/api/agents/${r}/tools-usage`, headers });
    expect((await tools(ref)).json()).toEqual({ folder: false });

    mkdirSync(toolsDir(d.brownieHome, ref), { recursive: true });
    dockerClient.helperRun = (opts) => {
      expect(opts.HostConfig?.Binds).toEqual([`${toolsDir(d.brownieHome, ref)}:/d:ro`]);
      expect(opts.HostConfig?.NetworkMode).toBe("none");
      return { stdout: "2048\t/d\n" };
    };
    expect((await tools(ref)).json()).toEqual({ bytes: 2048 });

    expect((await tools(UNKNOWN_REF)).statusCode).toBe(404);
    const row = await d.seedAgent({ handle: "tooltoken" });
    const { token } = d.app.agentTokens.mint(row.id);
    expect((await tools(ref, { authorization: `Bearer ${token}` })).statusCode).toBe(401);
  });

  test("an agent token is refused like any unsigned request, and nothing is measured", async () => {
    const ref = d.seededRef("dev");
    const row = await d.seedAgent({ handle: "tokened" });
    const { token } = d.app.agentTokens.mint(row.id);
    const before = dockerClient.calls.length;

    const res = await usage(ref, { authorization: `Bearer ${token}` });

    expect(res.statusCode).toBe(401);
    expect(dockerClient.calls.length).toBe(before);
  });
});

describe("GET /api/agents/:ref/sessions", () => {
  const list = (ref: string) => req("GET", `/api/agents/${ref}/sessions`);
  const T = (s: string) => new Date(`2026-12-01T${s}Z`);
  let parentRef: string;
  const ids = {} as Record<string, string>;
  beforeAll(async () => {
    await insertAgent(t.sql, { id: "bl-par", handle: "bl-par" });
    await insertAgent(t.sql, { id: "bl-peer", handle: "bl-peer" });
    parentRef = await t.refOf("bl-par");
    const mk = async (
      key: string,
      o: { name?: string; archivedAt?: Date; by?: string | null; withParent?: boolean },
      activity: string,
    ) => {
      ids[key] = `bl-${key}`;
      await insertAgent(t.sql, {
        id: `bl-${key}`,
        handle: `bl-par-${key}`,
        kind: "session",
        reportsTo: "bl-par",
        sessionName: o.name ?? null,
        brief: "b",
        ...(o.archivedAt ? { archivedAt: o.archivedAt } : {}),
      });
      await t.sql`update agents set last_activity_at = ${T(activity).toISOString()},
        archived_by = ${o.by ?? null}, archived_with_parent = ${o.withParent ?? false} where id = ${`bl-${key}`}`;
    };
    await mk("old", { name: "old" }, "01:00:00");
    await mk("new", {}, "05:00:00");
    await mk("self", { archivedAt: T("02:00:00"), by: "bl-self" }, "02:00:00");
    await mk("parent", { archivedAt: T("04:00:00"), by: "bl-par" }, "01:00:00");
    await mk("idle", { archivedAt: T("03:00:00") }, "01:00:00");
    await mk("cascade", { archivedAt: T("01:30:00"), withParent: true }, "01:00:00");
    await mk("gone", { archivedAt: T("06:00:00"), by: "bl-self" }, "01:00:00");
    await t.sql`update agents set deleted_at = now() where id = 'bl-gone'`;
    const msg = (id: string, from: string, to: string, body: string, at: string) =>
      t.sql`insert into messages (id, kind, from_id, to_id, recipient_ids, body, state, created_at)
        values (${id}, 'message', ${from}, ${to}, ${[to]}, ${body}, 'delivered', ${T(at).toISOString()})`;
    await msg("bm-1", "bl-old", "bl-par", "first", "01:10:00");
    await msg("bm-2", "bl-old", "bl-par", "latest to parent", "01:20:00");
    await msg("bm-3", "bl-old", "bl-peer", "to a peer, later", "01:30:00");
    await msg("bm-4", "bl-peer", "bl-par", "a peer's", "01:40:00");
  });

  test("splits live from archived and orders each; lastMessage is the session's latest to the parent", async () => {
    const res = await list(parentRef);
    expect(res.statusCode).toBe(200);
    const { live, archived } = res.json();
    expect(live.map((r: { handle: string }) => r.handle)).toEqual(["bl-par-new", "bl-par-old"]);
    expect(live[0].lastMessage).toBeUndefined();
    expect(live[1]).toMatchObject({
      name: "old",
      lastMessage: { body: "latest to parent", at: T("01:20:00").toISOString() },
    });
    expect(archived.map((r: { handle: string }) => r.handle)).toEqual([
      "bl-par-parent",
      "bl-par-idle",
      "bl-par-self",
      "bl-par-cascade",
    ]);
    expect(archived.map((r: { endedHow: string }) => r.endedHow)).toEqual([
      "parent",
      "idle",
      "handed_back",
      "with_parent",
    ]);
    expect(archived[0].archivedAt).toBe(T("04:00:00").toISOString());
  });

  test("a deleted session is in neither list", async () => {
    const { live, archived } = (await list(parentRef)).json();
    expect([...live, ...archived].map((r: { handle: string }) => r.handle)).not.toContain(
      "bl-par-gone",
    );
  });

  test("no sessions: empty arrays; an unknown ref: 404", async () => {
    expect((await list(await t.refOf("bl-peer"))).json()).toEqual({ live: [], archived: [] });
    expect((await list(UNKNOWN_REF)).statusCode).toBe(404);
  });
});
