import { mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Mount } from "@open-factory/harness";
import type { ProfileConfig } from "@open-factory/shared";
import type { Effective } from "../agents/config-resolver.ts";
import { FieldError } from "../errors.ts";
import { FIELD_MSG } from "../field-messages.ts";
import { canon } from "../library/forbidden.ts";
import type { LibraryIndex } from "../library/library-index.ts";
import type { DenyRules } from "../spawning/inherit.ts";
import { checkAgentFrontmatter, checkProjectSettings, scrubAgentFolders } from "./agent-folders.ts";
import {
  buildClaudeMd,
  type ManagerRef,
  type Mentioned,
  type OrgEntry,
  type OrgHuman,
} from "./claude-md.ts";
import { profileTargets, writeTargets } from "./files.ts";
import {
  linkProjects,
  linkSkills,
  refuseOwnClash,
  resolveBundledSkills,
  resolveSkills,
  scanBundledSkills,
} from "./links.ts";
import type { KeyedMutex } from "./lock.ts";
import { buildMcpJson } from "./mcp.ts";
import { buildMounts, checkMounts, dockerSocketPaths, type MountCheckContext } from "./mounts.ts";
import { agentConfigDir, agentStateDir, agentWorkdir, claudeConfigDir, kitsDir } from "./paths.ts";
import { SafeFs } from "./safe-fs.ts";
import { buildSettings } from "./settings.ts";

export interface PrepareInput {
  /** The directory key: the workdir, the state dir and the lock are named by it, so a rename keeps them. */
  ref: string;
  /** The agent's handle at this start (the system prompt and the git identity name it). */
  handle: string;
  /** The agent as CLAUDE.md names it: a mention with its current handle. */
  self: Mentioned;
  displayName: string;
  description: string;
  /** What this start runs with: the agent's files over the factory defaults, and its persona (spec §7). */
  effective: Effective;
  manager: ManagerRef;
  grants: { name: string; hostPath: string }[];
  peers: OrgEntry[];
  reports: OrgEntry[];
  humans: OrgHuman[];
  /** The agent listener's MCP endpoint as this agent reaches it (local loopback, or the Docker agentUrl). */
  mcpUrl: string;
  kind: "persistent" | "ephemeral";
  /** A spawned agent's spawner; null for a persistent agent. */
  spawner: Mentioned | null;
  /** Set for an agent that holds the spawn tools (S7 §11.3). */
  spawning: boolean;
  /** Set for a persistent agent (S9 §10.5); absent means none. */
  scheduling?: { zone: string; maxSchedules: number; minGapMinutes: number } | null;
  /** A spawned agent's deny rules inherited from its spawner at this start (S7 §6.3). */
  inheritedDeny?: DenyRules;
  /** The secrets this start actually passes (a spawned agent's are intersected with its spawner's). */
  secretNames: string[];
  /** The agent holds manage_org (I7 §10). */
  manageOrg: boolean;
  /** The agent that last wrote this agent's own description, or null (I7 §10). */
  descriptionWrittenBy: Mentioned | null;
  /** The member-update debounce in seconds at this start (I9 §4.8). */
  memberUpdateSeconds: number;
}

/** What `seedWorkspace` checks: the prepare input minus what only a start knows, plus the profile's config. */
export type SeedCheck = Omit<
  PrepareInput,
  | "ref"
  | "effective"
  | "self"
  | "mcpUrl"
  | "peers"
  | "reports"
  | "humans"
  | "kind"
  | "spawner"
  | "spawning"
  | "scheduling"
  | "inheritedDeny"
  | "secretNames"
  | "manageOrg"
  | "descriptionWrittenBy"
  | "memberUpdateSeconds"
> & { config: Pick<ProfileConfig, "skills"> };

/** The profile an agent is created from: its folder (`files/` goes into the workspace). */
export interface ProfileSource {
  dir: string;
}

export class Workspace {
  /** Callers lock on the agent's ref (unique, immutable), so the lock can be taken before the agent row exists. */
  readonly lock: KeyedMutex;
  private readonly serverEnv: NodeJS.ProcessEnv;
  private readonly log: { warn: (o: object, msg: string) => void };

  constructor(
    private readonly d: {
      factoryHome: string;
      /** Every listed skill resolves through the Library at a start (spec §6.4). */
      library: Pick<LibraryIndex, "resolveSkill" | "linkPrefixes">;
      /** The CLI bundle mounted read-only into Docker agents (spec §11.6). */
      cliBundle: string;
      serverEnv?: NodeJS.ProcessEnv;
      lock: KeyedMutex;
      log?: { warn: (o: object, msg: string) => void };
    },
  ) {
    this.lock = d.lock;
    this.serverEnv = d.serverEnv ?? process.env;
    this.log = d.log ?? { warn: () => {} };
  }

  /** Where a skill link may point for the drop-unlisted pass: the Library's prefixes, `<config>/skills`, `kits/`. */
  private async skillPrefixes(agentConfig: string): Promise<string[]> {
    return [
      ...(await this.d.library.linkPrefixes()),
      path.join(await canon(agentConfig), "skills"),
      await canon(kitsDir(this.d.factoryHome)),
    ];
  }

  workdir(ref: string): string {
    return agentWorkdir(this.d.factoryHome, ref);
  }

  /**
   * Claims `agents/<ref>/workspace` (non-recursive mkdir; EEXIST → FieldError("handle", …, "folder_exists")), copies
   * the profile's `files/` into it (none without a profile), creates an empty `AGENTS.md` (the agent's own notes: its persona is
   * `config/AGENTS.md`, spec §8.4) and checks the skill and project links a start will make. Runs after the config
   * store wrote `config/`, so the bundled skills are checked where a start takes them from.
   */
  async seedWorkspace(ref: string, profile: ProfileSource | null, check: SeedCheck): Promise<void> {
    const workdir = this.workdir(ref);
    await mkdir(path.dirname(workdir), { recursive: true });
    try {
      await mkdir(workdir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "EEXIST") {
        throw new FieldError("handle", FIELD_MSG.handleFolderExists, "folder_exists");
      }
      throw err;
    }
    const configDir = claudeConfigDir(workdir);
    const safe = new SafeFs(workdir);
    // The profile's AGENTS.md is the persona, copied into config/; `files/` can't hold an AGENTS.md (profile
    // validation refuses it), so the notes file is always a new, empty one.
    if (profile) {
      const persona = path.join(profile.dir, "AGENTS.md");
      await writeTargets(
        workdir,
        (await profileTargets(profile.dir)).filter((t) => t.from !== persona),
      );
    }
    await safe.writeFile("AGENTS.md", "");
    await safe.mkdirp(path.relative(workdir, configDir));
    // The agent's own skills; its kits' are resolved and linked at each start (spec §7.2).
    const skills = await resolveSkills(this.d.library, check.config.skills);
    const agentConfig = agentConfigDir(this.d.factoryHome, ref);
    const bundled = await scanBundledSkills(agentConfig);
    refuseOwnClash(check.config.skills, bundled);
    await linkSkills(
      workdir,
      [
        ...skills.map((s) => ({ ...s, kind: "library" as const })),
        ...bundled.map((s) => ({ name: s.name, kind: "bundled" as const, dir: s.realDir })),
      ],
      { checkOnly: true, prefixes: await this.skillPrefixes(agentConfig) },
    );
    await linkProjects(workdir, check.grants, { checkOnly: true });
  }

  /** Removes a workspace this process created (only call after a successful seedWorkspace claim).
   *  Never follows a link the folder holds (or a link in its place). */
  async discard(ref: string): Promise<void> {
    await new SafeFs(this.workdir(ref)).removeAll();
  }

  /**
   * S7 §10.3 step 3: a terminated agent's workspace after the grace. The one Workspace method that takes the lock
   * itself: under `lock.run(ref)` it re-reads the pin (`stillUnpinned`; the pin route takes the same lock, so a pin
   * that returned success always keeps the workspace), then removes the workdir (`.claude-config` and its session
   * JSONL included) and the factory's state for it, each through `SafeFs.removeAll` (a link is removed as a link,
   * never followed), then records the deletion (`markDeleted`) before the lock is released. False when pinned.
   */
  async deleteWorkspace(
    ref: string,
    stillUnpinned: () => Promise<boolean>,
    markDeleted: () => Promise<void>,
  ): Promise<boolean> {
    return this.lock.run(ref, async () => {
      if (!(await stillUnpinned())) return false;
      await new SafeFs(this.workdir(ref)).removeAll();
      await new SafeFs(agentStateDir(this.d.factoryHome, ref)).removeAll();
      await markDeleted();
      return true;
    });
  }

  /**
   * Lock contract: no Workspace method takes a lock itself except `deleteWorkspace`. Callers must hold
   * `lock.run(ref, …)` around seedWorkspace and prepare (createPrepareStart does so for prepare).
   */
  async prepare(i: PrepareInput): Promise<{
    workdir: string;
    configDir: string;
    mounts: Mount[];
    /** Docker only: the context `mounts` passed `checkMounts` with, for the pre-start re-check. */
    mountCheck?: MountCheckContext;
  }> {
    const workdir = this.workdir(i.ref);
    const configDir = claudeConfigDir(workdir);
    const configRel = path.relative(workdir, configDir);
    const safe = new SafeFs(workdir);
    const { config, doc } = i.effective;
    // Spec 7.3 step 3, in this order: link the skills, then check and scrub the agent's own folders.
    // The skills are the effective map's winners (spec §7.2: default kit, kits as listed, own; the last layer wins
    // per name), so a bundled skill that lost to a later layer's Library skill is neither linked nor mounted.
    const agentConfig = agentConfigDir(this.d.factoryHome, i.ref);
    // The agent's own config/ layout is checked first (a link in it names its own error), as is a clash inside it.
    refuseOwnClash(config.skills, await scanBundledSkills(agentConfig));
    const winners = i.effective.capabilities.skills;
    const skills = await resolveSkills(
      this.d.library,
      winners.filter((e) => e.value.kind === "library").map((e) => e.key),
    );
    // Review Focus 4: every bundled winner is re-checked now (lstat + realpath), not trusted from the scan.
    const bundled = await resolveBundledSkills(
      this.d.factoryHome,
      i.ref,
      winners.flatMap((e) =>
        e.value.kind === "bundled" && e.value.dir !== undefined
          ? [{ name: e.key, dir: e.value.dir, source: e.source }]
          : [],
      ),
    );
    await linkSkills(
      workdir,
      [
        ...skills.map((s) => ({ ...s, kind: "library" as const })),
        ...bundled.map((s) => ({ name: s.name, kind: "bundled" as const, dir: s.realDir })),
      ],
      { prefixes: await this.skillPrefixes(agentConfig) },
    );
    await scrubAgentFolders(workdir);
    await checkProjectSettings(workdir);
    await checkAgentFrontmatter(workdir, new Set([...skills, ...bundled].map((s) => s.name)));
    await linkProjects(workdir, i.grants);
    const grantedPaths = i.grants.map((g) => g.hostPath);
    const settings = buildSettings({
      tpl: doc.settings,
      handle: i.handle,
      workdir,
      permissionMode: config.permissionMode,
      grantedPaths,
      mcpUrl: i.mcpUrl,
      ...(i.inheritedDeny ? { inherited: i.inheritedDeny } : {}),
    });
    await safe.writeFile(path.join(configRel, "settings.json"), JSON.stringify(settings, null, 2));
    await safe.writeFile(
      ".mcp.json",
      // The effective MCP servers (spec §7.2): the default kit's, the kits', the agent's own; the last wins per name.
      JSON.stringify(
        buildMcpJson(
          {
            mcpServers: Object.fromEntries(
              i.effective.capabilities.mcpServers.map((e) => [e.key, e.value]),
            ),
          },
          { url: i.mcpUrl },
        ),
        null,
        2,
      ),
    );
    await safe.writeFile(
      path.join(configRel, "CLAUDE.md"),
      buildClaudeMd({
        self: i.self,
        displayName: i.displayName,
        description: i.description,
        persona: i.effective.persona,
        manager: i.manager,
        workdir,
        projects: i.grants,
        secretNames: i.secretNames,
        peers: i.peers,
        reports: i.reports,
        humans: i.humans,
        kind: i.kind,
        spawner: i.spawner,
        spawning: i.spawning,
        scheduling: i.scheduling ?? null,
        manageOrg: i.manageOrg,
        descriptionWrittenBy: i.descriptionWrittenBy,
        memberUpdateSeconds: i.memberUpdateSeconds,
      }),
    );
    // Spec §11.4, §10.3: mounts come only from factory-owned inputs (the agent's config/, its carried kits' skill
    // folders and the Library), and only workspace/ is writable: config/ and kits/ themselves are never mounted.
    const mountInputs = {
      workdir,
      grantedPaths,
      skillPaths: skills.map((s) => s.dir),
      bundledSkillPaths: bundled.map((s) => s.realDir),
      cliBundle: this.d.cliBundle,
    };
    const mounts = buildMounts(mountInputs);
    // Local agents ignore mounts. A Docker start fails closed on any refused mount and gets the
    // checked (realpath) mounts plus the context, so the launcher re-checks right before each
    // container create/start (checkMounts' doc comment).
    if (config.runtime === "docker") {
      const home = os.homedir();
      const mountCheck: MountCheckContext = {
        ...mountInputs,
        configDir: agentConfig,
        kits: ["default", ...config.kits],
        factoryHome: this.d.factoryHome,
        home,
        dockerSockets: dockerSocketPaths(this.serverEnv, home),
      };
      return {
        workdir,
        configDir,
        mounts: await checkMounts(mounts, mountCheck),
        mountCheck,
      };
    }
    return { workdir, configDir, mounts };
  }
}
