import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { schema } from "@open-factory/db";
import { createFakeCodex } from "@open-factory/harness/testing";
import { MSG } from "@open-factory/shared";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FakeDriver } from "../agents/testing/fake-driver.ts";
import { makeTestApp, signUp } from "../test/helpers.ts";

// Spec §14. The fake Codex only: no network, no real login. Synthetic values throughout.
const CODE = "ABCD-EFGH5";
const URL_ = "https://auth.openai.com/codex/device";
const TOKEN = "SYNTHETIC-REFRESH-TOKEN";
const bytes = (account: string) =>
  Buffer.from(JSON.stringify({ tokens: { account_id: account, refresh_token: TOKEN } }));

let fakeDir: string;
let t: Awaited<ReturnType<typeof makeTestApp>>;
let account = "acct-1";
let cookie: string;
let userId: string;

async function boot(scenario = "codex-login-ok") {
  const fake = createFakeCodex({ scenario });
  fakeDir = fake.dir;
  t = await makeTestApp({
    env: { FACTORY_CODEX_BIN: fake.bin },
    harnesses: { claude: { driver: new FakeDriver() } },
    codexReadAuth: async () => ({ ok: true, accountId: account, bytes: bytes(account) }),
  });
  const me = await signUp(t.app);
  cookie = me.cookie;
  userId = me.user.id;
}
afterEach(async () => {
  await t?.app.codexSignIn.close();
  await t?.close();
  if (fakeDir) rmSync(fakeDir, { recursive: true, force: true });
});
beforeEach(() => {
  account = "acct-1";
});

const call = (who: string, method: "GET" | "POST" | "DELETE", url: string, payload?: object) =>
  t.app.inject({ method, url, headers: { cookie: who }, ...(payload ? { payload } : {}) });

describe("codex sign-in routes (fake Codex)", () => {
  it("every route requires a signed-in user", async () => {
    await boot();
    for (const [method, url] of [
      ["GET", "/api/codex-sign-in"],
      ["POST", "/api/codex-sign-in"],
      ["POST", "/api/codex-sign-in/wait"],
      ["DELETE", "/api/codex-sign-in/x"],
    ] as const)
      expect((await t.app.inject({ method, url, payload: {} })).statusCode).toBe(401);
  });

  it("an agent can't start a ChatGPT sign-in (refused, as the Claude routes refuse it)", async () => {
    await boot();
    const agent = await t.seedAgent({ handle: "dev" });
    const { token } = t.app.agentTokens.mint(agent.id);
    for (const [method, url] of [
      ["GET", "/api/codex-sign-in"],
      ["POST", "/api/codex-sign-in"],
    ] as const) {
      const r = await t.app.inject({
        method,
        url,
        headers: { authorization: `Bearer ${token}` },
        payload: {},
      });
      expect(r.statusCode).toBe(401);
    }
    expect(t.app.codexSignIn.view(agent.id)).toBeNull();
  });

  it("GET reports unavailable when the codex binary isn't installed", async () => {
    await boot();
    const r = await call(cookie, "GET", "/api/codex-sign-in");
    expect(r.json()).toEqual({ available: true, attempt: null });
    await t.app.codexSignIn.close();
    await t.close();
    t = await makeTestApp({ harnesses: { claude: { driver: new FakeDriver() } } });
    cookie = (await signUp(t.app)).cookie;
    expect((await call(cookie, "GET", "/api/codex-sign-in")).json()).toEqual({
      available: false,
      attempt: null,
    });
    const s = await call(cookie, "POST", "/api/codex-sign-in", {});
    expect(s.statusCode).toBe(503);
  });

  it("signs in: start shows the code, wait settles and the credential exists", async () => {
    await boot();
    const s = await call(cookie, "POST", "/api/codex-sign-in", { name: "work" });
    expect(s.statusCode).toBe(200);
    const { attempt } = s.json();
    expect(attempt).toMatchObject({
      state: "awaiting_approval",
      verificationUrl: URL_,
      userCode: CODE,
      purpose: "create",
      name: "work",
    });
    const w = await call(cookie, "POST", "/api/codex-sign-in/wait", {
      attemptId: attempt.attemptId,
    });
    expect(w.statusCode).toBe(200);
    expect(w.json().attempt).toMatchObject({ state: "settled", outcome: "added", name: "work" });
    // The view never carries the account id, file content or token-like strings.
    const walk = (v: unknown, out: string[] = []): string[] => {
      if (v && typeof v === "object")
        for (const [k, x] of Object.entries(v)) {
          out.push(k);
          walk(x, out);
        }
      else out.push(String(v));
      return out;
    };
    const flat = walk(w.json()).join("\n");
    expect(flat).not.toMatch(/account/i);
    expect(flat).not.toContain("acct-1");
    expect(flat).not.toContain(TOKEN);
    expect(JSON.stringify(w.json())).not.toContain(CODE);
    const list = (await call(cookie, "GET", "/api/credentials")).json().credentials;
    expect(list.find((c: { name: string }) => c.name === "work")).toMatchObject({
      harness: "codex",
      kind: "chatgpt",
    });
    // The human who signed in is recorded as the one who added it.
    const [row] = await t.db
      .select({ createdBy: schema.credentials.createdBy })
      .from(schema.credentials)
      .where(eq(schema.credentials.name, "work"));
    expect(row?.createdBy).toBe(userId);
  });

  it("another human can't see or cancel my attempt (404)", async () => {
    await boot("codex-login-silent");
    const other = (await signUp(t.app)).cookie;
    const first = (await call(cookie, "POST", "/api/codex-sign-in", {})).json().attempt.attemptId;
    expect((await call(other, "GET", "/api/codex-sign-in")).json().attempt).toBeNull();
    for (const [method, url, payload] of [
      ["POST", "/api/codex-sign-in/wait", { attemptId: first }],
      ["DELETE", `/api/codex-sign-in/${first}`, undefined],
    ] as const) {
      const r = await call(other, method, url, payload);
      expect(r.statusCode).toBe(404);
      expect(r.json().error.code).toBe("sign_in_not_found");
    }
    expect((await call(cookie, "GET", "/api/codex-sign-in")).json().attempt).toMatchObject({
      attemptId: first,
    });
  });

  it("cancel answers 204 and is idempotent; a pending wait ends 404, a replaced one 409", async () => {
    await boot("codex-login-silent");
    const a = (await call(cookie, "POST", "/api/codex-sign-in", {})).json().attempt.attemptId;
    const pending = call(cookie, "POST", "/api/codex-sign-in/wait", { attemptId: a });
    const del = await call(cookie, "DELETE", `/api/codex-sign-in/${a}`);
    expect(del.statusCode).toBe(204);
    const cut = await pending;
    expect(cut.statusCode).toBe(404);
    expect(cut.json().error.code).toBe("sign_in_not_found");
    expect((await call(cookie, "DELETE", `/api/codex-sign-in/${a}`)).statusCode).toBe(204);

    const b = (await call(cookie, "POST", "/api/codex-sign-in", {})).json().attempt.attemptId;
    const waiting = call(cookie, "POST", "/api/codex-sign-in/wait", { attemptId: b });
    await call(cookie, "POST", "/api/codex-sign-in", {});
    const replaced = await waiting;
    expect(replaced.statusCode).toBe(409);
    expect(replaced.json().error.code).toBe("sign_in_replaced");
  });

  it("replace on a non-chatgpt credential is refused (409, the sign_in_state constant)", async () => {
    await boot();
    // A row inserted directly: creating one through the API would verify it against the real service.
    await t.db.insert(schema.credentials).values({
      id: randomUUID(),
      name: "claude-key",
      harness: "claude",
      kind: "api_key",
      valueEnc: Buffer.from("x"),
    });
    const r = await call(cookie, "POST", "/api/codex-sign-in", { replace: "claude-key" });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toMatchObject({ code: "sign_in_state", message: MSG.signInState });
    const missing = await call(cookie, "POST", "/api/codex-sign-in", { replace: "nothing-here" });
    expect(missing.statusCode).toBe(404);
  });

  it("replace updates the same account's credential; another account gets the fixed mismatch code", async () => {
    await boot();
    const added = await call(cookie, "POST", "/api/codex-sign-in", { name: "work" });
    await call(cookie, "POST", "/api/codex-sign-in/wait", {
      attemptId: added.json().attempt.attemptId,
    });
    const same = await call(cookie, "POST", "/api/codex-sign-in", { replace: "work" });
    const done = await call(cookie, "POST", "/api/codex-sign-in/wait", {
      attemptId: same.json().attempt.attemptId,
    });
    expect(done.json().attempt).toMatchObject({
      state: "settled",
      outcome: "updated",
      purpose: "replace",
      name: "work",
    });

    account = "acct-2";
    const other = await call(cookie, "POST", "/api/codex-sign-in", { replace: "work" });
    const failed = await call(cookie, "POST", "/api/codex-sign-in/wait", {
      attemptId: other.json().attempt.attemptId,
    });
    expect(failed.json().attempt).toMatchObject({ state: "failed", failure: "account_mismatch" });
    // A new credential under a taken name fails with its own fixed code.
    const taken = await call(cookie, "POST", "/api/codex-sign-in", { name: "work" });
    const t2 = await call(cookie, "POST", "/api/codex-sign-in/wait", {
      attemptId: taken.json().attempt.attemptId,
    });
    expect(t2.json().attempt).toMatchObject({ state: "failed", failure: "name_taken" });
  });
});
