import { MCP_SECRET_MSG, planMcpSecrets } from "@brownie/shared";

/** A server the generated config leaves out (spec §5.5): the agent still starts, and the start posts it as a notice. */
export type McpLeftOut = { server: string; message: string };

/**
 * Claude's `.mcp.json` (spec §5.5). A stdio server whose env references a granted secret as a whole value runs under
 * `bwn run` (the absolute `bwnPath`), which injects every granted secret; a renamed reference becomes `--env T=S`,
 * and each such env entry is removed. A server that references a secret anywhere else is left out and reported.
 * Every other server, and non-secret `${…}` references, are copied as they are.
 *
 * The `brownie` server's header keeps the literal placeholder: Claude expands it from the process env (no secret on disk).
 */
export function buildMcpJson(
  agentMcp: { mcpServers: Record<string, unknown> },
  brownie: { url: string },
  o: { bwnPath: string; secretNames: ReadonlySet<string> },
): { json: { mcpServers: Record<string, unknown> }; leftOut: McpLeftOut[] } {
  const mcpServers: Record<string, unknown> = {};
  const leftOut: McpLeftOut[] = [];
  for (const [server, entry] of Object.entries(agentMcp.mcpServers)) {
    // The built-in `brownie` entry below replaces a user's of that name: never classified, never reported.
    if (server === "brownie") continue;
    const plan = planMcpSecrets(entry, o.secretNames);
    if (plan.kind === "plain") mcpServers[server] = entry;
    else if (plan.kind === "refused")
      leftOut.push({ server, message: MCP_SECRET_MSG[plan.reason] });
    else {
      // `wrap` is only planned for an object with a string `command` (planMcpSecrets).
      const e = entry as { command: string; args?: unknown[]; env?: Record<string, unknown> };
      const drop = new Set(plan.dropEnv);
      mcpServers[server] = {
        ...e,
        command: o.bwnPath,
        args: [
          "run",
          ...plan.aliases.flatMap(([t, s]) => ["--env", `${t}=${s}`]),
          "--",
          e.command,
          ...(Array.isArray(e.args) ? e.args : []),
        ],
        env: Object.fromEntries(Object.entries(e.env ?? {}).filter(([k]) => !drop.has(k))),
      };
    }
  }
  return {
    json: {
      mcpServers: {
        ...mcpServers,
        brownie: {
          type: "http",
          url: brownie.url,
          headers: { Authorization: "Bearer ${BROWNIE_AGENT_TOKEN}" },
        },
      },
    },
    leftOut,
  };
}
