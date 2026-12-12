/** The `brownie` server's header keeps the literal placeholder: Claude expands it from the process env (no secret on disk). */
export function buildMcpJson(
  agentMcp: { mcpServers: Record<string, unknown> },
  brownie: { url: string },
): {
  mcpServers: Record<string, unknown>;
} {
  return {
    mcpServers: {
      ...agentMcp.mcpServers,
      brownie: {
        type: "http",
        url: brownie.url,
        headers: { Authorization: "Bearer ${BROWNIE_AGENT_TOKEN}" },
      },
    },
  };
}
