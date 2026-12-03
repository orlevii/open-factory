import type { AgentStatus } from "./agents.ts";

export interface StatusInputs {
  terminated: boolean;
  errored: boolean;
  attempting: boolean;
  working: boolean;
  credentialPaused: boolean;
  hasPendingWork: boolean;
  queuedWake: boolean;
  processRunning: boolean;
  /** A live, non-ambient agent-kind background task not awaited while a turn is open. */
  agentTasks: boolean;
  /** A live, non-ambient shell, monitor or other background task not awaited while a turn is open. */
  otherTasks: boolean;
  /** A human holds the agent's browser (a viewport takeover), pausing or held. */
  takeover: boolean;
}

/** The one owner of status precedence (spec §8.1). */
export function statusOf(i: StatusInputs): AgentStatus {
  if (i.terminated) return "terminated";
  if (i.errored && !i.attempting) return "errored";
  if (i.takeover) return "paused";
  if (i.working || (i.processRunning && i.agentTasks)) return "working";
  if (i.credentialPaused && (i.processRunning || i.hasPendingWork || i.queuedWake))
    return "rate_limited";
  if (i.queuedWake) return "queued";
  if (i.attempting) return "working";
  if (i.processRunning && i.otherTasks) return "waiting";
  if (i.processRunning) return "idle";
  return "hibernated";
}
