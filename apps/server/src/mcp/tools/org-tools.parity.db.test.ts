import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { schema } from "@open-factory/db";
import { createFakeClaude } from "@open-factory/harness/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { makeTestApp, TEST_ORIGIN } from "../../test/helpers.ts";
import { callTool, mcpCall } from "../testing/mcp-client.ts";

/**
 * The org tools for projects, factory settings and credential removal, as a Chief of Staff, against what the human
 * routes answer: the same effects and the same refusal sentences, and never a credential value.
 */
type T = Awaited<ReturnType<typeof makeTestApp>>;
let t: T;
let url: string;
let chiefToken: string;
let plainToken: string;
const NEW_TOOLS = [
  "create_project",
  "update_project",
  "delete_project",
  "get_factory_settings",
  "update_factory_settings",
  "delete_credential",
];
let cookies: { owner: string; "other human": string };
const C_HANDLE = "or-chief-of-staff";
const LABEL = "Or's Chief of Staff";
const CRED_VALUE = "sk-ant-oat01-PARITY-VALUE";

const folder = () => realpathSync(mkdtempSync(path.join(tmpdir(), "of-parity-")));
const as = (who: keyof typeof cookies, method: string, u: string, payload?: unknown) =>
  t.app.inject({
    method: method as "GET",
    url: u,
    ...(payload ? { payload: payload as object } : {}),
    headers: { cookie: cookies[who], origin: TEST_ORIGIN },
  });
const tool = async (name: string, args: object = {}) => {
  const r = await callTool(url, chiefToken, name, args);
  const text = r.content[0]?.text ?? "";
  return { err: r.isError === true, text, json: r.isError ? undefined : JSON.parse(text) };
};
const projects = async () =>
  (
    (await as("owner", "GET", "/api/projects")).json() as {
      projects: { name: string; hostPath: string }[];
    }
  ).projects;

beforeAll(async () => {
  t = await makeTestApp({
    env: { FACTORY_CLAUDE_BIN: createFakeClaude({ scenario: "reply" }).bin },
  });
  url = `http://127.0.0.1:${t.app.agentListener.port}`;
  const o = await t.signUpUser({ handle: "or", name: "Or Levi" });
  const b = await t.signUpUser({ handle: "bea", name: "Bea Stone" });
  cookies = { owner: o.cookie, "other human": b.cookie };
  for (const name of ["shared", "spare", "hidden-cred"]) {
    const id = randomUUID();
    await t.db.insert(schema.credentials).values({
      id,
      name,
      harness: "claude",
      kind: "oauth_token",
      valueEnc: t.app.vault.seal(CRED_VALUE, `credentials:${id}`),
    });
  }
  const c = await t.seedAgent({ handle: C_HANDLE, reportsTo: o.user.id });
  await t.db.update(schema.agents).set({ chiefOfStaff: true }).where(eq(schema.agents.id, c.id));
  await t.seedAgent({ handle: "bea-dev", reportsTo: b.user.id, yaml: { credential: "shared" } });
  for (const name of ["held-by-dev", "held-by-chief"])
    await t.db.insert(schema.projects).values({ id: randomUUID(), name, hostPath: folder() });
  await t.seedAgent({
    handle: "bea-holder",
    reportsTo: b.user.id,
    yaml: { projects: ["held-by-dev"] },
  });
  chiefToken = t.app.agentTokens.mint(c.id).token;
  const plain = await t.seedAgent({ handle: "plain-dev", reportsTo: o.user.id });
  plainToken = t.app.agentTokens.mint(plain.id).token;
  // A Chief of Staff of the OTHER human: the owner can't see it, so a refusal names it by its label only.
  const hidden = await t.seedAgent({
    handle: "bea-hidden-chief",
    reportsTo: b.user.id,
    yaml: { credential: "hidden-cred", projects: ["held-by-chief"] },
  });
  await t.db
    .update(schema.agents)
    .set({ chiefOfStaff: true })
    .where(eq(schema.agents.id, hidden.id));
});
afterAll(async () => t.close());

describe("projects", () => {
  test("create, update and delete change what the REST list returns", async () => {
    const a = folder();
    const created = await tool("create_project", { name: "site", host_path: a });
    expect(created.err).toBe(false);
    expect((await projects()).map((p) => p.name)).toContain("site");
    const b = folder();
    expect((await tool("update_project", { name: "site", host_path: b })).err).toBe(false);
    expect((await projects()).find((p) => p.name === "site")?.hostPath).toBe(b);
    expect((await tool("delete_project", { name: "site" })).json).toEqual({
      name: "site",
      deleted: true,
    });
    expect((await projects()).map((p) => p.name)).not.toContain("site");
  });

  test("a duplicate name is refused with the REST sentence", async () => {
    const dir = folder();
    expect((await tool("create_project", { name: "dup", host_path: dir })).err).toBe(false);
    const rest = await as("owner", "POST", "/api/projects", { name: "dup", hostPath: folder() });
    expect(rest.statusCode).toBe(409);
    const r = await tool("create_project", { name: "dup", host_path: folder() });
    expect(r.err).toBe(true);
    expect(r.text).toBe(rest.json().error.message);
    expect(r.text).toBe("A project named dup already exists.");
  });

  test("delete_project is refused while an agent holds it, with the REST sentence", async () => {
    const rest = await as("owner", "DELETE", "/api/projects/held-by-dev");
    expect(rest.statusCode).toBe(409);
    const r = await tool("delete_project", { name: "held-by-dev" });
    expect(r.err).toBe(true);
    expect(r.text).toBe(rest.json().error.message);
    expect(r.text).toContain("@bea-holder");
    expect((await projects()).map((p) => p.name)).toContain("held-by-dev");
  });

  test("delete_project names a hidden Chief of Staff holder by its label only", async () => {
    const r = await tool("delete_project", { name: "held-by-chief" });
    expect(r.err).toBe(true);
    expect(r.text).toBe("Granted to: Bea's Chief of Staff.");
    expect(r.text).not.toContain("bea-hidden-chief");
    expect(r.text).not.toContain(await t.refOf("bea-hidden-chief"));
    expect((await projects()).map((p) => p.name)).toContain("held-by-chief");
  });

  test("a missing project is refused like REST", async () => {
    const r = await tool("delete_project", { name: "ghost" });
    expect(r.err).toBe(true);
    expect(r.text).toBe((await as("owner", "DELETE", "/api/projects/ghost")).json().error.message);
  });
});

describe("factory settings", () => {
  test("get and update agree with the REST GET", async () => {
    const r = await tool("update_factory_settings", {
      patch: { warmWindowMinutes: 91, loopGuardMessages: 12 },
    });
    expect(r.err).toBe(false);
    const rest = (await as("owner", "GET", "/api/settings/factory")).json();
    expect(rest).toMatchObject({ warmWindowMinutes: 91, loopGuardMessages: 12 });
    const got = await tool("get_factory_settings");
    expect(got.json).toMatchObject({ warmWindowMinutes: 91, loopGuardMessages: 12 });
    expect(r.json).toMatchObject({ warmWindowMinutes: 91, loopGuardMessages: 12 });
  });

  test("an out-of-range value is refused with the REST range sentence and changes nothing", async () => {
    const rest = await as("owner", "PATCH", "/api/settings/factory", { warmWindowMinutes: 0 });
    expect(rest.statusCode).toBe(400);
    const r = await tool("update_factory_settings", { patch: { warmWindowMinutes: 0 } });
    expect(r.err).toBe(true);
    expect(r.text).toBe(rest.json().error.message);
    expect(r.text).toMatch(/^Enter a whole number from \d+ to \d+\.$/);
    expect((await as("owner", "GET", "/api/settings/factory")).json().warmWindowMinutes).toBe(91);
  });

  test("an unknown key (allowLocalRuntime included) is refused with the REST sentence", async () => {
    const rest = await as("owner", "PATCH", "/api/settings/factory", { allowLocalRuntime: true });
    expect(rest.statusCode).toBe(400);
    const r = await tool("update_factory_settings", { patch: { allowLocalRuntime: true } });
    expect(r.err).toBe(true);
    expect(r.text).toBe(rest.json().error.message);
  });

  test.each([
    ["owner", `@${C_HANDLE}`],
    ["other human", LABEL],
  ] as const)("updatedBy for the %s after the Chief of Staff's change", async (who, label) => {
    expect((await tool("update_factory_settings", { patch: { loopGuardMessages: 13 } })).err).toBe(
      false,
    );
    const res = await as(who, "GET", "/api/settings/factory");
    expect(res.json().updatedBy).toBe(label);
    if (who === "other human") expect(res.body).not.toContain(C_HANDLE);
  });

  test("a human's later change is stamped by the human for both viewers", async () => {
    const res = await as("other human", "PATCH", "/api/settings/factory", {
      loopGuardMessages: 14,
    });
    expect(res.statusCode).toBe(200);
    for (const who of ["owner", "other human"] as const)
      expect((await as(who, "GET", "/api/settings/factory")).json().updatedBy).toBe("@bea");
  });
});

describe("credentials", () => {
  test("delete_credential refuses one in use with the REST used-by sentence", async () => {
    const rest = await as("owner", "DELETE", "/api/credentials/shared");
    expect(rest.statusCode).toBe(409);
    const r = await tool("delete_credential", { name: "shared" });
    expect(r.err).toBe(true);
    expect(r.text).toBe(rest.json().error.message);
    expect(r.text).toContain("bea-dev");
    expect(r.text).not.toContain(CRED_VALUE);
  });

  test("delete_credential names a hidden carrier by its owner's label only, never its handle", async () => {
    const rest = await as("owner", "DELETE", "/api/credentials/hidden-cred");
    expect(rest.statusCode).toBe(409);
    const r = await tool("delete_credential", { name: "hidden-cred" });
    expect(r.err).toBe(true);
    expect(r.text).toBe(rest.json().error.message);
    expect(r.text).toMatch(/Carried by: Bea's Chief of Staff\./);
    expect(r.text).not.toContain("bea-hidden-chief");
    expect(r.text).not.toContain(await t.refOf("bea-hidden-chief"));
  });

  test("delete_credential removes an unused one; no result carries a value", async () => {
    const r = await tool("delete_credential", { name: "spare" });
    expect(r.json).toEqual({ name: "spare", deleted: true });
    expect(r.text).not.toContain(CRED_VALUE);
    const list = await as("owner", "GET", "/api/credentials");
    expect(list.json().credentials.map((c: { name: string }) => c.name)).not.toContain("spare");
    expect(list.body).not.toContain(CRED_VALUE);
  });

  test("results of every tool here are free of the credential value", async () => {
    const SENTINEL = "SENTINEL-NOT-A-SECRET-98765";
    const dir = folder();
    for (const [n, a] of [
      ["create_project", { name: SENTINEL, host_path: dir }],
      ["update_project", { name: SENTINEL, host_path: folder() }],
      ["get_factory_settings", {}],
      ["delete_credential", { name: "nope" }],
      ["list_org_resources", {}],
    ] as const)
      expect((await tool(n, a)).text).not.toContain(CRED_VALUE);
    // Nothing a caller passes in lands in a credential's stored value.
    const rows = await t.db.select().from(schema.credentials);
    for (const r of rows)
      expect((r.valueEnc ?? Buffer.alloc(0)).toString("utf8")).not.toContain(SENTINEL);
    await tool("delete_project", { name: SENTINEL });
  });
});

describe("a plain agent", () => {
  test("is not offered the new tools and cannot call them", async () => {
    const list = (await mcpCall(url, plainToken, "tools/list", {})).json.result.tools as {
      name: string;
    }[];
    for (const n of NEW_TOOLS) expect(list.map((x) => x.name)).not.toContain(n);
    for (const n of NEW_TOOLS) {
      const r = await mcpCall(url, plainToken, "tools/call", { name: n, arguments: {} });
      expect(r.json?.result, n).toBeUndefined();
      expect(r.json?.error?.message ?? "", n).toContain(n);
    }
  });
});
