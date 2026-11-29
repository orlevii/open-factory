import type { AgentYaml } from "@open-factory/shared";
import type { Effective } from "../agents/config-resolver.ts";

export type DenyRules = { permissionsDeny: string[]; softDeny: string[]; hardDeny: string[] };
export type ProjectRef = { id: string; name: string; hostPath: string };
/** What a spawner passes on (`spawnerHolds`) plus the projects it holds. Its credential isn't here: a child follows it live. */
export type SpawnerState = {
  runtime: "local" | "docker";
  permissionMode: "auto" | "bypass";
  grants: ProjectRef[];
  deny: DenyRules;
};
/**
 * The child as agent.yaml gives it: the profile copy at a spawn, the child's own effective config at its start. Its
 * `secrets:` aren't here: a spawn grants the profile's own secrets, whatever the spawner holds (spec §9).
 */
export type ChildConfig = Pick<AgentYaml, "runtime" | "permissionMode" | "projects">;
export type Inherited =
  | { ok: false; refusal: string }
  | {
      ok: true;
      grants: ProjectRef[];
      deny: DenyRules;
      dropped: { projects: string[] };
    };

const strs = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const union = (a: string[], b: string[]) => [...new Set([...a, ...b])];

export function readDenyRules(settings: Record<string, unknown>): DenyRules {
  const auto = obj(settings.autoMode);
  const no$ = (l: string[]) => l.filter((x) => x !== "$defaults");
  return {
    permissionsDeny: strs(obj(settings.permissions).deny),
    softDeny: no$(strs(auto.soft_deny)),
    hardDeny: no$(strs(auto.hard_deny)),
  };
}

/**
 * S7 §6: a child never holds something its spawner lacks. The one owner of the rule. `child` names the child in a
 * refusal: "Profile <name>" at a spawn, its mention at its start.
 */
export function inheritFrom(
  spawner: SpawnerState,
  child: ChildConfig,
  childDeny: DenyRules,
  env: { localRuntimeAllowed: boolean },
  name: string,
): Inherited {
  if (child.runtime === "local" && spawner.runtime === "docker")
    return {
      ok: false,
      refusal: `${name} runs locally, outside the sandbox you run in, so you can't spawn it.`,
    };
  if (child.runtime === "local" && !env.localRuntimeAllowed)
    return {
      ok: false,
      refusal: `${name} needs the local runtime, which this factory doesn't allow.`,
    };
  if (child.permissionMode === "bypass" && spawner.permissionMode === "auto")
    return {
      ok: false,
      refusal: `${name} runs without permission checks, which you don't have, so you can't spawn it.`,
    };
  // A child works on its spawner's projects: it gets all of them, whatever its own config lists.
  const held = new Set(spawner.grants.map((g) => g.name));
  const grants = spawner.grants;
  return {
    ok: true,
    grants,
    deny: {
      permissionsDeny: union(childDeny.permissionsDeny, spawner.deny.permissionsDeny),
      softDeny: union(childDeny.softDeny, spawner.deny.softDeny),
      hardDeny: union(childDeny.hardDeny, spawner.deny.hardDeny),
    },
    dropped: {
      projects: [...new Set(child.projects.filter((n) => !held.has(n)))].sort(),
    },
  };
}

/** The stricter of two permission modes: `auto` checks, `bypass` doesn't. */
const stricterMode = (a: "auto" | "bypass", b: "auto" | "bypass") =>
  a === "auto" || b === "auto" ? "auto" : "bypass";
/** The stricter of two runtimes: a spawner counts as local (outside the sandbox) only when both say so. */
const stricterRuntime = (a: "local" | "docker", b: "local" | "docker") =>
  a === "local" && b === "local" ? "local" : "docker";

/**
 * I2 §6.2: what a spawner passes on, the stricter of what its running process started with and its current effective
 * config: the stricter runtime and permission mode, deny rules unioned. With no running process
 * (`started` undefined) it is the current config alone. A child never holds more than either.
 */
export function spawnerHolds(
  current: Effective,
  started: Effective | undefined,
): Omit<SpawnerState, "grants"> {
  const currentDeny = readDenyRules(current.doc.settings);
  if (!started)
    return {
      runtime: current.config.runtime,
      permissionMode: current.config.permissionMode,
      deny: currentDeny,
    };
  const startedDeny = readDenyRules(started.doc.settings);
  return {
    runtime: stricterRuntime(current.config.runtime, started.config.runtime),
    permissionMode: stricterMode(current.config.permissionMode, started.config.permissionMode),
    deny: {
      permissionsDeny: union(currentDeny.permissionsDeny, startedDeny.permissionsDeny),
      softDeny: union(currentDeny.softDeny, startedDeny.softDeny),
      hardDeny: union(currentDeny.hardDeny, startedDeny.hardDeny),
    },
  };
}

export function droppedNote(d: { projects: string[] }): string | undefined {
  return d.projects.length
    ? `Not passed on, because you don't hold them: projects ${d.projects.join(", ")}.`
    : undefined;
}
