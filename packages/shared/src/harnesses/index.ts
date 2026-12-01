import { z } from "zod";
import { CLAUDE_HARNESS } from "./claude.ts";

/** The harnesses the factory knows. An agent's or a profile's `harness` is one of these, required and fixed. */
export const harnessIdSchema = z.enum(["claude"], { error: "Use a harness id, like claude." });
export type HarnessId = z.infer<typeof harnessIdSchema>;

/** What a harness supports (spec §6.2): the UI, the tools and the instructions offer only these. */
export type HarnessCapabilities = {
  /** Tasks that outlive the turn and wake the agent (Waiting). */
  backgroundTasks: boolean;
  monitors: boolean;
  /** The harness's own subagents (the subagent card). */
  subagents: boolean;
  /** In-session crons (the crons popover, CronCreate in the instructions). */
  crons: boolean;
  /** Manual compact. */
  compaction: boolean;
  /** The harness's own command list in the composer. */
  slashCommands: boolean;
  interrupt: boolean;
  /** Per-credential limit status the factory can pause on. */
  rateLimitSignals: boolean;
  /** The harness reports denials the factory can show and forward. */
  permissionDenials: boolean;
  midTurnInput: "tool-boundary" | "steer";
  /** Turns the harness starts by itself (cron, task notification). */
  selfStartedTurns: boolean;
};

export type HarnessMeta = {
  id: HarnessId;
  /** "Claude Code": plain muted text in the UI, never bare "Claude". */
  label: string;
  capabilities: HarnessCapabilities;
  runtimes: readonly ("docker" | "local")[];
  credentialKinds: readonly string[];
  efforts: readonly string[];
  /** The harness-owned files in `config/`. */
  configFiles: readonly string[];
  /** The agent.yaml / profile.yaml keys only this harness takes, beyond the neutral set. */
  yamlKeys: readonly string[];
};

export const HARNESSES: Record<HarnessId, HarnessMeta> = { claude: CLAUDE_HARNESS };

/** The refusal of any write that changes an agent's or a profile's `harness`, for every actor (spec §16). */
export const HARNESS_FIXED = "An agent's harness can't change.";
