import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createCodexDriver, localTransport } from "@open-factory/harness";
import { createFakeCodex, type FakeCodexScenario } from "@open-factory/harness/testing";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { createClaudeAdapter } from "../harnesses/claude/index.ts";
import { codexCredentialHooks } from "../harnesses/codex/adapter.ts";
import { createHarnessRegistry } from "../harnesses/registry.ts";
import type { HarnessAdapter } from "../harnesses/types.ts";
import { FakeDriver } from "./testing/fake-driver.ts";
import { okSpec, RuntimeHarness } from "./testing/runtime-harness.ts";

/**
 * Spec §8.3: the Codex API-key failures, through the real Codex driver and mapper over the fake app-server. The
 * adapter isn't registered in the factory yet (Task 10), so the registry here is a Claude-shaped adapter carrying the
 * Codex driver and the Codex credential hooks: the seam under test is the runtime's handling of what the mapper emits.
 */
const h = new RuntimeHarness();
const released: { ref: string; how: string }[] = [];
let starts = 0;
let stateDir: string;

beforeAll(async () => {
  await h.setup();
  stateDir = mkdtempSync(path.join(tmpdir(), "codex-rt-state-"));
});
afterAll(() => h.close());

async function runWith(scenario: string | FakeCodexScenario) {
  const fake = createFakeCodex({ scenario });
  const cwd = mkdtempSync(path.join(tmpdir(), "codex-rt-"));
  const real = createCodexDriver({
    log: { debug() {}, info() {}, warn() {}, error() {} } as never,
    transports: { docker: localTransport, local: localTransport },
  });
  const hooks = codexCredentialHooks({ stateDir });
  const claude = createClaudeAdapter({
    bins: { host: "x", docker: "x" },
    driver: new FakeDriver(),
    verifyDriver: new FakeDriver(),
  });
  const codex: HarnessAdapter = {
    ...claude,
    ...hooks,
    id: "codex",
    driver: {
      start: (spec, opts) => {
        starts += 1;
        return real.start(spec, opts);
      },
    },
    releaseCredential: async (i) => {
      released.push(i);
    },
  };
  await h.makeRuntime({
    harnesses: createHarnessRegistry([codex]),
    spec: (a) => ({
      ...okSpec(a),
      cwd,
      bin: fake.bin,
      env: { PATH: process.env.PATH ?? "" },
      harness: { id: "codex", permissionMode: "bypass" },
    }),
  });
  await h.rt.settled();
  // makeRuntime stopped the previous test's runtime first: whatever it released and started is not this test's.
  released.length = 0;
  starts = 0;
  await h.send("Say hello.");
}

const agentRow = async () => {
  const [r] = await h.t
    .sql`select status, last_error, error_kind from agents where id = ${h.agentId}`;
  return r;
};
const credRow = async () => {
  const [r] = await h.t
    .sql`select rejected_at, last_error, rate_limited_until, rate_limit_exact from credentials where id = ${`cred-${h.agentId}`}`;
  return r;
};

test("spend-limit: the agent goes Errored with the spend-limit copy, and nothing retries it", async () => {
  await runWith("spend-limit");
  await vi.waitFor(async () => expect((await agentRow())?.status).toBe("errored"), {
    timeout: 15_000,
  });
  const r = await agentRow();
  expect(r?.last_error).toBe(
    `OpenAI spend limit reached for this key. Raise it on platform.openai.com, then restart @dev${h.agentId.slice(1)}.`,
  );
  await vi.waitFor(() => expect(released.map((r) => r.how)).toEqual(["stop"]), { timeout: 15_000 });
  expect(starts).toBe(1);
  expect((await credRow())?.rejected_at).toBeNull();
});

test("auth-failure with an API key: 'OpenAI rejected this key.' and the credential is marked rejected", async () => {
  await runWith("auth-failure");
  await vi.waitFor(async () => expect((await agentRow())?.status).toBe("errored"), {
    timeout: 15_000,
  });
  expect((await agentRow())?.last_error).toBe("OpenAI rejected this key.");
  const c = await credRow();
  expect(c?.rejected_at).not.toBeNull();
  expect(c?.last_error).toBe("OpenAI rejected this key.");
  expect(starts).toBe(1);
});

test("rateLimitExceeded: rate_limited and the credential pause with the 30-minute fallback; not Errored", async () => {
  const before = Date.now();
  await runWith({ onTurn: [{ emit: { fixture: "synthetic/rate-limit", lines: [1, 7] } }] });
  await vi.waitFor(async () => expect((await credRow())?.rate_limited_until).not.toBeNull(), {
    timeout: 15_000,
  });
  const c = await credRow();
  expect(c?.rate_limit_exact).toBe(false);
  const until = new Date(c?.rate_limited_until).getTime();
  expect(until).toBeGreaterThan(before + 29 * 60_000);
  expect(until).toBeLessThan(Date.now() + 31 * 60_000);
  expect((await agentRow())?.status).not.toBe("errored");
});

test("a stop empties the credential file; an archive's exit removes it", async () => {
  await runWith("reply");
  await vi.waitFor(async () => expect(starts).toBe(1), { timeout: 15_000 });
  await vi.waitFor(
    async () =>
      expect(
        (
          await h.t
            .sql`select 1 from session_events where agent_id = ${h.agentId} and type = 'turn_end'`
        ).length,
      ).toBe(1),
    { timeout: 15_000 },
  );
  await h.rt.stop();
  await vi.waitFor(() => expect(released.map((r) => r.how)).toEqual(["stop"]), { timeout: 15_000 });
  released.length = 0;
  await h.send("again");
  await vi.waitFor(() => expect(starts).toBe(2), { timeout: 15_000 });
  h.rt.markArchived();
  await h.rt.stop();
  await vi.waitFor(() => expect(released.map((r) => r.how)).toEqual(["remove"]), {
    timeout: 15_000,
  });
});
