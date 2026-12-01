import type { ConfigDoc } from "../config.ts";
import type { ProfileIssue } from "../profiles.ts";
import { CLAUDE_HARNESS, claudePermissions } from "./claude.ts";
import { CODEX, codexPermissions } from "./codex.ts";
import type { CredentialKind } from "./credential-kind.ts";

import { type HarnessId, harnessIdSchema } from "./id.ts";

export {
  CODEX,
  CODEX_IGNORED,
  type CodexPerms,
  codexEfforts,
  codexPermissions,
} from "./codex.ts";
export { type HarnessId, harnessIdSchema };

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
  credentialKinds: readonly CredentialKind[];
  efforts: readonly string[];
  /** The harness-owned files in `config/`. */
  configFiles: readonly string[];
  /** The agent.yaml / profile.yaml keys only this harness takes, beyond the neutral set. */
  yamlKeys: readonly string[];
};

/**
 * What a harness's permissions are and when an edit loosens them (spec §9.1-9.2). `read` takes the permission-bearing
 * parts of a config; `loosens` names every restriction `after` lacks that `before` had, as issues against the
 * config files: a `profile.yaml` issue is written for whichever yaml the target is (the caller relabels it).
 */
export type PermissionPolicy<C> = {
  read(files: ConfigDoc): C;
  loosens(before: C, after: C): ProfileIssue[];
};

export const HARNESSES: Record<HarnessId, HarnessMeta> = {
  claude: CLAUDE_HARNESS,
  codex: CODEX,
};

export const HARNESS_POLICIES: Record<HarnessId, PermissionPolicy<unknown>> = {
  claude: claudePermissions,
  codex: codexPermissions,
};

/** The refusal of any write that changes an agent's or a profile's `harness`, for every actor (spec §16). */
export const HARNESS_FIXED = "An agent's harness can't change.";
export * from "./api.ts";

/**
 * The refusal of a credential that isn't for the agent's harness (spec §8): `who` is `@<handle>` for an agent, or
 * "this profile". Labels come from the registry, never a harness name written out.
 */
export const credentialHarnessMismatch = (
  credential: string,
  credentialHarness: HarnessId,
  agentHarness: HarnessId,
  who: string,
): string =>
  `${credential} is a ${HARNESSES[credentialHarness].label} credential, but ${who} runs ${HARNESSES[agentHarness].label}.`;
