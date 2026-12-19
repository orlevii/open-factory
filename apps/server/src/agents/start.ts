import { stat } from "node:fs/promises";
import { type Db, schema } from "@brownie/db";
import type { AgentRuntimeSpec } from "@brownie/harness";
import type { SysboxSupport } from "@brownie/shared";
import { type MentionPrincipal, mentionOf, renderMentions } from "@brownie/shared/mentions";
import { asc, eq, inArray } from "drizzle-orm";
import {
  AGENT_BROWSER_VERSION,
  agentBrowserNotice,
  checkAgentBrowser,
  type RunBin,
  runBin,
} from "../browser/agent-browser-check.ts";
import type { Config } from "../config.ts";
import { type Vault, VaultError } from "../crypto/vault.ts";
import type { HarnessRegistry } from "../harnesses/types.ts";
import type { Neighborhood } from "../messaging/neighborhood.ts";
import {
  type AgentRecord,
  agentRecords,
  principalById,
  principalsByIds,
} from "../principals/principal-store.ts";
import { mentionLookupFor } from "../principals/principal-text.ts";
import { SYSTEM, viewerOfAgent } from "../principals/viewer.ts";
import { RUNNER_UNREACHABLE, type RunnerRegistry, UNKNOWN_RUNNER } from "../runners/registry.ts";
import type { ContainerManager } from "../runtime/docker/containers.ts";
import { dockerStartError, dockerUnreachable } from "../runtime/docker/errors.ts";
import type { DockerInsideMode } from "../runtime/docker/spec-hash.ts";
import type { WorkspaceHosts } from "../runtime/workspace-host.ts";
import { MAX_AGENT_SCHEDULES, MIN_AGENT_GAP_MINUTES } from "../scheduling/limits.ts";
import { openGrantedSecrets } from "../secrets/granted.ts";
import { type Inherited, inheritFrom, spawnerHolds } from "../spawning/inherit.ts";
import { maySpawn } from "../spawning/may-spawn.ts";
import type { ManagerRef, Mentioned } from "../workspace/instructions.ts";
import { WorkspaceError } from "../workspace/links.ts";
import type { KeyedMutex } from "../workspace/lock.ts";
import type { MountCheckContext } from "../workspace/mounts.ts";
import { agentWorkdir, dockerDataDir, hostBinDir, toolsDir } from "../workspace/paths.ts";
import type { Workspace } from "../workspace/workspace.ts";
import {
  type ConfigResolver,
  type Effective,
  effectiveProjects,
  spawnerUnreadable,
} from "./config-resolver.ts";
import { credentialHarnessIssue } from "./config-validate.ts";
import { AgentArchivedError, AgentStartError } from "./errors.ts";
import { notices } from "./notices.ts";
import { buildAgentEnv, buildRuntimeSpec } from "./runtime-spec.ts";
import { ownerRef, workspaceOwner } from "./workspace-owner.ts";

/**
 * What a Docker start still has to do outside the workspace lock (spec §10 step 4): `ContainerManager.ensure` with the
 * image and the same mount-check context `prepare` checked the mounts with.
 */
export interface DockerLaunch {
  image: string;
  mountCheck: MountCheckContext;
  /** The agent's tools folder, bound read-write at `/opt/brownie/tools` in every Docker start. */
  toolsDir: string;
  /** The Docker inside mode of this start (T-11 §6.7); absent is `off`. */
  dockerInside?: DockerInsideMode;
  /** The data folder of an `on` start (`dockerInside` is `on` only). */
  dockerDataDir?: string;
}

/**
 * T-11 §6.7 (Q6, Q7): a Docker start's Docker inside mode. The setting is read from agent.yaml and Sysbox fresh, so a
 * start never runs on a stale reading; `unknown` is never taken for present. A local runtime is `off` (the caller).
 */
async function dockerInsideMode(
  d: {
    dockerSetting?: (ref: string) => Promise<boolean>;
    sysbox?: (o: { fresh: true }) => Promise<SysboxSupport>;
  },
  ref: string,
): Promise<DockerInsideMode> {
  if (!(await d.dockerSetting?.(ref))) return "off";
  const sysbox: SysboxSupport = (await d.sysbox?.({ fresh: true })) ?? "unknown";
  if (sysbox === "absent") return "unavailable:no_sysbox";
  if (sysbox === "unknown") return "unavailable:unknown";
  return "on";
}

/**
 * The spec of one start; a Docker start also carries its `launch`. `credentialId` is the credential the process runs
 * on: the effective config's (a spawned agent's is its spawner's current one), which the start also records as the
 * row's `started_credential_id`. Neither is passed to the driver.
 */
export type PreparedSpec = AgentRuntimeSpec & {
  launch?: DockerLaunch;
  credentialId: string;
  /** The credential's `generation` when its value was read: events from this process are void once a replace bumps it. */
  credentialGeneration: number;
  /** The config this start prepared; the runtime keeps it as `started` (spec §6.2). It holds env values: never log it. */
  effective: Effective;
  /** A passive notice for the runtime to queue before the launch (browser spec §4.5, §6.1); never fails the start. */
  browserNotice?: { type: "browser_tool_missing" | "browser_unsupported"; text: string };
  /** A passive notice naming the MCP servers this start left out (secret blast radius §5.5); queued like `browserNotice`. */
  mcpNotice?: { type: "mcp_left_out"; text: string };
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

/** The projects with these names (an agent's `projects:`), sorted by name; a deleted one is skipped. */
export async function projectsNamed(db: Pick<Db, "select">, names: string[]) {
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
      `${diagnosis} Configure the agent and choose a credential.`,
      "credential",
      diagnosis,
    );
  }
  return cred;
}

/** A spawned agent's spawner, which must exist and be active: anything else fails the child's start closed. */
export async function activeSpawnerOf(db: Db, agent: AgentRecord): Promise<AgentRecord> {
  const child = `@${agent.handle}`;
  const [spawner] = agent.reportsTo
    ? await agentRecords(db, SYSTEM, eq(schema.agents.id, agent.reportsTo))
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
 * spawner counts as the stricter runtime of what its running process started with (`loaded`) and its current effective
 * config. Permissions and secrets aren't inherited: a child's are its own config's (the profile's copy, spec §9.3). A
 * spawner with no running process (no `started`) counts as its current config alone.
 * Grants = the spawner's current projects (all of them), and the §6.2 refusals are re-checked. Anything about
 * the spawner that can't be read fails the start closed (the runtime refusals fail closed; permissions are exactly the profile's).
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
    if (err instanceof AgentStartError) throw spawnerUnreadable(spawner, agent);
    throw err;
  }
  const inherited = inheritFrom(
    {
      grants: await projectsNamed(d.db, effectiveProjects(current)),
      ...spawnerHolds(current, d.loaded(spawner.id)),
    },
    effective.config,
    { localRuntimeAllowed: d.config.allowHostRunners },
    child,
  );
  // A refusal is the spawn-time sentence; no fix, since configuring a spawned agent can't lift it.
  if (!inherited.ok) throw new AgentStartError(inherited.refusal);
  return { spawner, inherited };
}

/**
 * Builds the spec for one process start. Holds the agent's workspace lock (keyed by ref)
 * around the whole thing, since Workspace methods take no lock themselves.
 * Never log the spec or its env: it carries the decrypted credential and the agent token.
 */
export function createPrepareStart(d: {
  db: Db;
  config: Config;
  harnesses: HarnessRegistry;
  vault: Vault;
  workspace: Workspace;
  resolver: ConfigResolver;
  lock: KeyedMutex;
  /** The live runners: a start runs on the agent's runner, and fails while it isn't ready (runners spec §6.4). */
  runners: Pick<RunnerRegistry, "get" | "status" | "recheck">;
  /** The one ContainerManager (built in buildApp). Docker starts fail without it. */
  containers?: Pick<ContainerManager, "stopIfRunning" | "remove">;
  /**
   * The live processes of each workspace (B1), shared with the runtimes and the exec transport. A Docker start takes its
   * place here, under the workspace lock; the runtime gives it back. Absent: no process is counted (a test).
   */
  hosts?: Pick<WorkspaceHosts, "acquire" | "release" | "othersLive" | "containerStop">;
  neighborhood: Neighborhood;
  serverEnv?: NodeJS.ProcessEnv;
  /** Runs `agent-browser --version` for a local agent's check (a test injects it). */
  agentBrowserRun?: RunBin;
  /** The expected agent-browser version (a test injects it). */
  agentBrowserPin?: string;
  /** Whether this setup can run the built-in browser (browser spec §4.5); absent: supported. A throw counts as supported. */
  browserSupported?: () => Promise<{ ok: boolean }>;
  /** The agent's Docker inside setting as its agent.yaml has it (T-11 §6.7); absent: off. */
  dockerSetting?: (ref: string) => Promise<boolean>;
  /** The host's Sysbox reading (T-11 §4); a start asks with `fresh: true`. Absent: unknown. */
  sysbox?: (o: { fresh: true }) => Promise<SysboxSupport>;
}): PrepareStart {
  const serverEnv = d.serverEnv ?? process.env;
  return async (stale, { agentToken, loaded }) => {
    // The lock is named by the workspace owner's ref, which `principals` holds and a rename never changes: every
    // process of one workspace takes the same lock.
    if (!(await principalById(d.db, stale.id)))
      throw new AgentStartError(`Agent @${stale.handle} no longer exists.`);
    const lockRef = await ownerRef(d.db, stale);
    const owner = workspaceOwner(stale);
    // Set once this Docker start has taken its place in the workspace's count: a prepare that then fails gives it back
    // (the container is left as it is, as before B1).
    let acquired = false;
    const prepareLocked = async (): Promise<PreparedSpec> => {
      const [agent] = await agentRecords(d.db, SYSTEM, eq(schema.agents.id, stale.id));
      if (!agent) throw new AgentStartError(`Agent @${stale.handle} no longer exists.`);
      if (agent.archivedAt) throw new AgentArchivedError(agent.handle);
      // A spawned agent's credential and projects come from its spawner (spec §9): it must be there and active.
      const spawnerRow =
        agent.kind === "ephemeral" ? await activeSpawnerOf(d.db, agent) : undefined;
      const resolved = await d.resolver.effective(agent, spawnerRow);
      // Runners spec §6.4: the agent's runner must exist and be ready, checked before anything is touched (no prepare,
      // no mounts, no process). Unreachable is "Runner unreachable"; this machine's unavailable runner gives its reason
      // (the Host gate off, no Docker Engine). There is no failover.
      const runner = d.runners.get(resolved.config.runner);
      if (!runner) throw new AgentStartError(UNKNOWN_RUNNER(resolved.config.runner), "runtime");
      let status = d.runners.status(runner.name);
      if (status.state !== "ready") status = await d.runners.recheck(runner.name);
      if (status.state === "unreachable") throw new AgentStartError(RUNNER_UNREACHABLE, "runtime");
      if (status.state === "unavailable") throw new AgentStartError(status.reason, "runtime");
      // TASK5: delete. The old runtime, from the runner's isolation, for the code below that still compares it.
      const runtime = runner.isolation.kind === "host" ? ("local" as const) : ("docker" as const);
      const effective: Effective = { ...resolved, config: { ...resolved.config, runtime } };
      const config = effective.config;
      const spawned = spawnerRow
        ? await deriveInheritance({ ...d, loaded }, agent, effective)
        : null;
      const docker = config.runtime === "docker";
      const browserOn = config.browser?.enabled === true;
      // Browser spec §4.5/§6.1: started here, before the credential work, and awaited after it, so a slow check overlaps
      // that work instead of following it. It never rejects: a failed check only costs a notice.
      const checkBrowser = async (): Promise<PreparedSpec["browserNotice"]> => {
        try {
          const support = await d.browserSupported?.();
          if (support && !support.ok)
            return { type: "browser_unsupported", text: notices.browserUnsupported() };
          if (docker) return undefined;
          const pin = d.agentBrowserPin ?? AGENT_BROWSER_VERSION;
          const r = await checkAgentBrowser(d.agentBrowserRun ?? runBin, pin);
          return r.ok
            ? undefined
            : { type: "browser_tool_missing", text: agentBrowserNotice(r, pin) };
        } catch {
          return undefined;
        }
      };
      const browserCheck: Promise<PreparedSpec["browserNotice"]> = browserOn
        ? checkBrowser()
        : Promise.resolve(undefined);
      if (docker) {
        if (!d.containers)
          throw new AgentStartError("The Docker runtime isn't configured on this server.");
        await assertCliBundle(d.config.cliBundle);
      }

      // The effective credential: the agent's own; a spawned agent's is its spawner's (§9).
      const adapter = d.harnesses.get(config.harness);
      const cred = await credentialNamed(d.db, config.credential);
      // A credential is for one harness (spec §8): a spawned agent takes its spawner's, which may be the other
      // harness's. Refuse before the vault opens it: it must never reach the other provider.
      const mismatch = credentialHarnessIssue(cred, `@${agent.handle}`, config.harness);
      if (mismatch) throw new AgentStartError(mismatch, "credentials");
      const credentialId = cred.id;
      let credentialValue: string | undefined;
      try {
        credentialValue =
          cred.valueEnc === null
            ? undefined
            : d.vault.open(cred.valueEnc, `credentials:${cred.id}`);
      } catch (err) {
        if (err instanceof VaultError) {
          throw new AgentStartError(
            `Can't decrypt credential ${cred.name}. Was BROWNIE_SECRET_KEY changed?`,
            "credentials",
          );
        }
        throw err;
      }

      // Spec §5.5, §7.2, §9: the effective env (the default kit, the kits in order, the agent's own; the last layer
      // wins), a spawned agent's included (its own kits and copied profile map; the spawner's secrets are never read).
      // A literal goes into the env as it is. An `ENV: key` is opened only to check it (a missing or undecryptable one
      // fails the start, naming the env var, never the key): its value is dropped here and never reaches the agent's
      // env; the agent fetches it through `bwn run`. Only the names go on, to the instructions.
      const literals: Record<string, string> = {};
      for (const { key: env, value } of effective.capabilities.env) {
        if (value.kind === "literal") literals[env] = value.value;
      }
      const secretNames = (await openGrantedSecrets(d, effective.capabilities.env)).map(
        (g) => g.env,
      );

      // "Your org" is what the agent itself sees (vis §6.2): its own viewer, so no hidden Chief of Staff is a peer.
      const viewer = await viewerOfAgent(d.db, agent.id);
      const hood = await d.neighborhood.of(agent.id, viewer);
      const humans = await d.neighborhood.humans();
      // Every principal this file names, in one query: mentions show the current handle.
      const spawnerId = spawned?.spawner.id;
      // As the system: ids from rows the file already names. A description's writer may be a hidden Chief of Staff:
      // only its ref is read here, and it is shown through the agent's own lookup below (`writerOf`).
      const named = await principalsByIds(
        d.db,
        [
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
        ],
        SYSTEM,
      );
      const mentioned = (id: string): Mentioned => {
        const p = named.get(id);
        if (!p) throw new Error(`No principal ${id}`);
        return { ref: p.ref, handle: p.handle };
      };
      const self = mentioned(agent.id);
      // `ref` names this process (its key file, its container exec); `workRef` the workspace it runs in: workdir,
      // config, state, tools (the same for every process of the workspace, so the container spec never differs).
      const ref = self.ref;
      const workRef = lockRef;
      const workdir = agentWorkdir(d.config.brownieHome, workRef);
      // This process's own files (config dir or Codex home, instruction file): the owner's keep their bare names.
      const processDir = adapter.processDir(workdir, ref, workspaceOwner(agent) === agent.id);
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
      // Descriptions are stored with `<@ref>` mentions, and their writers are principals: rendered once for the whole
      // file as this agent sees them, so a hidden Chief of Staff reads as its owner label (vis §5.1).
      const writerIds = [agent, ...hood.peers, ...hood.reports].flatMap((a) =>
        a.kind === "ephemeral" ? [a.reportsTo] : a.descriptionBy ? [a.descriptionBy] : [],
      );
      const descriptions = await mentionLookupFor(
        d.db,
        [
          agent.description,
          ...hood.peers.map((a) => a.description),
          ...hood.reports.map((a) => a.description),
          ...writerIds.map((id) => mentionOf(mentioned(id).ref)),
        ],
        viewer,
      );
      const show = (text: string) => renderMentions(text, descriptions, "agent");
      const writerOf = (id: string): MentionPrincipal => {
        const p = descriptions(mentioned(id).ref);
        if (!p) throw new Error(`No principal ${id}`);
        return p;
      };
      // The writer of a description is `description_by`, so a rename keeps the quoting (I7 §10).
      const writtenBy = (a: AgentRecord) =>
        a.descriptionBy ? writerOf(a.descriptionBy) : undefined;
      const entry = (a: AgentRecord) => {
        // A spawned agent's description was written by its spawner: every peer shares this agent's manager, so the
        // principal is always among the ones read above.
        const writer = a.kind === "ephemeral" ? writerOf(a.reportsTo) : writtenBy(a);
        return {
          ...mentioned(a.id),
          displayName: a.displayName,
          description: show(a.description),
          ...(writer ? { writtenBy: writer } : {}),
        };
      };
      // The effective projects (a spawned agent's are its spawner's, §9), narrowed for a spawned agent to what the
      // spawner's own current config holds (§6.3): defence in depth, it can only narrow access, never widen it.
      const ownGrants = (await projectsNamed(d.db, effectiveProjects(effective))).map(
        ({ name, hostPath }) => ({
          name,
          hostPath,
        }),
      );
      const held = spawned ? new Set(spawned.inherited.grants.map((g) => g.name)) : null;
      const grants = held ? ownGrants.filter((g) => held.has(g.name)) : ownGrants;

      // Spec §10 step 2: a container left running (a missed reconciliation, a dropped exec) is stopped before any
      // host-side write, so nothing inside it races the checks and no leftover Claude runs beside the new one.
      // A local start removes any container left under the agent's name, so no Claude runs in it beside the local one
      // and no stale container stays. An unreachable daemon runs nothing. B1: the container is the workspace owner's,
      // and while another process of the workspace runs in it, it is neither stopped nor removed.
      if (!d.hosts?.othersLive(owner, agent.id)) {
        const containers = d.containers;
        const stop = async () => {
          if (docker) await containers?.stopIfRunning(owner, workRef);
          else await containers?.remove(owner, workRef);
        };
        try {
          // Q72: in the owner's container chain (it never waits on this lock), re-checked when it runs.
          await (d.hosts ? d.hosts.containerStop(owner, agent.id, stop) : stop());
        } catch (err) {
          if (docker || !dockerUnreachable(err)) throw dockerStartError(err);
        }
      }
      // Counted from here, under the workspace lock: another process's start then sees this one before its own stop.
      if (docker && d.hosts) {
        d.hosts.acquire(owner, agent.id);
        acquired = true;
      }

      // The credential's files are written before the workspace is prepared: a Docker start mounts them, a local one
      // links them (spec §8.1). Env-only adapters (Claude Code) return none.
      const credential = adapter.deliverCredential(
        { kind: cred.kind, value: credentialValue, accountKey: cred.accountKey ?? undefined },
        { ref, ownerRef: workRef, workdir, processDir },
      );
      let prepared: Awaited<ReturnType<Workspace["prepare"]>>;
      try {
        prepared = await d.workspace.prepare({
          credentialFiles: credential.files,
          ref: workRef,
          processDir,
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
          kind: spawned ? "ephemeral" : agent.kind === "session" ? "session" : "persistent",
          spawner: spawned ? mentioned(spawned.spawner.id) : null,
          spawning: maySpawn(agent, config),
          // S9 §10.5: only persistent agents hold the schedule tools.
          scheduling: spawned
            ? null
            : {
                zone: d.config.teamTimezone,
                maxSchedules: MAX_AGENT_SCHEDULES,
                minGapMinutes: MIN_AGENT_GAP_MINUTES,
              },
          secretNames,
          descriptionWrittenBy: writtenBy(agent) ?? null,
          browser: browserOn,
          dockerRuntime: config.runtime === "docker",
          chiefOfStaff:
            agent.chiefOfStaff && manager.kind === "human" ? { ownerName: manager.name } : null,
          mcpUrl:
            config.runtime === "docker"
              ? `${d.config.agentUrl}/mcp`
              : `http://127.0.0.1:${d.config.agentPort}/mcp`,
        });
      } catch (err) {
        // A start that fails here never runs, so the key it just wrote doesn't wait for a stop to be emptied.
        await adapter.releaseCredential?.({ ref, ownerRef: workRef, how: "stop" }).catch(() => {});
        if (err instanceof WorkspaceError)
          throw new AgentStartError(err.message, err.fix, err.diagnosis);
        throw err;
      }

      // Docker: the checked mounts and the very context they were checked with go to ContainerManager.ensure,
      // which re-checks them right before the container create or start.
      if (docker && !prepared.mountCheck)
        throw new Error("prepare returned no mount check context for a Docker agent");
      const dockerInside: DockerInsideMode = docker ? await dockerInsideMode(d, workRef) : "off";

      // Run state (spec §5): the credential this process starts on, recorded before it is spawned. The rate-limit
      // pause and the TTL sweep read it; what the agent *should* use stays its agent.yaml.
      await d.db
        .update(schema.agents)
        .set({ startedCredentialId: credentialId })
        .where(eq(schema.agents.id, agent.id));

      // Browser spec §6.1: a local agent's host agent-browser is checked before the launch; a miss only queues a notice (T19).
      const browserNotice = await browserCheck;

      const spec = buildRuntimeSpec({
        agentId: agent.id,
        ref,
        workdir: prepared.workdir,
        env: buildAgentEnv(
          serverEnv,
          {
            harnessEnv: prepared.env,
            credential,
            env: literals,
            listenerUrl: docker ? d.config.agentUrl : `http://127.0.0.1:${d.config.agentPort}`,
            ...(docker ? {} : { hostBinDir: hostBinDir(d.config.brownieHome) }),
            agentToken,
            ...(browserOn
              ? {
                  browser: {
                    cdpUrl: docker
                      ? `${d.config.agentUrl.replace(/^http/, "ws")}/browser`
                      : `ws://127.0.0.1:${d.config.agentPort}/browser`,
                  },
                }
              : {}),
          },
          config.runtime,
        ),
        bin: adapter.binary.host,
        harness: { id: config.harness, permissionMode: config.permissionMode },
        config,
        mounts: prepared.mounts,
      });
      const withNotice = {
        ...(browserNotice ? { browserNotice } : {}),
        ...(prepared.mcpLeftOut.length
          ? {
              mcpNotice: {
                type: "mcp_left_out" as const,
                text: notices.mcpLeftOut(prepared.mcpLeftOut),
              },
            }
          : {}),
      };
      return docker && prepared.mountCheck
        ? {
            ...spec,
            ...withNotice,
            credentialId,
            credentialGeneration: cred.generation,
            effective,
            launch: {
              image: config.image,
              mountCheck: prepared.mountCheck,
              toolsDir: toolsDir(d.config.brownieHome, workRef),
              dockerInside,
              ...(dockerInside === "on"
                ? { dockerDataDir: dockerDataDir(d.config.brownieHome, workRef) }
                : {}),
            },
          }
        : {
            ...spec,
            ...withNotice,
            credentialId,
            credentialGeneration: cred.generation,
            effective,
          };
    };
    try {
      return await d.lock.run(lockRef, prepareLocked);
    } catch (err) {
      if (acquired) d.hosts?.release(owner, stale.id);
      throw err;
    }
  };
}
