import { createHash } from "node:crypto";
import {
  type AgentYaml,
  type ConfigDoc,
  canonicalJson,
  isReservedEnvName,
  type Library,
  type RunSettingKey,
  resolveRunSettings,
} from "@open-factory/shared";
import type { LibraryIndex } from "../library/library-index.ts";
import type { AgentRecord } from "../principals/principal-store.ts";
import type { AgentConfigStore } from "./config-store.ts";
import { AgentStartError } from "./errors.ts";
import type { RunDefaults } from "./run-settings.ts";

/** The agent's yaml with every run setting resolved (spec §7.1). */
export type AgentRunConfig = AgentYaml & {
  image: string;
  warmWindowMinutes: number;
  credential: string;
};

/**
 * What an agent runs with: the parsed three-part document (its yaml part has the run settings filled in), the typed
 * config, where each run setting came from, the persona and what the Library resolved the skills to (spec §6.1).
 */
export type Effective = {
  doc: ConfigDoc;
  config: AgentRunConfig;
  sources: Record<RunSettingKey, "agent" | "factory">;
  persona: string | null;
  /** What the Library resolved the config's skills to (spec §8.1); kept as `started`. */
  library: Library;
};

const invalid = (handle: string) =>
  new AgentStartError(
    `The configuration of @${handle} is invalid. Fix it in Configure.`,
    "config",
    `The configuration of @${handle} is invalid.`,
  );
const noSpawner = (handle: string) =>
  new AgentStartError(
    `@${handle} is a spawned agent but has no spawner to take its credential and projects from.`,
    "config",
  );
/**
 * A spawned agent's spawner whose config can't be read. Its own error names its configuration, which the child's owner
 * can't act on from the child: no fix.
 */
export const spawnerUnreadable = (spawner: AgentRecord, agent: AgentRecord) =>
  new AgentStartError(
    `The configuration of @${spawner.handle}, which spawned @${agent.handle}, can't be read, so @${agent.handle} can't start.`,
  );
const noCredential = () =>
  new AgentStartError("No credential: set a default credential in Settings → Factory.", "config");

/**
 * Hash of what a start would run with: "Changes apply at next start" compares these. The typed config, not the yaml as
 * written, so writing out a default (`permission_mode: auto`) changes nothing.
 */
export const effectiveHash = (e: Effective): string =>
  createHash("sha256")
    .update(
      canonicalJson({
        config: e.config,
        settings: e.doc.settings,
        mcp: e.doc.mcp,
        persona: e.persona,
        library: e.library,
      }),
    )
    .digest("hex");

/** Computes an agent's effective config at a start: its files over the factory defaults (spec §6.1, §7.1). */
export class ConfigResolver {
  constructor(
    private readonly d: {
      configs: Pick<AgentConfigStore, "parsed">;
      library: Pick<LibraryIndex, "resolveSkill">;
      runDefaults: () => RunDefaults;
    },
  ) {}

  /**
   * What the Library resolves a doc to (spec §8.1). Skills: the ref of each one that resolves, "missing" for one that
   * doesn't (the start fails on it; a comparison ignores it).
   */
  async libraryOf(doc: ConfigDoc): Promise<Library> {
    const listed = doc.yaml.skills;
    const skills: Record<string, string> = {};
    for (const name of Array.isArray(listed) ? listed : []) {
      if (typeof name !== "string") continue;
      const r = await this.d.library.resolveSkill(name);
      skills[name] = r.ok ? r.ref : "missing";
    }
    return { skills };
  }

  /** A spawned agent (`kind === "ephemeral"`) runs on its spawner's credential and projects (spec §9), never its own. */
  async effective(agent: AgentRecord, spawner?: AgentRecord): Promise<Effective> {
    const parsed = await this.d.configs.parsed(agent.ref);
    if ("issues" in parsed) throw invalid(agent.handle);
    // A hand-edited file skips the write-time check (validateConfigWrite): a tier-1 env name (factory-owned or
    // process-critical) under `env:` or `secrets:` fails the start here, so it can never reach a process. Configure
    // shows the issue. A spawned agent's `secrets:` are its own (the profile's copy), read like any agent's.
    if (
      Object.keys(parsed.yaml.env).some(isReservedEnvName) ||
      Object.keys(parsed.yaml.secrets).some(isReservedEnvName)
    )
      throw invalid(agent.handle);
    let yaml = parsed.yaml;
    let doc = parsed.doc;
    const { values, sources } = resolveRunSettings(yaml, this.d.runDefaults());
    let credential = values.credential;
    let projects = yaml.projects;
    if (agent.kind === "ephemeral") {
      if (!spawner) throw noSpawner(agent.handle);
      let s: Effective;
      try {
        s = await this.effective(spawner);
      } catch (err) {
        if (err instanceof AgentStartError) throw spawnerUnreadable(spawner, agent);
        throw err;
      }
      credential = s.config.credential;
      projects = s.config.projects;
      sources.credential = s.sources.credential;
    }
    if (!credential) throw noCredential();
    const { runtime: _runtime, ...filled } = values;
    const { projects: _own, ...rest } = yaml;
    yaml = { ...rest, ...filled, credential, projects };
    doc = {
      ...doc,
      yaml: {
        ...doc.yaml,
        ...(values.model ? { model: values.model } : {}),
        ...(values.effort ? { effort: values.effort } : {}),
        image: values.image,
        warm_window_minutes: values.warmWindowMinutes,
        credential,
        projects,
      },
    };
    return {
      doc,
      config: yaml as AgentRunConfig,
      sources,
      persona: parsed.persona,
      library: await this.libraryOf(doc),
    };
  }

  /**
   * I2 §6.2: the skills of the running process (`started`), else those the next start would have. None when the config
   * can't be read (an invalid config, no credential): that start fails closed anyway.
   */
  async skillsOf(agent: AgentRecord, started: Effective | undefined): Promise<string[]> {
    if (started) return started.config.skills;
    try {
      return (await this.effective(agent)).config.skills;
    } catch (err) {
      if (err instanceof AgentStartError) return [];
      throw err;
    }
  }
}
