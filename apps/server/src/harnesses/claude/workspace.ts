import path from "node:path";
import {
  checkAgentFrontmatter,
  checkProjectSettings,
  scrubAgentFolders,
} from "../../workspace/agent-folders.ts";
import { linkSkills } from "../../workspace/links.ts";
import { buildMcpJson } from "../../workspace/mcp.ts";
import { claudeConfigDir } from "../../workspace/paths.ts";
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
  const configDir = claudeConfigDir(workdir);
  const configRel = path.relative(workdir, configDir);
  const env = { CLAUDE_CONFIG_DIR: configDir, DISABLE_AUTOUPDATER: "1" };
  const prepared = { env, skillsDir: path.join(workdir, ".claude", "skills"), configDir };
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
  await scrubAgentFolders(workdir);
  await checkProjectSettings(workdir);
  await checkAgentFrontmatter(workdir, new Set([...ctx.skills, ...ctx.bundled].map((s) => s.name)));
  const { config, doc } = ctx.effective;
  const settings = buildSettings({
    tpl: doc.settings,
    handle: ctx.handle,
    workdir,
    permissionMode: config.permissionMode,
    grantedPaths: ctx.grants.map((g) => g.hostPath),
    mcpUrl: ctx.mcpUrl,
    ...(ctx.inheritedDeny ? { inherited: ctx.inheritedDeny } : {}),
  });
  await safe.writeFile(path.join(configRel, "settings.json"), JSON.stringify(settings, null, 2));
  await safe.writeFile(
    ".mcp.json",
    // The effective MCP servers (spec §7.2): the default kit's, the kits', the agent's own; the last wins per name.
    JSON.stringify(
      buildMcpJson(
        {
          mcpServers: Object.fromEntries(
            ctx.effective.capabilities.mcpServers.map((e) => [e.key, e.value]),
          ),
        },
        { url: ctx.mcpUrl },
      ),
      null,
      2,
    ),
  );
  return prepared;
}
