import { type AgentYaml, agentText, runtimeRefusal } from "@brownie/shared";
import type { Effective } from "../agents/config-resolver.ts";

export type ProjectRef = { id: string; name: string; hostPath: string };
/** What a spawner passes on (`spawnerHolds`: its runtime) plus the projects it holds. Its credential isn't here: a child follows it live. */
export type SpawnerState = {
  runtime: "local" | "docker";
  grants: ProjectRef[];
};
/**
 * The child as agent.yaml gives it: the profile copy at a spawn, the child's own effective config at its start. Its
 * `secrets:` aren't here: a spawn grants the profile's own secrets, whatever the spawner holds (spec §9).
 */
export type ChildConfig = Pick<AgentYaml, "projects" | "credential"> & {
  // TASK5: delete. The old runtime, read from the child's runner.
  runtime: "local" | "docker";
};
export type Inherited =
  | { ok: false; refusal: string }
  | {
      ok: true;
      grants: ProjectRef[];
      dropped: { projects: string[] };
    };

/**
 * What a child may not run on, and what it takes from its spawner. The refusals: a local child of a Docker spawner, and
 * a local child when Brownie disallows it (`runtimeRefusal`, which `spawnCheck` runs first). It takes the spawner's projects. Permissions aren't inherited: a child
 * has exactly its profile's (spec §9.3). The one owner of the rule. `name` names the child in a refusal: "Profile
 * <name>" at a spawn, its mention at its start.
 */
export function inheritFrom(
  spawner: SpawnerState,
  child: ChildConfig,
  env: { localRuntimeAllowed: boolean },
  name: string,
): Inherited {
  // The runtime refusals have one owner, `runtimeRefusal` in the shared spawn check. `inheritFrom` is their owner at a
  // start; a spawn's check runs `spawnCheck` first (runtime refusals, then the credential rule, a spawn's alone: a
  // started agent's credential is resolved by `ConfigResolver.effective`).
  const refused = runtimeRefusal({
    spawnerRuntime: spawner.runtime,
    profile: { name, runtime: child.runtime },
    localRuntimeAllowed: env.localRuntimeAllowed,
  });
  if (refused) return { ok: false, refusal: agentText(refused, name) };
  // A child works on its spawner's projects: it gets all of them, whatever its own config lists.
  const held = new Set(spawner.grants.map((g) => g.name));
  const grants = spawner.grants;
  return {
    ok: true,
    grants,
    dropped: {
      projects: [...new Set(child.projects.filter((n) => !held.has(n)))].sort(),
    },
  };
}

/** The stricter of two runtimes: a spawner counts as local (outside the sandbox) only when both say so. */
const stricterRuntime = (a: "local" | "docker", b: "local" | "docker") =>
  a === "local" && b === "local" ? "local" : "docker";

/**
 * I2 §6.2: what a spawner passes on, the stricter runtime of what its running process started with and its current
 * effective config. With no running process (`started` undefined) it is the current config alone.
 */
export function spawnerHolds(
  current: Effective,
  started: Effective | undefined,
): Omit<SpawnerState, "grants"> {
  return {
    runtime: started
      ? stricterRuntime(current.config.runtime, started.config.runtime)
      : current.config.runtime,
  };
}

export function droppedNote(d: { projects: string[] }): string | undefined {
  return d.projects.length
    ? `Not passed on, because you don't hold them: projects ${d.projects.join(", ")}.`
    : undefined;
}
