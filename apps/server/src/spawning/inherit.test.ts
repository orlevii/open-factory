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

/** The child as agent.yaml gives it (the template copy at a spawn, the child's own config at its start). */
const child = (o: object = {}): ChildConfig => agentYamlSchema.parse({ runtime: "docker", ...o });
const none = { permissionsDeny: [], softDeny: [], hardDeny: [] };
const spawner = (o: Partial<SpawnerState> = {}): SpawnerState => ({
  runtime: "docker",
  permissionMode: "auto",
  grants: [
    { id: "p1", name: "app", hostPath: "/r/app" },
    { id: "p2", name: "web", hostPath: "/r/web" },
  ],
  secrets: ["GH_TOKEN"],
  deny: { permissionsDeny: ["Bash(rm:*)"], softDeny: [], hardDeny: ["no prod"] },
  ...o,
});
const env = { localRuntimeAllowed: true };
const TL = "Template tech-lead";

test("every project the spawner holds, secrets ∩, deny ∪; no credential (it follows the spawner live)", () => {
  const r = inheritFrom(
    spawner(),
    child({ projects: ["app", "docs"], secrets: ["GH_TOKEN", "NPM_TOKEN"] }),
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
    secrets: ["GH_TOKEN"],
    deny: { permissionsDeny: ["Read(.env)", "Bash(rm:*)"], softDeny: ["x"], hardDeny: ["no prod"] },
    dropped: { secrets: ["NPM_TOKEN"], projects: ["docs"] },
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
    "Template tech-lead runs locally, outside the sandbox you run in, so you can't spawn it.",
  ],
  [
    spawner({ runtime: "local" }),
    child({ runtime: "local" }),
    { localRuntimeAllowed: false },
    "Template tech-lead needs the local runtime, which this factory doesn't allow.",
  ],
  [
    spawner({ permissionMode: "auto" }),
    child({ permission_mode: "bypass" }),
    env,
    "Template tech-lead runs without permission checks, which you don't have, so you can't spawn it.",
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
    config: agentYamlSchema.parse({ runtime: "local", ...yaml }),
  }) as unknown as Effective;

test("spawnerHolds: the spawner runs locally only when both started and current say so (fail closed)", () => {
  const local = eff({ runtime: "local" });
  const docker = eff({ runtime: "docker" });
  expect(spawnerHolds(local, undefined).runtime).toBe("local");
  expect(spawnerHolds(local, local).runtime).toBe("local");
  expect(spawnerHolds(local, docker).runtime).toBe("docker");
  expect(spawnerHolds(docker, local).runtime).toBe("docker");
});
test("spawnerHolds: the stricter mode, secrets ∩, deny ∪", () => {
  const current = eff(
    { permission_mode: "bypass", secrets: ["A", "B"] },
    { permissions: { deny: ["X"] } },
  );
  const started = eff({ secrets: ["B", "C"] }, { permissions: { deny: ["Y"] } });
  expect(spawnerHolds(current, started)).toEqual({
    runtime: "local",
    permissionMode: "auto",
    secrets: ["B"],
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
  expect(droppedNote({ secrets: [], projects: [] })).toBeUndefined();
  expect(droppedNote({ secrets: ["GH_TOKEN"], projects: ["app"] })).toBe(
    "Not passed on, because you don't hold them: secrets GH_TOKEN; projects app.",
  );
});
