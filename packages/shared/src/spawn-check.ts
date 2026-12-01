import { HARNESSES, type HarnessId } from "./harnesses/index.ts";

/** Why a spawn is refused (spec §9.4, §17.6): one reason, rendered by the server (`agentText`) and the web (`humanText`). */
export type SpawnRefusal =
  | { kind: "local_under_docker"; profile: string }
  | { kind: "local_disallowed"; profile: string }
  | { kind: "no_credential"; profile: string; harness: HarnessId };

type Runtime = "docker" | "local";

/** The runtime refusals alone: a local child of a Docker spawner, and a local child the factory disallows. */
export function runtimeRefusal(i: {
  spawnerRuntime: Runtime;
  profile: { name: string; runtime: Runtime };
  localRuntimeAllowed: boolean;
}): SpawnRefusal | null {
  if (i.profile.runtime !== "local") return null;
  if (i.spawnerRuntime === "docker") return { kind: "local_under_docker", profile: i.profile.name };
  if (!i.localRuntimeAllowed) return { kind: "local_disallowed", profile: i.profile.name };
  return null;
}

/**
 * Whether a spawner may spawn a profile, in order: the runtime refusals, then the credential (§9.4): the profile's own,
 * else a same-harness spawner's, else refused. Permissions are never compared (§9.3): `may_spawn` is the only gate.
 */
export function spawnCheck(i: {
  spawner: { harness: HarnessId; runtime: Runtime };
  profile: { name: string; harness: HarnessId; runtime: Runtime; credential?: string };
  localRuntimeAllowed: boolean;
}): SpawnRefusal | null {
  const runtime = runtimeRefusal({
    spawnerRuntime: i.spawner.runtime,
    profile: i.profile,
    localRuntimeAllowed: i.localRuntimeAllowed,
  });
  if (runtime) return runtime;
  if (!i.profile.credential && i.profile.harness !== i.spawner.harness)
    return { kind: "no_credential", profile: i.profile.name, harness: i.profile.harness };
  return null;
}

/** A tool error. `subject` names the child (default "Profile <name>"; a started agent passes its mention). */
export function agentText(r: SpawnRefusal, subject = `Profile ${r.profile}`): string {
  switch (r.kind) {
    case "local_under_docker":
      return `${subject} runs locally, outside the sandbox you run in, so you can't spawn it.`;
    case "local_disallowed":
      return `${subject} needs the local runtime, which this factory doesn't allow.`;
    case "no_credential":
      return `${subject} has no credential for ${HARNESSES[r.harness].label}. Set one on the profile.`;
  }
}

/** The picker's and Create's copy. */
export function humanText(r: SpawnRefusal): string {
  if (r.kind === "no_credential")
    return `Profile ${r.profile} has no credential yet. Set one on the profile before this agent can spawn it.`;
  return agentText(r);
}
