import Fastify from "fastify";
import { afterAll, beforeAll, expect, test } from "vitest";
import { ev, FakeDriver } from "./agents/testing/fake-driver.ts";
import { loggerOptions } from "./app.ts";
import { makeTestApp, TEST_ORIGIN } from "./test/helpers.ts";

// Spec 11.1: credential values and secret values never reach the log output.
const CRED = "sk-ant-oat01-SENTINEL-CREDENTIAL-VALUE";
const SECRET = "SENTINEL-SECRET-VALUE-9f3a";

const lines: string[] = [];
const out = () => lines.join("");
const driver = new FakeDriver();
let t: Awaited<ReturnType<typeof makeTestApp>>;
let cookie: string;

const watcher = setInterval(() => {
  for (const p of driver.starts) {
    if ((p as unknown as { answered?: boolean }).answered) continue;
    (p as unknown as { answered?: boolean }).answered = true;
    p.emit(ev.session(), ev.turn(), ev.end());
  }
}, 5);

beforeAll(async () => {
  t = await makeTestApp({
    harnesses: { claude: { driver } },
    logStream: { write: (s) => void lines.push(s) },
  });
  cookie = (await t.signUpUser({ handle: "or" })).cookie;
});
afterAll(async () => {
  clearInterval(watcher);
  await t.close();
});

test("the capture is live: an unredacted field does show up", () => {
  t.app.log.info({ marker: "visible-marker" }, "probe");
  expect(out()).toContain("visible-marker");
});

test("a failing answer request's log line doesn't contain the secret value", async () => {
  // Chief of Staff spec §9.4: an answer body nests its values one level deeper than `*.*.value` reaches.
  const FORM = "FAKE-FORM-ANSWER-CANARY-5b1e";
  const answers = { GH_TOKEN: { secret: { mode: "new", value: FORM } }, region: { value: FORM } };
  for (const payload of [
    { answers },
    { answers: { ...answers, bad: { secret: { mode: "bogus", value: FORM } } } },
  ]) {
    const r = await t.app.inject({
      method: "POST",
      url: "/api/form-requests/no-such-request/answer",
      headers: { cookie, origin: TEST_ORIGIN },
      payload,
    });
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
    expect(r.body).not.toContain(FORM);
  }
  expect(out()).toContain("/api/form-requests/no-such-request/answer");
  expect(out()).not.toContain(FORM);
  // Fastify's `req` serializer leaves the body out today; the factory's redact paths hide it from a logger that keeps it.
  const kept: string[] = [];
  const { transport: _t, ...opts } = loggerOptions(t.config) as ReturnType<typeof loggerOptions> & {
    transport?: unknown;
  };
  const bare = Fastify({
    logger: {
      ...opts,
      level: "info",
      stream: { write: (s: string) => void kept.push(s) },
      serializers: { req: (r) => r as unknown as Record<string, unknown> },
    },
  });
  bare.log.error({ req: { method: "POST", body: { answers } } }, "answer failed");
  await bare.close();
  expect(kept.join("")).toContain('"msg":"answer failed"');
  expect(kept.join("")).toContain('"mode":"new"');
  expect(kept.join("")).not.toContain(FORM);
});

test("POST /api/credentials, POST /api/secrets and PUT /api/secrets/:key/value never log their values", async () => {
  const created = await t.app.inject({
    method: "POST",
    url: "/api/credentials",
    headers: { cookie },
    payload: { name: "work", harness: "claude", kind: "oauth_token", value: CRED },
  });
  expect(created.statusCode).toBe(201);
  const put = await t.app.inject({
    method: "POST",
    url: "/api/secrets",
    headers: { cookie },
    payload: { key: "my-secret", displayName: "My secret", value: SECRET },
  });
  expect(put.statusCode).toBe(201);
  const rotated = await t.app.inject({
    method: "PUT",
    url: "/api/secrets/my-secret/value",
    headers: { cookie },
    payload: { value: SECRET },
  });
  expect(rotated.statusCode).toBe(200);
  // Failure paths log too (validation error, duplicate).
  await t.app.inject({
    method: "POST",
    url: "/api/credentials",
    headers: { cookie },
    payload: { name: "work", harness: "claude", kind: "oauth_token", value: CRED },
  });
  await t.app.inject({
    method: "POST",
    url: "/api/secrets",
    headers: { cookie },
    payload: { key: "my-secret", displayName: "Again", value: SECRET },
  });
  await t.app.inject({
    method: "POST",
    url: "/api/secrets",
    headers: { cookie },
    payload: { key: "Bad Key", displayName: "Bad", value: SECRET },
  });
  await t.app.close();
  expect(out()).toContain('"msg":"incoming request"');
  expect(out()).not.toContain(CRED);
  expect(out()).not.toContain(SECRET);
});

test("the new redact paths hide sentinels at every shape", () => {
  const S = "SENTINEL-REDACT-VALUE-77";
  const log = t.app.log;
  log.info({ x: { ANTHROPIC_API_KEY: S } }, "a1");
  log.info({ env: { ANTHROPIC_API_KEY: S } }, "a2");
  log.info({ spec: { env: { ANTHROPIC_API_KEY: S } } }, "a3");
  log.info({ x: { CLAUDE_CODE_OAUTH_TOKEN: S } }, "o1");
  log.info({ env: { CLAUDE_CODE_OAUTH_TOKEN: S } }, "o2");
  log.info({ spec: { env: { CLAUDE_CODE_OAUTH_TOKEN: S } } }, "o3");
  log.info({ secret: { value: S } }, "v1");
  log.info({ body: { inner: { value: S } } }, "v2");
  log.info({ cred: { token: S } }, "t1");
  log.info({ spec: { env: { ANY_NAME: S, OTHER: S } } }, "e1");
  log.info({ req: { password: S }, password: S }, "p1");
  const text = out();
  for (const m of ["a1", "a2", "a3", "o1", "o2", "o3", "v1", "v2", "t1", "e1", "p1"])
    expect(text).toContain(`"msg":"${m}"`);
  expect(text).not.toContain(S);
});
