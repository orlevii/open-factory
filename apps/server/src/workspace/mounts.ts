import { lstat, realpath } from "node:fs/promises";
import path from "node:path";
import type { Mount } from "@brownie/harness";
import { ACCOUNT_FILE_MISSING, isAccountId } from "../harnesses/codex/sign-in/accounts.ts";
import { canon, forbiddenSet, isUnder } from "../library/forbidden.ts";
import { workspaceKeysDir, workspaceKeysMount } from "./paths.ts";
import { WorkspaceError } from "./safe-fs.ts";

/** The CLI bundle's fixed in-container path: the one mount whose target isn't its source (spec §11.6). */
export const CLI_BUNDLE_TARGET = "/opt/brownie/bin/bwn";

/** Spec §11.4: every mount comes from factory-owned inputs. Nothing in the agent's workdir or
 *  config dir becomes a mount; targets equal sources except the CLI bundle. */
export function buildMounts(i: {
  workdir: string;
  grantedPaths: string[];
  /** Real paths of every registered skill folder, mounted read-only. */
  skillPaths: string[];
  /** Real paths of the effective bundled skill folders, the agent's own and its kits' (`resolveBundledSkills`),
   *  mounted read-only. */
  bundledSkillPaths: string[];
  cliBundle: string;
}): Mount[] {
  const all: Mount[] = [
    { source: i.workdir, target: i.workdir, readOnly: false },
    ...i.grantedPaths.map((p) => ({ source: p, target: p, readOnly: false })),
    ...i.skillPaths.map((p) => ({ source: p, target: p, readOnly: true })),
    ...i.bundledSkillPaths.map((p) => ({ source: p, target: p, readOnly: true })),
    { source: i.cliBundle, target: CLI_BUNDLE_TARGET, readOnly: true },
  ];
  const seen = new Set<string>();
  return all.filter((m) => {
    if (seen.has(m.target)) return false;
    seen.add(m.target);
    return true;
  });
}

/** `/var/run/docker.sock`, `~/.docker/run/docker.sock`, and the unix path of `DOCKER_HOST` when set. */
export function dockerSocketPaths(env: NodeJS.ProcessEnv, home: string): string[] {
  const sockets = ["/var/run/docker.sock", path.join(home, ".docker/run/docker.sock")];
  const host = env.DOCKER_HOST;
  if (host?.startsWith("unix://")) sockets.push(host.slice("unix://".length));
  return sockets;
}

export class MountRefusedError extends WorkspaceError {
  /** `account`: a ChatGPT account file. The source path carries the account id, so the message is fixed
   *  (ACCOUNT_FILE_MISSING) and the fix is the credential's sign-in. */
  constructor(
    readonly mountSource: string,
    readonly reason: string,
    account = false,
  ) {
    super(
      account ? ACCOUNT_FILE_MISSING : `Mount ${mountSource} isn't allowed: ${reason}.`,
      account ? "credentials" : undefined,
    );
    this.name = "MountRefusedError";
  }
}

export interface MountCheckContext {
  workdir: string;
  grantedPaths: string[];
  skillPaths: string[];
  bundledSkillPaths: string[];
  /** `<BROWNIE_HOME>/agents/<ref>/config`: never mounted; only its exact `skills/<name>` folders may be (spec §10.3). */
  configDir: string;
  /** The kits the agent carries (`default` first): only their exact `kits/<kit>/skills/<name>` folders may be mounted. */
  kits: string[];
  cliBundle: string;
  brownieHome: string;
  home: string;
  dockerSockets: string[];
  /** Spec §8.1: the files a harness's credential lives in (`state/agents/<ref>/…`, or a Codex workspace's
   *  `state/workspaces/<owner ref>/keys/` folder), each mounted onto its target. */
  credentialFiles?: {
    hostPath: string;
    mountTarget: string;
    readOnly: boolean;
    account?: boolean;
    keys?: { file: string; link: string };
  }[];
}

const isRealDir = async (p: string) => (await lstat(p).catch(() => undefined))?.isDirectory();

/** Spec §10.3: the bundled-skill exemption, by exact location. A declared path counts only when `config/`, `skills/`
 *  and the entry are real folders (`lstat`, so a link fails), `realpath(config)` is exactly
 *  `realpath(BROWNIE_HOME)/agents/<ref>/config` (no link on the way down either) and the path equals
 *  `realpath(config)/skills/<name>`. Anything else is not allowed. */
async function validOwnSkills(
  brownieHome: string,
  configDir: string,
  declared: string[],
): Promise<string[]> {
  const skills = path.join(configDir, "skills");
  if (!declared.length || !(await isRealDir(configDir)) || !(await isRealDir(skills))) return [];
  const ref = path.basename(path.dirname(configDir));
  let realSkills: string;
  try {
    const realConfig = await realpath(configDir);
    if (realConfig !== path.join(brownieHome, "agents", ref, "config")) return [];
    realSkills = path.join(realConfig, "skills");
    if ((await realpath(skills)) !== realSkills) return [];
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const p of declared) {
    if (p !== path.join(realSkills, path.basename(p)) || !(await isRealDir(p))) continue;
    out.push(p);
  }
  return out;
}

/** The kit side of the exemption: a declared path counts only when it is exactly
 *  `realpath(BROWNIE_HOME)/kits/<kit>/skills/<name>` for a carried kit, with `kits/<kit>`, its `skills/` and the entry
 *  real folders (`lstat`) whose realpaths are those same paths (no link anywhere on the way). `kits/<kit>` itself,
 *  its `skills/`, a deeper path or another kit's skill never count. `brownieHome` is canonical. */
async function validKitSkills(
  brownieHome: string,
  kits: string[],
  declared: string[],
): Promise<string[]> {
  if (!declared.length) return [];
  const roots: string[] = [];
  for (const k of new Set(kits)) {
    if (!k || k !== path.basename(k) || k.startsWith(".")) continue;
    const dir = path.join(brownieHome, "kits", k);
    const skills = path.join(dir, "skills");
    if (!(await isRealDir(dir)) || !(await isRealDir(skills))) continue;
    try {
      if ((await realpath(dir)) !== dir || (await realpath(skills)) !== skills) continue;
    } catch {
      continue;
    }
    roots.push(skills);
  }
  const out: string[] = [];
  for (const p of declared) {
    const name = path.basename(p);
    if (name.startsWith(".") || !roots.includes(path.dirname(p))) continue;
    if (!(await isRealDir(p))) continue;
    try {
      if ((await realpath(p)) !== p) continue;
    } catch {
      continue;
    }
    out.push(p);
  }
  return out;
}

const NOT_ALLOWED_IN_BROWNIE_HOME =
  "it is inside BROWNIE_HOME and isn't this agent's workdir or a registered skill";

/** Spec §6.5: the GitHub skill class. `real` equals `join(realpath(<FH>/state/library/github), <id>,
 *  <sha>[, <name>])`, with every component from `<FH>/state` down a real directory (`lstat`, so a
 *  link fails). `brownieHome` is canonical. */
async function isGithubSkill(brownieHome: string, real: string): Promise<boolean> {
  const github = path.join(brownieHome, "state/library/github");
  const rel = path.relative(github, real);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return false;
  const parts = rel.split(path.sep);
  if (parts.length < 2 || parts.length > 3) return false;
  try {
    if ((await realpath(github)) !== github) return false;
    let dir = path.join(brownieHome, "state");
    for (const part of [undefined, "library", "github", ...parts]) {
      dir = part ? path.join(dir, part) : dir;
      if (!(await lstat(dir)).isDirectory()) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Spec §8.1: the one exemption in `state/`. The file must be a real file (`lstat`, so a link fails) at exactly
 *  `realpath(BROWNIE_HOME)/state/agents/<this agent's ref>/<name>`, and its target a path inside the agent's workdir. */
async function validCredentialFile(
  ctx: MountCheckContext,
  brownieHome: string,
  workdir: string,
  m: Mount,
  real: string,
): Promise<boolean> {
  const ref = path.basename(path.dirname(ctx.configDir));
  const name = path.basename(m.source);
  if (!ref || !name || name.startsWith(".")) return false;
  if (!isUnder(await canon(m.target), workdir)) return false;
  if (real !== path.join(brownieHome, "state", "agents", ref, name)) return false;
  return Boolean((await lstat(m.source).catch(() => undefined))?.isFile());
}

/** B1: a Codex workspace's key folder, one file per process, mounted once. It must be a real folder (`lstat`, so a link
 *  fails) at exactly `realpath(BROWNIE_HOME)/state/workspaces/<the workspace owner's ref>/keys`, read-only, at exactly
 *  `<workdir>/.bwn-keys`. The owner is the one whose `config/` this check is for; `keys/`'s parent never counts. */
async function validKeysDir(
  ctx: MountCheckContext,
  brownieHome: string,
  workdir: string,
  m: Mount,
  real: string,
): Promise<boolean> {
  const owner = path.basename(path.dirname(ctx.configDir));
  if (!owner || owner.startsWith(".") || !m.readOnly) return false;
  if ((await canon(m.target)) !== workspaceKeysMount(workdir)) return false;
  if (real !== workspaceKeysDir(brownieHome, owner)) return false;
  return Boolean((await lstat(m.source).catch(() => undefined))?.isDirectory());
}

/** A ChatGPT account's one `auth.json`: a real file (`lstat`, so a link fails) at exactly
 *  `realpath(BROWNIE_HOME)/state/credentials/codex/<account id>/auth.json`, the id a valid account id, and its target a
 *  path inside the agent's workdir. The account directory, or anything else beside it, never counts. */
async function validAccountFile(
  brownieHome: string,
  workdir: string,
  m: Mount,
  real: string,
  hostPath: string,
): Promise<boolean> {
  if (m.source.split(path.sep).includes("..")) return false;
  // Pinned to the declared hostPath's id: another account's file is never this credential's.
  const id = path.basename(path.dirname(hostPath));
  if (!isAccountId(id) || path.basename(real) !== "auth.json") return false;
  if (real !== path.join(brownieHome, "state", "credentials", "codex", id, "auth.json"))
    return false;
  if (!isUnder(await canon(m.target), workdir)) return false;
  return Boolean((await lstat(m.source).catch(() => undefined))?.isFile());
}

/**
 * Spec §11.4 and §10.3 (defence in depth): `realpath`s each source and refuses `/`, the host home,
 * BROWNIE_HOME, BROWNIE_HOME/state, a Docker socket, or an ancestor of any of them; anything under
 * BROWNIE_HOME/state (except a GitHub skill checkout, read-only, at exactly
 * `<FH>/state/library/github/<id>/<sha>[/<name>]`) or BROWNIE_HOME/profiles; anything under BROWNIE_HOME/kits
 * except (read-only) a carried kit's real skill folder at exactly `realpath(kits/<kit>/skills)/<name>`; this agent's `config/`,
 * anything that contains it, and anything in it except (read-only) a real bundled skill folder at exactly `<config>/skills/<name>`;
 * anything else under BROWNIE_HOME except this agent's workdir; and anything that isn't exactly one
 * of the allowed kinds with the expected read-only flag and target.
 *
 * Returns the checked mounts with each source replaced by its realpath (and parity targets by the
 * same path), so Docker binds the exact path that was validated, not a link that could be swapped
 * afterwards. Bind sources resolve again at every container start, so the Docker launcher must
 * pass only these returned mounts and re-run `checkMounts` (same context) immediately before each
 * container create or start, including when it reuses an existing container.
 */
export async function checkMounts(mounts: Mount[], ctx: MountCheckContext): Promise<Mount[]> {
  const brownieHome = await canon(ctx.brownieHome);
  const forbidden = await forbiddenSet(ctx);

  const githubRoots = [
    ...new Set([
      path.join(path.resolve(ctx.brownieHome), "state/library/github"),
      path.join(brownieHome, "state/library/github"),
    ]),
  ];
  const workdir = await canon(ctx.workdir);
  const kind = async (paths: string[], readOnly: boolean, parity = true) =>
    (await Promise.all(paths.map(canon))).map((p) => ({ path: p, readOnly, parity }));
  const bundledSkills = [
    ...(await validOwnSkills(brownieHome, ctx.configDir, ctx.bundledSkillPaths)),
    ...(await validKitSkills(brownieHome, ctx.kits, ctx.bundledSkillPaths)),
  ];
  // Forbidden roots (spec §10.3), both spellings like `forbiddenSet`: a linked config/ makes its target count too.
  const rootsOf = async (p: string) => [...new Set([path.resolve(p), await canon(p)])];
  const stateRoots = await rootsOf(path.join(ctx.brownieHome, "state"));
  const profileRoots = await rootsOf(path.join(ctx.brownieHome, "profiles"));
  const kitRoots = await rootsOf(path.join(ctx.brownieHome, "kits"));
  const configRoots = await rootsOf(ctx.configDir);
  const allowed = [
    ...(await kind([ctx.workdir], false)),
    ...(await kind(ctx.grantedPaths, false)),
    ...(await kind(ctx.skillPaths, true)),
    ...(await kind(bundledSkills, true)),
    ...(await kind([ctx.cliBundle], true, false)),
  ];

  // A declared credential file is named by the path it was written at; `checkMounts` run again on its own output
  // names it by its real path (a BROWNIE_HOME behind a link), so both spellings count.
  const credentialFiles = await Promise.all(
    (ctx.credentialFiles ?? []).map(async (f) => ({
      ...f,
      sources: [...new Set([f.hostPath, await canon(f.hostPath)])],
    })),
  );
  const checked: Mount[] = [];
  for (const m of mounts) {
    const refuse = (reason: string) => new MountRefusedError(m.source, reason);
    if (!path.isAbsolute(m.source) || !path.isAbsolute(m.target))
      throw refuse("its source and target must be absolute paths");
    const declared = credentialFiles.find(
      (f) => f.sources.includes(m.source) && f.mountTarget === m.target,
    );
    let real: string;
    try {
      real = await realpath(m.source);
    } catch (err) {
      if (declared?.account) throw new MountRefusedError(m.source, "it can't be resolved", true);
      throw refuse(`it can't be resolved (${(err as NodeJS.ErrnoException).code ?? "error"})`);
    }
    if (real === path.parse(real).root) throw refuse("it is the filesystem root");
    // A declared credential file is checked by its exact location and nothing else about it is relaxed.
    if (declared) {
      const refuseDeclared = (reason: string) =>
        new MountRefusedError(m.source, reason, Boolean(declared.account));
      if (m.readOnly !== declared.readOnly)
        throw refuseDeclared(`it must be ${declared.readOnly ? "read-only" : "writable"}`);
      const ok = declared.account
        ? await validAccountFile(brownieHome, workdir, m, real, declared.hostPath)
        : declared.keys
          ? await validKeysDir(ctx, brownieHome, workdir, m, real)
          : await validCredentialFile(ctx, brownieHome, workdir, m, real);
      if (!ok) throw refuseDeclared("it isn't this agent's credential file");
      checked.push({ source: real, target: m.target, readOnly: declared.readOnly });
      continue;
    }
    // A source named inside the GitHub store must still be a checkout there once resolved: a link
    // swapped in for the store, an id or a sha resolves elsewhere and a declared path alone can't excuse it.
    const isGithub = m.readOnly && (await isGithubSkill(brownieHome, real));
    if (githubRoots.some((r) => m.source === r || isUnder(m.source, r)) && !isGithub)
      throw refuse(NOT_ALLOWED_IN_BROWNIE_HOME);
    for (const f of forbidden) {
      if (real === f.path) throw refuse(`it is ${f.name}`);
      if (isUnder(f.path, real)) throw refuse(`it contains ${f.name}`);
    }
    if (!isGithub && stateRoots.some((r) => isUnder(real, r)))
      throw refuse("it is inside the factory state directory");
    if (profileRoots.some((r) => real === r || isUnder(real, r)))
      throw refuse("it is inside BROWNIE_HOME/profiles");
    const bundled = m.readOnly && bundledSkills.includes(real);
    // Spec §5.1, §10.3: kits/ is never mounted; only a carried kit's exact skill folder, read-only.
    if (!bundled && kitRoots.some((r) => real === r || isUnder(real, r)))
      throw refuse("it is inside BROWNIE_HOME/kits");
    if (configRoots.includes(real)) throw refuse("it is this agent's configuration");
    if (configRoots.some((r) => isUnder(r, real)))
      throw refuse("it contains this agent's configuration");
    if (!bundled && configRoots.some((r) => isUnder(real, r)))
      throw refuse("it is inside this agent's configuration");
    if (!bundled && isUnder(real, brownieHome) && real !== workdir && !isGithub)
      throw refuse(NOT_ALLOWED_IN_BROWNIE_HOME);
    const kinds = allowed.filter((a) => a.path === real);
    if (!kinds.length) throw refuse("it isn't one of the agent's allowed mounts");
    const sameFlag = kinds.filter((a) => a.readOnly === m.readOnly);
    if (!sameFlag.length)
      throw refuse(`it must be ${kinds[0]?.readOnly ? "read-only" : "writable"}`);
    const match = sameFlag.find((a) =>
      a.parity ? m.target === m.source || m.target === real : m.target === CLI_BUNDLE_TARGET,
    );
    if (!match) throw refuse(`its target ${m.target} isn't the allowed one`);
    checked.push({
      source: real,
      target: match.parity ? real : CLI_BUNDLE_TARGET,
      readOnly: m.readOnly,
    });
  }
  return checked;
}
