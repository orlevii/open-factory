import path from "node:path";
import {
  checkAgentFrontmatter,
  checkProjectSettings,
  scrubAgentFolders,
} from "../../workspace/agent-folders.ts";
import { linkSkills } from "../../workspace/links.ts";
import { buildMcpJson } from "../../workspace/mcp.ts";
import { buildSettings } from "../../workspace/settings.ts";
import type { PreparedWorkspace, WorkspaceContext } from "../types.ts";

/**
 * Claude Code's part of a workspace (spec §6.2, §9): its skills in `.claude/skills`, the scrub and checks of its
 * folders, `.claude-config/settings.json` and `.mcp.json`. The neutral steps (folders, projects, mounts, the
 * instructions) stay in `Workspace`. With `checkOnly` (a create's check) it only checks the skill links.
 *
 * Credential files (`CredentialDelivery.files`) are not written here: `buildAgentEnv` ignores them today, and Claude
 * Code's credentials are env only. A harness that delivers files would write them in its own `prepareWorkspace`.
 */
export async function prepareClaudeWorkspace(ctx: WorkspaceContext): Promise<PreparedWorkspace> {
  const { workdir, safe } = ctx;
  const configDir = ctx.processDir;
  const configRel = path.relative(workdir, configDir);
  const env = { CLAUDE_CONFIG_DIR: configDir, DISABLE_AUTOUPDATER: "1" };
  const prepared = {
    env,
    skillsDir: path.join(workdir, ".claude", "skills"),
    configDir,
    mcpLeftOut: [],
  };
  const linked = [
    ...ctx.skills.map((s) => ({ ...s, kind: "library" as const })),
    ...ctx.bundled.map((s) => ({ name: s.name, kind: "bundled" as const, dir: s.realDir })),
  ];
  if (ctx.checkOnly) {
    await linkSkills(workdir, linked, { checkOnly: true, prefixes: ctx.skillPrefixes });
    return prepared;
  }
  // Spec 7.3 step 3, in this order: link the skills, then check and scrub the agent's own folders.
  await linkSkills(workdir, linked, { prefixes: ctx.skillPrefixes });
  await scrubAgentFolders(workdir, configRel);
  await checkProjectSettings(workdir);
  await checkAgentFrontmatter(workdir, new Set([...ctx.skills, ...ctx.bundled].map((s) => s.name)));
  const { config, doc } = ctx.effective;
  const settings = buildSettings({
    own: doc.settings,
    handle: ctx.handle,
    workdir,
    permissionMode: config.permissionMode,
    grantedPaths: ctx.grants.map((g) => g.hostPath),
    mcpUrl: ctx.mcpUrl,
    bwnPath: ctx.bwnPath,
  });
  await safe.writeFile(path.join(configRel, "settings.json"), JSON.stringify(settings, null, 2));
  // The effective MCP servers (spec §7.2): the default kit's, the kits', the agent's own; the last wins per name.
  // Spec §5.5: one referencing a granted secret (the effective env's secret entries) runs under `bwn run`, or is left out.
  const mcp = buildMcpJson(
    {
      mcpServers: Object.fromEntries(
        ctx.effective.capabilities.mcpServers.map((e) => [e.key, e.value]),
      ),
    },
    { url: ctx.mcpUrl },
    {
      bwnPath: ctx.bwnPath,
      secretNames: new Set(
        ctx.effective.capabilities.env.filter((e) => e.value.kind === "secret").map((e) => e.key),
      ),
    },
  );
  // Only when it differs: a second process of the workspace must not rewrite what the first one has loaded.
  await safe.writeFileIfChanged(".mcp.json", JSON.stringify(mcp.json, null, 2));
  return { ...prepared, mcpLeftOut: mcp.leftOut };
}
