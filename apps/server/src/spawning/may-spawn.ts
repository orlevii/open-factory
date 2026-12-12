import type { AgentRow } from "@open-factory/db";
import type { AgentRunConfig } from "../agents/config-resolver.ts";

/**
 * Whether an agent holds the spawn tools (spec §7.1): a live persistent agent or branch (its config is its parent's) that isn't a Chief of Staff (it never spawns) whose `may_spawn` lists profiles.
 * `config` is the effective config: `started` for the running process, the one being prepared at a start (spec §6.2).
 */
export const maySpawn = (
  a: Pick<AgentRow, "kind" | "archivedAt" | "terminatedAt" | "chiefOfStaff">,
  config: Pick<AgentRunConfig, "maySpawn">,
) =>
  (a.kind === "persistent" || a.kind === "branch") &&
  !a.chiefOfStaff &&
  !a.archivedAt &&
  !a.terminatedAt &&
  config.maySpawn.length > 0;
