import { HARNESSES } from "@open-factory/shared";
import { expect, test } from "vitest";
import { FakeDriver } from "../agents/testing/fake-driver.ts";
import { createClaudeAdapter } from "./claude/index.ts";
import { createHarnessRegistry } from "./registry.ts";

const adapter = () =>
  createClaudeAdapter({
    bins: { host: "claude", docker: "/usr/local/bin/claude" },
    driver: new FakeDriver(),
    verifyDriver: new FakeDriver(),
  });

test("a test override replaces only the overridden parts of an adapter", async () => {
  const real = adapter();
  const registry = createHarnessRegistry([real], {
    claude: { harnessCapabilities: { ...HARNESSES.claude.capabilities, crons: false } },
  });
  const a = registry.get("claude");
  expect(a.label).toBe("Claude Code");
  expect(a.verifyCredential).toBe(real.verifyCredential);
  expect(a.driver).toBe(real.driver);
  expect(a.harnessCapabilities.crons).toBe(false);
  expect(a.harnessCapabilities.interrupt).toBe(true);
  expect(registry.all()).toEqual([a]);
});

test("the Claude adapter's fixed values", async () => {
  const a = adapter();
  expect(a.binary).toEqual({
    name: "claude",
    host: "claude",
    docker: "/usr/local/bin/claude",
    imageLabel: "io.open-factory.claude.version",
  });
  expect(a.contextFile("/w/a")).toBe("/w/a/.claude-config/CLAUDE.md");
  expect(a.deliverCredential({ kind: "api_key", value: "k" })).toMatchObject({
    env: { ANTHROPIC_API_KEY: "k" },
    files: [],
    unset: ["CLAUDE_CODE_OAUTH_TOKEN"],
  });
  expect(a.deliverCredential({ kind: "oauth_token", value: "t" }).env).toEqual({
    CLAUDE_CODE_OAUTH_TOKEN: "t",
  });
  expect(a.efforts()).toEqual(["low", "medium", "high", "xhigh", "max"]);
  expect((await a.models()).map((m) => m.id)).toContain("sonnet");
});

const dockerWith = (o: {
  id?: string | undefined;
  label?: string | undefined;
  down?: boolean;
}) => ({
  imageId: async () => {
    if (o.down) throw new Error("connect ENOENT /var/run/docker.sock");
    return o.id;
  },
  imageLabel: async () => o.label,
});
const probed = async (hostOk: boolean, docker: ReturnType<typeof dockerWith>) => {
  const r = createHarnessRegistry(
    [adapter()],
    {},
    { docker, image: "img", binaryAnswers: async () => hostOk },
  );
  expect(r.installed("claude")).toBe(false);
  await r.probe();
  return r.installed("claude");
};

test("installed is the host binary answering and the image carrying the label", async () => {
  expect(await probed(true, dockerWith({ id: "sha", label: "2.1.0" }))).toBe(true);
  expect(await probed(true, dockerWith({ id: "sha" }))).toBe(false);
  expect(await probed(false, dockerWith({ id: "sha", label: "2.1.0" }))).toBe(false);
});

test("a missing Docker daemon or an unpulled image leaves the image check unknown, not false", async () => {
  expect(await probed(true, dockerWith({ down: true }))).toBe(true);
  expect(await probed(true, dockerWith({}))).toBe(true);
  expect(await probed(false, dockerWith({ down: true }))).toBe(false);
});
