import path from "node:path";

/** `<home>/agents/<ref>`: everything one agent owns. */
export const agentDir = (factoryHome: string, ref: string) => path.join(factoryHome, "agents", ref);
/** The agent's working directory, what it runs in. */
export const agentWorkdir = (factoryHome: string, ref: string) =>
  path.join(agentDir(factoryHome, ref), "workspace");
/** The agent's configuration files (agent.yaml, AGENTS.md, settings.json, mcp.json, skills/). */
export const agentConfigDir = (factoryHome: string, ref: string) =>
  path.join(agentDir(factoryHome, ref), "config");
/** Claude Code's own config dir (CLAUDE_CONFIG_DIR) inside the workdir. */
export const claudeConfigDir = (workdir: string) => path.join(workdir, ".claude-config");

/** Factory-owned per-agent state. Outside the workdir: the agent can't write it, and it is never mounted whole. */
export const agentStateDir = (factoryHome: string, ref: string) =>
  path.join(factoryHome, "state", "agents", ref);

/** The agent's built-in browser profile (Chromium user data). Under state, never in the workdir. */
export const browserProfileDir = (factoryHome: string, ref: string) =>
  path.join(agentStateDir(factoryHome, ref), "browser-profile");
/** The browser's token and proxy.conf, mounted read-only into its container. */
export const browserRunDir = (factoryHome: string, ref: string) =>
  path.join(agentStateDir(factoryHome, ref), "browser-run");
/** The inner Docker's data folder (`/var/lib/docker`) of a Docker inside agent. Under state, never in the workdir. */
export const dockerDataDir = (factoryHome: string, ref: string) =>
  path.join(agentStateDir(factoryHome, ref), "docker");
/** The agent's tools folder (mise installs, caches), bound read-write at `/opt/factory/tools`. Under state, never in the workdir. */
export const toolsDir = (factoryHome: string, ref: string) =>
  path.join(agentStateDir(factoryHome, ref), "tools");

/** `<home>/kits`: every kit's folder (spec §5.1). Never mounted. */
export const kitsDir = (factoryHome: string) => path.join(factoryHome, "kits");
/** `<home>/kits/<name>`: one kit (kit.yaml, mcp.json, skills/). */
export const kitDir = (factoryHome: string, name: string) => path.join(kitsDir(factoryHome), name);
