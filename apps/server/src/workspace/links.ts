import { lstat, readdir, readlink, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { NAME_PATTERN } from "@open-factory/shared";
import { canon } from "../library/forbidden.ts";
import { type LibraryIndex, skillProblem } from "../library/library-index.ts";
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
 * start with §6.6's message for the reason. The fix is `template` when the template itself lists the name
 * (`templateListed`), else `config` (I2 §6.5).
 */
export async function resolveSkills(
  lib: Pick<LibraryIndex, "resolveSkill">,
  names: string[],
  templateListed: string[] = [],
): Promise<{ name: string; dir: string }[]> {
  const out: { name: string; dir: string }[] = [];
  for (const name of names) {
    const r = await lib.resolveSkill(name);
    if (!r.ok) {
      const diagnosis = skillProblem(name, r);
      const inTemplate = templateListed.includes(name);
      throw new WorkspaceError(
        `${diagnosis} Fix it in ${inTemplate ? "Templates" : "Configuration"}.`,
        inTemplate ? "template" : "config",
        diagnosis,
      );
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
 *  none. Hidden entries are ignored, like template validation. */
export async function resolveBundledSkills(
  configDir: string,
): Promise<{ name: string; realDir: string }[]> {
  const cfg = await lstat(configDir).catch(() => undefined);
  if (!cfg) return [];
  if (!cfg.isDirectory()) throw notAFolder("config");
  const root = path.join(configDir, "skills");
  const top = await lstat(root).catch(() => undefined);
  if (!top) return [];
  if (!top.isDirectory()) throw notAFolder("config/skills");
  const realRoot = await realpath(root);
  const out: { name: string; realDir: string }[] = [];
  for (const name of (await readdir(root)).sort()) {
    if (name.startsWith(".")) continue;
    const st = await lstat(path.join(root, name));
    if (!st.isDirectory()) throw notAFolder(`config/skills/${name}`);
    out.push({ name, realDir: path.join(realRoot, name) });
  }
  return out;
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

/** Links the Library skills and the agent's bundled skills into `.claude/skills/` (spec §6.4, §10.3). One sync covers
 *  every prefix (`prefixes` from `LibraryIndex.linkPrefixes`, plus `<config>/skills`), so a removed skill's link goes
 *  while the agent's own real folders stay. Links point at the real folder. */
export async function linkSkills(
  workdir: string,
  library: { name: string; dir: string }[],
  bundled: { configDir: string; skills: { name: string; realDir: string }[] },
  opts: { checkOnly?: boolean; prefixes: string[] },
): Promise<void> {
  const parentRel = path.join(".claude", "skills");
  const parent = path.join(workdir, parentRel);
  // One link per name: a bundled skill would silently replace the Library skill the config lists.
  const libraryNames = new Set(library.map((s) => s.name));
  const clash = bundled.skills.find((s) => libraryNames.has(s.name));
  if (clash) {
    const diagnosis = `Skill ${clash.name} is both a Library skill and a bundled skill.`;
    throw new WorkspaceError(`${diagnosis} Fix it in Configure.`, "config", diagnosis);
  }
  await syncLinks(
    workdir,
    parentRel,
    [
      ...library.map((s) => ({
        name: s.name,
        target: s.dir,
        notLinkMessage: `${path.join(parent, s.name)} isn't a link to the skill; move it away.`,
      })),
      ...bundled.skills.map((s) => ({
        name: s.name,
        target: s.realDir,
        notLinkMessage: `${path.join(parent, s.name)} isn't a link to the bundled skill; move it away.`,
      })),
    ],
    {
      ...(opts.checkOnly ? { checkOnly: true } : {}),
      onlyUnder: [...opts.prefixes, path.join(await canon(bundled.configDir), "skills")],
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
