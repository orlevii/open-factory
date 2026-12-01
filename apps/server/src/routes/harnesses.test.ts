import { afterEach, expect, test } from "vitest";
import { makeTestApp, signUp } from "../test/helpers.ts";

let h: Awaited<ReturnType<typeof makeTestApp>> | undefined;
afterEach(() => h?.close());

const harnessesOf = async (app: Awaited<ReturnType<typeof makeTestApp>>["app"]) => {
  const or = await signUp(app, { handle: "or" });
  const res = await app.inject({
    method: "GET",
    url: "/api/harnesses",
    headers: { cookie: or.cookie },
  });
  return { res, or };
};

test("401 without a session", async () => {
  h = await makeTestApp();
  expect((await h.app.inject({ method: "GET", url: "/api/harnesses" })).statusCode).toBe(401);
});

test("an installed harness is listed with its label, capabilities, credential kinds and runtimes", async () => {
  h = await makeTestApp();
  const { res } = await harnessesOf(h.app);
  expect(res.statusCode).toBe(200);
  const [claude] = res.json().harnesses;
  expect(res.json().harnesses).toHaveLength(1);
  expect(claude).toMatchObject({
    id: "claude",
    label: "Claude Code",
    installed: true,
    credentialKinds: ["oauth_token", "api_key"],
    runtimes: ["docker", "local"],
  });
  expect(claude.harnessCapabilities.crons).toBe(true);
});

test("a harness whose binary doesn't run is reported not installed", async () => {
  h = await makeTestApp({ env: { FACTORY_CLAUDE_BIN: "/nonexistent/claude" } });
  const { res, or } = await harnessesOf(h.app);
  expect(res.statusCode).toBe(200);
  expect(res.json().harnesses[0]).toMatchObject({ id: "claude", installed: false });
  const created = await h.app.inject({
    method: "POST",
    url: "/api/agents",
    headers: { cookie: or.cookie },
    payload: { handle: "dev", harness: "claude", runtime: "local", reportsTo: await h.refOf("or") },
  });
  expect(created.statusCode).toBe(409);
  expect(created.json().error.message).toBe("Claude Code isn't installed on this server.");
});
