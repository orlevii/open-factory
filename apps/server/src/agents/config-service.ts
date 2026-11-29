import { type Db, schema } from "@open-factory/db";
import {
  type Actor,
  type AgentConfigFile,
  type AgentConfigResponse,
  type CapabilityView,
  capabilityView,
  describeChanges,
  type ProfileIssue,
  touchesLocalRuntime,
} from "@open-factory/shared";
import { eq } from "drizzle-orm";
import { ApiError } from "../errors.ts";
import type { KitIndex } from "../kits/kit-index.ts";
import { type AgentRecord, agentRecords, agentRowByRef } from "../principals/principal-store.ts";
import type { KeyedMutex } from "../workspace/lock.ts";
import type { ConfigChanges } from "./config-changes.ts";
import { type ConfigResolver, type Effective, effectiveHash } from "./config-resolver.ts";
import {
  type AgentConfigFiles,
  type AgentConfigStore,
  CONFIG_STALE,
  storedRuntime,
} from "./config-store.ts";
import { type ConfigWrite, validateConfigWrite } from "./config-validate.ts";
import { AgentStartError } from "./errors.ts";
import type { PolicyInputs } from "./policy-inputs.ts";

export type ConfigChangesInput = Partial<
  Record<AgentConfigFile, { content: string; baseHash: string | null }>
>;

/** What the service reads of a loaded runtime: whether a process runs, and a pending restart with what it applies. */
export interface ConfigRuntimes {
  get(agentId: string): Promise<
    | {
        hasProcess(): boolean;
        live(): { restartPending: boolean; restartChanges: string[] };
      }
    | undefined
  >;
  startedOf(agentId: string): Effective | undefined;
}

/**
 * Who `getConfig` validates the files on disk as: a human (no agent policy), so the issues shown are the file's own,
 * not refusals of an edit nobody is making.
 */
const VIEWER: Actor = { kind: "human", ref: "", handle: "" };

const strs = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/** The vault's secret keys with their display names (never values): what the effective view names secrets by. */
export async function secretDisplayNames(db: Db): Promise<Map<string, string>> {
  const rows = await db
    .select({ key: schema.secrets.key, displayName: schema.secrets.displayName })
    .from(schema.secrets);
  return new Map(rows.map((r) => [r.key, r.displayName]));
}

/** What references in a config must name (spec §10.2 step 3): read fresh for every check, the kits rescanned. */
export async function configRefs(
  db: Db,
  kits: Pick<KitIndex, "validNames">,
): Promise<ConfigWrite["refs"]> {
  const names = (rows: { name: string }[]) => new Set(rows.map((r) => r.name));
  const [projects, credentials, profiles, secrets, validKits] = await Promise.all([
    db.select({ name: schema.projects.name }).from(schema.projects),
    db.select({ name: schema.credentials.name }).from(schema.credentials),
    db
      .select({ name: schema.profiles.name })
      .from(schema.profiles)
      .where(eq(schema.profiles.valid, true)),
    db.select({ key: schema.secrets.key }).from(schema.secrets),
    kits.validNames(),
  ]);
  return {
    projects: names(projects),
    credentials: names(credentials),
    profiles: names(profiles),
    secrets: new Set(secrets.map((s) => s.key)),
    kits: validKits,
  };
}

/** An agent's configuration files: read (`GET …/config`) and saved (`PUT …/config`, the org tool), spec §8.3. */
export class ConfigService {
  constructor(
    private readonly d: {
      db: Db;
      store: Pick<AgentConfigStore, "read" | "write" | "parse" | "bundledSkills">;
      resolver: Pick<ConfigResolver, "effective" | "viewOf">;
      lock: KeyedMutex;
      policy: Pick<PolicyInputs, "profileRuntimes">;
      /** Valid kits (references) and the local-runtime rule for an agent adding a kit (Or §18a item 3). */
      kits: Pick<KitIndex, "validNames" | "locallyCarried">;
      /** The factory's local-runtime gate, read live: a human may not switch an agent to local while it is off. */
      localRuntimeAllowed: () => boolean;
      runtimes: ConfigRuntimes;
      configChanges: Pick<ConfigChanges, "configSaved">;
    },
  ) {}

  private async rowByRef(ref: string): Promise<AgentRecord> {
    const row = await agentRowByRef(this.d.db, ref);
    if (!row) throw new ApiError(404, "agent_not_found", "No agent at this ref");
    return row;
  }

  /** A spawned agent's spawner (its credential and projects come from there, spec §9); undefined for a persistent one. */
  private async spawnerOf(row: AgentRecord): Promise<AgentRecord | undefined> {
    if (row.kind !== "ephemeral") return undefined;
    const [s] = await agentRecords(this.d.db).where(eq(schema.agents.id, row.reportsTo));
    return s;
  }

  /** The effective config, or null when it doesn't resolve (an invalid config, no credential). */
  private async effectiveOrNull(row: AgentRecord): Promise<Effective | null> {
    try {
      return await this.d.resolver.effective(row, await this.spawnerOf(row));
    } catch (err) {
      if (err instanceof AgentStartError) return null;
      throw err;
    }
  }

  private refs() {
    return configRefs(this.d.db, this.d.kits);
  }

  /**
   * `GET /api/agents/:ref/config`: the files, their issues, the resolved run settings, the restart status and the
   * change lines behind it (secret-safe `describeChanges` lines).
   */
  async getConfig(ref: string): Promise<AgentConfigResponse> {
    return (await this.getConfigAndSecrets(ref)).config;
  }

  /** `getConfig` plus the effective `secrets` map (ENV name -> key) from the same resolution: one read, one effective config. */
  async getConfigAndSecrets(
    ref: string,
  ): Promise<{ config: AgentConfigResponse; secrets: Record<string, string> }> {
    const row = await this.rowByRef(ref);
    const files = await this.d.store.read(ref);
    const bundledSkills = await this.d.store.bundledSkills(ref);
    const parsed = this.d.store.parse(files);
    if ("issues" in parsed)
      return {
        config: {
          files,
          issues: parsed.issues,
          effective: null,
          ...(await this.status(row, null)),
          bundledSkills,
          capabilities: null,
        },
        secrets: {},
      };
    // Hand edits aren't validated at write: they show here as issues (spec §10.2).
    const issues = validateConfigWrite({
      target: "agent",
      before: parsed.doc,
      after: parsed.doc,
      actor: VIEWER,
      refs: await this.refs(),
      local: false,
      localKits: new Set(),
      localRuntimeAllowed: this.d.localRuntimeAllowed(),
    });
    const current = await this.effectiveOrNull(row);
    const config: AgentConfigResponse = {
      files,
      issues,
      effective: current
        ? {
            values: {
              ...(current.config.model ? { model: current.config.model } : {}),
              ...(current.config.effort ? { effort: current.config.effort } : {}),
              image: current.config.image,
              warmWindowMinutes: current.config.warmWindowMinutes,
              credential: current.config.credential,
              runtime: current.config.runtime,
            },
            sources: current.sources,
          }
        : null,
      ...(await this.status(row, current)),
      bundledSkills,
      capabilities: await this.view(row),
    };
    return { config, secrets: current?.config.secrets ?? {} };
  }

  /**
   * The effective view with sources (spec §7.2, §13.3). Built apart from `effective`, so a missing or invalid kit is
   * marked rather than failing it (Review Focus 3). Secrets by key and display name, never values.
   */
  private async view(row: AgentRecord): Promise<CapabilityView | null> {
    const v = await this.d.resolver.viewOf(row, await this.spawnerOf(row));
    return v ? capabilityView(v.capabilities, v.kits, await secretDisplayNames(this.d.db)) : null;
  }

  /**
   * "restarting": a restart is pending (a factory write asked for it); its changes are the lines the restart applies,
   * as the runtime holds them. "next_start": a process runs on an effective config that differs from the current one
   * (a hand edit on the host, which never requests a restart); its changes are `describeChanges(started, current)`.
   * No status, no changes.
   */
  private async status(
    row: AgentRecord,
    current: Effective | null,
  ): Promise<Pick<AgentConfigResponse, "status" | "changes">> {
    const none = { status: null, changes: [] };
    const rt = await this.d.runtimes.get(row.id);
    if (!rt) return none;
    const live = rt.live();
    if (live.restartPending) return { status: "restarting", changes: live.restartChanges };
    const started = this.d.runtimes.startedOf(row.id);
    if (rt.hasProcess() && started && current && effectiveHash(current) !== effectiveHash(started))
      return { status: "next_start", changes: describeChanges(started, current) };
    return none;
  }

  /**
   * `PUT /api/agents/:ref/config` and the org tool's file write: under the agent's lock, every base hash is checked,
   * the files as they would be are parsed and validated (spec §10.2), and only then written, all or none. A change to
   * the effective config then goes through `ConfigChanges.configSaved` (event, notice, restart when idle).
   */
  async save(
    ref: string,
    changes: ConfigChangesInput,
    actor: Actor,
  ): Promise<{ files: AgentConfigFiles; changes: string[]; restartChecked: boolean }> {
    const row = await this.rowByRef(ref);
    if (row.kind === "ephemeral")
      throw new ApiError(
        409,
        "ephemeral_agent",
        "Spawned agents can't be edited; terminate it instead.",
      );
    return this.d.lock.run(ref, async () => {
      const current = await this.d.store.read(ref);
      const entries = Object.entries(changes) as [
        AgentConfigFile,
        { content: string; baseHash: string | null },
      ][];
      if (entries.some(([f, c]) => c.baseHash !== current[f].hash))
        throw new ApiError(409, "config_stale", CONFIG_STALE);

      const before = this.d.store.parse(current);
      // The agent policy diffs against what is there now: with files that don't parse, a removed deny rule or hook
      // would be invisible, so only a human repairs them.
      if (actor.kind === "agent" && "issues" in before)
        throw new ApiError(
          409,
          "config_needs_human",
          `The configuration of @${row.handle} is invalid. Only a human can repair it.`,
        );
      const next = { ...current };
      for (const [f, c] of entries) next[f] = { content: c.content, hash: null };
      const after = this.d.store.parse(next);
      if ("issues" in after) throw invalid(after.issues);
      const beforeDoc = "issues" in before ? null : before.doc;
      // An agent may not add a local profile to may_spawn (rule 7); names already there don't count.
      const had = new Set(strs(beforeDoc?.yaml.may_spawn));
      const added = strs(after.doc.yaml.may_spawn).filter((n) => !had.has(n));
      const local =
        actor.kind === "agent" &&
        touchesLocalRuntime({ maySpawnRuntimes: await this.d.policy.profileRuntimes(added) });
      // Nor a kit a local-runtime agent or profile carries (Or §18a item 3); kits already listed don't count.
      const hadKits = new Set(strs(beforeDoc?.yaml.kits));
      const localKits =
        actor.kind === "agent"
          ? await this.d.kits.locallyCarried(
              strs(after.doc.yaml.kits).filter((k) => !hadKits.has(k)),
            )
          : new Set<string>();
      const persona = changes["AGENTS.md"]?.content;
      const issues = validateConfigWrite({
        target: "agent",
        before: beforeDoc,
        // From agent.yaml alone: the runtime stays fixed while another file (or a stray key) doesn't parse.
        beforeRuntime: storedRuntime(current["agent.yaml"].content),
        after: after.doc,
        ...(persona !== undefined ? { afterPersona: persona } : {}),
        actor,
        refs: await this.refs(),
        local,
        localKits,
        localRuntimeAllowed: this.d.localRuntimeAllowed(),
      });
      if (issues.length) throw invalid(issues);

      const was = await this.effectiveOrNull(row);
      const files = await this.d.store.write(ref, changes);
      const now = await this.effectiveOrNull(row);
      // A config that doesn't resolve (no credential anywhere) has nothing to restart into: the next start fails closed.
      const applied = now
        ? await this.d.configChanges.configSaved(row, actor, was, now)
        : { changes: [], restartChecked: false };
      return { files, ...applied };
    });
  }
}

const invalid = (issues: ProfileIssue[]) =>
  new ApiError(400, "config_invalid", "The configuration has errors.", { issues });
