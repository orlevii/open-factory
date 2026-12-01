import { describe, expect, it } from "vitest";
import {
  AGENT_CONFIG_FILES,
  agentYamlSchema,
  resolveRunSettings,
  settingsEnvRefused,
} from "./agent-config.ts";
import { CONFIG_MSG } from "./config-base.ts";
import { templateYamlSchema } from "./templates.ts";

describe("agentYamlSchema", () => {
  it("fills the defaults and camelCases", () => {
    expect(agentYamlSchema.parse({ runtime: "docker" })).toEqual({
      runtime: "docker",
      permissionMode: "auto",
      skills: [],
      projects: [],
      maySpawn: [],
      env: {},
      secrets: [],
    });
  });
  it("keeps the optional keys when set", () => {
    const y = agentYamlSchema.parse({
      runtime: "local",
      model: "opus",
      effort: "high",
      warm_window_minutes: 30,
      credential: "team",
      may_spawn: ["dev"],
      env: { LOG_LEVEL: "debug" },
    });
    expect(y).toMatchObject({
      model: "opus",
      effort: "high",
      warmWindowMinutes: 30,
      credential: "team",
      maySpawn: ["dev"],
      env: { LOG_LEVEL: "debug" },
    });
  });
  it("requires runtime", () => {
    expect(agentYamlSchema.safeParse({}).success).toBe(false);
  });
  it.each(["can_spawn", "manage_org", "description"])("refuses %s as an unknown field", (k) => {
    const r = agentYamlSchema.safeParse({ runtime: "docker", [k]: k === "manage_org" ? true : [] });
    // One issue per unknown key: the key is its path, never part of the message (a key can be a pasted secret).
    expect(r.error?.issues.map((i) => [i.path, i.message])).toEqual([
      [[k], CONFIG_MSG.unknownField],
    ]);
    expect(r.error?.issues.map((i) => i.message).join(" ")).not.toContain(k);
  });
  it("refuses a bad env name", () => {
    const r = agentYamlSchema.safeParse({ runtime: "docker", env: { "1BAD": "x" } });
    expect(r.error?.issues.map((i) => i.message)).toEqual([CONFIG_MSG.envName]);
  });
});

describe("templateYamlSchema", () => {
  const base = { name: "dev", display_name: "Dev" };
  it("refuses can_spawn, accepts env", () => {
    const r = templateYamlSchema.safeParse({ ...base, can_spawn: [] });
    expect(r.error?.issues.map((i) => i.message)).toEqual([CONFIG_MSG.unknownField]);
    expect(templateYamlSchema.parse({ ...base, env: { LOG_LEVEL: "debug" } }).env).toEqual({
      LOG_LEVEL: "debug",
    });
  });
});

describe("settingsEnvRefused", () => {
  it("refuses env in settings.json", () => {
    expect(settingsEnvRefused({ env: {} })).toBe(true);
    expect(settingsEnvRefused({ permissions: {} })).toBe(false);
  });
});

it("lists the four agent config files", () => {
  expect(AGENT_CONFIG_FILES).toEqual(["agent.yaml", "AGENTS.md", "settings.json", "mcp.json"]);
});

describe("resolveRunSettings", () => {
  it("the agent's key wins, a missing one inherits the factory default", () => {
    const r = resolveRunSettings({ runtime: "docker", model: "claude-opus-5-5" } as never, {
      model: "claude-sonnet-5-5",
      image: "img:1",
      warmWindowMinutes: 70,
      credential: "team",
    });
    expect(r.values).toEqual({
      model: "claude-opus-5-5",
      image: "img:1",
      warmWindowMinutes: 70,
      credential: "team",
      runtime: "docker",
    });
    expect(r.sources).toEqual({
      model: "agent",
      effort: "factory",
      image: "factory",
      warmWindowMinutes: "factory",
      credential: "factory",
    });
  });
});
