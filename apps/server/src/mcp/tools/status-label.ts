import type { AgentStatus } from "@open-factory/shared";

/**
 * How an agent is told a peer's status. `paused` only comes from a takeover (rate limits are `rate_limited`),
 * so it reads as why; every other status is shown as is. Agent-facing output only.
 */
export function statusLabel(status: AgentStatus): string {
  return status === "paused" ? "paused (a human has its browser)" : status;
}
