import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { ev } from "./testing/fake-driver.ts";
import { RuntimeHarness } from "./testing/runtime-harness.ts";

/**
 * #148: a Claude turn that fails authentication (a revoked or expired token) errors the agent, stops its process and
 * marks the credential it launched with rejected, as a failed Verify does, so its row offers Sign in again.
 */
const h = new RuntimeHarness();
beforeAll(() => h.setup());
afterAll(() => h.close());

const agentRow = async () => {
  const [r] = await h.t
    .sql`select status, last_error, error_kind from agents where id = ${h.agentId}`;
  return r;
};
const credRow = async () => {
  const [r] = await h.t
    .sql`select rejected_at, last_error from credentials where id = ${`cred-${h.agentId}`}`;
  return r;
};

test("authentication_failed: Errored with Verify's copy, the process stopped, the credential rejected", async () => {
  await h.makeRuntime();
  await h.send("go");
  const proc = h.driver.last;
  proc.emit(ev.session(), ev.turn(), {
    type: "error",
    source: "api",
    message: "Invalid bearer token",
    code: "authentication_failed",
    fix: "credentials",
  });
  await vi.waitFor(async () => expect((await agentRow())?.status).toBe("errored"), {
    timeout: 5_000,
  });
  expect(await agentRow()).toMatchObject({
    last_error: "Claude rejected this token.",
    error_kind: "start",
  });
  // The runtime errors the agent first and marks the credential after: waited for, not read once.
  await vi.waitFor(async () => expect((await credRow())?.rejected_at).not.toBeNull());
  expect((await credRow())?.last_error).toBe("Claude rejected this token.");
  await vi.waitFor(() => expect(proc.stopped).toBe(true), { timeout: 5_000 });
  expect(h.driver.starts).toHaveLength(1);
});

test("an ordinary API error leaves the credential alone", async () => {
  await h.makeRuntime();
  await h.send("go");
  h.driver.last.emit(
    ev.session(),
    ev.turn(),
    { type: "error", source: "api", message: "Overloaded" },
    ev.usage(),
    ev.end({ isError: true }),
  );
  await h.rt.settled();
  expect((await credRow())?.rejected_at).toBeNull();
  expect((await agentRow())?.status).not.toBe("errored");
});
