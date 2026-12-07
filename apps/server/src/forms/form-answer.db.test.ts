import { ANSWER_VALUE_MAX } from "@open-factory/shared";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { parse } from "yaml";
import { callTool } from "../mcp/testing/mcp-client.ts";
import { secretValue } from "../secrets/secret-service.ts";
import { makeTestApp, TEST_ORIGIN } from "../test/helpers.ts";
import {
  checkAnswers,
  NEEDS_ANSWER,
  NOT_AN_OPTION,
  TAKES_SECRET,
  UNKNOWN_FIELD,
} from "./answers.ts";

/**
 * Chief of Staff spec §9.6: answering a form, all or nothing. Or is lead's human; dev reports to lead; Bea is another
 * human. Every value below is a fake canary: none of them may show up in a row, notice, response or error.
 */
type T = Awaited<ReturnType<typeof makeTestApp>>;
let t: T;
let or: { cookie: string; id: string; ref: string };
let beaCookie: string;
const agents: Record<string, { id: string; ref: string; token: string }> = {};

const CANARY = "FAKE-CANARY-not-a-real-token-0001";
const PEM_BODY =
  "-----BEGIN FAKE TEST KEY-----\nAAAAFAKEFAKE\nBBBBFAKEFAKE\n-----END FAKE TEST KEY-----";

const answer = (id: string, payload: object | string, cookie = or.cookie) =>
  t.app.inject({
    method: "POST",
    url: `/api/form-requests/${id}/answer`,
    headers: {
      cookie,
      origin: TEST_ORIGIN,
      ...(typeof payload === "string" ? { "content-type": "application/json" } : {}),
    },
    payload,
  });

const ask = async (who: string, fields: object[], title = "Set up deploys") => {
  const r = await callTool(
    `http://127.0.0.1:${t.app.agentListener.port}`,
    agents[who]?.token as string,
    "request_form",
    { title, reason: "I need these to deploy.", fields },
  );
  expect(r.isError).not.toBe(true);
  const [row] = await t.sql<{ id: string }[]>`
    select id from form_requests where agent_id = ${agents[who]?.id as string}
    order by created_at desc limit 1`;
  return String(row?.id);
};

const yamlOf = async (who: string) =>
  (await t.app.configStore.read(agents[who]?.ref as string))["agent.yaml"].content;
const secretsOf = async (who: string) =>
  (parse((await yamlOf(who)) ?? "") as { secrets?: Record<string, string> }).secrets ?? {};
const secretRow = async (key: string) => {
  const [row] = await t.sql<
    {
      provided_by: string | null;
      provided_at: string | null;
      value_enc: Buffer;
      updated_at: string;
    }[]
  >`select provided_by, provided_at, value_enc, updated_at from secrets where key = ${key}`;
  return row;
};
const stateOf = async (id: string) =>
  (
    await t.sql<{ state: string; answers: unknown }[]>`
    select state, answers from form_requests where id = ${id}`
  )[0];
const noticesTo = async (who: string) =>
  t.sql<{ body: string }[]>`
    select body from messages where to_id = ${agents[who]?.id as string} and notice = 'form_answered'
    order by created_at`;
const createSecret = async (key: string, displayName: string, value: string) =>
  expect(
    (
      await t.app.inject({
        method: "POST",
        url: "/api/secrets",
        headers: { cookie: or.cookie, origin: TEST_ORIGIN },
        payload: { key, displayName, value },
      })
    ).statusCode,
  ).toBe(201);

let deliver: ReturnType<typeof vi.spyOn>;
let restart: ReturnType<typeof vi.spyOn>;

beforeAll(async () => {
  t = await makeTestApp();
  const o = await t.signUpUser({ handle: "or", name: "Or Levi" });
  or = { cookie: o.cookie, id: o.user.id, ref: (await t.refOf("or")) as string };
  beaCookie = (await t.signUpUser({ handle: "bea", name: "Bea Stone" })).cookie;
  const seed = async (handle: string, reportsTo: string, yaml: Record<string, unknown> = {}) => {
    const a = await t.seedAgent({ handle, reportsTo, yaml });
    agents[handle] = { id: a.id, ref: a.ref, token: t.app.agentTokens.mint(a.id).token };
    return a;
  };
  const lead = await seed("lead", or.id);
  await seed("dev", lead.id);
  await seed("intern", lead.id);
  await seed("ops", or.id, { secrets: { DEPLOY_KEY: "deploy-key" } });
  await seed("user1", or.id, { secrets: { SHARED_API_KEY: "api-key" } });
  // The notice's delivery and the restarts are the runtimes': recorded here, never run (no agent process starts).
  deliver = vi.spyOn(t.app.runtimes, "deliver").mockResolvedValue(undefined);
  restart = vi.spyOn(t.app.runtimes, "requestRestart").mockResolvedValue(undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  deliver = vi.spyOn(t.app.runtimes, "deliver").mockResolvedValue(undefined);
  restart = vi.spyOn(t.app.runtimes, "requestRestart").mockResolvedValue(undefined);
});
afterAll(async () => t.close());

describe("delivery", () => {
  test("answering text and a new secret stores the secret with provided_by, grants it in agent.yaml, notifies the agent 'GH_TOKEN provided', and the notice holds the text answer but not the value", async () => {
    const id = await ask("lead", [
      { name: "GH_TOKEN", label: "GitHub token", type: "secret" },
      { name: "region", label: "Region", type: "text" },
      { name: "notes", label: "Notes", type: "text", required: false },
    ]);
    const r = await answer(id, {
      answers: {
        GH_TOKEN: { secret: { mode: "new", value: CANARY } },
        region: { value: "eu-west-1" },
      },
    });
    expect(r.statusCode).toBe(200);
    expect(r.body).not.toContain(CANARY);
    expect(r.json().request).toMatchObject({
      state: "answered",
      answers: { GH_TOKEN: { provided: true }, region: { value: "eu-west-1" }, notes: null },
      resolvedAt: expect.any(String),
    });

    const row = await secretRow("gh-token");
    expect(row?.provided_by).toBe(or.id);
    expect(row?.provided_at).not.toBeNull();
    expect(await secretValue(t.db, t.app.vault, "gh-token")).toBe(CANARY);
    const [named] = await t.sql<{ display_name: string }[]>`
      select display_name from secrets where key = 'gh-token'`;
    expect(named?.display_name).toBe("GitHub token");
    expect(await secretsOf("lead")).toEqual({ GH_TOKEN: "gh-token" });
    // The grant goes the normal config path once committed: a config_changed event by Or, its lines secret-safe.
    const events = await t.sql<{ payload: { by: string; changes: string[] } }[]>`
      select payload from session_events where agent_id = ${agents.lead?.id as string}
      and type = 'config_changed'`;
    expect(events.map((e) => e.payload.by)).toEqual([`<@${or.ref}>`]);
    expect(JSON.stringify(events)).toContain("GH_TOKEN");
    expect(JSON.stringify(events)).not.toContain(CANARY);

    const stored = await stateOf(id);
    expect(stored?.answers).toEqual({
      GH_TOKEN: { mode: "new", secretKey: "gh-token" },
      region: { value: "eu-west-1" },
      notes: null,
    });
    expect(JSON.stringify(stored)).not.toContain(CANARY);

    const [notice] = await noticesTo("lead");
    expect(notice?.body).toContain("- GH_TOKEN provided");
    expect(notice?.body).toContain("- region: eu-west-1");
    expect(notice?.body).toContain("- notes skipped");
    expect(notice?.body).not.toContain(CANARY);
    expect(deliver).toHaveBeenCalledWith(
      expect.objectContaining({ notice: "form_answered", toId: agents.lead?.id }),
      "agent",
    );
    // The request's Inbox item is resolved (read).
    const [item] = await t.sql<{ read_at: string | null }[]>`
      select i.read_at from inbox_items i join form_requests f on f.message_id = i.message_id
      where f.id = ${id}`;
    expect(item?.read_at).not.toBeNull();
    // Nothing anywhere in the database holds the value in the clear.
    const [hits] = await t.sql<{ n: number }[]>`
      select count(*)::int as n from messages where body like ${`%${CANARY}%`}`;
    expect(hits?.n).toBe(0);
  });

  test("picking an existing secret grants it without touching its value or provided_by", async () => {
    await createSecret("npm-registry", "NPM token", CANARY);
    const before = await secretRow("npm-registry");
    const id = await ask("lead", [
      { name: "NPM_TOKEN", label: "npm token", type: "secret", for: "@dev" },
    ]);
    const r = await answer(id, {
      answers: { NPM_TOKEN: { secret: { mode: "existing", key: "npm-registry" } } },
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().request).toMatchObject({
      state: "provided",
      answers: { NPM_TOKEN: { provided: true, secretName: "NPM token" } },
    });
    const after = await secretRow("npm-registry");
    expect(after?.value_enc.equals(before?.value_enc as Buffer)).toBe(true);
    expect(after?.updated_at).toEqual(before?.updated_at);
    expect(after?.provided_by).toBeNull();
    expect(after?.provided_at).toBeNull();
    expect(await secretsOf("dev")).toEqual({ NPM_TOKEN: "npm-registry" });
    expect((await noticesTo("lead")).at(-1)?.body).toContain(
      `- NPM_TOKEN provided for <@${agents.dev?.ref}>`,
    );
  });

  test("already granted under that name writes nothing and requests no restart", async () => {
    await createSecret("deploy-key", "Deploy key", CANARY);
    restart.mockClear();
    const was = await yamlOf("ops");
    const write = vi.spyOn(t.app.configStore, "write");
    const id = await ask("ops", [{ name: "DEPLOY_KEY", label: "Deploy key", type: "secret" }]);
    const r = await answer(id, {
      answers: { DEPLOY_KEY: { secret: { mode: "existing", key: "deploy-key" } } },
    });
    expect(r.statusCode).toBe(200);
    expect(await yamlOf("ops")).toBe(was);
    expect(write).not.toHaveBeenCalled();
    expect(restart).not.toHaveBeenCalled();
    expect((await stateOf(id))?.state).toBe("provided");
  });

  test("a new value for an existing key replaces it and restarts its users", async () => {
    await createSecret("api-key", "API key", "FAKE-old-value-0000");
    const id = await ask("lead", [{ name: "API_KEY", label: "API key", type: "secret" }]);
    // A restart is asked only once the answer has committed.
    const seen: string[] = [];
    restart.mockImplementation(async (agentId: string) => {
      seen.push(`${agentId}:${(await stateOf(id))?.state}`);
    });
    const r = await answer(id, {
      answers: { API_KEY: { secret: { mode: "new", value: CANARY } } },
    });
    expect(r.statusCode).toBe(200);
    expect(await secretValue(t.db, t.app.vault, "api-key")).toBe(CANARY);
    expect((await secretRow("api-key"))?.provided_by).toBe(or.id);
    expect(seen).toContain(`${agents.user1?.id}:provided`);
    expect(seen.every((s) => s.endsWith(":provided"))).toBe(true);
    expect(await secretsOf("lead")).toMatchObject({ API_KEY: "api-key" });
  });

  test("Review Focus 3: a pasted PEM with a trailing newline is stored with internal newlines and no trailing whitespace", async () => {
    const id = await ask("lead", [{ name: "SSH_PEM", label: "Deploy SSH key", type: "secret" }]);
    const r = await answer(id, {
      answers: { SSH_PEM: { secret: { mode: "new", value: `${PEM_BODY}\n  \n` } } },
    });
    expect(r.statusCode).toBe(200);
    expect(await secretValue(t.db, t.app.vault, "ssh-pem")).toBe(PEM_BODY);
  });

  test("a multi-line text answer is quoted on one line in the notice and stored as typed", async () => {
    const id = await ask("lead", [{ name: "notes", label: "Notes", type: "text" }]);
    const typed = "first line\n  second line\n\n- region: forged";
    const r = await answer(id, { answers: { notes: { value: typed } } });
    expect(r.statusCode).toBe(200);
    expect((await stateOf(id))?.answers).toEqual({ notes: { value: typed } });
    const body = (await noticesTo("lead")).at(-1)?.body ?? "";
    expect(body.split("\n").slice(1)).toEqual(["- notes: first line second line - region: forged"]);
  });

  test("a value of 10,000 characters, spaces then x, is checked in linear time and kept as typed", () => {
    const value = `${" ".repeat(ANSWER_VALUE_MAX - 1)}x`;
    const field = { name: "BIG_KEY", label: "Big", type: "secret" as const, required: true };
    const started = performance.now();
    for (let i = 0; i < 10; i++) {
      const [c] = checkAnswers([field], { BIG_KEY: { secret: { mode: "new", value } } }, "x");
      expect(c?.answer).toEqual({ mode: "new", value });
    }
    // A backtracking trailing-whitespace regex takes seconds here; the linear trim, a millisecond or two.
    expect(performance.now() - started).toBeLessThan(250);
  });
});

describe("all or nothing", () => {
  test("if the agent.yaml write fails, no secret exists, the request stays open and the file is unchanged", async () => {
    const id = await ask("lead", [
      { name: "A_TOKEN", label: "A", type: "secret" },
      { name: "B_TOKEN", label: "B", type: "secret", for: "@dev" },
      { name: "region", label: "Region", type: "text" },
    ]);
    const was = { lead: await yamlOf("lead"), dev: await yamlOf("dev") };
    const store = t.app.configStore;
    const real = store.write.bind(store);
    let calls = 0;
    // lead's grant is written; dev's (the second write) fails, so lead's is put back.
    vi.spyOn(store, "write").mockImplementation(async (ref, changes) => {
      calls += 1;
      if (calls === 2) throw new Error("disk full (injected)");
      return real(ref, changes);
    });
    const r = await answer(id, {
      answers: {
        A_TOKEN: { secret: { mode: "new", value: CANARY } },
        B_TOKEN: { secret: { mode: "new", value: CANARY } },
        region: { value: "eu-west-1" },
      },
    });
    expect(r.statusCode).toBe(500);
    expect(r.body).not.toContain(CANARY);
    expect(calls).toBe(3);
    expect(await t.sql`select 1 from secrets where key in ('a-token', 'b-token')`).toHaveLength(0);
    expect(await stateOf(id)).toEqual({ state: "open", answers: null });
    expect(await yamlOf("lead")).toBe(was.lead);
    expect(await yamlOf("dev")).toBe(was.dev);
    expect((await noticesTo("lead")).some((n) => n.body.includes(id))).toBe(false);
  });

  test("if the transaction fails after the agent.yaml write, the file is put back and nothing is stored", async () => {
    const id = await ask("lead", [{ name: "C_TOKEN", label: "C", type: "secret" }]);
    const was = await yamlOf("lead");
    vi.spyOn(t.app.store, "insertNotice").mockRejectedValueOnce(new Error("injected"));
    const r = await answer(id, {
      answers: { C_TOKEN: { secret: { mode: "new", value: CANARY } } },
    });
    expect(r.statusCode).toBe(500);
    expect(await t.sql`select 1 from secrets where key = 'c-token'`).toHaveLength(0);
    expect((await stateOf(id))?.state).toBe("open");
    expect(await yamlOf("lead")).toBe(was);
    expect(restart).not.toHaveBeenCalled();
  });

  test("two answers at once: exactly one wins, the other is 409 not_open", async () => {
    const id = await ask("lead", [
      { name: "D_TOKEN", label: "D", type: "secret" },
      { name: "region", label: "Region", type: "text" },
    ]);
    const body = (region: string) => ({
      answers: { D_TOKEN: { secret: { mode: "new", value: CANARY } }, region: { value: region } },
    });
    const rs = await Promise.all([answer(id, body("one")), answer(id, body("two"))]);
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const lost = rs.find((r) => r.statusCode === 409);
    expect(lost?.json().error).toMatchObject({ code: "not_open", state: "answered" });
    expect((await noticesTo("lead")).filter((n) => n.body.includes(id))).toHaveLength(1);
  });

  test("two answers at once to a text-only request (no config lock): the row lock lets exactly one win", async () => {
    const id = await ask("lead", [{ name: "region", label: "Region", type: "text" }]);
    const body = (region: string) => ({ answers: { region: { value: region } } });
    const rs = await Promise.all([answer(id, body("one")), answer(id, body("two"))]);
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const won = rs.find((r) => r.statusCode === 200)?.json().request.answers.region.value;
    expect(rs.find((r) => r.statusCode === 409)?.json().error).toMatchObject({
      code: "not_open",
      state: "answered",
    });
    expect((await stateOf(id))?.answers).toEqual({ region: { value: won } });
    expect((await noticesTo("lead")).filter((n) => n.body.includes(id))).toHaveLength(1);
  });

  test("two answers at once replacing the same two secrets in opposite field order both complete, no deadlock", async () => {
    await createSecret("k-one-token", "K one", "old-1");
    await createSecret("k-two-token", "K two", "old-2");
    const one = { name: "K_ONE_TOKEN", label: "K one", type: "secret" };
    const two = { name: "K_TWO_TOKEN", label: "K two", type: "secret" };
    const a = await ask("lead", [one, two]);
    const b = await ask("ops", [two, one]);
    // Each answer pauses after its first secret write until the other has made its own (or a while has passed), so
    // writes in field order would cross: a holds k-one and wants k-two, b the reverse.
    const secrets = t.app.secrets;
    const real = secrets.replaceProvided.bind(secrets);
    let firsts = 0;
    let bothFirst!: () => void;
    const crossed = new Promise<void>((r) => (bothFirst = r));
    const seen = new Set<unknown>();
    vi.spyOn(secrets, "replaceProvided").mockImplementation(async (tx, o) => {
      const out = await real(tx, o);
      if (!seen.has(tx)) {
        seen.add(tx);
        if (++firsts === 2) bothFirst();
        await Promise.race([crossed, new Promise((r) => setTimeout(r, 300))]);
      }
      return out;
    });
    const value = (v: string) => ({ secret: { mode: "new", value: v } });
    const rs = await Promise.all([
      answer(a, { answers: { K_ONE_TOKEN: value("a-1"), K_TWO_TOKEN: value("a-2") } }),
      answer(b, { answers: { K_TWO_TOKEN: value("b-2"), K_ONE_TOKEN: value("b-1") } }),
    ]);
    expect(rs.map((r) => r.statusCode)).toEqual([200, 200]);
    expect((await stateOf(a))?.state).toBe("provided");
    expect((await stateOf(b))?.state).toBe("provided");
  });
});

describe("refusals", () => {
  describe("a receiver archived after the request", () => {
    // Both forms are asked while @intern is live, then @intern is archived.
    const ids: Record<string, string> = {};
    beforeAll(async () => {
      ids.one = await ask("lead", [
        { name: "F_TOKEN", label: "F", type: "secret", for: "@intern" },
        { name: "region", label: "Region", type: "text" },
      ]);
      ids.second = await ask("lead", [
        { name: "G_TOKEN", label: "G", type: "secret", for: "@dev" },
        { name: "F_TOKEN", label: "F", type: "secret", for: "@intern" },
      ]);
      const archived = await t.app.inject({
        method: "POST",
        url: `/api/agents/${agents.intern?.ref}/archive`,
        headers: { cookie: or.cookie, origin: TEST_ORIGIN },
      });
      expect(archived.statusCode).toBe(200);
    });

    test.each([
      {
        name: "the only receiver",
        form: "one",
        answers: {
          F_TOKEN: { secret: { mode: "new", value: CANARY } },
          region: { value: "eu-west-1" },
        },
        keys: ["f-token"],
      },
      {
        name: "the second receiver, the first live",
        form: "second",
        answers: {
          G_TOKEN: { secret: { mode: "new", value: `${CANARY}-g` } },
          F_TOKEN: { secret: { mode: "new", value: CANARY } },
        },
        keys: ["g-token", "f-token"],
      },
    ])(
      "$name: 409 agent_archived naming that receiver, and nothing is stored or written",
      async ({ form, answers, keys }) => {
        const id = ids[form] as string;
        const was = {
          lead: await yamlOf("lead"),
          dev: await yamlOf("dev"),
          intern: await yamlOf("intern"),
        };
        const r = await answer(id, { answers });
        expect(r.statusCode).toBe(409);
        expect(r.json().error).toMatchObject({
          code: "agent_archived",
          message: "Unarchive @intern to change it.",
          agent: agents.intern?.ref,
        });
        expect(r.body).not.toContain(CANARY);
        for (const key of keys)
          expect(await t.sql`select 1 from secrets where key = ${key}`).toHaveLength(0);
        expect(await stateOf(id)).toEqual({ state: "open", answers: null });
        expect(await yamlOf("lead")).toBe(was.lead);
        expect(await yamlOf("dev")).toBe(was.dev);
        expect(await yamlOf("intern")).toBe(was.intern);
        expect((await noticesTo("lead")).some((n) => n.body.includes(id))).toBe(false);
      },
    );
  });

  let openId: string;
  beforeAll(async () => {
    openId = await ask("lead", [
      { name: "E_TOKEN", label: "E", type: "secret" },
      { name: "region", label: "Region", type: "text" },
      { name: "env", label: "Env", type: "choice", options: ["staging", "prod"] },
    ]);
  });
  const good = {
    E_TOKEN: { secret: { mode: "new", value: CANARY } },
    region: { value: "eu-west-1" },
    env: { value: "prod" },
  };

  test.each([
    ["a required field left null", { ...good, region: null }, { region: NEEDS_ANSWER }],
    [
      "a required field left out",
      { E_TOKEN: good.E_TOKEN, env: good.env },
      { region: NEEDS_ANSWER },
    ],
    [
      "a required field of whitespace",
      { ...good, region: { value: "  " } },
      { region: NEEDS_ANSWER },
    ],
    [
      "a choice not among the options",
      { ...good, env: { value: "FAKE-choice-9" } },
      { env: NOT_AN_OPTION },
    ],
    [
      "a plain value for a secret field",
      { ...good, E_TOKEN: { value: CANARY } },
      { E_TOKEN: TAKES_SECRET },
    ],
    ["an unknown field", { ...good, nope: { value: "x" } }, {}],
  ])("%s is a 400 naming the field, never echoing a value", async (_n, answers, fields) => {
    const r = await answer(openId, { answers });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toMatchObject({ code: "validation_error", fields });
    if (!Object.keys(fields).length) expect(r.json().error.message).toBe(UNKNOWN_FIELD);
    expect(r.body).not.toContain(CANARY);
    expect(r.body).not.toContain("FAKE-choice-9");
    expect((await stateOf(openId))?.state).toBe("open");
    expect(await t.sql`select 1 from secrets where key = 'e-token'`).toHaveLength(0);
  });

  test.each([
    [
      "constructor",
      `{"answers":{"constructor":{"value":"x"},"region":{"value":"r"},"env":{"value":"prod"},"E_TOKEN":{"secret":{"mode":"new","value":"${CANARY}"}}}}`,
    ],
    ["toString", `{"answers":{"toString":{"value":"x"},"region":{"value":"r"}}}`],
    ["hasOwnProperty", `{"answers":{"hasOwnProperty":{"value":"x"},"region":{"value":"r"}}}`],
  ])("a hostile field name (%s) is an unknown field", async (_n, raw) => {
    const r = await answer(openId, raw);
    expect(r.statusCode).toBe(400);
    expect(r.json().error.message).toBe(UNKNOWN_FIELD);
    expect(r.body).not.toContain(CANARY);
    expect((await stateOf(openId))?.state).toBe("open");
  });

  test("__proto__ in the body is refused before it reaches an answer", async () => {
    const id = await ask("lead", [
      { name: "region", label: "Region", type: "text", required: false },
    ]);
    const r = await answer(id, '{"answers":{"__proto__":{"region":{"value":"FAKE-polluted"}}}}');
    expect(r.statusCode).toBe(400);
    expect(await stateOf(id)).toEqual({ state: "open", answers: null });
    expect(({} as Record<string, unknown>).region).toBeUndefined();
  });

  test("an existing secret that doesn't exist is a 400 on its field", async () => {
    const id = await ask("lead", [{ name: "F_TOKEN", label: "F", type: "secret" }]);
    const r = await answer(id, {
      answers: { F_TOKEN: { secret: { mode: "existing", key: "no-such-secret" } } },
    });
    expect(r.statusCode).toBe(400);
    expect(Object.keys(r.json().error.fields)).toEqual(["F_TOKEN"]);
    expect((await stateOf(id))?.state).toBe("open");
  });
});

describe("not open, and crossing", () => {
  let id: string;
  beforeAll(async () => {
    id = await ask("lead", [{ name: "region", label: "Region", type: "text" }]);
  });
  const body = { answers: { region: { value: "eu-west-1" } } };

  test.each(["answered", "declined", "expired"])(
    "a request that's %s is 409 not_open with its state and resolvedAt",
    async (state) => {
      await t.sql`update form_requests set state = ${state}, resolved_at = now() where id = ${id}`;
      const r = await answer(id, body);
      expect(r.statusCode).toBe(409);
      expect(r.json().error).toMatchObject({
        code: "not_open",
        state,
        resolvedAt: expect.any(String),
      });
      await t.sql`update form_requests set state = 'open', resolved_at = null where id = ${id}`;
    },
  );

  test("an open request past its 24 hours is 409 not_open expired, before any sweep", async () => {
    const late = await ask("lead", [{ name: "region", label: "Region", type: "text" }]);
    await t.sql`update form_requests set created_at = now() - interval '24 hours 1 minute' where id = ${late}`;
    const r = await answer(late, body);
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toMatchObject({ code: "not_open", state: "expired" });
    expect((await stateOf(late))?.state).toBe("open");
  });

  test("another human gets the 404 a missing id gets, and nothing changes", async () => {
    const theirs = await answer(id, body, beaCookie);
    const missing = await answer("nope", body, beaCookie);
    expect(theirs.statusCode).toBe(404);
    expect(theirs.body).toBe(missing.body);
    expect((await stateOf(id))?.state).toBe("open");
  });

  test("an agent token is 401, even the requester's", async () => {
    const r = await t.app.inject({
      method: "POST",
      url: `/api/form-requests/${id}/answer`,
      headers: { authorization: `Bearer ${agents.lead?.token}` },
      payload: body,
    });
    expect(r.statusCode).toBe(401);
    expect((await stateOf(id))?.state).toBe("open");
  });
});
