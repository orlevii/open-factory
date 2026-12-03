import type { PausingFor } from "@open-factory/shared";

/**
 * A viewport takeover (spec §5.1-§5.2), in memory only: a human holds the agent's browser. `pausing` until the agent is
 * quiet (`pausingFor` names the first unmet condition), then `held`. Either phase holds every write and wake.
 */
export type TakeoverState = {
  /** The driver's `<@ref|handle>` mention. */
  by: string;
  /** The driver's display name. */
  name: string;
  since: Date;
  phase: "pausing" | "held";
  pausingFor?: PausingFor;
  /** The task ids a Stop and take over is stopping (Task 1.4). */
  stopping?: string[];
  /** The handoff request this takeover answers. */
  requestId?: string;
  device?: string;
};
