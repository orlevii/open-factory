import type { Actor, ConfigDoc } from "@open-factory/shared";
import { describe, expect, test } from "vitest";
import { validateConfigWrite } from "./config-validate.ts";

const human: Actor = { kind: "human", ref: "k7x2m9qd", handle: "or" };
const agent: Actor = { kind: "agent", id: "a1", ref: "a1a1a1a1", handle: "hr" };

const doc = (yaml: Record<string, unknown>, over: Partial<ConfigDoc> = {}): ConfigDoc => ({
  yaml: { runtime: "docker", ...yaml },
  settings: {},
  mcp: { mcpServers: {} },
  ...over,
});
const refs = () => ({
  projects: new Set(["acme"]),
  credentials: new Set(["work"]),
  templates: new Set(["designer"]),
  secrets: new Set(["GH_TOKEN"]),
});
const check = (
  after: ConfigDoc,
  o: {
    actor?: Actor;
    before?: ConfigDoc | null;
    beforeRuntime?: "docker" | "local" | null;
    local?: boolean;
    persona?: string;
  } = {},
) =>
  validateConfigWrite({
    target: "agent",
    before: o.before === undefined ? doc({}) : o.before,
    after,
    ...(o.persona !== undefined ? { afterPersona: o.persona } : {}),
    ...(o.beforeRuntime !== undefined ? { beforeRuntime: o.beforeRuntime } : {}),
    actor: o.actor ?? human,
    refs: refs(),
    local: o.local ?? false,
  });
const messages = (...a: Parameters<typeof check>) => check(...a).map((i) => i.message);

describe("validateConfigWrite", () => {
  test("a valid write has no issues", () => {
    expect(
      check(
        doc({
          model: "opus",
          credential: "work",
          projects: ["acme"],
          may_spawn: ["designer"],
          secrets: ["GH_TOKEN"],
          env: { LOG_LEVEL: "debug" },
        }),
      ),
    ).toEqual([]);
  });

  test("an unknown key is an issue", () => {
    const issues = check(doc({ nope: 1 }));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ severity: "error", file: "agent.yaml" });
  });

  test("settings.json with env is an issue", () => {
    const issues = check(doc({}, { settings: { env: { A: "1" } } }));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ file: "settings.json", path: "env" });
  });

  test("settings.json with permissions.defaultMode is an issue, for a human too", () => {
    expect(check(doc({}, { settings: { permissions: { defaultMode: "plan" } } }))).toEqual([
      {
        severity: "error",
        file: "settings.json",
        path: "permissions.defaultMode",
        message: "permissions.defaultMode is set by the factory.",
      },
    ]);
  });

  test("env.CLAUDE_CONFIG_DIR is a tier-1 issue for a human", () => {
    expect(check(doc({ env: { CLAUDE_CONFIG_DIR: "/x" } }))).toEqual([
      {
        severity: "error",
        file: "agent.yaml",
        path: "env.CLAUDE_CONFIG_DIR",
        message: "CLAUDE_CONFIG_DIR is set by the factory.",
      },
    ]);
  });

  test("tier 1 covers process-critical names in env, secrets and MCP server env", () => {
    expect(
      messages(
        doc(
          { env: { HOME: "/x" } },
          { mcp: { mcpServers: { gh: { command: "gh", env: { LD_PRELOAD: "/x.so" } } } } },
        ),
      ),
    ).toEqual([
      "HOME can't be set in a configuration.",
      "LD_PRELOAD can't be set in a configuration.",
    ]);
  });

  test("env.HTTPS_PROXY is allowed for a human and refused for an agent", () => {
    const after = doc({ env: { HTTPS_PROXY: "http://proxy" } });
    expect(check(after)).toEqual([]);
    expect(messages(after, { actor: agent })).toContain("HTTPS_PROXY can only be set by a human.");
  });

  test("may_spawn naming a missing template is an issue", () => {
    expect(messages(doc({ may_spawn: ["ghost"] }))).toEqual([
      "Template ghost is missing or has errors.",
    ]);
  });

  test("references: an unregistered project, a missing credential and a missing secret", () => {
    expect(
      messages(doc({ projects: ["nope"], credential: "gone", secrets: ["NOPE_TOKEN"] })),
    ).toEqual([
      "Project nope isn't registered.",
      "Credential gone doesn't exist.",
      "Secret NOPE_TOKEN isn't set. Add it in Settings → Secrets.",
    ]);
  });

  test("a human changing runtime gets: Runtime is fixed at creation.", () => {
    expect(messages(doc({ runtime: "local" }))).toEqual(["Runtime is fixed at creation."]);
  });

  test("no before (a create) has no runtime change", () => {
    expect(check(doc({ runtime: "local" }), { before: null })).toEqual([]);
  });

  test("the runtime lock reads beforeRuntime when the other files don't parse (before null), for every actor", () => {
    const after = doc({ runtime: "local" });
    expect(messages(after, { before: null, beforeRuntime: "docker" })).toEqual([
      "Runtime is fixed at creation.",
    ]);
    expect(messages(after, { actor: agent, before: null, beforeRuntime: "docker" })).toEqual([
      "Runtime is fixed at creation.",
      "Local-runtime agents and templates can only be changed by a human.",
    ]);
  });

  test("agent.yaml unreadable (beforeRuntime null): a human may set the runtime, an agent is judged as a create", () => {
    const after = doc({ runtime: "local" });
    expect(check(after, { before: null, beforeRuntime: null })).toEqual([]);
    expect(messages(after, { actor: agent, before: null, beforeRuntime: null })).toEqual([
      "runtime can only be changed by a human.",
      "Local-runtime agents and templates can only be changed by a human.",
    ]);
  });

  test("an agent removing a deny rule is refused", () => {
    const before = doc({}, { settings: { permissions: { deny: ["Bash(rm:*)"] } } });
    expect(messages(doc({}), { actor: agent, before })).toEqual([
      "Deny rules can only be removed by a human.",
    ]);
  });

  test("an agent touching a local runtime is refused; a human is not", () => {
    const before = doc({ runtime: "local" });
    const after = doc({ runtime: "local", model: "opus" });
    expect(check(after, { before })).toEqual([]);
    expect(messages(after, { actor: agent, before })).toEqual([
      "Local-runtime agents and templates can only be changed by a human.",
    ]);
    expect(messages(doc({ may_spawn: ["designer"] }), { actor: agent, local: true })).toEqual([
      "Local-runtime agents and templates can only be changed by a human.",
    ]);
  });

  test("a persona over the size limit is an issue", () => {
    expect(messages(doc({}), { persona: "x".repeat(256 * 1024 + 1) })).toEqual([
      "AGENTS.md is over 256 KB.",
    ]);
  });
});
