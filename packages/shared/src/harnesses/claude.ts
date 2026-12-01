import type { HarnessMeta } from "./index.ts";

/** Claude Code (spec §6.2): what the factory knows of it without running it. */
export const CLAUDE_HARNESS: HarnessMeta = {
  id: "claude",
  label: "Claude Code",
  capabilities: {
    backgroundTasks: true,
    monitors: true,
    subagents: true,
    crons: true,
    compaction: true,
    slashCommands: true,
    interrupt: true,
    rateLimitSignals: true,
    permissionDenials: true,
    midTurnInput: "tool-boundary",
    selfStartedTurns: true,
  },
  runtimes: ["docker", "local"],
  credentialKinds: ["oauth_token", "api_key"],
  efforts: ["low", "medium", "high", "xhigh", "max"],
  configFiles: ["settings.json"],
  yamlKeys: ["permission_mode"],
};
