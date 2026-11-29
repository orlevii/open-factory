import type { AgentRow } from "@open-factory/db";
import type { AgentRunConfig } from "../agents/config-resolver.ts";

/**
 * Whether an agent holds the spawn tools (spec §7.1): a live persistent agent whose `may_spawn` lists templates.
 * `config` is the effective config: `started` for the running process, the one being prepared at a start (spec §6.2).
 */
export const maySpawn = (
  a: Pick<AgentRow, "kind" | "archivedAt" | "terminatedAt">,
  config: Pick<AgentRunConfig, "maySpawn">,
) => a.kind === "persistent" && !a.archivedAt && !a.terminatedAt && config.maySpawn.length > 0;
