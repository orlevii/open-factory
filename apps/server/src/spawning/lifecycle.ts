// Ephemeral agent lifecycle timings (spec §10.1).
export const EPHEMERAL_TTL_MS = 3 * 24 * 3_600_000;
export const WORKSPACE_GRACE_MS = 3 * 24 * 3_600_000;
/** B3 §8.1: a branch idle this long is archived by the factory. */
export const BRANCH_IDLE_MS = 24 * 3_600_000;
export const SWEEP_INTERVAL_MS = 10 * 60_000;
