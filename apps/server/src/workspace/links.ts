import { lstat, readdir, readlink, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { type LayerSource, NAME_PATTERN } from "@open-factory/shared";
import { KIT_INVALID_START } from "../agents/config-resolver.ts";
import { canon } from "../library/forbidden.ts";
import { type LibraryIndex, skillProblem } from "../library/library-index.ts";
import { agentConfigDir, kitDir } from "./paths.ts";
import { SafeFs, UnsafePathError, WorkspaceError } from "./safe-fs.ts";

export { WorkspaceError };

async function isDir(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Resolves the listed Library skills to their recorded real folders (spec §6.4). A name that doesn't resolve fails the
 * start with §6.6's message for the reason, fixed in Configure.
 */
export async function resolveSkills(
  lib: Pick<LibraryIndex, "resolveSkill">,
  names: string[],
): Promise<{ name: string; dir: string }[]> {
  const out: { name: string; dir: string }[] = [];
  for (const name of names) {
    const r = await lib.resolveSkill(name);
    if (!r.ok) {
      const diagnosis = skillProblem(name, r);
      throw new WorkspaceError(`${diagnosis} Fix it in Configure.`, "config", diagnosis);
    }
    out.push({ name, dir: r.dir });
  }
  return out;
}

/** A link (or a non-folder) in the agent's `config/` (spec §5.1, Review Focus 4): fixed in Configure. */
const notAFolder = (rel: string) => {
  const diagnosis = `${rel} must be a folder, not a link.`;
  return new WorkspaceError(`${diagnosis} Fix it in Configure.`, "config", diagnosis);
};

/** The agent's bundled skills, `agents/<ref>/config/skills/<name>` (spec §10.3). `config/`, `skills/` and each entry
 *  must be real folders (`lstat`): a link anywhere in `config/` is refused, never followed. `realDir` is
 *  `realpath(<config>/skills)/<name>`, the exact path `checkMounts` allows. A missing `config/` or `skills/` holds
 *  none. Hidden entries are ignored, like profile validation. The own capability layer is read through this; a start
 *  runs it again for its layout errors, then re-checks every effective bundled skill with `resolveBundledSkills`. */
export async function scanBundledSkills(configDir: string): Promise<BundledSkill[]> {
  const cfg = await lstat(configDir).catch(() => undefined);
  if (!cfg) return [];
  if (!cfg.isDirectory()) throw notAFolder("config");
  const root = path.join(configDir, "skills");
  const top = await lstat(root).catch(() => undefined);
  if (!top) return [];
  if (!top.isDirectory()) throw notAFolder("config/skills");
  const realRoot = await realpath(root);
  const out: BundledSkill[] = [];
  for (const name of (await readdir(root)).sort()) {
    if (name.startsWith(".")) continue;
    const st = await lstat(path.join(root, name));
    if (!st.isDirectory()) throw notAFolder(`config/skills/${name}`);
    out.push({ name, realDir: path.join(realRoot, name) });
  }
  return out;
}

export type BundledSkill = { name: string; realDir: string };

/** A carried kit's bundled skill that isn't where the kit's scan found it (a link planted since): no kit named. */
const kitChanged = () =>
  new WorkspaceError(KIT_INVALID_START, undefined, "A kit this agent carries has errors.");

const isRealDir = async (p: string) =>
  (await lstat(p).catch(() => undefined))?.isDirectory() === true;

/**
 * Review Focus 4, at the start itself: the effective map's bundled skill winners (spec §7.2), each re-checked now
 * rather than trusting the scan that found it. The folder holding it (`agents/<ref>/config` for the agent's own,
 * `kits/<kit>` for a kit's), its `skills/` and the skill folder must each be a real folder (`lstat`), and the realpath
 * of each must be exactly `realpath(FACTORY_HOME)/…/skills/<name>`, the `dir` the resolver recorded. Anything else
 * (a link swapped in for the skill, for `skills/` or for the kit, a removed folder) fails the start before anything
 * is linked or mounted: the agent's own in Configure, a kit's with the constant kit copy.
 */
export async function resolveBundledSkills(
  factoryHome: string,
  ref: string,
  winners: { name: string; dir: string; source: LayerSource }[],
): Promise<BundledSkill[]> {
  const home = await canon(factoryHome);
  const out: BundledSkill[] = [];
  for (const w of winners) {
    const own = w.source.kind === "own";
    const kit = w.source.kind === "kit" ? w.source.name : "default";
    const refuse = () => (own ? notAFolder(`config/skills/${w.name}`) : kitChanged());
    if (w.name !== path.basename(w.name) || w.name.startsWith(".")) throw refuse();
    if (!own && (kit !== path.basename(kit) || kit.startsWith("."))) throw refuse();
    const holder = own ? agentConfigDir(factoryHome, ref) : kitDir(factoryHome, kit);
    const expected = own ? agentConfigDir(home, ref) : kitDir(home, kit);
    const root = path.join(holder, "skills");
    const at = path.join(root, w.name);
    const realDir = path.join(expected, "skills", w.name);
    if (!(await isRealDir(holder)) || !(await isRealDir(root)) || !(await isRealDir(at)))
      throw refuse();
    try {
      if (
        (await realpath(holder)) !== expected ||
        (await realpath(root)) !== path.join(expected, "skills") ||
        (await realpath(at)) !== realDir ||
        w.dir !== realDir
      )
        throw refuse();
    } catch {
      throw refuse();
    }
    out.push({ name: w.name, realDir });
  }
  return out;
}

/** The agent's own config lists a Library skill and bundles one with the same name: one layer can't hold both. */
export function refuseOwnClash(library: string[], bundled: BundledSkill[]): void {
  const names = new Set(library);
  const clash = bundled.find((s) => names.has(s.name));
  if (!clash) return;
  const diagnosis = `Skill ${clash.name} is both a Library skill and a bundled skill.`;
  throw new WorkspaceError(`${diagnosis} Fix it in Configure.`, "config", diagnosis);
}

/** Make `<workdir>/<parentRel>/<name>` a symlink to each wanted target, refusing to touch
 *  non-links, then drop links in that folder that aren't wanted (and, when `onlyUnder` is set,
 *  point under one of those prefixes). Every step goes through `SafeFs`: a symlinked folder on the way fails. */
async function syncLinks(
  workdir: string,
  parentRel: string,
  wanted: { name: string; target: string; notLinkMessage: string }[],
  opts: { checkOnly?: boolean; onlyUnder?: string[] },
): Promise<void> {
  const safe = new SafeFs(workdir);
  const write = !opts.checkOnly;
  const parent = path.join(workdir, parentRel);
  if (write) await safe.mkdirp(parentRel);
  else {
    const pst = await safe.entry(parentRel);
    if (pst?.isSymbolicLink()) throw new UnsafePathError(parent);
    if (pst && !pst.isDirectory())
      throw new WorkspaceError(`${parent} isn't a folder; move it away.`);
  }
  for (const w of wanted) {
    const rel = path.join(parentRel, w.name);
    const st = await safe.entry(rel);
    if (st && !st.isSymbolicLink()) throw new WorkspaceError(w.notLinkMessage);
    if (write) await safe.link(rel, w.target);
  }
  let existing: string[] = [];
  try {
    existing = await readdir(parent);
  } catch {
    return;
  }
  const keep = new Set(wanted.map((w) => w.name));
  for (const name of existing) {
    if (keep.has(name)) continue;
    const rel = path.join(parentRel, name);
    const st = await safe.entry(rel);
    if (!st?.isSymbolicLink()) continue;
    if (opts.onlyUnder) {
      const to = await readlink(path.join(parent, name));
      if (
        !opts.onlyUnder.some(
          (u) => to === path.resolve(u) || to.startsWith(path.resolve(u) + path.sep),
        )
      )
        continue;
    }
    if (write) await safe.removeLink(rel);
  }
}

/** A skill a start links: the effective map's winner, resolved (`dir` is the real folder it points at). */
export type LinkedSkill = { name: string; kind: "library" | "bundled"; dir: string };

/** Links the effective skills (spec §6.4, §7.2, §10.3) into `.claude/skills/` (or `opts.dir`, relative to the workdir): one link per name, the winner the
 *  resolver picked, so a Library skill and a bundled skill of another layer never both apply. One sync covers every
 *  prefix (`prefixes`: `LibraryIndex.linkPrefixes`, `<config>/skills` and `kits/`), so a removed skill's link goes
 *  while the agent's own real folders stay. Links point at the real folder. */
export async function linkSkills(
  workdir: string,
  skills: LinkedSkill[],
  opts: { checkOnly?: boolean; prefixes: string[]; dir?: string },
): Promise<void> {
  const parentRel = opts.dir ?? path.join(".claude", "skills");
  const parent = path.join(workdir, parentRel);
  if (new Set(skills.map((s) => s.name)).size !== skills.length)
    throw new WorkspaceError("Two skills to link have the same name.");
  await syncLinks(
    workdir,
    parentRel,
    skills.map((s) => ({
      name: s.name,
      target: s.dir,
      notLinkMessage: `${path.join(parent, s.name)} isn't a link to the ${s.kind === "bundled" ? "bundled " : ""}skill; move it away.`,
    })),
    {
      ...(opts.checkOnly ? { checkOnly: true } : {}),
      onlyUnder: opts.prefixes,
    },
  );
}

export async function linkProjects(
  workdir: string,
  grants: { name: string; hostPath: string }[],
  opts?: { checkOnly?: boolean },
): Promise<void> {
  for (const g of grants) {
    if (!NAME_PATTERN.test(g.name))
      throw new WorkspaceError(`${g.name} isn't a valid project name.`, "projects");
    if (!(await isDir(g.hostPath))) {
      throw new WorkspaceError(`Project ${g.name}'s folder ${g.hostPath} is missing.`, "projects");
    }
  }
  const parent = path.join(workdir, "projects");
  await syncLinks(
    workdir,
    "projects",
    grants.map((g) => ({
      name: g.name,
      target: g.hostPath,
      notLinkMessage: `${path.join(parent, g.name)} isn't a link to the project folder; move it away.`,
    })),
    { ...opts },
  );
}
