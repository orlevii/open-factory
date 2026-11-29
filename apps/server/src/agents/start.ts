import { stat } from "node:fs/promises";
import { type Db, schema } from "@open-factory/db";
import type { AgentRuntimeSpec } from "@open-factory/harness";
import { renderMentions } from "@open-factory/shared/mentions";
import { asc, eq, inArray } from "drizzle-orm";
import { type Config, LOCAL_RUNTIME_START_MESSAGE } from "../config.ts";
import { type Vault, VaultError } from "../crypto/vault.ts";
import type { Neighborhood } from "../messaging/neighborhood.ts";
import {
  type AgentRecord,
  agentRecords,
  principalById,
  principalsByIds,
} from "../principals/principal-store.ts";
import { mentionLookupFor } from "../principals/principal-text.ts";
import type { ContainerManager } from "../runtime/docker/containers.ts";
import { dockerStartError, dockerUnreachable } from "../runtime/docker/errors.ts";
import { MAX_AGENT_SCHEDULES, MIN_AGENT_GAP_MINUTES } from "../scheduling/limits.ts";
import { type DenyRules, type Inherited, inheritFrom, readDenyRules } from "../spawning/inherit.ts";
import { maySpawn } from "../spawning/may-spawn.ts";
import type { ManagerRef, Mentioned } from "../workspace/claude-md.ts";
import { WorkspaceError } from "../workspace/links.ts";
import type { KeyedMutex } from "../workspace/lock.ts";
import type { MountCheckContext } from "../workspace/mounts.ts";
import type { Workspace } from "../workspace/workspace.ts";
import type { ConfigResolver, Effective } from "./config-resolver.ts";
import { AgentArchivedError, AgentStartError } from "./errors.ts";
import { buildAgentEnv, buildRuntimeSpec } from "./runtime-spec.ts";

/**
 * What a Docker start still has to do outside the workspace lock (spec §10 step 4): `ContainerManager.ensure` with the
 * image and the same mount-check context `prepare` checked the mounts with.
 */
export interface DockerLaunch {
  image: string;
  mountCheck: MountCheckContext;
}

/**
 * The spec of one start; a Docker start also carries its `launch`. `credentialId` is the credential the process runs
 * on: the effective config's (a spawned agent's is its spawner's current one), which the start also records as the
 * row's `started_credential_id`. Neither is passed to the driver.
 */
export type PreparedSpec = AgentRuntimeSpec & {
  launch?: DockerLaunch;
  credentialId: string;
  /** The config this start prepared; the runtime keeps it as `started` (spec §6.2). It holds env values: never log it. */
  effective: Effective;
};

/** I2 §6.2: a loaded runtime's `started` config (what its running process started with); undefined when none runs. */
export type StartedOf = (agentId: string) => Effective | undefined;

/**
 * `extra.agentToken` is this launch's token (spec §5.2): it goes to the process env and nowhere else. `extra.loaded`
 * is `AgentRuntimes.startedOf` (I2 §6.2), which a spawned agent's inheritance reads for its spawner. `AgentRuntimes`
 * adds it to every start, so no caller can leave it out.
 */
export type PrepareStart = (
  agent: AgentRecord,
  extra: { agentToken: string; loaded: StartedOf },
) => Promise<PreparedSpec>;

/** What a runtime calls: `PrepareStart` with `loaded` already bound by `AgentRuntimes`. */
export type StartPreparer = (
  agent: AgentRecord,
  extra: { agentToken: string },
) => Promise<PreparedSpec>;

export const CLI_BUNDLE_MISSING = "Build the CLI first (pnpm build).";

/** Spec §11.6: the CLI bundle is mounted into every Docker agent; a missing one fails the start. */
async function assertCliBundle(file: string): Promise<void> {
  const st = await stat(file).catch(() => undefined);
  if (!st?.isFile()) throw new AgentStartError(CLI_BUNDLE_MISSING);
}

type Granted = Extract<Inherited, { ok: true }>;

/** The stricter of two permission modes: `auto` checks, `bypass` doesn't. */
const stricterMode = (a: "auto" | "bypass", b: "auto" | "bypass") =>
  a === "auto" || b === "auto" ? "auto" : "bypass";

const both = (a: string[], b: string[]) => a.filter((x) => b.includes(x));
const either = (a: string[], b: string[]) => [...new Set([...a, ...b])];

/**
 * I2 §6.2: what a spawner passes on, the stricter of what its running process started with and its current effective
 * config: the stricter permission mode, secrets intersected, deny rules unioned. With no running process (`started`
 * undefined) it is the current config alone. A child never holds more than either.
 */
export function spawnerHolds(
  current: Effective,
  started: Effective | undefined,
): { permissionMode: "auto" | "bypass"; secrets: string[]; deny: DenyRules } {
  const currentDeny = readDenyRules(current.doc.settings);
  if (!started)
    return {
      permissionMode: current.config.permissionMode,
      secrets: current.config.secrets,
      deny: currentDeny,
    };
  const startedDeny = readDenyRules(started.doc.settings);
  return {
    permissionMode: stricterMode(current.config.permissionMode, started.config.permissionMode),
    secrets: both(current.config.secrets, started.config.secrets),
    deny: {
      permissionsDeny: either(currentDeny.permissionsDeny, startedDeny.permissionsDeny),
      softDeny: either(currentDeny.softDeny, startedDeny.softDeny),
      hardDeny: either(currentDeny.hardDeny, startedDeny.hardDeny),
    },
  };
}

/** The projects with these names (an agent's `projects:`), sorted by name; a deleted one is skipped. */
async function projectsNamed(db: Db, names: string[]) {
  if (!names.length) return [];
  return db
    .select({
      id: schema.projects.id,
      name: schema.projects.name,
      hostPath: schema.projects.hostPath,
    })
    .from(schema.projects)
    .where(inArray(schema.projects.name, names))
    .orderBy(asc(schema.projects.name));
}

/** The credential a start runs on, by its name in the effective config; a missing one fails the start. */
async function credentialNamed(db: Db, name: string) {
  const [cred] = await db
    .select()
    .from(schema.credentials)
    .where(eq(schema.credentials.name, name));
  if (!cred) {
    const diagnosis = `Credential ${name} no longer exists.`;
    throw new AgentStartError(
      `${diagnosis} Edit the agent and choose a credential.`,
      "edit_agent",
      diagnosis,
    );
  }
  return cred;
}

/** A spawned agent's spawner, which must exist and be active: anything else fails the child's start closed. */
async function activeSpawnerOf(db: Db, agent: AgentRecord): Promise<AgentRecord> {
  const child = `@${agent.handle}`;
  const [spawner] = agent.reportsTo
    ? await agentRecords(db).where(eq(schema.agents.id, agent.reportsTo))
    : [];
  if (!spawner)
    throw new AgentStartError(
      `The agent that spawned ${child} no longer exists, so ${child} can't start.`,
    );
  if (spawner.archivedAt || spawner.terminatedAt)
    throw new AgentStartError(
      `@${spawner.handle}, which spawned ${child}, isn't active, so ${child} can't start.`,
    );
  return spawner;
}

/**
 * S7 §6.3 and I2 §6.2: a spawned agent's inheritance, derived from its spawner at every start (no snapshot). The
 * spawner counts as the stricter of what its running process started with (`loaded`) and its current effective config:
 * secrets intersected, deny rules unioned. A spawner with no running process (no `started`) counts as its current
 * config alone.
 * Grants = the spawner's current projects (all of them), and the §6.2 refusals are re-checked. Anything about
 * the spawner that can't be read fails the start closed: a child never runs with more than its spawner holds.
 */
export async function deriveInheritance(
  d: {
    db: Db;
    config: Config;
    resolver: ConfigResolver;
    loaded: StartedOf;
  },
  agent: AgentRecord,
  effective: Effective,
): Promise<{ spawner: AgentRecord; inherited: Granted }> {
  const child = `@${agent.handle}`;
  const spawner = await activeSpawnerOf(d.db, agent);
  let current: Effective;
  try {
    current = await d.resolver.effective(spawner);
  } catch (err) {
    // The spawner's own errors name its configuration, which the child's owner can't act on from here.
    if (err instanceof AgentStartError)
      throw new AgentStartError(
        `The configuration of @${spawner.handle}, which spawned ${child}, can't be read, so ${child} can't start.`,
      );
    throw err;
  }
  const inherited = inheritFrom(
    {
      runtime: current.config.runtime,
      credentialId: (await credentialNamed(d.db, current.config.credential)).id,
      grants: await projectsNamed(d.db, current.config.projects),
      ...spawnerHolds(current, d.loaded(spawner.id)),
    },
    effective.config,
    readDenyRules(effective.doc.settings),
    { localRuntimeAllowed: d.config.allowLocalRuntime },
  );
  // A refusal is the spawn-time sentence; no fix, since configuring a spawned agent can't lift it.
  if (!inherited.ok) throw new AgentStartError(inherited.refusal);
  return { spawner, inherited };
}

/**
 * Builds the spec for one process start. Holds the agent's workspace lock (keyed by ref)
 * around the whole thing, since Workspace methods take no lock themselves.
 * Never log the spec or its env: it carries decrypted credentials and secrets.
 */
export function createPrepareStart(d: {
  db: Db;
  config: Config;
  vault: Vault;
  workspace: Workspace;
  resolver: ConfigResolver;
  lock: KeyedMutex;
  /** The one ContainerManager (built in buildApp). Docker starts fail without it. */
  containers?: Pick<ContainerManager, "stopIfRunning" | "remove">;
  neighborhood: Neighborhood;
  /** The member-update debounce, read live (the factory setting); CLAUDE.md states it (I9 §4.8). */
  memberUpdateDebounceMs: () => number;
  serverEnv?: NodeJS.ProcessEnv;
}): PrepareStart {
  const serverEnv = d.serverEnv ?? process.env;
  return async (stale, { agentToken, loaded }) => {
    // The lock is named by the ref, which `principals` holds and a rename never changes.
    const lockPrincipal = await principalById(d.db, stale.id);
    if (!lockPrincipal) throw new AgentStartError(`Agent @${stale.handle} no longer exists.`);
    const lockRef = lockPrincipal.ref;
    return d.lock.run(lockRef, async () => {
      const [agent] = await agentRecords(d.db).where(eq(schema.agents.id, stale.id));
      if (!agent) throw new AgentStartError(`Agent @${stale.handle} no longer exists.`);
      if (agent.archivedAt) throw new AgentArchivedError(agent.handle);
      // A spawned agent's credential and projects come from its spawner (spec §9): it must be there and active.
      const spawnerRow =
        agent.kind === "ephemeral" ? await activeSpawnerOf(d.db, agent) : undefined;
      const effective = await d.resolver.effective(agent, spawnerRow);
      const config = effective.config;
      // The local gate fails closed before anything is touched: no prepare, no mounts, no process (spec §13).
      if (config.runtime === "local" && !d.config.allowLocalRuntime)
        throw new AgentStartError(LOCAL_RUNTIME_START_MESSAGE, "runtime");
      const spawned = spawnerRow
        ? await deriveInheritance({ ...d, loaded }, agent, effective)
        : null;
      const docker = config.runtime === "docker";
      if (docker) {
        if (!d.containers)
          throw new AgentStartError("The Docker runtime isn't configured on this factory.");
        await assertCliBundle(d.config.cliBundle);
      }

      // The effective credential: the agent's own or the factory default; a spawned agent's is its spawner's (§9).
      const cred = await credentialNamed(d.db, config.credential);
      const credentialId = cred.id;
      let credentialValue: string;
      try {
        credentialValue = d.vault.open(cred.valueEnc, `credentials:${cred.id}`);
      } catch (err) {
        if (err instanceof VaultError) {
          throw new AgentStartError(
            `Can't decrypt credential ${cred.name}. Was FACTORY_SECRET_KEY changed?`,
            "credentials",
          );
        }
        throw err;
      }

      // A spawned agent's secrets are its template's ∩ its spawner's: a dropped name is never looked up (§6.3).
      const secretNames = spawned ? spawned.inherited.secrets : config.secrets;
      const secrets: Record<string, string> = {};
      for (const name of secretNames) {
        const [row] = await d.db.select().from(schema.secrets).where(eq(schema.secrets.name, name));
        if (!row) {
          throw new AgentStartError(
            `Secret ${name} isn't set. Add it in Settings → Secrets.`,
            "secrets",
          );
        }
        try {
          secrets[name] = d.vault.open(row.valueEnc, `secrets:${row.id}`);
        } catch (err) {
          if (err instanceof VaultError) {
            throw new AgentStartError(
              `Can't decrypt secret ${name}. Was FACTORY_SECRET_KEY changed?`,
              "secrets",
            );
          }
          throw err;
        }
      }

      const hood = await d.neighborhood.of(agent.id);
      const humans = await d.neighborhood.humans();
      // Every principal this file names, in one query: mentions show the current handle.
      const spawnerId = spawned?.spawner.id;
      const named = await principalsByIds(d.db, [
        ...new Set([
          agent.id,
          agent.reportsTo,
          ...(spawnerId ? [spawnerId] : []),
          ...[agent, ...hood.peers, ...hood.reports].flatMap((a) =>
            a.descriptionBy ? [a.descriptionBy] : [],
          ),
          ...hood.peers.map((a) => a.id),
          ...hood.reports.map((a) => a.id),
        ]),
      ]);
      const mentioned = (id: string): Mentioned => {
        const p = named.get(id);
        if (!p) throw new Error(`No principal ${id}`);
        return { ref: p.ref, handle: p.handle };
      };
      const self = mentioned(agent.id);
      const ref = self.ref;
      let manager: ManagerRef | undefined;
      const [m] = await d.db
        .select({ displayName: schema.agents.displayName })
        .from(schema.agents)
        .where(eq(schema.agents.id, agent.reportsTo));
      if (m) manager = { kind: "agent", ...mentioned(agent.reportsTo), ...m };
      else {
        const [u] = await d.db
          .select({ name: schema.users.name })
          .from(schema.users)
          .where(eq(schema.users.id, agent.reportsTo));
        if (u) manager = { kind: "human", ...mentioned(agent.reportsTo), ...u };
      }
      if (!manager)
        throw new AgentStartError(
          `@${agent.handle}'s manager no longer exists, so it can't start.`,
        );
      // Descriptions are stored with `<@ref>` mentions: rendered once for the whole file.
      const descriptions = await mentionLookupFor(d.db, [
        agent.description,
        ...hood.peers.map((a) => a.description),
        ...hood.reports.map((a) => a.description),
      ]);
      const show = (text: string) => renderMentions(text, descriptions, "agent");
      // The writer of a description is `description_by`, so a rename keeps the quoting (I7 §10).
      const writtenBy = (a: AgentRecord) =>
        a.descriptionBy ? mentioned(a.descriptionBy) : undefined;
      const entry = (a: AgentRecord) => {
        // A spawned agent's description was written by its spawner: every peer shares this agent's manager, so the
        // principal is always among the ones read above.
        const writer = a.kind === "ephemeral" ? mentioned(a.reportsTo) : writtenBy(a);
        return {
          ...mentioned(a.id),
          displayName: a.displayName,
          description: show(a.description),
          ...(writer ? { writtenBy: writer } : {}),
        };
      };
      // The effective projects (a spawned agent's are its spawner's, §9), narrowed for a spawned agent to what the
      // spawner's own current config holds (§6.3): defence in depth, it can only narrow access, never widen it.
      const ownGrants = (await projectsNamed(d.db, config.projects)).map(({ name, hostPath }) => ({
        name,
        hostPath,
      }));
      const held = spawned ? new Set(spawned.inherited.grants.map((g) => g.name)) : null;
      const grants = held ? ownGrants.filter((g) => held.has(g.name)) : ownGrants;

      // Spec §10 step 2: a container left running (a missed reconciliation, a dropped exec) is stopped before any
      // host-side write, so nothing inside it races the checks and no leftover Claude runs beside the new one.
      // A local start removes the container left from when the agent ran in Docker (a human switched its runtime), so
      // no Claude runs in it beside the local one and no stale container stays. An unreachable daemon runs nothing.
      try {
        if (docker) await d.containers?.stopIfRunning(agent.id, ref);
        else await d.containers?.remove(agent.id, ref);
      } catch (err) {
        if (docker || !dockerUnreachable(err)) throw dockerStartError(err);
      }

      let prepared: Awaited<ReturnType<Workspace["prepare"]>>;
      try {
        prepared = await d.workspace.prepare({
          ref,
          handle: self.handle,
          displayName: agent.displayName,
          description: show(agent.description),
          effective,
          manager,
          self,
          grants,
          peers: hood.peers.map(entry),
          reports: hood.reports.map(entry),
          humans,
          kind: spawned ? "ephemeral" : "persistent",
          spawner: spawned ? mentioned(spawned.spawner.id) : null,
          spawning: maySpawn(agent, config),
          // S9 §10.5: only persistent agents hold the schedule tools.
          scheduling: spawned
            ? null
            : {
                zone: d.config.factoryTimezone,
                maxSchedules: MAX_AGENT_SCHEDULES,
                minGapMinutes: MIN_AGENT_GAP_MINUTES,
              },
          secretNames,
          manageOrg: agent.manageOrg,
          descriptionWrittenBy: writtenBy(agent) ?? null,
          memberUpdateSeconds: Math.round(d.memberUpdateDebounceMs() / 1000),
          ...(spawned ? { inheritedDeny: spawned.inherited.deny } : {}),
          mcpUrl:
            config.runtime === "docker"
              ? `${d.config.agentUrl}/mcp`
              : `http://127.0.0.1:${d.config.agentPort}/mcp`,
        });
      } catch (err) {
        if (err instanceof WorkspaceError)
          throw new AgentStartError(err.message, err.fix, err.diagnosis);
        throw err;
      }

      // Docker: the checked mounts and the very context they were checked with go to ContainerManager.ensure,
      // which re-checks them right before the container create or start.
      if (docker && !prepared.mountCheck)
        throw new Error("prepare returned no mount check context for a Docker agent");

      // Run state (spec §5): the credential this process starts on, recorded before it is spawned. The rate-limit
      // pause and the TTL sweep read it; what the agent *should* use stays its agent.yaml or the factory default.
      await d.db
        .update(schema.agents)
        .set({ startedCredentialId: credentialId })
        .where(eq(schema.agents.id, agent.id));

      const spec = buildRuntimeSpec({
        agentId: agent.id,
        ref,
        workdir: prepared.workdir,
        env: buildAgentEnv(
          serverEnv,
          {
            configDir: prepared.configDir,
            handle: self.handle,
            ref,
            credential: { kind: cred.kind, value: credentialValue },
            secrets,
            env: config.env,
            agentUrl: d.config.agentUrl,
            agentToken,
          },
          config.runtime,
        ),
        claudeBin: d.config.claudeBin,
        config,
        mounts: prepared.mounts,
      });
      return docker && prepared.mountCheck
        ? {
            ...spec,
            credentialId,
            effective,
            launch: {
              image: config.image ?? d.config.defaultImage,
              mountCheck: prepared.mountCheck,
            },
          }
        : { ...spec, credentialId, effective };
    });
  };
}
