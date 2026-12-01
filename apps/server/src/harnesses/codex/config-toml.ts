import { stringify } from "smol-toml";
import type { CodexMcpServer } from "./mcp.ts";

const OFF_FEATURES = [
  "plugins",
  "remote_plugin",
  "apps",
  "goals",
  "image_generation",
  "browser_use",
  "computer_use",
  "memories",
] as const;

/**
 * The whole `<CODEX_HOME>/config.toml` (spec §13.2), generated, never merged. It holds no secret: MCP tables name env
 * vars (`env_vars`, `bearer_token_env_var`), never their values.
 */
export function renderConfigToml(i: {
  webSearch: "live" | "disabled";
  mcp: Record<string, CodexMcpServer>;
}): string {
  return stringify({
    approval_policy: "never",
    sandbox_mode: "danger-full-access",
    cli_auth_credentials_store: "file",
    web_search: i.webSearch,
    history: { persistence: "none" },
    shell_environment_policy: { inherit: "all", ignore_default_excludes: true },
    features: Object.fromEntries(OFF_FEATURES.map((f) => [f, false])),
    mcp_servers: i.mcp,
  });
}
