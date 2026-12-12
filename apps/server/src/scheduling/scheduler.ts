import type { Db, ScheduleRow } from "@open-factory/db";
import { countRuns, latestAtOrBefore, nextRun } from "@open-factory/shared";
import type { RuntimeLog } from "../agents/agent-runtime.ts";
import type { EventBus } from "../agents/event-bus.ts";
import type { EventStore } from "../agents/event-store.ts";
import type { AgentRuntimes } from "../agents/runtimes.ts";
import { deliveryTarget, parentsOfBranches } from "../branching/redirect.ts";
import { isDeadlock } from "../db-errors.ts";
import { type GuardResult, type LoopGuard, pairOf } from "../messaging/loop-guard.ts";
import { principalById } from "../principals/principal-store.ts";
import { SYSTEM } from "../principals/viewer.ts";
import { backoffMs, DUE_BATCH, LATE_MS, TICK_MAX_MS, TICK_MIN_MS } from "./limits.ts";
import type { ScheduleStore } from "./schedule-store.ts";

type Timer = ReturnType<typeof setTimeout>;

export interface SchedulerDeps {
  db: Db;
  store: Pick<EventStore, "pendingJoined">;
  schedules: ScheduleStore;
  loopGuard: LoopGuard;
  runtimes: Pick<AgentRuntimes, "deliver">;
  bus: Pick<EventBus, "publishAll">;
  log: RuntimeLog;
  /** The injected clock: every query passes this instant as a parameter, never Postgres `now()` (spec §7.3). */
  now: () => Date;
  setTimer?: (fn: () => void, ms: number) => Timer;
  clearTimer?: (t: Timer) => void;
  /**
   * Browser spec §11: the handoff sweep, started with every tick (at least once a minute) and run alongside it,
   * one at a time. It is never awaited by the tick: a failure is logged and never holds the schedules.
   */
  expireHandoffs?: (now: Date) => Promise<unknown>;
  /**
   * Chief of Staff spec §9.7: the form request expiry sweep, run with every tick like `expireHandoffs` (its own one at
   * a time, never awaited by the tick). It decides by the database's clock, so it takes no instant.
   */
  expireForms?: () => Promise<unknown>;
}

/** The result of the occurrence math of §8.1 step 3. */
export type Firing = { due: Date; missed: number; late: boolean; next: Date | null };

/**
 * `due` is the latest occurrence at or before now, `missed` the occurrences in `[next_run_at, now]` (capped at 1,000;
 * a one-shot is 1), `late` is "more than a minute after due", and `next` the first occurrence strictly after now.
 */
export function planFiring(row: ScheduleRow, now: Date): Firing {
  const runAt = row.runAt;
  if (!row.cron) {
    const due = runAt ?? now;
    return { due, missed: 1, late: now.getTime() - due.getTime() > LATE_MS, next: null };
  }
  const start = row.nextRunAt ?? now;
  const latest = latestAtOrBefore(row.cron, row.timezone, now);
  const due = latest && latest.getTime() >= start.getTime() ? latest : start;
  const missed = Math.max(1, countRuns(row.cron, row.timezone, start, now));
  return {
    due,
    missed,
    late: now.getTime() - due.getTime() > LATE_MS,
    next: nextRun(row.cron, row.timezone, now),
  };
}

type Outcome = { progress: boolean; handoff?: string; guard?: GuardResult };

/**
 * Factory schedules on a durable `next_run_at` and one in-process timer (S9 spec §7.3, §8). Each firing is one
 * transaction (agent row FOR SHARE, then the schedule `SKIP LOCKED`, then the message write); the hand-off to the
 * runtime happens after the commit and is never awaited inside it.
 */
export class Scheduler {
  private timer: Timer | undefined;
  private started = false;
  private stopped = false;
  private running: Promise<void> | undefined;
  private again = false;
  /** A `rearm()` arrived while a tick ran: the tick re-reads the earliest run once more before it settles. */
  private rearmWanted = false;
  private readonly rearms = new Set<Promise<unknown>>();
  /** What the ticks started and never await: the scheduled messages' hand-offs and the expiry sweeps. */
  private readonly background = new Set<Promise<unknown>>();
  /** The sweeps in flight, by name: a tick while one runs starts no second of it. */
  private readonly sweeping = new Map<string, Promise<unknown>>();
  private readonly setTimer: NonNullable<SchedulerDeps["setTimer"]>;
  private readonly clearTimer: NonNullable<SchedulerDeps["clearTimer"]>;

  constructor(private readonly d: SchedulerDeps) {
    this.setTimer = d.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = d.clearTimer ?? ((t) => clearTimeout(t));
  }

  /** Armed once at start (after boot reconciliation): the first tick finds whatever came due while the factory was down. */
  start(): void {
    if (this.started || this.stopped) return;
    this.started = true;
    this.arm(0);
  }

  /** The closing latch: no new tick; a tick in progress finishes its transaction and skips its hand-offs. */
  stop(): void {
    this.stopped = true;
    if (this.timer) this.clearTimer(this.timer);
    this.timer = undefined;
  }

  /** After a committed change: recompute the timer. A no-op before `start()` and after `stop()`. */
  rearm(): void {
    if (!this.started || this.stopped) return;
    if (this.running) {
      this.rearmWanted = true;
      return;
    }
    const p = this.rearmFromDb();
    this.rearms.add(p);
    void p.finally(() => this.rearms.delete(p));
  }

  /** Resolves when no tick is running and every hand-off and sweep of the ticks so far has settled. */
  async idle(): Promise<void> {
    for (;;) {
      await this.running;
      if (this.background.size) await Promise.allSettled([...this.background]);
      if (this.rearms.size) await Promise.allSettled([...this.rearms]);
      if (!this.running && !this.background.size && !this.rearms.size) return;
    }
  }

  /** One tick; a tick requested while one runs is run right after it (never overlapped). Never rejects. */
  tick(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.loop().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async loop(): Promise<void> {
    let progress = false;
    do {
      this.again = false;
      try {
        progress = await this.runTick();
      } catch (err) {
        progress = false;
        this.d.log.error({ err }, "a scheduler tick failed");
      }
    } while (this.again && !this.stopped);
    // A rearm() that came in during the read below would be dropped (`running` is still set): read again if so.
    do {
      this.rearmWanted = false;
      await this.rearmAfterTick(progress);
    } while (this.rearmWanted && !this.stopped);
  }

  private arm(ms: number): void {
    if (this.stopped) return;
    if (this.timer) this.clearTimer(this.timer);
    this.timer = this.setTimer(() => {
      this.timer = undefined;
      void this.tick();
    }, ms);
  }

  /** `clamp(earliest - now, progress ? 0 : TICK_MIN_MS, TICK_MAX_MS)`; 60 s when nothing is scheduled. */
  private async rearmAfterTick(progress: boolean): Promise<void> {
    if (this.stopped) return;
    let ms = TICK_MAX_MS;
    try {
      const at = await this.d.schedules.earliest(this.d.db);
      if (at) ms = at.getTime() - this.d.now().getTime();
    } catch (err) {
      this.d.log.error({ err }, "re-arming the scheduler failed");
    }
    this.arm(Math.min(Math.max(ms, progress ? 0 : TICK_MIN_MS), TICK_MAX_MS));
  }

  private async rearmFromDb(): Promise<void> {
    try {
      const at = await this.d.schedules.earliest(this.d.db);
      if (this.stopped || this.running) return;
      const ms = at ? at.getTime() - this.d.now().getTime() : TICK_MAX_MS;
      this.arm(Math.min(Math.max(ms, 0), TICK_MAX_MS));
    } catch (err) {
      this.d.log.error({ err }, "re-arming the scheduler failed");
    }
  }

  /** Returns whether any schedule made progress (fired, advanced, skipped for an archived target, or was removed). */
  private async runTick(): Promise<boolean> {
    const now = this.d.now();
    const handoffs = this.d.expireHandoffs;
    this.sweep("handoff", handoffs && (() => handoffs(now)));
    this.sweep("form", this.d.expireForms);
    const due = await this.d.schedules.dueIds(this.d.db, now, DUE_BATCH);
    let progress = false;
    for (const s of due) {
      if (this.stopped) break;
      const o = await this.fire(s.id, s.targetAgentId);
      if (o.progress) progress = true;
      if (o.handoff) this.handOff(o.handoff);
    }
    // A full batch: the rest fire on the immediately following tick.
    if (due.length === DUE_BATCH && progress) this.again = true;
    return progress;
  }

  private async fire(id: string, targetAgentId: string): Promise<Outcome> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const o = await this.fireOnce(id, targetAgentId);
        if (o.progress) this.d.bus.publishAll({ type: "schedules_changed" });
        if (o.guard) this.d.loopGuard.afterCommit([o.guard]);
        return o;
      } catch (err) {
        lastErr = err;
        if (!isDeadlock(err)) break;
      }
    }
    await this.fail(id, lastErr);
    return { progress: false };
  }

  private async fail(id: string, err: unknown): Promise<void> {
    this.d.log.error({ err, schedule: id }, "firing a schedule failed");
    try {
      const now = this.d.now();
      const [row] = await this.d.schedules
        .recordById(this.d.db, id, SYSTEM)
        .then((r) => (r ? [r] : []));
      const failCount = row?.failCount ?? 0;
      await this.d.schedules.recordFailure(
        this.d.db,
        id,
        failCount,
        new Date(now.getTime() + backoffMs(failCount)),
      );
    } catch (e) {
      this.d.log.error({ err: e, schedule: id }, "recording a firing failure failed");
    }
  }

  private async fireOnce(id: string, targetAgentId: string): Promise<Outcome> {
    const now = this.d.now();
    const out = await this.d.db.transaction(async (tx): Promise<Outcome> => {
      // B3 §8.3: a branch target's parent is locked with it, for the redirect.
      const locked = await this.d.schedules.lockAgents(tx, [
        { id: targetAgentId, mode: "share" },
        ...(await parentsOfBranches(tx, [targetAgentId])).map((id) => ({
          id,
          mode: "share" as const,
        })),
      ]);
      const target = locked.find((a) => a.id === targetAgentId);
      const row = await this.d.schedules.lockForFiring(tx, id);
      if (!row) return { progress: false };
      const stillDue =
        !row.deletedAt &&
        !row.pausedAt &&
        row.nextRunAt !== null &&
        row.nextRunAt.getTime() <= now.getTime() &&
        (!row.retryAt || row.retryAt.getTime() <= now.getTime()) &&
        row.targetAgentId === targetAgentId;
      if (!stillDue || !target) return { progress: false };
      if (target.terminatedAt) {
        // Cannot happen (termination deletes its schedules); if read, delete the schedule.
        await this.d.schedules.update(tx, row.id, {
          deletedAt: now,
          nextRunAt: null,
          updatedAt: now,
        });
        return { progress: true };
      }
      let f: Firing;
      try {
        f = planFiring(row, now);
      } catch (err) {
        // croner threw on a stored expression: pause it so it can't spin every tick.
        this.d.log.error(
          { err, schedule: id },
          "a stored cron pattern can't be evaluated; pausing it",
        );
        await this.d.schedules.update(tx, row.id, { pausedAt: now, updatedAt: now });
        return { progress: true };
      }
      const base = { nextRunAt: f.next, failCount: 0, retryAt: null, updatedAt: now };
      // B3 §8.3: an archived branch's firing goes to its live parent, marked; any other archived target is skipped.
      const to = target.archivedAt
        ? await deliveryTarget(tx, target.id)
        : { toId: target.id, redirectedFrom: undefined };
      if (target.archivedAt && !to.redirectedFrom) {
        // Q9, R5: no row, `last_fired_at` unchanged; the schedule stays and moves on.
        await this.d.schedules.update(tx, row.id, base);
        return { progress: true };
      }
      await this.d.schedules.update(tx, row.id, { ...base, lastFiredAt: now });
      // I8 §6.3: an agent-authored firing into another agent counts toward the pair; only a new row is checked.
      const author =
        (await principalById(tx, row.bodyAuthorId))?.kind === "agent"
          ? row.bodyAuthorId
          : undefined;
      let guard: GuardResult | undefined;
      if (author && author !== to.toId)
        await this.d.loopGuard.lockPairs(tx, [pairOf(author, to.toId)]);
      const msg = await this.d.schedules.upsertFiring(
        tx,
        {
          schedule: row,
          due: f.due,
          missed: f.missed,
          late: f.late,
          now,
          ...(to.redirectedFrom ? { redirect: { toId: to.toId, from: to.redirectedFrom } } : {}),
        },
        author && author !== to.toId
          ? async () => {
              guard = await this.d.loopGuard.check(tx, author, to.toId);
              return guard.held ? { holdId: guard.holdId } : undefined;
            }
          : undefined,
      );
      return {
        progress: true,
        ...(msg ? { handoff: msg } : {}),
        ...(guard?.held ? { guard } : {}),
      };
    });
    return out;
  }

  /** An expiry sweep (`what` requests), alongside the tick: never awaited by it, never thrown, one of each at a time. */
  private sweep(what: "handoff" | "form", expire: (() => Promise<unknown>) | undefined): void {
    if (!expire || this.sweeping.has(what) || this.stopped) return;
    const p = (async () => expire())()
      .catch((err: unknown) => this.d.log.error({ err }, `expiring ${what} requests failed`))
      .finally(() => {
        this.sweeping.delete(what);
        this.background.delete(p);
      });
    this.sweeping.set(what, p);
    this.background.add(p);
  }

  /** After the commit: hand the row to its runtime. Never awaited by the tick, never thrown, skipped once stopped. */
  private handOff(messageId: string): void {
    if (this.stopped) return;
    const p = (async () => {
      // Pending only: a boot wake or `init()` may have delivered it since, and a rejected row goes nowhere.
      const row = await this.d.store.pendingJoined(messageId);
      if (!row || this.stopped) return;
      await this.d.runtimes.deliver(row, "agent", "scheduled");
    })().catch((err: unknown) =>
      this.d.log.error({ err, message: messageId }, "handing a scheduled message over failed"),
    );
    this.background.add(p);
    void p.finally(() => this.background.delete(p));
  }
}
