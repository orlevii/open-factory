import { chmod, rm } from "node:fs/promises";
import path from "node:path";
import { codexPermissions } from "@open-factory/shared";
import { linkSkills } from "../../workspace/links.ts";
import { WorkspaceError } from "../../workspace/safe-fs.ts";
import type { PreparedWorkspace, WorkspaceContext } from "../types.ts";
import { renderConfigToml } from "./config-toml.ts";
import { toCodexMcp } from "./mcp.ts";
import { renderRules } from "./rules.ts";

const SKILLS = path.join(".agents", "skills");
/** What a workspace's `.codex/` may not hold: Codex would load it over the factory's config (spec §13.2). */
const PROJECT_CONFIG = ["config.toml", "hooks.json", "rules"];

/** `<processDir>/AGENTS.md`: Codex's global instruction file, the analogue of Claude's `CLAUDE.md` in its config dir. */
export const codexContextFile = (processDir: string) => path.join(processDir, "AGENTS.md");

async function checkProjectConfig(ctx: WorkspaceContext): Promise<void> {
  for (const name of PROJECT_CONFIG) {
    if (await ctx.safe.entry(path.join(".codex", name)))
      throw new WorkspaceError(
        `Remove .codex/${name} from the workspace. Codex settings come from Configure.`,
        "config",
      );
  }
}

/**
 * Spec §8.1: the key never sits in the workspace. Docker: `auth.json` is only the empty file the bind mount lands on
 * (made here, owned by the agent's user rather than by Docker). Local: `auth.json` is a link to the key file, which
 * Codex writes through. Anything else the agent left at that path is replaced.
 */
async function placeCredentialFiles(
  ctx: Extract<WorkspaceContext, { checkOnly?: false }>,
  local: boolean,
): Promise<void> {
  for (const f of ctx.credentialFiles) {
    const rel = path.relative(ctx.workdir, f.mountTarget);
    if (rel.startsWith("..") || path.isAbsolute(rel))
      throw new WorkspaceError("A credential file belongs inside the workspace.", "config");
    const st = await ctx.safe.entry(rel);
    if (local) {
      if (st && !st.isSymbolicLink()) await rm(f.mountTarget, { recursive: true, force: true });
      await ctx.safe.link(rel, f.hostPath);
    } else if (st?.isSymbolicLink()) {
      await ctx.safe.removeLink(rel);
    } else if (st && !st.isFile()) {
      await rm(f.mountTarget, { recursive: true, force: true });
    } else if (st && st.size > 0) {
      // A file the agent left with content is only ever the empty mount point (the key is mounted over it).
      await ctx.safe.writeFile(rel, "", 0o600);
    }
    if (!local && !(await ctx.safe.entry(rel))) await ctx.safe.writeFile(rel, "", 0o600);
  }
}

/**
 * Codex's part of a workspace (spec §13.2), run at every start: the process's `CODEX_HOME` (`.codex-home/`, mode 0700) with a generated
 * `config.toml` and `rules/factory.rules`, its skills linked at `.agents/skills` (and `.codex-home/skills` emptied
 * but for `.system`), and a refusal of a workspace `.codex/` that would override them. The instructions file is
 * written by `Workspace` at `contextFile`. With `checkOnly` (a create's check) it only checks the skill links.
 * `auth.json` is the credential's (spec §8.1), not written here.
 */
export async function prepareCodexWorkspace(ctx: WorkspaceContext): Promise<PreparedWorkspace> {
  const { workdir, safe } = ctx;
  // This process's own `CODEX_HOME`: the owner's `.codex-home`, a branch's `.codex-home-<ref>`.
  const home = ctx.processDir;
  const homeRel = path.relative(workdir, home);
  const prepared = {
    env: { CODEX_HOME: home },
    skillsDir: path.join(workdir, SKILLS),
    configDir: home,
  };
  const linked = [
    ...ctx.skills.map((s) => ({ ...s, kind: "library" as const })),
    ...ctx.bundled.map((s) => ({ name: s.name, kind: "bundled" as const, dir: s.realDir })),
  ];
  const opts = { prefixes: ctx.skillPrefixes, dir: SKILLS };
  if (ctx.checkOnly) {
    await linkSkills(workdir, linked, { ...opts, checkOnly: true });
    return prepared;
  }
  await checkProjectConfig(ctx);
  const { doc, capabilities } = ctx.effective;
  // Translated before anything is written: a refused server leaves no config.toml.
  const mcp = toCodexMcp(capabilities.mcpServers, { url: ctx.mcpUrl });
  if (!mcp.ok) throw new WorkspaceError(mcp.issues.map((i) => i.message).join(" "), "config");
  const perms = codexPermissions.read(doc);
  await safe.mkdirp(homeRel);
  await chmod(home, 0o700);
  // Skills are scrubbed and relinked every start, so an agent can't plant one the factory never sees.
  await safe.emptyDir(path.join(homeRel, "skills"), { keep: [".system"] });
  // Nor can it plant a rule or a hook Codex would load beside the factory's own.
  await safe.emptyDir(path.join(homeRel, "rules"), { keep: ["factory.rules"] });
  await rm(path.join(home, "hooks.json"), { recursive: true, force: true });
  await linkSkills(workdir, linked, opts);
  await safe.writeFile(
    path.join(homeRel, "config.toml"),
    renderConfigToml({ webSearch: perms.webSearch, mcp: mcp.tables }),
  );
  await safe.writeFile(path.join(homeRel, "rules", "factory.rules"), renderRules(perms.forbidden));
  await placeCredentialFiles(ctx, ctx.effective.config.runtime === "local");
  return prepared;
}
