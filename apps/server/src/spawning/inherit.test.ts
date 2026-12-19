import { agentYamlSchema, runnerOfRuntime } from "@brownie/shared";
import { expect, test } from "vitest";
import type { Effective } from "../agents/config-resolver.ts";
import {
  type ChildConfig,
  droppedNote,
  inheritFrom,
  type SpawnerState,
  spawnerHolds,
} from "./inherit.ts";

/** The child as agent.yaml gives it (the profile copy at a spawn, the child's own config at its start). */
const child = ({
  runtime = "docker",
  ...o
}: { runtime?: "local" | "docker" } & Record<string, unknown> = {}): ChildConfig => ({
  ...agentYamlSchema.parse({ harness: "claude", runner: "this-machine-docker", ...o }),
  runtime,
});
const spawner = (o: Partial<SpawnerState> = {}): SpawnerState => ({
  runtime: "docker",
  grants: [
    { id: "p1", name: "app", hostPath: "/r/app" },
    { id: "p2", name: "web", hostPath: "/r/web" },
  ],
  ...o,
});
const env = { localRuntimeAllowed: true };
const TL = "Profile tech-lead";

test("every project the spawner holds; no credential (it follows the spawner live) and no secrets (the child's own config grants them)", () => {
  const r = inheritFrom(
    spawner(),
    child({ projects: ["app", "docs"], secrets: { GH_TOKEN: "gh-work", NPM_TOKEN: "npm" } }),
    env,
    TL,
  );
  expect(r).toEqual({
    ok: true,
    grants: [
      { id: "p1", name: "app", hostPath: "/r/app" },
      { id: "p2", name: "web", hostPath: "/r/web" },
    ],
    dropped: { projects: ["docs"] },
  });
});
test("a child that lists no projects still gets every project its spawner holds", () => {
  const r = inheritFrom(spawner(), child({ projects: [] }), env, TL);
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
    "Profile tech-lead needs the local runtime, which this server doesn't allow.",
  ],
])("refusal %#", (s, c, e, refusal) => {
  expect(inheritFrom(s, c, e, TL)).toEqual({ ok: false, refusal });
});
test("a refusal names the child it was given (at a start: the spawned agent's handle)", () => {
  expect(inheritFrom(spawner(), child({ runtime: "local" }), env, "@dev-ab12")).toEqual({
    ok: false,
    refusal: "@dev-ab12 runs locally, outside the sandbox you run in, so you can't spawn it.",
  });
});
test("allowed: local from local (gate on); a bypass child of an auto spawner (spec §9.3)", () => {
  expect(inheritFrom(spawner({ runtime: "local" }), child({ runtime: "local" }), env, TL).ok).toBe(
    true,
  );
  expect(inheritFrom(spawner(), child({ permission_mode: "bypass" }), env, TL).ok).toBe(true);
});

const eff = (
  { runtime = "local", ...yaml }: { runtime?: "local" | "docker" } & Record<string, unknown>,
  settings: object = {},
): Effective =>
  ({
    doc: { yaml: {}, settings, mcp: { mcpServers: {} } },
    config: {
      ...agentYamlSchema.parse({ harness: "claude", runner: runnerOfRuntime(runtime), ...yaml }),
      runtime,
    },
  }) as unknown as Effective;

test("spawnerHolds: the spawner runs locally only when both started and current say so (fail closed)", () => {
  const local = eff({ runtime: "local" });
  const docker = eff({ runtime: "docker" });
  expect(spawnerHolds(local, undefined).runtime).toBe("local");
  expect(spawnerHolds(local, local).runtime).toBe("local");
  expect(spawnerHolds(local, docker).runtime).toBe("docker");
  expect(spawnerHolds(docker, local).runtime).toBe("docker");
});
test("spawnerHolds: the runtime and nothing else; the spawner's secrets, mode and deny rules aren't passed on", () => {
  const current = eff(
    { permission_mode: "bypass", secrets: { AA: "a-key", BB: "b-key" } },
    { permissions: { deny: ["X"] } },
  );
  const started = eff({ secrets: { BB: "b-key", CC: "c-key" } }, { permissions: { deny: ["Y"] } });
  expect(spawnerHolds(current, started)).toEqual({ runtime: "local" });
});
test("droppedNote only when something was dropped", () => {
  expect(droppedNote({ projects: [] })).toBeUndefined();
  expect(droppedNote({ projects: ["app", "web"] })).toBe(
    "Not passed on, because you don't hold them: projects app, web.",
  );
});
