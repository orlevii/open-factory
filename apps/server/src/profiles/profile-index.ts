import { createHash, randomBytes } from "node:crypto";
import { constants, type Dirent } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { type Db, schema } from "@brownie/db";
import {
  type Actor,
  actsAsHuman,
  BROWSER_PROXY_MSG,
  CHIEF_LOCKS,
  CONFIG_FILES,
  CONFIG_MSG,
  type ConfigDoc,
  type ConfigHashes,
  canonicalJson,
  configFilesFor,
  HARNESS_CONFIG_FILES,
  HARNESS_FIXED,
  HARNESSES,
  type HarnessId,
  harnessIdSchema,
  isReservedProfileName,
  type KitYaml,
  type Layer,
  LOCAL_RUNTIME_REFUSAL,
  MSG,
  NAME_PATTERN,
  PROFILE_FILES,
  type ProfileConfigResponse,
  type ProfileDetail,
  type ProfileFile,
  type ProfileIndexed,
  type ProfileIssue,
  profileDescriptionSchema,
  profileYamlShape,
  resolveCapabilities,
  touchesLocalRuntime,
} from "@brownie/shared";
import { and, eq, inArray, isNull, notInArray } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import { stringify } from "yaml";
import type { AgentConfigStore } from "../agents/config-store.ts";
import {
  harnessChangeIssue,
  localRefusalFor,
  localRiskIssue,
  validateConfigWrite,
} from "../agents/config-validate.ts";
import { chiefLocked, OrgRefusedError } from "../agents/errors.ts";
import { type PolicyInputs, resolveProfileRuntime } from "../agents/policy-inputs.ts";
import { proxyPasswordProblem } from "../browser/proxy-conf.ts";
import type { OrgActionsPort } from "../chief-of-staff/org-actions.ts";
import type { Config } from "../config.ts";
import { ApiError, FieldError } from "../errors.ts";
import { FIELD_MSG } from "../field-messages.ts";
import { effortLookupFor } from "../harnesses/efforts.ts";
import type { HarnessRegistry } from "../harnesses/types.ts";
import { carriesAny } from "../kits/carries.ts";
import type { KitIndex } from "../kits/kit-index.ts";
import type { LibraryIndex } from "../library/library-index.ts";
import { hiddenOwnerLabels, labelsOf } from "../principals/hidden-agents.ts";
import { SYSTEM, type Viewer, viewerOfActor, visibleAgents } from "../principals/viewer.ts";
import { NO_AGENT_AT_REF } from "../routes/ref-params.ts";
import { agentConfigDir } from "../workspace/paths.ts";
import { avatarStat } from "./avatar.ts";
import { KeyLock } from "./key-lock.ts";
import { parseJson, parseYaml } from "./parse.ts";
import { type ValidationContext, validateProfile } from "./validate.ts";
import { agentYamlToProfile, applyConfigToYaml, copyIdentityToYaml } from "./yaml-write.ts";

export type ProfileRow = typeof schema.profiles.$inferSelect;

export const fileHash = (buf: Buffer) => createHash("sha256").update(buf).digest("hex");

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const notFound = (name: string) =>
  new ApiError(404, "profile_not_found", `Profile ${name} not found.`);

const invalidConfig = (issues: ProfileIssue[]) =>
  new ApiError(400, "invalid_config", "The configuration has errors.", { issues });

const strs = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/** A validation as a ConfigDoc (the three file-shaped parts). */
const docOf = (v: {
  yaml: Record<string, unknown>;
  settings: Record<string, unknown>;
  mcp: { mcpServers: Record<string, unknown> };
}): ConfigDoc => ({ yaml: v.yaml, settings: v.settings, mcp: v.mcp });

/**
 * An issue's identity across the two validators: validateProfile roots paths at `profile.`, `settings.` or `mcp.`,
 * validateConfigWrite at the file's own keys. Severity is left out, so a rule one of them warns on and the other
 * refuses is the same issue.
 */
const issueKey = (i: ProfileIssue) =>
  `${i.file}\0${i.message}\0${(i.path ?? "").replace(/^(profile|settings|mcp)\./, "")}`;

/** create and copy: the name must be free of the web's static routes, and the description one valid line. */
function checkNew(b: { name: string; description: string }) {
  if (isReservedProfileName(b.name)) throw new FieldError("name", MSG.nameReserved);
  const d = profileDescriptionSchema.safeParse(b.description);
  if (!d.success)
    throw new FieldError("description", d.error.issues[0]?.message ?? "Invalid value");
  return d.data;
}

const exists = () => new FieldError("name", FIELD_MSG.profileExists, "folder_exists");

async function isDir(p: string) {
  try {
    return (await stat(p)).isDirectory();
  } catch {
    return false;
  }
}

/** Reads a file through a handle opened with `O_NOFOLLOW`: a link swapped in after the check fails (ELOOP). */
export async function readNoFollow(p: string): Promise<Buffer> {
  const h = await open(p, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    return await h.readFile();
  } finally {
    await h.close();
  }
}

async function readOrNull(p: string): Promise<Buffer | null> {
  try {
    return await readFile(p);
  } catch {
    return null;
  }
}

export class ProfileIndex {
  readonly dir: string;
  private readonly db: Db;
  private readonly serverConfig: Config;
  private readonly library: Pick<LibraryIndex, "resolveSkill">;
  private readonly policy: Pick<PolicyInputs, "runtimeOf">;
  private readonly configs: Pick<AgentConfigStore, "maySpawns" | "read">;
  private readonly kits: Pick<
    KitIndex,
    "validNames" | "indexedValidNames" | "locallyCarried" | "indexed" | "bundledSkillsOf"
  >;
  private readonly log: Pick<FastifyBaseLogger, "error"> | undefined;
  /**
   * One parse-upsert (and one row delete) at a time per profile, so the row always matches the last parse. Every
   * profile write (`writeFile`, `writeConfig`, `create`, `copyFrom`, `fromAgent`, `remove`) holds it too. NOT
   * re-entrant: inside it call `indexLocked` and delete the row with the db, never `scanOne`, `index` or `scan`, and
   * never take a second profile's lock.
   */
  private readonly locks = new KeyLock();
  private readonly harnesses: Pick<HarnessRegistry, "get"> | undefined;
  private readonly secretValue: ((key: string) => Promise<string | undefined>) | undefined;
  private readonly actions: OrgActionsPort | undefined;

  constructor(d: {
    db: Db;
    config: Config;
    /** Skills are validated through the Library (spec §6.6). */
    library: Pick<LibraryIndex, "resolveSkill">;
    /** What the agent policy reads (spec §7.3a): a profile's runtime, resolved as a spawn would. */
    policy: Pick<PolicyInputs, "runtimeOf">;
    /** The agents' config files: who may spawn a profile (delete, `spawnableBy`) and Save as profile's source. */
    configs: Pick<AgentConfigStore, "maySpawns" | "read">;
    /** The kits a `kits:` entry may name, and the local-runtime rule for an agent adding one (Or §18a item 3). */
    kits: Pick<
      KitIndex,
      "validNames" | "indexedValidNames" | "locallyCarried" | "indexed" | "bundledSkillsOf"
    >;
    log?: Pick<FastifyBaseLogger, "error">;
    /** Judges an effort against the model (spec §13.6); without it no effort is checked. */
    harnesses?: Pick<HarnessRegistry, "get">;
    /** A secret's value by key, for the proxy password's value rule (browser spec §8.7); without it none is checked. */
    secretValue?: (key: string) => Promise<string | undefined>;
    /** Records a profile write once it is on disk (spec §6.2). */
    actions?: OrgActionsPort;
  }) {
    this.actions = d.actions;
    this.harnesses = d.harnesses;
    this.secretValue = d.secretValue;
    this.db = d.db;
    this.configs = d.configs;
    this.kits = d.kits;
    this.policy = d.policy;
    this.library = d.library;
    this.serverConfig = d.config;
    this.log = d.log;
    this.dir = path.join(d.config.brownieHome, "profiles");
  }

  /** An issue on `browser.proxy.password` when the secret it names has a value tinyproxy can't take; else null. */
  private async proxyPasswordIssue(browser: unknown): Promise<ProfileIssue | null> {
    const proxy = isRecord(browser) ? browser.proxy : undefined;
    const key = isRecord(proxy) ? proxy.password : undefined;
    if (typeof key !== "string" || !this.secretValue) return null;
    const value = await this.secretValue(key).catch(() => undefined);
    if (value === undefined || !proxyPasswordProblem(value)) return null;
    return {
      severity: "error",
      file: "profile.yaml",
      path: "profile.browser.proxy.password",
      message: BROWSER_PROXY_MSG.passwordValue,
    };
  }

  /** Spec §6.2: a profile write, once it is on disk (`OrgActions.emit` never throws). */
  private async emit(
    actor: Actor,
    verb: "profile_created" | "profile_updated" | "profile_deleted",
    name: string,
  ): Promise<void> {
    await this.actions?.emit(actor, { verb, subjectKind: "profile", subject: name });
  }

  private folder(name: string) {
    if (!NAME_PATTERN.test(name)) throw notFound(name);
    return path.join(this.dir, name);
  }

  /** Every profile on disk: a folder with a profile.yaml. */
  async names(): Promise<string[]> {
    let entries: Dirent[];
    try {
      entries = await readdir(this.dir, { withFileTypes: true });
    } catch {
      return [];
    }
    const out: string[] = [];
    for (const e of entries) {
      if (e.name.startsWith(".") || !NAME_PATTERN.test(e.name)) continue;
      if (!(e.isDirectory() || e.isSymbolicLink())) continue;
      const p = path.join(this.dir, e.name);
      if (!(await isDir(p))) continue;
      if (!(await readOrNull(path.join(p, "profile.yaml")))) continue;
      out.push(e.name);
    }
    return out.sort();
  }

  /**
   * What a profile's references must name. `"write"` re-indexes the kits, so a write (and a full scan) checks them as
   * they are on disk now (spec §10.2 step 3); `"read"`, for one profile's reads, takes them from the kits rows. Built
   * once per operation.
   */
  async context(use: "read" | "write"): Promise<ValidationContext> {
    const secrets = await this.db.select({ key: schema.secrets.key }).from(schema.secrets);
    const credentials = await this.db
      .select({ name: schema.credentials.name, harness: schema.credentials.harness })
      .from(schema.credentials);
    return {
      secrets: new Set(secrets.map((s) => s.key)),
      credentials: new Map(credentials.map((c) => [c.name, c.harness])),
      kits: use === "write" ? await this.kits.validNames() : await this.kits.indexedValidNames(),
      library: this.library,
      localRuntimeAllowed: this.serverConfig.allowLocalRuntime,
    };
  }

  /**
   * What `spawn_agent` tells a spawner about each profile it may spawn, in `names` order (every MCP tools/list reads
   * it): the indexed profile rows, and its kits read lock-free (`KitIndex.indexed` rows and `bundledSkillsOf`, never a
   * kit's lock or a re-index). A profile that is missing or invalid is left out: it can't be spawned. A repeated name
   * (a hand-edited `may_spawn`) is listed once, at its first place. `skills` is the sorted union of the Library skills
   * it and its kits list and the ones they bundle.
   */
  async spawnable(
    maySpawn: string[],
  ): Promise<
    { name: string; description: string; harness: HarnessId; skills: string[]; kits: string[] }[]
  > {
    const names = [...new Set(maySpawn)];
    if (!names.length) return [];
    const rows = await this.db
      .select({
        name: schema.profiles.name,
        config: schema.profiles.config,
        valid: schema.profiles.valid,
      })
      .from(schema.profiles)
      .where(inArray(schema.profiles.name, names));
    const configs = new Map<string, ProfileIndexed>();
    for (const r of rows) if (r.valid && r.config) configs.set(r.name, r.config);
    const out: {
      name: string;
      description: string;
      harness: HarnessId;
      skills: string[];
      kits: string[];
    }[] = [];
    const kitRows = [...configs.values()].some((c) => c.kits.length)
      ? new Map(
          (await this.kits.indexed()).flatMap((k) =>
            k.valid ? [[k.name, k.config] as const] : [],
          ),
        )
      : new Map<string, KitYaml>();
    for (const name of names) {
      const c = configs.get(name);
      if (!c) continue;
      // Kits in order, then the profile's own layer; `default` is left out (every agent has it). A kit that is
      // missing or invalid in the index, or whose folder can't be read, adds no skills: the profile stays listed
      // (spec §6), and one kit never fails the spawner's tool list.
      const layers: Layer[] = [];
      for (const k of c.kits) {
        const kit = kitRows.get(k);
        if (!kit) continue;
        let bundled: string[];
        try {
          bundled = await this.kits.bundledSkillsOf(k);
        } catch (err) {
          this.log?.error({ err, kit: k }, "reading a kit's bundled skills failed");
          continue;
        }
        layers.push({
          source: { kind: "kit", name: k },
          env: {},
          secrets: {},
          mcpServers: {},
          skills: [
            ...(kit.skills ?? []).map((s) => ({ name: s, kind: "library" as const })),
            ...bundled.map((s) => ({ name: s, kind: "bundled" as const })),
          ],
          projects: [],
        });
      }
      layers.push({
        source: { kind: "own" },
        env: {},
        secrets: {},
        mcpServers: {},
        skills: [
          ...c.bundledSkills.map((s) => ({ name: s, kind: "bundled" as const })),
          ...c.skills.map((s) => ({ name: s, kind: "library" as const })),
        ],
        projects: [],
      });
      out.push({
        name,
        description: c.description,
        harness: c.harness,
        skills: resolveCapabilities(layers)
          .skills.map((e) => e.key)
          .sort(),
        kits: [...c.kits],
      });
    }
    return out;
  }

  /** The real folder names under a valid profile's `skills/` (empty for an invalid or unknown profile). */
  async bundledSkillsOf(name: string): Promise<string[]> {
    const [row] = await this.db
      .select({ config: schema.profiles.config, valid: schema.profiles.valid })
      .from(schema.profiles)
      .where(eq(schema.profiles.name, name));
    return row?.valid && row.config ? row.config.bundledSkills : [];
  }

  /**
   * Every indexed profile's config, valid or not, by name, in one read (one whose profile.yaml doesn't parse has none).
   * The Library counts the skills each lists even while one of them is missing.
   */
  async indexedConfigs(): Promise<Map<string, ProfileIndexed>> {
    const rows = await this.db
      .select({ name: schema.profiles.name, config: schema.profiles.config })
      .from(schema.profiles);
    return new Map(rows.flatMap((r) => (r.config ? [[r.name, r.config] as const] : [])));
  }

  /**
   * Secret key -> the sorted names of the profiles whose indexed `secrets` map or `browser.proxy.password` names it
   * (invalid ones with a parsed config too), or that carry a kit `viaKits` says maps it (key -> kit names; `default` reaches every profile). A
   * spawn from such a profile is granted the key through the kit. Each profile once per key.
   */
  async secretUsers(viaKits: Map<string, string[]> = new Map()): Promise<Map<string, string[]>> {
    const rows = await this.db
      .select({ name: schema.profiles.name, config: schema.profiles.config })
      .from(schema.profiles);
    const carriers = [...viaKits].map(([key, kits]) => [key, carriesAny(kits)] as const);
    const out = new Map<string, string[]>();
    for (const r of rows) {
      if (!r.config) continue;
      const keys = new Set(Object.values(r.config.secrets ?? {}));
      // The browser's proxy password names a secret too (browser spec §10, proxy review B4).
      const proxyPassword = r.config.browser?.proxy?.password;
      if (proxyPassword !== undefined) keys.add(proxyPassword);
      for (const [key, carries] of carriers) if (carries(r.config.kits)) keys.add(key);
      for (const key of keys) out.set(key, [...(out.get(key) ?? []), r.name]);
    }
    for (const names of out.values()) names.sort();
    return out;
  }

  /** The sorted names of the profiles whose `secrets` map or proxy password names `key`, or that carry one of `viaKits`. */
  async usingSecret(key: string, viaKits: string[] = []): Promise<string[]> {
    return (await this.secretUsers(new Map([[key, viaKits]]))).get(key) ?? [];
  }

  private index(name: string, ctx: ValidationContext) {
    return this.locks.run(name, () => this.indexLocked(name, ctx));
  }

  /**
   * Parses the folder and upserts its row. The files are the truth: the row is the latest parse, valid or not. A
   * profile change reaches no agent, since an agent's config is a copy made at creation (spec §8.1).
   */
  private async indexLocked(
    name: string,
    ctx: ValidationContext,
  ): Promise<{ row: ProfileRow; doc: ConfigDoc }> {
    const dir = path.join(this.dir, name);
    // The index is a scan: a missing secret key warns, so the profile stays valid and spawnable (spec §6).
    const v = await validateProfile(dir, name, { ...ctx, mode: "scan" });
    const valid = !!v.config && !v.issues.some((i) => i.severity === "error");
    const values = {
      name,
      path: dir,
      config: v.config ? { ...v.config, bundledSkills: v.bundledSkills } : null,
      issues: v.issues,
      valid,
      scannedAt: new Date(),
    };
    const [row] = await this.db
      .insert(schema.profiles)
      .values(values)
      .onConflictDoUpdate({ target: schema.profiles.name, set: values })
      .returning();
    if (!row) throw new Error("profile upsert returned no row");
    return { row, doc: docOf(v) };
  }

  async scan(): Promise<ProfileRow[]> {
    const names = await this.names();
    // A full scan (the list, boot) indexes the kits afresh once, so a kit made by hand counts at once.
    const ctx = await this.context("write");
    const rows: ProfileRow[] = [];
    for (const n of names) {
      try {
        rows.push((await this.index(n, ctx)).row);
      } catch {
        // An unreadable folder is skipped; its previous row stays until the folder is gone.
      }
    }
    await this.db
      .delete(schema.profiles)
      .where(names.length ? notInArray(schema.profiles.name, names) : undefined);
    return rows;
  }

  /** One profile re-indexed under its lock; `use` as `context`: a write (create, spawn, copy) judges its kits fresh. */
  private async scanOneFull(name: string, use: "read" | "write" = "read") {
    const dir = this.folder(name);
    // The existence check is under the lock, so a scan started during `create` waits for the finished profile.
    return this.locks.run(name, async () => {
      if (!(await isDir(dir)) || !(await readOrNull(path.join(dir, "profile.yaml")))) {
        await this.deleteRowLocked(name);
        return undefined;
      }
      return this.indexLocked(name, await this.context(use));
    });
  }

  /** The harness a valid profile names (undefined when it is missing or invalid). */
  async harnessOf(name: string): Promise<HarnessId | undefined> {
    return (await this.scanOne(name))?.config?.harness;
  }

  async scanOne(name: string): Promise<ProfileRow | undefined> {
    return (await this.scanOneFull(name))?.row;
  }

  /**
   * Every non-terminated agent (archived included and marked) with the profiles its agent.yaml's `may_spawn` names,
   * sorted by handle. Read from agent.yaml alone and leniently (spec §14, `maySpawns`): an agent whose agent.yaml isn't
   * YAML names none. Those `viewer` may see (vis §4.4); the delete refusal reads every agent.
   */
  private async spawners(
    viewer: Viewer,
  ): Promise<{ id: string; ref: string; handle: string; archived: boolean; maySpawn: string[] }[]> {
    const rows = await this.db
      .select({
        id: schema.agents.id,
        ref: schema.principals.ref,
        handle: schema.principals.handle,
        archivedAt: schema.agents.archivedAt,
      })
      .from(schema.agents)
      .innerJoin(schema.principals, eq(schema.principals.id, schema.agents.id))
      .where(and(visibleAgents(viewer), isNull(schema.agents.terminatedAt)));
    const lists = new Map((await this.configs.maySpawns()).map((c) => [c.ref, c.maySpawn]));
    return rows
      .map((r) => ({
        id: r.id,
        ref: r.ref,
        handle: r.handle,
        archived: r.archivedAt !== null,
        maySpawn: lists.get(r.ref) ?? [],
      }))
      .sort((a, b) => a.handle.localeCompare(b.handle));
  }

  /** The agents whose `may_spawn` names `name` (archived ones too), sorted by handle. */
  async spawnableBy(
    name: string,
    viewer: Viewer,
  ): Promise<{ ref: string; handle: string; archived: boolean }[]> {
    return (await this.spawnersOf(name, viewer)).map(({ ref, handle, archived }) => ({
      ref,
      handle,
      archived,
    }));
  }

  private async spawnersOf(name: string, viewer: Viewer) {
    return (await this.spawners(viewer)).filter((a) => a.maySpawn.includes(name));
  }

  /** For the list: how many agents (archived included) name each profile in `may_spawn`; one none name is absent. */
  async spawnableByCounts(viewer: Viewer): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    for (const a of await this.spawners(viewer))
      for (const n of new Set(a.maySpawn)) counts.set(n, (counts.get(n) ?? 0) + 1);
    return counts;
  }

  /** The editor's view, with the agents whose `may_spawn` names it. */
  async detail(name: string, viewer: Viewer): Promise<ProfileDetail> {
    const row = await this.scanOne(name);
    if (!row) throw notFound(name);
    const files = await Promise.all(
      PROFILE_FILES.map(async (file) => {
        const buf = await readOrNull(path.join(row.path, file));
        return {
          file,
          content: buf ? buf.toString("utf8") : null,
          hash: buf ? fileHash(buf) : null,
        };
      }),
    );
    return {
      name,
      path: row.path,
      ...(row.config ? { config: configOnly(row.config) } : {}),
      files,
      issues: row.issues,
      spawnableBy: await this.spawnableBy(name, viewer),
      avatar: await avatarStat(row.path, this.dir),
    };
  }

  /**
   * What an agent's `get_profile` shows (I7 §7.1): the four files read with `lstat` first (a link is reported, never
   * followed), the issues and the indexed config (null while profile.yaml doesn't parse). Never the folder's host path.
   */
  async orgView(name: string): Promise<{
    config: ProfileIndexed | null;
    files: Record<ProfileFile, { content: string; hash: string } | { error: string } | null>;
    issues: ProfileIssue[];
  }> {
    const row = await this.scanOne(name);
    if (!row) throw notFound(name);
    const files = Object.fromEntries(
      await Promise.all(
        PROFILE_FILES.map(async (file) => {
          const target = path.join(row.path, file);
          const st = await lstat(target).catch(() => null);
          if (!st) return [file, null] as const;
          if (!st.isFile()) return [file, { error: `${file} is a link; ask a human.` }] as const;
          const buf = await readOrNull(target);
          return [
            file,
            buf ? { content: buf.toString("utf8"), hash: fileHash(buf) } : null,
          ] as const;
        }),
      ),
    ) as Record<ProfileFile, { content: string; hash: string } | { error: string } | null>;
    return { config: row.config, files, issues: row.issues };
  }

  /**
   * Validate-first (spec §7.3a), for every caller, under the profile's lock. A hash miss is a 409. The whole profile
   * is validated as it would be written; an agent actor is also judged by `validateConfigWrite` (the agent policy over
   * the files as they are now and as written) and refused on the errors the write causes (absent from the current
   * issues). A human's write is saved with errors, as the editor shows them.
   * Then temp + rename and `indexLocked`.
   */
  async writeFile(
    name: string,
    file: ProfileFile,
    content: string,
    baseHash: string | null,
    actor: Actor,
    acknowledgedRisk?: string,
  ): Promise<{ hash: string; issues: ProfileIssue[] }> {
    const dir = this.folder(name);
    const done = await this.locks.run(name, async () => {
      const ctx = await this.context("write");
      if (!(await isDir(dir))) throw notFound(name);
      const target = path.join(dir, file);
      if (actor.kind === "agent") await this.refuseLinks(dir, name, target, file);
      const current = await readOrNull(target);
      const currentHash = current ? fileHash(current) : null;
      if (currentHash !== baseHash)
        throw new ApiError(
          409,
          "changed_on_disk",
          "Changed on disk since you opened it. Reload to see the changes.",
          { currentHash },
        );
      // The harness is fixed for every actor, a human's raw edit included (spec §16).
      const fixed =
        file === "profile.yaml" ? harnessChangeIssue("profile.yaml", current, content) : null;
      if (fixed) throw invalidConfig([fixed]);
      if (!actsAsHuman(actor)) await this.refuseAgentWrite(dir, name, ctx, file, content, actor);
      else if (file === "profile.yaml") {
        const was = parseYaml((current ?? "").toString("utf8")).value;
        const now = parseYaml(content).value;
        // A Chief of Staff acting for its owner changes a profile's runtime as a human can (CoS spec §3.3).
        if (isRecord(now))
          this.refuseUnacknowledgedLocal({
            harness: now.harness,
            beforeHarness: isRecord(was) ? was.harness : undefined,
            before: isRecord(was) ? was.runtime : undefined,
            after: now.runtime,
            acknowledgedRisk,
          });
      }
      const tmp = `${target}.${randomBytes(4).toString("hex")}.tmp`;
      await writeFile(tmp, content);
      await rename(tmp, target);
      const full = await this.indexLocked(name, ctx);
      return { hash: fileHash(Buffer.from(content)), issues: full.row.issues };
    });
    await this.emit(actor, "profile_updated", name);
    return done;
  }

  /**
   * Spec §13.1: a human's write that makes a profile run a harness's `localRisk` runtime locally (a create by copy, or a
   * switch to local) must carry the acknowledgement. The runtimes are the yaml's `runtime:` values (none is docker). A
   * stored runtime that doesn't resolve (hand-broken) reads as docker here, so writing local over it is a switch to
   * local, never local kept (fail-closed for the acknowledgement; the spawn view `runtimeOf` reads it as local).
   */
  private refuseUnacknowledgedLocal(i: {
    harness: unknown;
    beforeHarness?: unknown;
    before: unknown;
    after: unknown;
    acknowledgedRisk: string | undefined;
  }) {
    const harness = harnessIdSchema.safeParse(i.harness);
    const issue = localRiskIssue({
      file: "profile.yaml",
      harness: harness.success ? harness.data : undefined,
      beforeHarness: harnessIdSchema.safeParse(i.beforeHarness).data,
      beforeRuntime: resolveProfileRuntime(i.before) ?? "docker",
      afterRuntime: this.policy.runtimeOf(i.after),
      acknowledgedRisk: i.acknowledgedRisk,
    });
    if (issue) throw invalidConfig([issue]);
  }

  /** An agent never writes through a link (matching `orgView`'s `lstat` rule). */
  private async refuseLinks(dir: string, name: string, target: string, file: ProfileFile) {
    if ((await lstat(dir)).isSymbolicLink())
      throw new OrgRefusedError(`${name} is a link; ask a human.`);
    const st = await lstat(target).catch(() => null);
    if (st && !st.isFile()) throw new OrgRefusedError(`${file} is a link; ask a human.`);
  }

  /**
   * Throws when an agent's write touches a local runtime or causes an error (the validator's included). `before` is the
   * folder as it is now, read under the lock. Reads only.
   */
  private async refuseAgentWrite(
    dir: string,
    name: string,
    ctx: ValidationContext,
    file: ProfileFile,
    content: string,
    actor: Actor,
  ) {
    const yamlText = await readOrNull(path.join(dir, "profile.yaml"));
    if (!yamlText || parseYaml(yamlText.toString("utf8")).error)
      throw new OrgRefusedError("profile.yaml has errors; ask a human to fix it.");
    const was = await validateProfile(dir, name, { ...ctx, mode: "write" });
    const now = await validateProfile(dir, name, { ...ctx, mode: "write" }, { [file]: content });
    const had = new Set(
      [...was.issues, ...(await this.agentRules(docOf(was), docOf(was), ctx, actor, name))].map(
        issueKey,
      ),
    );
    const caused = dedupe([
      ...now.issues.filter((i) => i.severity === "error"),
      ...(await this.agentRules(docOf(was), docOf(now), ctx, actor, name)),
    ]).filter((i) => !had.has(issueKey(i)));
    if (caused.length) throw invalidConfig(caused);
  }

  /**
   * The agent rules over a change from `before` to `after` of a profile, through the one validator
   * (`validateConfigWrite`, target `"profile"`). A local runtime is refused outright (`OrgRefusedError`) when `before` is
   * local (rule 7); anything else is returned. Both runtimes are the ones a spawn would get (`runtimeOf`), so dropping
   * `runtime:` on a local agent is a change (an unset runtime is docker). Reads only.
   */
  private async agentRules(
    before: ConfigDoc,
    after: ConfigDoc,
    ctx: ValidationContext,
    actor: Actor,
    name: string,
  ) {
    const runtime = this.policy.runtimeOf(before.yaml.runtime);
    if (touchesLocalRuntime({ profileRuntime: runtime })) {
      const harness = harnessIdSchema.safeParse(before.yaml.harness);
      throw new OrgRefusedError(localRefusalFor(harness.success ? harness.data : undefined));
    }
    const afterRuntime = this.policy.runtimeOf(after.yaml.runtime);
    const had = new Set(strs(before.yaml.kits));
    const localKits = await this.kits.locallyCarried(
      strs(after.yaml.kits).filter((k) => !had.has(k)),
    );
    const efforts = await effortLookupFor(this.harnesses, after);
    // Warnings (a secret an MCP server cannot be given) never refuse a save.
    return validateConfigWrite({
      ...(efforts ? { efforts } : {}),
      target: "profile",
      name,
      persistent: false,
      before: { ...before, yaml: { ...before.yaml, runtime } },
      after: { ...after, yaml: { ...after.yaml, runtime: afterRuntime } },
      actor,
      refs: {
        projects: new Set(),
        credentials: ctx.credentials,
        profiles: new Set(),
        secrets: ctx.secrets,
        kits: ctx.kits,
      },
      local: false,
      localKits,
      localRuntimeAllowed: ctx.localRuntimeAllowed,
    }).filter((i) => i.severity === "error");
  }

  /**
   * I2 §12.1 `GET /api/profiles/:name/config`. `doc` is the parsed configuration while the profile has no errors;
   * `bundledSkills` is its `skills/` folder names.
   */
  async readConfig(name: string): Promise<Omit<ProfileConfigResponse, "host">> {
    const dir = this.folder(name);
    // Existence, hashes and parse under one lock hold: a save can't land between them, and a read started during
    // `create` waits for the finished profile instead of reporting a 404.
    const { hashes, full } = await this.locks.run(name, async () => {
      if (!(await isDir(dir)) || !(await readOrNull(path.join(dir, "profile.yaml")))) {
        await this.deleteRowLocked(name);
        throw notFound(name);
      }
      return {
        hashes: await this.configHashes(dir),
        full: await this.indexLocked(name, await this.context("read")),
      };
    });
    const { row, doc } = full;
    return {
      doc: row.valid ? doc : null,
      hashes,
      issues: row.issues,
      bundledSkills: row.config?.bundledSkills ?? [],
    };
  }

  /** A profile's harness, read from its own profile.yaml (the harness can't change); undefined when unreadable. */
  private async harnessInDir(dir: string) {
    const buf = await readOrNull(path.join(dir, "profile.yaml"));
    const y = buf ? parseYaml(buf.toString("utf8")).value : undefined;
    const h = harnessIdSchema.safeParse(isRecord(y) ? y.harness : undefined);
    return h.success ? h.data : undefined;
  }

  /**
   * The harness-owned file the form's `settings` part is read from and written to (spec §9.1): the harness's
   * registered permissions file (settings.json while the harness is unreadable, as the validator does).
   */
  private async settingsFileOf(dir: string): Promise<"settings.json" | "codex.toml"> {
    const h = await this.harnessInDir(dir);
    return h ? HARNESSES[h].permissionsFile : "settings.json";
  }

  /** The hashes of the files the editor sends back, by file name; a file the profile's harness doesn't own is null. */
  private async configHashes(dir: string): Promise<ConfigHashes> {
    const files = configFilesFor(await this.harnessInDir(dir));
    const out: ConfigHashes = {
      "profile.yaml": null,
      "settings.json": null,
      "codex.toml": null,
      "mcp.json": null,
    };
    await Promise.all(
      files.map(async (f) => {
        const buf = await readOrNull(path.join(dir, f));
        out[f] = buf ? fileHash(buf) : null;
      }),
    );
    return out;
  }

  /**
   * I2 §12.1 `PUT /api/profiles/:name/config`. Under the profile's lock: every base hash is checked (409
   * `changed_on_disk` with today's hashes), a doc key profile.yaml doesn't have (`name` included: names are
   * permanent) is a 400, the three new texts are built and the whole profile is validated as it would be written (an
   * error gives a 400 and nothing is written), then only the files whose content changed are
   * written (temp + rename), and the folder is rescanned inside the lock. Human only, by type: no agent policy runs
   * here, so no agent path exists (spec §7.3a).
   */
  async writeConfig(
    name: string,
    doc: ConfigDoc,
    baseHashes: ConfigHashes,
    _actor: Extract<Actor, { kind: "human" }>,
    acknowledgedRisk?: string,
  ): Promise<{ hashes: ConfigHashes; issues: ProfileIssue[]; changed: boolean }> {
    const dir = this.folder(name);
    if (!(await isDir(dir))) throw notFound(name);
    return this.locks.run(name, async () => {
      const own = await this.settingsFileOf(dir);
      const current = {
        "profile.yaml": await readOrNull(path.join(dir, "profile.yaml")),
        settings: await readOrNull(path.join(dir, own)),
        "mcp.json": await readOrNull(path.join(dir, "mcp.json")),
      };
      if (!current["profile.yaml"]) throw notFound(name);
      const hashes = await this.configHashes(dir);
      if (CONFIG_FILES.some((f) => hashes[f] !== baseHashes[f]))
        throw new ApiError(
          409,
          "changed_on_disk",
          "Changed on disk since you opened it. Reload to see the changes.",
          { currentHashes: hashes },
        );

      const unknown = Object.keys(doc.yaml).filter((k) => !Object.hasOwn(profileYamlShape, k));
      if (unknown.length)
        throw invalidConfig(
          unknown.map((k) => ({
            severity: "error",
            file: "profile.yaml",
            message: CONFIG_MSG.unknownField,
            path: `profile.${k}`,
          })),
        );
      const yamlText = current["profile.yaml"].toString("utf8");
      const parsed = parseYaml(yamlText);
      if (parsed.error)
        throw invalidConfig([
          {
            severity: "error",
            file: "profile.yaml",
            message: parsed.error.message,
            ...(parsed.error.line ? { line: parsed.error.line } : {}),
          },
        ]);
      // The form can't change the harness: the key isn't one it owns, so a different value would be dropped silently.
      const fixed = harnessChangeIssue(
        "profile.yaml",
        yamlText,
        stringify({ harness: doc.yaml.harness }),
      );
      if (fixed) throw invalidConfig([fixed]);
      this.refuseUnacknowledgedLocal({
        harness: doc.yaml.harness,
        beforeHarness: isRecord(parsed.value) ? parsed.value.harness : undefined,
        before: isRecord(parsed.value) ? parsed.value.runtime : undefined,
        after: doc.yaml.runtime,
        acknowledgedRisk,
      });
      const next: Partial<Record<ProfileFile, string>> = {};
      const yamlOut = applyConfigToYaml(yamlText, doc.yaml);
      if (yamlOut !== yamlText) next["profile.yaml"] = yamlOut;
      // codex.toml is TOML: the form's part is serialized from the doc (comments in it don't survive a form edit).
      const toml = (want: Record<string, unknown>) => {
        const buf = current.settings;
        let have: unknown = {};
        try {
          have = buf ? parseToml(buf.toString("utf8")) : {};
        } catch {
          have = undefined;
        }
        if (have !== undefined && canonicalJson(have) === canonicalJson(want)) return;
        next["codex.toml"] = stringifyToml(want);
      };
      const json = (file: "settings.json" | "mcp.json", want: unknown, empty: unknown) => {
        const buf = file === "mcp.json" ? current["mcp.json"] : current.settings;
        const have = buf ? parseJson(buf.toString("utf8")) : { value: empty };
        // Top-level keys the form doesn't know (mcp.json's) are the file's own: they stay.
        const merged =
          file === "mcp.json" && isRecord(have.value) && isRecord(want)
            ? { ...have.value, ...want }
            : want;
        if (!have.error && canonicalJson(have.value) === canonicalJson(merged)) return;
        next[file] = `${JSON.stringify(merged, null, 2)}\n`;
      };
      if (own === "codex.toml") toml(doc.settings);
      else json("settings.json", doc.settings, {});
      json("mcp.json", doc.mcp, { mcpServers: {} });

      const ctx = await this.context("write");
      const v = await validateProfile(dir, name, { ...ctx, mode: "write" }, next);
      if (v.issues.some((i) => i.severity === "error")) throw invalidConfig(v.issues);
      // Browser spec §8.7: a changed Browser setting's proxy password is resolved now, so a value the proxy can't take
      // is refused at save on that field (as an agent's configure does). Never the value.
      const beforeBrowser = isRecord(parsed.value) ? parsed.value.browser : undefined;
      if (canonicalJson(beforeBrowser ?? null) !== canonicalJson(doc.yaml.browser ?? null)) {
        const issue = await this.proxyPasswordIssue(doc.yaml.browser);
        if (issue) throw invalidConfig([issue]);
      }

      // All temps first, then the renames in sequence: a failed write leaves the profile as it was.
      const temps: [string, string][] = [];
      let failure: unknown;
      try {
        for (const [file, content] of Object.entries(next)) {
          const target = path.join(dir, file);
          const tmp = `${target}.${randomBytes(4).toString("hex")}.tmp`;
          temps.push([tmp, target]);
          await writeFile(tmp, content);
        }
        // Renamed entries leave `temps`, so the cleanup below only removes what never got its turn.
        for (let first = temps[0]; first; first = temps[0]) {
          await rename(first[0], first[1]);
          temps.shift();
        }
      } catch (err) {
        failure = err;
      } finally {
        await Promise.all(temps.map(([tmp]) => rm(tmp, { force: true })));
      }
      // Even after a failed write the index must match the disk, and the author is this caller.
      const row = await this.indexLocked(name, ctx).catch(() => undefined);
      if (failure) throw failure;
      const after = { ...hashes };
      for (const [file, content] of Object.entries(next))
        after[file as keyof ConfigHashes] = fileHash(Buffer.from(content));
      return {
        hashes: after,
        issues: row?.row.issues ?? v.issues,
        changed: Object.keys(next).length > 0,
      };
    });
  }

  async validate(name: string, file: ProfileFile, content: string): Promise<ProfileIssue[]> {
    const dir = this.folder(name);
    if (!(await isDir(dir))) throw notFound(name);
    return (
      await validateProfile(
        dir,
        name,
        { ...(await this.context("write")), mode: "write" },
        { [file]: content },
      )
    ).issues;
  }

  /**
   * A blank profile: `profile.yaml` (the description, and `display_name` when given) and an `AGENTS.md`. A reserved
   * name or a bad description is a 400 on its field, an existing folder a 409 on `name`; nothing is written then. An
   * agent can't create a profile that would run locally (rule 7): with no `runtime:` it runs on docker.
   */
  async create(
    b: {
      name: string;
      displayName?: string;
      description: string;
      harness?: HarnessId;
      credential?: string;
    },
    actor: Actor,
  ): Promise<{ issues: ProfileIssue[] }> {
    const description = checkNew(b);
    // The harness is fixed at creation (spec §16): a blank profile names it.
    const harness = b.harness;
    if (harness === undefined) throw new FieldError("harness", "Pick a harness.");
    const dir = this.folder(b.name);
    if (
      !actsAsHuman(actor) &&
      touchesLocalRuntime({ profileRuntime: this.policy.runtimeOf(undefined) })
    )
      throw new OrgRefusedError(LOCAL_RUNTIME_REFUSAL);
    const done = await this.locks.run(b.name, async () => {
      const ctx = await this.context("write");
      await this.mkdirNew(dir);
      try {
        const displayName = b.displayName;
        const yaml = stringify(
          {
            ...(displayName !== undefined ? { display_name: displayName } : {}),
            description,
            harness,
            ...(b.credential !== undefined ? { credential: b.credential } : {}),
          },
          { lineWidth: 0 },
        );
        await writeFile(path.join(dir, "profile.yaml"), yaml);
        await writeFile(path.join(dir, "AGENTS.md"), `# ${displayName ?? b.name}\n`);
        // A credential is judged at the write, like a secret key: a refusal leaves nothing behind.
        if (b.credential !== undefined) {
          const v = await validateProfile(dir, b.name, { ...ctx, mode: "write" });
          const issues = v.issues.filter((i) => i.severity === "error");
          if (issues.length) throw invalidConfig(issues);
        }
      } catch (e) {
        await rm(dir, { recursive: true, force: true });
        throw e;
      }
      const full = await this.indexLocked(b.name, ctx);
      return { issues: full.row.issues };
    });
    await this.emit(actor, "profile_created", b.name);
    return done;
  }

  /** The new profile's folder: EEXIST is the 409 on the name field. */
  private async mkdirNew(dir: string) {
    await mkdir(this.dir, { recursive: true });
    try {
      await mkdir(dir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") throw exists();
      throw e;
    }
  }

  /**
   * I7 §7.3: a new profile from an existing one. The source is checked (`scanOneFull` takes only its lock) and
   * `from === name` refused before the new name's lock is taken, and no step holds two locks, so crossed copies
   * can't deadlock. Under the new name's lock: `mkdir` (EEXIST is a 409), then profile.yaml (description rewritten,
   * display_name set or dropped, through the YAML Document, comments kept), the other three files as bytes and
   * `skills/` entry by entry, every one `lstat`ed: a link refuses the whole copy and the half-made folder is removed.
   * `files/` and `avatar.svg` stay behind. An agent actor is judged by the agent rules over the source and the copy.
   */
  async copyFrom(
    b: {
      name: string;
      displayName?: string;
      description: string;
      from: string;
      harness?: HarnessId;
      acknowledgedRisk?: string;
    },
    actor: Actor,
  ): Promise<{ issues: ProfileIssue[] }> {
    const description = checkNew(b);
    const srcDir = this.folder(b.from);
    const dir = this.folder(b.name);
    if (b.from === b.name) throw exists();
    const src = await this.scanOneFull(b.from, "write");
    if (!src) throw notFound(b.from);
    // Links first: a linked `skills/` is also a profile error, and the refusal should say which link it is.
    const files = await this.planCopy(srcDir);
    if (!src.row.valid || !src.row.config)
      throw new ApiError(409, "profile_invalid", `Profile ${b.from} has errors; fix it first.`, {
        issues: src.row.issues,
      });
    // The copy keeps its source's harness, which no actor can change.
    if (b.harness !== undefined && b.harness !== src.row.config.harness)
      throw new FieldError("harness", HARNESS_FIXED);
    const ctx = await this.context("write");
    if (!actsAsHuman(actor)) {
      const issues = await this.agentRules(src.doc, src.doc, ctx, actor, b.name);
      if (issues.length) throw invalidConfig(issues);
    } else {
      // A copy of a local profile is a new local profile: its own acknowledgement (spec §13.1).
      this.refuseUnacknowledgedLocal({
        harness: src.row.config.harness,
        before: undefined,
        after: src.row.config.runtime,
        acknowledgedRisk: b.acknowledgedRisk,
      });
    }
    const done = await this.locks.run(b.name, async () => {
      await this.mkdirNew(dir);
      try {
        await this.copyFiles(srcDir, dir, files, { displayName: b.displayName, description });
        if (!actsAsHuman(actor)) await this.refuseCopied(src.doc, dir, b.name, actor, ctx);
      } catch (e) {
        await rm(dir, { recursive: true, force: true });
        throw e;
      }
      const full = await this.indexLocked(b.name, ctx);
      return { issues: full.row.issues };
    });
    await this.emit(actor, "profile_created", b.name);
    return done;
  }

  /**
   * The files a copy takes, as paths relative to the profile: profile.yaml, the three other files that exist and
   * every file under `skills/`. `lstat` on every entry: a link (or anything that isn't a file or folder) refuses the
   * whole copy. Hidden entries of `skills/` are skipped, like validation.
   */
  private async planCopy(srcDir: string): Promise<string[]> {
    const notLink = (rel: string, what: "file" | "folder") =>
      new ApiError(400, "invalid_profile", `${rel} must be a ${what}, not a link.`);
    const out: string[] = [];
    // The harness-owned files come from the registry: a Codex profile's codex.toml travels with the copy.
    for (const f of ["profile.yaml", "mcp.json", "AGENTS.md", ...HARNESS_CONFIG_FILES]) {
      const st = await lstat(path.join(srcDir, f)).catch(() => null);
      if (st && !st.isFile()) throw notLink(f, "file");
      if (st) out.push(f);
    }
    const walk = async (rel: string) => {
      for (const e of await readdir(path.join(srcDir, rel), { withFileTypes: true })) {
        const r = `${rel}/${e.name}`;
        if (e.isDirectory()) await walk(r);
        else if (e.isFile()) out.push(r);
        else throw notLink(r, "file");
      }
    };
    const skills = await lstat(path.join(srcDir, "skills")).catch(() => null);
    if (!skills) return out;
    if (!skills.isDirectory()) throw notLink("skills/", "folder");
    for (const entry of (await readdir(path.join(srcDir, "skills"))).sort()) {
      if (entry.startsWith(".")) continue;
      const rel = `skills/${entry}`;
      if (!(await lstat(path.join(srcDir, rel))).isDirectory()) throw notLink(rel, "folder");
      await walk(rel);
    }
    return out;
  }

  /** What was copied, not the snapshot: the new folder is validated and the agent rules run over it (spec §7.3). */
  private async refuseCopied(
    before: ConfigDoc,
    dir: string,
    name: string,
    actor: Actor,
    ctx: ValidationContext,
  ) {
    const v = await validateProfile(dir, name, { ...ctx, mode: "write" });
    const issues = dedupe([
      ...v.issues.filter((i) => i.severity === "error"),
      ...(await this.agentRules(before, docOf(v), ctx, actor, name)),
    ]);
    if (issues.length) throw invalidConfig(issues);
  }

  private async copyFiles(
    srcDir: string,
    dir: string,
    files: string[],
    b: { displayName: string | undefined; description: string },
  ) {
    for (const rel of files) {
      const bytes = await readNoFollow(path.join(srcDir, rel));
      await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
      await writeFile(
        path.join(dir, rel),
        rel === "profile.yaml"
          ? copyIdentityToYaml(bytes.toString("utf8"), b.displayName, b.description)
          : bytes,
      );
    }
  }

  /**
   * Under the profile's lock: a profile that any non-terminated agent (archived included) names in `may_spawn` is a 409
   * `profile_in_use` listing them, and nothing is deleted (spec §14). Otherwise the folder (a link is unlinked, never
   * followed) and the row go. The same for humans and agents. Every agent refuses; one the actor can't see is named by
   * its owner's label, never its handle or ref (vis §8).
   */
  async remove(name: string, actor: Actor): Promise<void> {
    const dir = this.folder(name);
    const done = await this.locks.run(name, async () => {
      const all = await this.spawnersOf(name, SYSTEM);
      if (all.length) {
        const hidden = await hiddenOwnerLabels(
          this.db,
          await viewerOfActor(this.db, actor),
          all.map((a) => a.id),
        );
        const agents = all
          .filter((a) => !hidden.has(a.id))
          .map(({ ref, handle, archived }) => ({ ref, handle, archived }));
        const chiefsOfStaff = labelsOf(hidden);
        const who = [...agents.map((a) => `<@${a.ref}|${a.handle}>`), ...chiefsOfStaff];
        throw new ApiError(
          409,
          "profile_in_use",
          `Can't delete ${name}: ${who.join(", ")} may spawn it. Remove it from their Spawning first.`,
          { agents, ...(chiefsOfStaff.length ? { chiefsOfStaff } : {}) },
        );
      }
      let st: Awaited<ReturnType<typeof lstat>>;
      try {
        st = await lstat(dir);
      } catch {
        await this.deleteRowLocked(name);
        throw notFound(name);
      }
      if (st.isSymbolicLink()) await unlink(dir);
      else await rm(dir, { recursive: true });
      await this.deleteRowLocked(name);
    });
    await this.emit(actor, "profile_deleted", name);
    return done;
  }

  /**
   * Save as profile (spec §8.2): a new profile from a non-terminated agent's `config/`. profile.yaml is its agent.yaml
   * without `credential`, `projects` and `may_spawn` (`runtime` kept), with the description and `display_name` (given,
   * else the agent's display name). Its documents (`persona.md` as `AGENTS.md`, `settings.json`, `mcp.json`,
   * `codex.toml`) are copied, and from disk `avatar.svg` and `skills/`, every entry `lstat`ed (a link refuses the whole
   * save); the agent's `workspace/` is never read. The profile is built in a hidden staging folder and validated there
   * before it is renamed into place: an error is a 400 with the issues and nothing is written. An agent actor can't save
   * a local-runtime agent (rule 7) and is judged by the agent rules over the result.
   */
  async fromAgent(
    b: {
      name: string;
      displayName?: string;
      description: string;
      agentRef: string;
      harness?: HarnessId;
      acknowledgedRisk?: string;
    },
    actor: Actor,
  ): Promise<{ issues: ProfileIssue[] }> {
    const description = checkNew(b);
    const dir = this.folder(b.name);
    // Resolved as the actor sees it (vis §4.3): a Chief of Staff it can't see is the not-found of a missing ref.
    const viewer = await viewerOfActor(this.db, actor);
    const [agentRow] = await this.db
      .select({ displayName: schema.agents.displayName, chief: schema.agents.chiefOfStaff })
      .from(schema.agents)
      .innerJoin(schema.principals, eq(schema.principals.id, schema.agents.id))
      .where(
        and(
          eq(schema.principals.ref, b.agentRef),
          isNull(schema.agents.terminatedAt),
          visibleAgents(viewer),
        ),
      );
    if (!agentRow) throw new ApiError(404, "agent_not_found", NO_AGENT_AT_REF);
    // Its role is built into Brownie, so nobody (its owner and itself included) copies it.
    if (agentRow.chief) throw chiefLocked(CHIEF_LOCKS.profile);
    const agentFiles = await this.configs.read(b.agentRef);
    const yamlText = agentFiles["agent.yaml"].content;
    const parsed = yamlText === null ? null : parseYaml(yamlText);
    const value = parsed && !parsed.error ? (parsed.value ?? {}) : null;
    if (yamlText === null || !isRecord(value))
      throw new ApiError(
        409,
        "agent_config_invalid",
        "This agent's agent.yaml has errors; fix it first.",
      );
    // Save as profile copies the agent's harness verbatim.
    if (b.harness !== undefined && b.harness !== value.harness)
      throw new FieldError("harness", HARNESS_FIXED);
    if (
      !actsAsHuman(actor) &&
      touchesLocalRuntime({ profileRuntime: this.policy.runtimeOf(value.runtime) })
    ) {
      const harness = harnessIdSchema.safeParse(value.harness);
      throw new OrgRefusedError(localRefusalFor(harness.success ? harness.data : undefined));
    }
    if (actsAsHuman(actor))
      this.refuseUnacknowledgedLocal({
        harness: value.harness,
        before: undefined,
        after: value.runtime,
        acknowledgedRisk: b.acknowledgedRisk,
      });
    const profileYaml = agentYamlToProfile(
      yamlText,
      b.displayName ?? agentRow.displayName,
      description,
      !actsAsHuman(actor) ? ["browser", "docker"] : [],
    );
    const srcDir = agentConfigDir(this.serverConfig.brownieHome, b.agentRef);
    // From disk: the bundled skills (and the avatar, below); the documents come from the agent's config.
    const files = (await this.planCopy(srcDir)).filter((f) => f.startsWith("skills/"));
    const docs: Record<string, string | null> = {
      "AGENTS.md": agentFiles["persona.md"].content,
      "settings.json": agentFiles["settings.json"].content,
      "mcp.json": agentFiles["mcp.json"].content,
      "codex.toml": agentFiles["codex.toml"].content,
    };
    const avatar = await lstat(path.join(srcDir, "avatar.svg")).catch(() => null);
    if (avatar && !avatar.isFile())
      throw new ApiError(400, "invalid_profile", "avatar.svg must be a file, not a link.");
    if (avatar) files.push("avatar.svg");

    const done = await this.locks.run(b.name, async () => {
      if (await lstat(dir).catch(() => null)) throw exists();
      const ctx = await this.context("write");
      await mkdir(this.dir, { recursive: true });
      const staging = path.join(this.dir, `.${b.name}.${randomBytes(4).toString("hex")}.new`);
      await mkdir(staging);
      try {
        for (const rel of files) {
          const bytes = await readNoFollow(path.join(srcDir, rel));
          await mkdir(path.dirname(path.join(staging, rel)), { recursive: true });
          await writeFile(path.join(staging, rel), bytes);
        }
        for (const [rel, content] of Object.entries(docs))
          if (content !== null) await writeFile(path.join(staging, rel), content);
        await writeFile(path.join(staging, "profile.yaml"), profileYaml);
        const v = await validateProfile(staging, b.name, { ...ctx, mode: "write" });
        const issues = dedupe([
          ...v.issues.filter((i) => i.severity === "error"),
          ...(!actsAsHuman(actor)
            ? await this.agentRules(docOf(v), docOf(v), ctx, actor, b.name)
            : []),
        ]);
        if (issues.length) throw invalidConfig(issues);
        try {
          await rename(staging, dir);
        } catch (e) {
          const code = (e as NodeJS.ErrnoException).code;
          if (code === "EEXIST" || code === "ENOTEMPTY") throw exists();
          throw e;
        }
      } catch (e) {
        await rm(staging, { recursive: true, force: true });
        throw e;
      }
      const full = await this.indexLocked(b.name, ctx);
      return { issues: full.row.issues };
    });
    await this.emit(actor, "profile_created", b.name);
    return done;
  }

  /** The row delete itself: the caller holds the profile's lock, so an index in flight can't upsert it back. */
  private async deleteRowLocked(name: string) {
    await this.db.delete(schema.profiles).where(eq(schema.profiles.name, name));
  }

  /** For agent creation: the validated profile, its folder, its indexed config and its ConfigDoc. */
  async loadValid(name: string): Promise<{ dir: string; config: ProfileIndexed; doc: ConfigDoc }> {
    const full = await this.scanOneFull(name, "write");
    if (!full) throw new ApiError(409, "profile_missing", `Profile ${name} no longer exists.`);
    const { row, doc } = full;
    if (!row.valid || !row.config)
      throw new ApiError(
        409,
        "profile_invalid",
        `Profile ${name} has errors. Fix it in Profiles.`,
        {
          issues: row.issues,
        },
      );
    return { dir: row.path, config: row.config, doc };
  }
}

/** The profile's config without the index's own `bundledSkills` (the detail's `config` is the parsed profile.yaml). */
function configOnly({ bundledSkills: _b, ...config }: ProfileIndexed) {
  return config;
}

/** One issue per `issueKey`: the validator repeats some validateProfile rules. */
function dedupe(issues: ProfileIssue[]): ProfileIssue[] {
  const seen = new Set<string>();
  return issues.filter((i) => {
    const k = issueKey(i);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
