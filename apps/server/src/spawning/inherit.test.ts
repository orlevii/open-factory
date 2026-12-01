import { agentYamlSchema } from "@open-factory/shared";
import { expect, test } from "vitest";
import type { Effective } from "../agents/config-resolver.ts";
import {
  type ChildConfig,
  droppedNote,
  inheritFrom,
  readDenyRules,
  type SpawnerState,
  spawnerHolds,
} from "./inherit.ts";

/** The child as agent.yaml gives it (the profile copy at a spawn, the child's own config at its start). */
const child = (o: object = {}): ChildConfig =>
  agentYamlSchema.parse({ harness: "claude", runtime: "docker", ...o });
const none = { permissionsDeny: [], softDeny: [], hardDeny: [] };
const spawner = (o: Partial<SpawnerState> = {}): SpawnerState => ({
  runtime: "docker",
  permissionMode: "auto",
  grants: [
    { id: "p1", name: "app", hostPath: "/r/app" },
    { id: "p2", name: "web", hostPath: "/r/web" },
  ],
  deny: { permissionsDeny: ["Bash(rm:*)"], softDeny: [], hardDeny: ["no prod"] },
  ...o,
});
const env = { localRuntimeAllowed: true };
const TL = "Profile tech-lead";

test("every project the spawner holds, deny ∪; no credential (it follows the spawner live) and no secrets (the child's own config grants them)", () => {
  const r = inheritFrom(
    spawner(),
    child({ projects: ["app", "docs"], secrets: { GH_TOKEN: "gh-work", NPM_TOKEN: "npm" } }),
    { permissionsDeny: ["Read(.env)"], softDeny: ["x"], hardDeny: [] },
    env,
    TL,
  );
  expect(r).toEqual({
    ok: true,
    grants: [
      { id: "p1", name: "app", hostPath: "/r/app" },
      { id: "p2", name: "web", hostPath: "/r/web" },
    ],
    deny: { permissionsDeny: ["Read(.env)", "Bash(rm:*)"], softDeny: ["x"], hardDeny: ["no prod"] },
    dropped: { projects: ["docs"] },
  });
});
test("a child that lists no projects still gets every project its spawner holds", () => {
  const r = inheritFrom(spawner(), child({ projects: [] }), none, env, TL);
  expect(r.ok && r.grants.map((g) => g.name)).toEqual(["app", "web"]);
  expect(r.ok && r.dropped.projects).toEqual([]);
});
test.each([
  [
    spawner({ runtime: "docker" }),
    child({ runtime: "local" }),
    env,
    "Profile tech-lead runs locally, outside the sandbox you run in, so you can't spawn it.",
  ],
  [
    spawner({ runtime: "local" }),
    child({ runtime: "local" }),
    { localRuntimeAllowed: false },
    "Profile tech-lead needs the local runtime, which this factory doesn't allow.",
  ],
  [
    spawner({ permissionMode: "auto" }),
    child({ permission_mode: "bypass" }),
    env,
    "Profile tech-lead runs without permission checks, which you don't have, so you can't spawn it.",
  ],
])("refusal %#", (s, c, e, refusal) => {
  expect(inheritFrom(s, c, none, e, TL)).toEqual({ ok: false, refusal });
});
test("a refusal names the child it was given (at a start: the spawned agent's handle)", () => {
  expect(inheritFrom(spawner(), child({ runtime: "local" }), none, env, "@dev-ab12")).toEqual({
    ok: false,
    refusal: "@dev-ab12 runs locally, outside the sandbox you run in, so you can't spawn it.",
  });
});
test("allowed: local from local (gate on), bypass from bypass", () => {
  expect(
    inheritFrom(spawner({ runtime: "local" }), child({ runtime: "local" }), none, env, TL).ok,
  ).toBe(true);
  expect(
    inheritFrom(
      spawner({ permissionMode: "bypass" }),
      child({ permission_mode: "bypass" }),
      none,
      env,
      TL,
    ).ok,
  ).toBe(true);
});

const eff = (yaml: object, settings: object = {}): Effective =>
  ({
    doc: { yaml: {}, settings, mcp: { mcpServers: {} } },
    config: agentYamlSchema.parse({ harness: "claude", runtime: "local", ...yaml }),
  }) as unknown as Effective;

test("spawnerHolds: the spawner runs locally only when both started and current say so (fail closed)", () => {
  const local = eff({ runtime: "local" });
  const docker = eff({ runtime: "docker" });
  expect(spawnerHolds(local, undefined).runtime).toBe("local");
  expect(spawnerHolds(local, local).runtime).toBe("local");
  expect(spawnerHolds(local, docker).runtime).toBe("docker");
  expect(spawnerHolds(docker, local).runtime).toBe("docker");
});
test("spawnerHolds: the stricter mode, deny ∪; the spawner's secrets aren't part of what it passes on", () => {
  const current = eff(
    { permission_mode: "bypass", secrets: { AA: "a-key", BB: "b-key" } },
    { permissions: { deny: ["X"] } },
  );
  const started = eff({ secrets: { BB: "b-key", CC: "c-key" } }, { permissions: { deny: ["Y"] } });
  expect(spawnerHolds(current, started)).toEqual({
    runtime: "local",
    permissionMode: "auto",
    deny: { permissionsDeny: ["X", "Y"], softDeny: [], hardDeny: [] },
  });
});
test("readDenyRules drops $defaults and non-strings", () => {
  expect(
    readDenyRules({
      permissions: { deny: ["A", 3] },
      autoMode: { soft_deny: ["$defaults", "s"], hard_deny: ["h"] },
    }),
  ).toEqual({ permissionsDeny: ["A"], softDeny: ["s"], hardDeny: ["h"] });
});
test("droppedNote only when something was dropped", () => {
  expect(droppedNote({ projects: [] })).toBeUndefined();
  expect(droppedNote({ projects: ["app", "web"] })).toBe(
    "Not passed on, because you don't hold them: projects app, web.",
  );
});
