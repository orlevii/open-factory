import { describe, expect, test } from "vitest";
import { agentText, humanText, type SpawnRefusal, spawnCheck } from "./spawn-check.ts";

const base = {
  spawner: { harness: "claude", runtime: "docker" },
  profile: { name: "designer", harness: "claude", runtime: "docker" },
  localRuntimeAllowed: true,
} as const;

describe("spawnCheck", () => {
  test.each<[string, Parameters<typeof spawnCheck>[0], SpawnRefusal, string, string]>([
    [
      "local under docker",
      {
        ...base,
        profile: { ...base.profile, runtime: "local" },
      },
      { kind: "local_under_docker", profile: "designer" },
      "Profile designer runs locally, outside the sandbox you run in, so you can't spawn it.",
      "Profile designer runs locally, outside the sandbox you run in, so you can't spawn it.",
    ],
    [
      "local disallowed",
      {
        ...base,
        spawner: { harness: "claude", runtime: "local" },
        profile: { ...base.profile, runtime: "local" },
        localRuntimeAllowed: false,
      },
      { kind: "local_disallowed", profile: "designer" },
      "Profile designer needs the local runtime, which this factory doesn't allow.",
      "Profile designer needs the local runtime, which this factory doesn't allow.",
    ],
    [
      "cross harness, no credential",
      {
        ...base,
        profile: { name: "designer-codex", harness: "codex", runtime: "docker" },
      },
      { kind: "no_credential", profile: "designer-codex", harness: "codex" },
      "Profile designer-codex has no credential for Codex. Set one on the profile.",
      "Profile designer-codex has no credential yet. Set one on the profile before this agent can spawn it.",
    ],
  ])("refuses: %s", (_n, input, refusal, agent, human) => {
    expect(spawnCheck(input)).toEqual(refusal);
    expect(agentText(refusal)).toBe(agent);
    expect(humanText(refusal)).toBe(human);
  });

  test("the check order is local_under_docker, local_disallowed, no_credential", () => {
    expect(
      spawnCheck({
        ...base,
        profile: { name: "p", harness: "codex", runtime: "local" },
        localRuntimeAllowed: false,
      }),
    ).toEqual({ kind: "local_under_docker", profile: "p" });
    expect(
      spawnCheck({
        spawner: { harness: "claude", runtime: "local" },
        profile: { name: "p", harness: "codex", runtime: "local" },
        localRuntimeAllowed: false,
      }),
    ).toEqual({ kind: "local_disallowed", profile: "p" });
  });

  test("with no runtime refusal, a cross-harness local profile without a credential is no_credential", () => {
    const local = { harness: "claude", runtime: "local" } as const;
    expect(
      spawnCheck({
        ...base,
        spawner: local,
        profile: { name: "p", harness: "codex", runtime: "local" },
      }),
    ).toEqual({ kind: "no_credential", profile: "p", harness: "codex" });
  });

  test("a runtime refusal beats no_credential", () => {
    expect(
      spawnCheck({
        ...base,
        profile: { name: "p", harness: "codex", runtime: "local" },
      }),
    ).toEqual({ kind: "local_under_docker", profile: "p" });
  });

  test.each([
    ["same harness without a profile credential", base],
    [
      "cross harness with a profile credential",
      { ...base, profile: { name: "p", harness: "codex", runtime: "docker", credential: "k" } },
    ],
    ["same harness with one", { ...base, profile: { ...base.profile, credential: "k" } }],
  ] as const)("allows %s", (_n, input) => {
    expect(spawnCheck(input as Parameters<typeof spawnCheck>[0])).toBeNull();
  });

  test("agentText can name a started agent instead of a profile", () => {
    expect(agentText({ kind: "local_under_docker", profile: "x" }, "@bob")).toBe(
      "@bob runs locally, outside the sandbox you run in, so you can't spawn it.",
    );
  });
});
