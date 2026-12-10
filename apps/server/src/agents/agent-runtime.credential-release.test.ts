import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { createClaudeAdapter } from "../harnesses/claude/index.ts";
import { codexCredentialHooks } from "../harnesses/codex/adapter.ts";
import { codexKeyFile, deliverCodexKey } from "../harnesses/codex/credential.ts";
import { createHarnessRegistry } from "../harnesses/registry.ts";
import type { HarnessAdapter } from "../harnesses/types.ts";
import type { CredentialPause } from "../supervisor/slots.ts";
import { FakeDriver } from "./testing/fake-driver.ts";
import { okSpec, RuntimeHarness } from "./testing/runtime-harness.ts";
import { RecordingSlots } from "./testing/slots.ts";

/**
 * Spec §8.1: the key a start writes is released when no process launches (a credential pause, an archive that
 * arrived during the prepare), and an archive removes it even when this server never ran the agent (a restart left no
 * process to say which harness wrote it).
 */
const h = new RuntimeHarness();
let stateDir: string;
beforeAll(async () => {
  await h.setup();
  // `<FACTORY_HOME>/state`: the keys sit at `<FACTORY_HOME>/state/workspaces/<owner>/keys`.
  stateDir = path.join(mkdtempSync(path.join(tmpdir(), "codex-release-home-")), "state");
});
afterAll(() => h.close());

const driver = new FakeDriver();
const registry = () => {
  const claude = createClaudeAdapter({
    bins: { host: "x", docker: "x" },
    driver: new FakeDriver(),
    verifyDriver: new FakeDriver(),
  });
  const codex: HarnessAdapter = {
    ...claude,
    ...codexCredentialHooks({ stateDir }),
    id: "codex",
    driver,
  };
  // Claude Code is registered too, as in the factory: its adapter has no release hook.
  return createHarnessRegistry([claude, codex]);
};

// The ref the runtime names its key file by (what `refOfAgent` answers for the row the harness inserted).
const refs = new Map<string, string>();
const refOf = (id: string) => refs.get(id) ?? id;
const fileOf = async () => {
  refs.set(h.agentId, await h.store.refOfAgent(h.agentId));
  return codexKeyFile(stateDir, refOf(h.agentId), refOf(h.agentId));
};

/** A prepare that writes the key as `prepareStart` does, then returns the spec of a Codex agent. */
const writingSpec = (a: { id: string; handle: string }) => {
  deliverCodexKey({
    stateDir,
    ownerRef: refOf(a.id),
    ref: refOf(a.id),
    workdir: "/ws",
    codexHome: "/ws/.codex-home",
    key: "sk-test-FAKE-release",
  });
  return { ...okSpec(a), harness: { id: "codex" as const, permissionMode: "bypass" as const } };
};

test("a start the credential pause stops before the launch empties the key in place", async () => {
  let paused = false;
  const slots = new (class extends RecordingSlots {
    override pauseOf(): CredentialPause | undefined {
      return paused ? { until: new Date(Date.now() + 60_000), exact: true } : undefined;
    }
  })();
  await h.makeRuntime({
    slots,
    harnesses: registry(),
    spec: (a) => {
      const spec = writingSpec(a);
      ino = statSync(codexKeyFile(stateDir, refOf(a.id), refOf(a.id))).ino;
      paused = true; // the pause lands during the prepare
      return spec;
    },
  });
  const file = await fileOf();
  let ino = 0;
  await h.send("hello");
  await vi.waitFor(() => expect(h.prepareCalls).toBe(1));
  await h.rt.settled();
  await vi.waitFor(() => expect(readFileSync(file, "utf8")).toBe(""));
  expect(statSync(file).ino).toBe(ino);
  expect(driver.starts).toHaveLength(0);
});

test("an archive during the prepare removes the key the prepare wrote", async () => {
  let gate: () => void = () => {};
  await h.makeRuntime({ harnesses: registry(), spec: writingSpec });
  const file = await fileOf();
  h.prepareGate = new Promise<void>((r) => {
    gate = r;
  });
  const sent = h.send("hello");
  await h.prepared(1);
  h.rt.markArchived();
  gate();
  await sent.catch(() => {});
  await h.rt.settled();
  expect(existsSync(file)).toBe(false);
  expect(driver.starts).toHaveLength(0);
});

test("after a restart (no process, no remembered harness) an archive removes the key file", async () => {
  await h.makeRuntime({ harnesses: registry() });
  const file = await fileOf();
  deliverCodexKey({
    stateDir,
    ownerRef: refOf(h.agentId),
    ref: refOf(h.agentId),
    workdir: "/ws",
    codexHome: "/ws/.codex-home",
    key: "sk-test-FAKE-old",
  });
  expect(statSync(file).size).toBeGreaterThan(0);
  h.rt.markArchived();
  await h.rt.stop();
  expect(existsSync(file)).toBe(false);
});

test("after a restart a terminate removes the key file", async () => {
  await h.makeRuntime({ harnesses: registry() });
  const file = await fileOf();
  deliverCodexKey({
    stateDir,
    ownerRef: refOf(h.agentId),
    ref: refOf(h.agentId),
    workdir: "/ws",
    codexHome: "/ws/.codex-home",
    key: "sk-test-FAKE-old",
  });
  await h.rt.terminateStop("u1");
  expect(existsSync(file)).toBe(false);
});

test("stopping a Codex process empties only its own key file", async () => {
  // Two processes of one workspace (B2's owner and branch): the owner's key and a sibling's sit in the owner's keys/.
  let paused = false;
  const slots = new (class extends RecordingSlots {
    override pauseOf(): CredentialPause | undefined {
      return paused ? { until: new Date(Date.now() + 60_000), exact: true } : undefined;
    }
  })();
  await h.makeRuntime({
    slots,
    harnesses: registry(),
    spec: (a) => {
      const spec = writingSpec(a);
      paused = true;
      return spec;
    },
  });
  const own = await fileOf();
  const owner = refOf(h.agentId);
  const sibling = codexKeyFile(stateDir, owner, `${owner}-sib`);
  deliverCodexKey({
    stateDir,
    ownerRef: owner,
    ref: `${owner}-sib`,
    workdir: "/ws",
    codexHome: `/ws/.codex-home-${owner}-sib`,
    key: "sk-test-FAKE-sibling",
  });
  expect(path.dirname(sibling)).toBe(path.dirname(own));
  await h.send("hello");
  await vi.waitFor(() => expect(h.prepareCalls).toBe(1));
  await h.rt.settled();
  await vi.waitFor(() => expect(readFileSync(own, "utf8")).toBe(""));
  expect(readFileSync(sibling, "utf8")).toContain("sk-test-FAKE-sibling");
  // A terminate removes only its own file too.
  await h.rt.terminateStop("u1");
  expect(existsSync(own)).toBe(false);
  expect(readFileSync(sibling, "utf8")).toContain("sk-test-FAKE-sibling");
});
