import { randomUUID } from "node:crypto";
import { schema } from "@open-factory/db";
import type { FactorySettingsDto, ServerMessage } from "@open-factory/shared";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, test } from "vitest";
import { FakeDriver } from "../agents/testing/fake-driver.ts";
import { makeTestApp, signUp } from "../test/helpers.ts";

/** S10 §8.3, §13: the factory settings REST surface, human session only. */
let h: Awaited<ReturnType<typeof makeTestApp>>;
let or: Awaited<ReturnType<typeof signUp>>;

beforeEach(async () => {
  h = await makeTestApp({ harnessDriver: new FakeDriver() });
  or = await signUp(h.app, { handle: "or" });
});
afterEach(() => h.close());

const call = (method: "GET" | "PATCH", payload?: object) =>
  h.app.inject({
    method,
    url: "/api/settings/factory",
    headers: { cookie: or.cookie },
    ...(payload ? { payload } : {}),
  });

test("GET returns the defaults and the env-only local runtime flag", async () => {
  const r = await call("GET");
  expect(r.statusCode).toBe(200);
  expect(r.json()).toEqual({
    warmWindowMinutes: 70,
    memberUpdateDebounceSeconds: 30,
    loopGuardMessages: 10,
    loopGuardWindowMinutes: 10,
    defaultRuntime: "docker",
    allowLocalRuntime: true,
    defaultImage: h.app.config.defaultImage,
    updatedAt: null,
    updatedBy: null,
    inheritors: { model: [], effort: [], image: [], credential: [] },
  } satisfies FactorySettingsDto);
});

test("PATCH saves, publishes settings_changed and names the editor by handle", async () => {
  const frames: ServerMessage[] = [];
  h.app.bus.subscribeAll((m) => frames.push(m));
  const r = await call("PATCH", { warmWindowMinutes: 120 });
  expect(r.statusCode).toBe(200);
  expect(r.json()).toMatchObject({ warmWindowMinutes: 120, updatedBy: "@or" });
  expect(frames).toContainEqual({ type: "settings_changed" });
  expect(h.app.factorySettings.warmWindowMinutes()).toBe(120);
  const got = (await call("GET")).json() as FactorySettingsDto;
  expect(got).toMatchObject({ warmWindowMinutes: 120, updatedBy: "@or" });
  expect(typeof got.updatedAt).toBe("string");
});

test("PATCH of one key keeps the other, and both survive a restart", async () => {
  await call("PATCH", { warmWindowMinutes: 120 });
  await call("PATCH", { memberUpdateDebounceSeconds: 5 });
  const expected = { warmWindowMinutes: 120, memberUpdateDebounceSeconds: 5 };
  expect((await call("GET")).json()).toMatchObject(expected);
  const restarted = await h.reopen();
  expect(restarted.app.factorySettings.get()).toMatchObject(expected);
});

test("a stored row missing a key reads that key's default", async () => {
  await h.sql`update factory_settings set settings = '{"warmWindowMinutes": 90}'::jsonb`;
  const restarted = await h.reopen();
  expect(restarted.app.factorySettings.get()).toMatchObject({
    warmWindowMinutes: 90,
    memberUpdateDebounceSeconds: 30,
  });
});

test("a hand-edited invalid stored key reads its default and the app still boots", async () => {
  await h.sql`update factory_settings set settings = '{"warmWindowMinutes": 0, "memberUpdateDebounceSeconds": 5}'::jsonb`;
  const restarted = await h.reopen();
  expect(restarted.app.factorySettings.get()).toMatchObject({
    warmWindowMinutes: 70,
    memberUpdateDebounceSeconds: 5,
  });
});
test("PATCH is strict: allowLocalRuntime, updatedBy or an unknown key is 400 invalid_settings", async () => {
  for (const body of [{ allowLocalRuntime: false }, { updatedBy: "@x" }, { nope: 1 }]) {
    const r = await call("PATCH", body);
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe("invalid_settings");
  }
  expect(h.app.factorySettings.get().updatedAt).toBeNull();
});

test("PATCH out of bounds is 400 with the field message", async () => {
  const r = await call("PATCH", { warmWindowMinutes: 1441 });
  expect(r.statusCode).toBe(400);
  expect(r.json().error).toMatchObject({
    code: "invalid_settings",
    fields: { warmWindowMinutes: "Enter a whole number from 1 to 1440." },
  });
  expect(h.app.factorySettings.warmWindowMinutes()).toBe(70);
});

test.each([["2"], [null], [2.5]])(
  "PATCH with a wrong-type value (%j) is 400 with the field message",
  async (value) => {
    const r = await call("PATCH", { warmWindowMinutes: value });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toMatchObject({
      code: "invalid_settings",
      fields: { warmWindowMinutes: "Enter a whole number from 1 to 1440." },
    });
  },
);

test("an empty PATCH returns the settings without writing or publishing", async () => {
  const frames: ServerMessage[] = [];
  h.app.bus.subscribeAll((m) => frames.push(m));
  for (const payload of [{}, undefined]) {
    const r = await call("PATCH", payload);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ warmWindowMinutes: 70, updatedAt: null, updatedBy: null });
  }
  expect(frames).not.toContainEqual({ type: "settings_changed" });
  expect(h.app.factorySettings.get().updatedAt).toBeNull();
});

test.each([
  ["GET", undefined],
  ["PATCH", { warmWindowMinutes: 2 }],
] as const)(
  "%s needs a human session: no auth and a live agent token both get 401",
  async (method, payload) => {
    const url = "/api/settings/factory";
    expect((await h.app.inject({ method, url, ...(payload ? { payload } : {}) })).statusCode).toBe(
      401,
    );
    const lead = await h.seedAgent({ handle: "lead" });
    const { token } = h.app.agentTokens.mint(lead.id);
    const agent = await h.app.inject({
      method,
      url,
      headers: { authorization: `Bearer ${token}` },
      ...(payload ? { payload } : {}),
    });
    expect(agent.statusCode).toBe(401);
  },
);

test("PATCH saves the loop guard limit and window, and the guard reads them on its next check", async () => {
  const r = await call("PATCH", { loopGuardMessages: 4, loopGuardWindowMinutes: 3 });
  expect(r.statusCode).toBe(200);
  expect(r.json()).toMatchObject({ loopGuardMessages: 4, loopGuardWindowMinutes: 3 });
  expect(h.app.factorySettings.loopGuardMessages()).toBe(4);
  expect(h.app.factorySettings.loopGuardWindowMs()).toBe(180_000);
  expect((await call("GET")).json()).toMatchObject({
    loopGuardMessages: 4,
    loopGuardWindowMinutes: 3,
  });
});

test.each([
  ["loopGuardMessages", 1, "Enter a whole number from 2 to 1000."],
  ["loopGuardMessages", 1001, "Enter a whole number from 2 to 1000."],
  ["loopGuardWindowMinutes", 0, "Enter a whole number from 1 to 1440."],
  ["loopGuardWindowMinutes", 1441, "Enter a whole number from 1 to 1440."],
])("PATCH %s=%i is 400 with the field message", async (field, value, message) => {
  const r = await call("PATCH", { [field]: value });
  expect(r.statusCode).toBe(400);
  expect(r.json().error).toMatchObject({
    code: "invalid_settings",
    fields: { [field]: message },
  });
  expect(h.app.factorySettings.get().updatedAt).toBeNull();
});

/** Spec §7.1, §8.3: the five factory defaults an agent that sets none of its own follows. */
const credential = async (name: string) => {
  const id = randomUUID();
  await h.app.db.insert(schema.credentials).values({
    id,
    name,
    kind: "oauth_token",
    valueEnc: h.app.vault.seal("t", `credentials:${id}`),
  });
};

test("PATCH saves the five defaults, and GET returns them", async () => {
  await credential("work");
  const defaults = {
    defaultModel: "opus",
    defaultEffort: "high",
    defaultRuntime: "local",
    defaultImage: "ghcr.io/x/agent:2",
    defaultCredential: "work",
  } as const;
  const r = await call("PATCH", defaults);
  expect(r.statusCode).toBe(200);
  expect(r.json()).toMatchObject(defaults);
  expect((await call("GET")).json()).toMatchObject(defaults);
  expect(h.app.factorySettings.get()).toMatchObject(defaults);
});

test("PATCH with a credential that doesn't exist is 400 with the field message, and writes nothing", async () => {
  const r = await call("PATCH", { defaultCredential: "ghost" });
  expect(r.statusCode).toBe(400);
  expect(r.json().error).toMatchObject({
    code: "invalid_settings",
    fields: { defaultCredential: "Choose a credential." },
  });
  expect(h.app.factorySettings.get().defaultCredential).toBeUndefined();
  expect(h.app.factorySettings.get().updatedAt).toBeNull();
});

test("null clears an optional default: the image falls back to FACTORY_DEFAULT_IMAGE", async () => {
  await credential("work");
  await call("PATCH", { defaultModel: "opus", defaultImage: "x:1", defaultCredential: "work" });
  const r = await call("PATCH", {
    defaultModel: null,
    defaultImage: null,
    defaultCredential: null,
  });
  expect(r.statusCode).toBe(200);
  expect(r.json().defaultModel).toBeUndefined();
  expect(r.json().defaultCredential).toBeUndefined();
  expect(r.json().defaultImage).toBe(h.app.config.defaultImage);
  expect(h.app.factorySettings.get()).not.toHaveProperty("defaultModel");
  expect(h.app.factorySettings.get()).not.toHaveProperty("defaultCredential");
});

test("the runtime default can't be cleared, and a bad default is 400 with its field", async () => {
  for (const [field, value] of [
    ["defaultRuntime", null],
    ["defaultRuntime", "podman"],
    ["defaultEffort", "extreme"],
    ["defaultModel", "-x"],
    ["defaultImage", ""],
  ] as const) {
    const r = await call("PATCH", { [field]: value });
    expect(r.statusCode, `${field}=${value}`).toBe(400);
    expect(Object.keys(r.json().error.fields)).toEqual([field]);
  }
  expect(h.app.factorySettings.get().updatedAt).toBeNull();
});

test("defaultRuntime local while the local runtime is off is 400 on its field, and writes nothing", async () => {
  (h.app.config as { allowLocalRuntime: boolean }).allowLocalRuntime = false;
  const r = await call("PATCH", { defaultRuntime: "local" });
  expect(r.statusCode).toBe(400);
  expect(r.json().error).toMatchObject({
    code: "invalid_settings",
    fields: { defaultRuntime: "Local is off on this factory." },
  });
  expect(h.app.factorySettings.get().defaultRuntime).toBe("docker");
  expect(h.app.factorySettings.get().updatedAt).toBeNull();
  // Docker stays settable.
  expect((await call("PATCH", { defaultRuntime: "docker" })).statusCode).toBe(200);
});

test("clearing the default credential while an agent follows it is 409 credential_in_use, listing it", async () => {
  await credential("work");
  await call("PATCH", { defaultCredential: "work" });
  await h.seedAgent({ handle: "heir", yaml: { credential: undefined } });
  const r = await call("PATCH", { defaultCredential: null });
  expect(r.statusCode).toBe(409);
  expect(r.json().error).toMatchObject({
    code: "credential_in_use",
    message: "In use by 1 agent.",
    usedBy: ["heir"],
  });
  expect(h.app.factorySettings.get().defaultCredential).toBe("work");
});

test("GET reports who inherits each default: own keys excluded, archived marked, terminated left out, a spawned child's credential follows its spawner", async () => {
  await h.seedAgent({ handle: "own", yaml: { model: "opus", effort: "high", image: "x/y:1" } });
  const lead = await h.seedAgent({
    handle: "lead",
    yaml: { credential: undefined, model: "opus" },
  });
  const kid = await h.seedAgent({ handle: "kid", reportsTo: lead.id });
  await h.app.db
    .update(schema.agents)
    .set({ kind: "ephemeral" })
    .where(eq(schema.agents.id, kid.id));
  const old = await h.seedAgent({ handle: "old", yaml: { credential: undefined } });
  await h.app.db
    .update(schema.agents)
    .set({ archivedAt: new Date() })
    .where(eq(schema.agents.id, old.id));
  const gone = await h.seedAgent({ handle: "gone", reportsTo: lead.id });
  await h.app.db
    .update(schema.agents)
    .set({ kind: "ephemeral", terminatedAt: new Date() })
    .where(eq(schema.agents.id, gone.id));

  const got = ((await call("GET")).json() as FactorySettingsDto).inheritors;
  const live = (handle: string) => ({ handle, archived: false });
  const archived = { handle: "old", archived: true };
  expect(got.model).toEqual([live("kid"), archived]);
  expect(got.effort).toEqual([live("kid"), live("lead"), archived]);
  expect(got.image).toEqual([live("kid"), live("lead"), archived]);
  // The kid's own file names a credential, but a spawned agent runs on its spawner's.
  expect(got.credential).toEqual([live("kid"), live("lead"), archived]);
});
