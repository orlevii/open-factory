import { schema } from "@brownie/db";
import { refOf } from "@brownie/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { insertAgent } from "../agents/testing/rows.ts";
import { principalsByHandles } from "../principals/principal-store.ts";
import { SYSTEM } from "../principals/viewer.ts";
import { makeTestApp, signUp, TEST_ORIGIN, testInvite } from "../test/helpers.ts";

let t: Awaited<ReturnType<typeof makeTestApp>>;
beforeAll(async () => {
  t = await makeTestApp();
});
afterAll(async () => {
  await t.close();
});

const post = (url: string, payload: unknown, headers: Record<string, string> = {}) =>
  t.app.inject({
    method: "POST",
    url,
    headers: { origin: TEST_ORIGIN, ...headers },
    payload: payload as object,
  });

describe("sign-up and /api/me", () => {
  test("sign-up returns a session; /api/me works with cookie and with bearer", async () => {
    const { cookie, token, user, input } = await signUp(t.app, { handle: "alice", name: "Alice" });
    expect(user).toMatchObject({ handle: "alice", name: "Alice", email: input.email });
    expect(user.id).toEqual(expect.any(String));
    expect(token).not.toBe("");
    const viaBearer = await t.app.inject({
      method: "GET",
      url: "/api/me",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(viaBearer.statusCode).toBe(200);
    expect(viaBearer.json()).toEqual(user);
    const viaCookie = await t.app.inject({ method: "GET", url: "/api/me", headers: { cookie } });
    expect(viaCookie.json()).toEqual(user);
  });

  test("/api/me without a session is 401 in the Brownie error shape", async () => {
    const res = await t.app.inject({ method: "GET", url: "/api/me" });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: { code: "unauthorized", message: "Not signed in" } });
  });

  test("a second user can sign up; duplicate handle is HANDLE_TAKEN; duplicate email rejected", async () => {
    const first = await signUp(t.app, { handle: "bob" });
    const dupHandle = await post("/api/auth/sign-up/email", {
      invite: await testInvite(t.app),
      name: "B2",
      handle: "bob",
      email: "other@example.com",
      password: "password123",
    });
    expect(dupHandle.statusCode).toBe(422);
    expect(dupHandle.json()).toMatchObject({ code: "HANDLE_TAKEN" });
    const dupEmail = await post("/api/auth/sign-up/email", {
      invite: await testInvite(t.app),
      name: "B3",
      handle: "bob-two",
      email: first.input.email,
      password: "password123",
    });
    expect(dupEmail.statusCode).toBeGreaterThanOrEqual(400);
    expect(dupEmail.json()).toMatchObject({ code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" });
  });

  test.each(["Bob", "-x", "humans", "me", "scheduler", "system", "all", "a"])(
    "invalid or reserved handle %s is rejected and creates no principal",
    async (handle) => {
      const res = await post("/api/auth/sign-up/email", {
        invite: await testInvite(t.app),
        name: "X",
        handle,
        email: `${handle}-${Date.now()}@example.com`,
        password: "password123",
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ code: "VALIDATION_ERROR" });
      expect(await principalOf(handle)).toBeUndefined();
    },
  );

  test("sign-out with bearer and {} body revokes the token", async () => {
    const { token } = await signUp(t.app);
    const out = await post("/api/auth/sign-out", {}, { authorization: `Bearer ${token}` });
    expect(out.statusCode).toBe(200);
    const me = await t.app.inject({
      method: "GET",
      url: "/api/me",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(me.statusCode).toBe(401);
  });
});

describe("name and email lengths (spec §13.2)", () => {
  const NAME_MESSAGE = "Use 80 characters or fewer.";
  const emailOf = (n: number) => `${"a".repeat(n - "@example.com".length)}@example.com`;
  const signUpBody = async (fields: Record<string, unknown>) => ({
    invite: await testInvite(t.app),
    password: "password123",
    ...fields,
  });

  test("sign-up with an 81-character name is 400 NAME_TOO_LONG, even without a handle", async () => {
    const withHandle = await post(
      "/api/auth/sign-up/email",
      await signUpBody({ name: "n".repeat(81), handle: "long-name", email: emailOf(40) }),
    );
    expect(withHandle.statusCode).toBe(400);
    expect(withHandle.json()).toMatchObject({ code: "NAME_TOO_LONG", message: NAME_MESSAGE });
    const withoutHandle = await post(
      "/api/auth/sign-up/email",
      await signUpBody({ name: "n".repeat(81), email: emailOf(41) }),
    );
    expect(withoutHandle.statusCode).toBe(400);
    expect(withoutHandle.json()).toMatchObject({ code: "NAME_TOO_LONG" });
  });

  test("sign-up with a 255-character email is 400 EMAIL_TOO_LONG", async () => {
    const res = await post(
      "/api/auth/sign-up/email",
      await signUpBody({ name: "Long", handle: "long-email", email: emailOf(255) }),
    );
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      code: "EMAIL_TOO_LONG",
      message: "Use 254 characters or fewer.",
    });
  });

  test("updating the name through /update-user is refused and changes nothing", async () => {
    const { cookie, user } = await signUp(t.app);
    for (const body of [{ name: "Renamed" }, { handle: "renamed" }]) {
      const res = await post("/api/auth/update-user", body, { cookie });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ code: "USE_PATCH_ME" });
    }
    const me = await t.app.inject({ method: "GET", url: "/api/me", headers: { cookie } });
    expect(me.json()).toMatchObject({ name: user.name, handle: user.handle });
  });

  test("update-user without a name succeeds for a user whose stored name is 120 characters", async () => {
    const { cookie, user } = await signUp(t.app);
    await t.db
      .update(schema.users)
      .set({ name: "n".repeat(120) })
      .where(eq(schema.users.id, user.id));
    const res = await post(
      "/api/auth/update-user",
      { image: "https://example.com/a.png" },
      { cookie },
    );
    expect(res.statusCode).toBe(200);
  });
});

describe("auth bridge", () => {
  test("client-supplied X-Forwarded-For is replaced with the socket IP", async () => {
    const spy = vi.spyOn(t.app.auth, "handler");
    try {
      const res = await post(
        "/api/auth/sign-up/email",
        {
          invite: await testInvite(t.app),
          name: "Spoof",
          handle: `spoof-${Date.now() % 100000}`,
          email: `spoof-${Date.now()}@example.com`,
          password: "password123",
        },
        { "x-forwarded-for": "6.6.6.6" },
      );
      expect(res.statusCode).toBe(200);
      const forwarded = spy.mock.calls[0]?.[0] as Request;
      expect(forwarded.headers.get("x-forwarded-for")).toBe("127.0.0.1"); // inject's remoteAddress
      const token = String(res.headers["set-auth-token"]);
      const session = await t.app.auth.api.getSession({
        headers: new Headers({ authorization: `Bearer ${token}` }),
      });
      expect(session?.session.ipAddress).toBe("127.0.0.1");
    } finally {
      spy.mockRestore();
    }
  });

  test("the client's content-length is not forwarded with the re-serialized body", async () => {
    const spy = vi.spyOn(t.app.auth, "handler");
    try {
      const body = '{ "email" : "nobody@example.com" , "password" : "password123" }';
      await t.app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        headers: { origin: TEST_ORIGIN, "content-type": "application/json" },
        payload: body,
      });
      const forwarded = spy.mock.calls[0]?.[0] as Request;
      expect(forwarded.headers.get("content-length")).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });
});

describe("error shape", () => {
  test("Fastify 4xx errors map to bad_request and keep their status", async () => {
    const res = await t.app.inject({
      method: "POST",
      url: "/api/auth/sign-in/email",
      headers: { origin: TEST_ORIGIN, "content-type": "application/json" },
      payload: "",
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: { code: "bad_request", message: expect.any(String) } });
  });

  test("unsupported media type keeps 415 with code bad_request", async () => {
    const res = await t.app.inject({
      method: "POST",
      url: "/api/auth/sign-in/email",
      headers: { origin: TEST_ORIGIN, "content-type": "application/x-nope" },
      payload: "x",
    });
    expect(res.statusCode).toBe(415);
    expect(res.json()).toMatchObject({ error: { code: "bad_request" } });
  });
});

const signUpBody = async (handle: string, email = `${handle}-${Date.now()}@example.com`) => ({
  invite: await testInvite(t.app),
  name: "X",
  handle,
  email,
  password: "password123",
});
const principalOf = async (handle: string) =>
  (await principalsByHandles(t.db, [handle], SYSTEM)).get(handle);

describe("principals at sign-up (spec §4.1)", () => {
  test("sign-up creates a user and its principal with one UUID id", async () => {
    const { user } = await signUp(t.app, { handle: "one-id" });
    expect(user.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(await principalOf("one-id")).toMatchObject({ id: user.id, kind: "human" });
    const rows = await t.db.select().from(schema.users).where(eq(schema.users.id, user.id));
    expect(rows).toHaveLength(1);
  });

  test("GET /api/me returns the user's ref and handle", async () => {
    const { cookie, user } = await signUp(t.app, { handle: "me-ref" });
    const res = await t.app.inject({ method: "GET", url: "/api/me", headers: { cookie } });
    expect(res.json()).toMatchObject({ id: user.id, handle: "me-ref", ref: refOf(user.id) });
  });

  test("sign-up with an agent's handle is refused with 422 and creates nothing", async () => {
    await insertAgent(t.sql, { id: "agent-claim", handle: "agentclaim" });
    await signUp(t.app, { handle: "someone-first" }); // an invite creator exists
    const before = await t.db.select().from(schema.principals);
    const res = await post("/api/auth/sign-up/email", await signUpBody("agentclaim"));
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ code: "HANDLE_TAKEN" });
    expect(await t.db.select().from(schema.principals)).toHaveLength(before.length);
    expect(
      await t.db
        .select()
        .from(schema.users)
        .where(eq(schema.users.email, (await signUpBody("agentclaim")).email)),
    ).toEqual([]);
  });

  test("a failed sign-up leaves no principal behind", async () => {
    const first = await signUp(t.app, { handle: "orphan-owner" });
    const res = await post(
      "/api/auth/sign-up/email",
      await signUpBody("orphan-claim", first.input.email),
    );
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(await principalOf("orphan-claim")).toBeUndefined();
    // The handle is free again for the next sign-up.
    const next = await signUp(t.app, { handle: "orphan-claim" });
    expect(await principalOf("orphan-claim")).toMatchObject({ id: next.user.id });
  });
});

describe("session renewal", () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const sessionCookieOf = (res: { headers: Record<string, unknown> }) =>
    [res.headers["set-cookie"] ?? []]
      .flat()
      .map(String)
      .find((c) => c.startsWith("better-auth.session_token="));
  const expiresAtOf = async (userId: string) => {
    const [row] = await t.db
      .select({ expiresAt: schema.sessions.expiresAt })
      .from(schema.sessions)
      .where(eq(schema.sessions.userId, userId));
    if (!row) throw new Error("no session row");
    return row.expiresAt;
  };
  // Signed in two days ago: past the one-day updateAge, five days left of seven.
  const ageSession = (userId: string) =>
    t.db
      .update(schema.sessions)
      .set({
        expiresAt: new Date(Date.now() + 5 * DAY_MS),
        updatedAt: new Date(Date.now() - 2 * DAY_MS),
      })
      .where(eq(schema.sessions.userId, userId));

  test("an API call on a session due for renewal extends it and sends the browser the renewed cookie", async () => {
    const { cookie, user } = await signUp(t.app);
    await ageSession(user.id);

    const res = await t.app.inject({ method: "GET", url: "/api/me", headers: { cookie } });

    expect(res.statusCode).toBe(200);
    expect(sessionCookieOf(res)).toMatch(/;\s*Max-Age=604800(;|$)/i);
    expect((await expiresAtOf(user.id)).getTime()).toBeGreaterThan(Date.now() + 6.9 * DAY_MS);
  });

  test("a bearer client whose session is due for renewal still gets its user, and the session is extended", async () => {
    const { token, user } = await signUp(t.app);
    await ageSession(user.id);

    const res = await t.app.inject({
      method: "GET",
      url: "/api/me",
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(user);
    expect((await expiresAtOf(user.id)).getTime()).toBeGreaterThan(Date.now() + 6.9 * DAY_MS);
  });

  test("a bearer session used past its renewal point stays signed in and its row is extended", async () => {
    const { token, user } = await signUp(t.app);
    const HOUR_MS = 60 * 60 * 1000;
    const callMe = () =>
      t.app.inject({
        method: "GET",
        url: "/api/me",
        headers: { authorization: `Bearer ${token}` },
      });

    // Control: better-auth judges renewal from expiresAt (due once updateAge of the 7 days has passed). A row with
    // 6.5 days left isn't due, so the same bearer call leaves it exactly as it was.
    const notDue = new Date(Date.now() + 6.5 * DAY_MS);
    await t.db
      .update(schema.sessions)
      .set({ expiresAt: notDue, updatedAt: new Date(Date.now() - 12 * HOUR_MS) })
      .where(eq(schema.sessions.userId, user.id));
    expect((await callMe()).statusCode).toBe(200);
    expect((await expiresAtOf(user.id)).getTime()).toBe(notDue.getTime());

    // Past the one-day updateAge with one hour left: the bearer call alone renews the row.
    await t.db
      .update(schema.sessions)
      .set({
        expiresAt: new Date(Date.now() + HOUR_MS),
        updatedAt: new Date(Date.now() - 2 * DAY_MS),
      })
      .where(eq(schema.sessions.userId, user.id));
    expect((await expiresAtOf(user.id)).getTime()).toBeLessThanOrEqual(Date.now() + HOUR_MS);

    const res = await callMe();

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(user);
    expect((await expiresAtOf(user.id)).getTime()).toBeGreaterThan(Date.now() + 6 * DAY_MS);
  });

  test("an API call on an expired session is 401 and clears the browser's cookie", async () => {
    const { cookie, user } = await signUp(t.app);
    await t.db
      .update(schema.sessions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.sessions.userId, user.id));

    const res = await t.app.inject({ method: "GET", url: "/api/me", headers: { cookie } });

    expect(res.statusCode).toBe(401);
    expect(sessionCookieOf(res)).toMatch(/;\s*Max-Age=0(;|$)/i);
  });

  test("an API call on a fresh session sends no cookie", async () => {
    const { cookie } = await signUp(t.app);

    const res = await t.app.inject({ method: "GET", url: "/api/me", headers: { cookie } });

    expect(res.statusCode).toBe(200);
    expect(res.headers["set-cookie"]).toBeUndefined();
  });
});
