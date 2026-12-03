import type { HandbackReason, PausingFor } from "@open-factory/shared";
import type { TakeoverBackgroundTask, TakeoverRefusal } from "./errors.ts";

/**
 * A viewport takeover (spec §5.1-§5.2), in memory only: a human holds the agent's browser. `pausing` until the agent is
 * quiet (`pausingFor` names the first unmet condition), then `held`. Either phase holds every write and wake.
 */
export type TakeoverState = {
  /** The driver's `<@ref>` mention. */
  by: string;
  /** The driver's display name. */
  name: string;
  since: Date;
  phase: "pausing" | "held";
  pausingFor?: PausingFor;
  /** The non-ambient tasks a Stop and take over is stopping (`stop_task`), until it is held or refused `stop_failed`. */
  stopping?: { taskId: string; description: string }[];
  /** What a Stop and take over stopped, once recorded (`viewport_takeover.stoppedBackground`), for the hand-back notice. */
  stopped?: string[];
  /**
   * A takeover begun without Stop and take over that its driver then upgraded while pausing: its `viewport_takeover`
   * was recorded at begin, so what it stops is recorded as `viewport_tasks_stopped` once held, and a `stop_failed`
   * closes it with `viewport_handback{stop_failed}`.
   */
  upgraded?: boolean;
  /**
   * The self-started turns interrupted during this takeover (`viewport_turn_interrupted`), for the hand-back notice
   * (D33): kept on the takeover itself, so one that ended `stop_failed` never leaks into a later takeover's notice.
   */
  skipped: { at: Date; cron?: string }[];
  /** The handoff request this takeover answers. */
  requestId?: string;
  device?: string;
};

/**
 * How a takeover ended: a hand-back, or a refusal after it began (a Stop and take over whose tasks didn't stop), with
 * the tasks still live ("Couldn't stop <task>"; empty when they all stopped but the takeover couldn't be recorded).
 */
export type TakeoverEnded =
  | { reason: HandbackReason }
  | { refused: Extract<TakeoverRefusal, "stop_failed">; background: TakeoverBackgroundTask[] };
