import * as harness from "@open-factory/harness";
import { beforeEach, expect, test, vi } from "vitest";
import { FakeDriver } from "../agents/testing/fake-driver.ts";
import { buildHarnessRegistry } from "./index.ts";

const created: { log?: unknown; transports: Record<string, unknown> }[] = [];
vi.mock("@open-factory/harness", async (orig) => {
  const real = await orig<typeof import("@open-factory/harness")>();
  return {
    ...real,
    createClaudeDriver: (o: { log?: unknown; transports: Record<string, unknown> }) => {
      created.push(o);
      return real.createClaudeDriver(o as never);
    },
  };
});

beforeEach(() => {
  created.length = 0;
});

const base = () => ({
  bins: { claude: { host: "claude", docker: "/usr/local/bin/claude" } },
  dockerTransport: harness.localTransport,
  image: { docker: { imageLabels: async () => ({}) } as never, ref: "img" },
});

test("the real verify driver is separate, has no logger and no Docker transport", () => {
  const log = { debug() {}, info() {}, warn() {}, error() {} } as never;
  buildHarnessRegistry({ ...base(), log });
  expect(created).toHaveLength(2);
  expect(created[0]?.log).toBe(log);
  expect(Object.keys(created[0]?.transports ?? {}).sort()).toEqual(["docker", "local"]);
  expect(created[1]?.log).toBeUndefined();
  expect(Object.keys(created[1]?.transports ?? {})).toEqual(["local"]);
});

test("an overridden driver is the adapter's driver and stands in for the verify driver too", () => {
  const fake = new FakeDriver();
  const registry = buildHarnessRegistry({ ...base(), overrides: { claude: { driver: fake } } });
  expect(registry.get("claude").driver).toBe(fake);
  // Only the real run driver was built: no second, real, verify driver beside the injected one.
  expect(created).toHaveLength(1);
});

test("get of an unregistered id throws", () => {
  const registry = buildHarnessRegistry(base());
  expect(() => registry.get("codex" as never)).toThrow("No harness adapter for codex.");
});
