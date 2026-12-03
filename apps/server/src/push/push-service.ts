import { type Db, schema } from "@open-factory/db";
import { type Burst, burstsOf, burstUrl, viewShows } from "@open-factory/shared";
import { and, eq, gt, notInArray } from "drizzle-orm";
import type { AgentService } from "../agents/agent-service.ts";
import type { EventBus } from "../agents/event-bus.ts";
import type { EventStore } from "../agents/event-store.ts";
import { notifyPage } from "./notify-page.ts";
import type { Presence } from "./presence.ts";
import type { PushSender } from "./sender.ts";

type Log = {
  warn(o: object, msg?: string): void;
  error(o: object, msg?: string): void;
};
type Deps = {
  db: Db;
  store: EventStore;
  agents: AgentService;
  bus: EventBus;
  presence: Presence;
  sender: PushSender;
  now: () => Date;
  log: Log;
};

/** The host of a push endpoint: the only part of it that is ever logged. */
const hostOf = (endpoint: string): string => {
  try {
    return new URL(endpoint).host;
  } catch {
    return "unknown";
  }
};

/**
 * Pushes a user's new notification bursts to all their devices, except a burst that one of their visible windows
 * shows (spec §5, Slack model): that one is suppressed on every device. A burst is new when any of its ids was not
 * seen before; what was sent or suppressed is recorded as seen either way, so a later id pushes again.
 */
export class PushService {
  private unsubscribe: (() => void) | undefined;
  private stopped = false;
  /** Users with a run in flight, and those that asked for another run meanwhile (at most one trailing run). */
  private readonly active = new Set<string>();
  private readonly trailing = new Set<string>();
  private readonly flights = new Set<Promise<void>>();

  constructor(private readonly d: Deps) {}

  start(): void {
    this.stopped = false;
    this.unsubscribe ??= this.d.bus.tap((userId, m) => {
      if (m.type !== "inbox_changed") return;
      if (userId !== null) this.schedule(userId);
      else this.track(this.scheduleAll());
    });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    await this.idle();
  }

  /** Resolves when no run is in flight or queued. */
  async idle(): Promise<void> {
    while (this.flights.size > 0) await Promise.allSettled([...this.flights]);
  }

  /** What is unread now counts as seen: a device that subscribes is not sent what was already waiting. */
  async baseline(userId: string): Promise<void> {
    const page = await notifyPage(this.d, userId);
    await this.record(userId, live(burstsOf(page)));
  }

  async run(userId: string): Promise<void> {
    const { db, now } = this.d;
    const subs = await db
      .select({
        id: schema.pushSubscriptions.id,
        endpoint: schema.pushSubscriptions.endpoint,
        p256dh: schema.pushSubscriptions.p256dh,
        auth: schema.pushSubscriptions.auth,
        timeZone: schema.pushSubscriptions.timeZone,
      })
      .from(schema.pushSubscriptions)
      .innerJoin(schema.sessions, eq(schema.sessions.id, schema.pushSubscriptions.sessionId))
      .where(
        and(eq(schema.pushSubscriptions.userId, userId), gt(schema.sessions.expiresAt, now())),
      );
    if (subs.length === 0) return;

    const page = await notifyPage(this.d, userId);
    const zones = [...new Set(subs.map((s) => s.timeZone))];
    const copy = new Map(
      zones.map((zone) => [
        zone,
        new Map(
          live(
            burstsOf(page, {
              now: now().getTime(),
              ...(zone ? { timeZone: zone } : {}),
            }),
          ).map((b) => [b.key, b]),
        ),
      ]),
    );
    // Ids and keys do not depend on the zone: any zone's list says which bursts are new.
    const fresh = await this.record(userId, [...(copy.values().next().value?.values() ?? [])]);
    const views = this.d.presence.visibleViews(userId);
    const due = fresh.filter(
      ({ shownOn }) => shownOn === undefined || !views.some((v) => viewShows(v, shownOn)),
    );
    if (due.length === 0) return;

    const sends = due.flatMap((burst) =>
      subs.flatMap((sub) => {
        const b = copy.get(sub.timeZone)?.get(burst.key);
        return b && sub.p256dh && sub.auth ? [{ sub, b }] : [];
      }),
    );
    await Promise.allSettled(
      sends.map(async ({ sub, b }) => {
        const target = {
          endpoint: sub.endpoint,
          p256dh: sub.p256dh as string,
          auth: sub.auth as string,
        };
        const payload = {
          title: b.title,
          body: b.body,
          tag: b.tag,
          key: b.key,
          url: burstUrl(b.open),
          itemIds: b.itemIds,
        };
        try {
          const { status } = await this.d.sender.send(target, payload);
          if (status === 404 || status === 410) {
            await db
              .delete(schema.pushSubscriptions)
              .where(eq(schema.pushSubscriptions.id, sub.id));
          } else if (status >= 200 && status < 300) {
            await db
              .update(schema.pushSubscriptions)
              .set({ lastNotifiedAt: now() })
              .where(eq(schema.pushSubscriptions.id, sub.id));
          } else {
            this.d.log.warn({ status, host: hostOf(sub.endpoint) }, "web push: delivery refused");
          }
        } catch (err) {
          this.d.log.warn(
            { host: hostOf(sub.endpoint), err: err instanceof Error ? err.name : "error" },
            "web push: delivery failed",
          );
        }
      }),
    );
  }

  /**
   * Writes each live burst's ids as seen, drops the rows of bursts that are gone, and returns the bursts with an id
   * not seen before (all of them when the key has no row), in one transaction.
   */
  private async record(userId: string, bursts: Burst[]): Promise<Burst[]> {
    const { pushBursts } = schema;
    return this.d.db.transaction(async (tx) => {
      const rows = await tx.select().from(pushBursts).where(eq(pushBursts.userId, userId));
      const seen = new Map(rows.map((r) => [r.key, new Set(r.seenIds)]));
      const fresh = bursts.filter((b) => {
        const known = seen.get(b.key);
        return !known || idsOf(b).some((id) => !known.has(id));
      });
      for (const b of bursts) {
        await tx
          .insert(pushBursts)
          .values({ userId, key: b.key, seenIds: idsOf(b) })
          .onConflictDoUpdate({
            target: [pushBursts.userId, pushBursts.key],
            set: { seenIds: idsOf(b) },
          });
      }
      const keys = bursts.map((b) => b.key);
      await tx
        .delete(pushBursts)
        .where(
          and(
            eq(pushBursts.userId, userId),
            keys.length > 0 ? notInArray(pushBursts.key, keys) : undefined,
          ),
        );
      return fresh;
    });
  }

  /** One run in flight per user, plus one trailing run for what changed meanwhile. */
  private schedule(userId: string): void {
    if (this.stopped) return;
    if (this.active.has(userId)) {
      this.trailing.add(userId);
      return;
    }
    this.active.add(userId);
    this.track(
      (async () => {
        try {
          do {
            this.trailing.delete(userId);
            try {
              await this.run(userId);
            } catch (err) {
              this.d.log.error({ err, userId }, "web push: run failed");
            }
          } while (this.trailing.has(userId) && !this.stopped);
        } finally {
          this.active.delete(userId);
          this.trailing.delete(userId);
        }
      })(),
    );
  }

  private async scheduleAll(): Promise<void> {
    try {
      const rows = await this.d.db
        .selectDistinct({ userId: schema.pushSubscriptions.userId })
        .from(schema.pushSubscriptions);
      for (const r of rows) this.schedule(r.userId);
    } catch (err) {
      this.d.log.error({ err }, "web push: listing subscribed users failed");
    }
  }

  private track(p: Promise<void>): void {
    this.flights.add(p);
    void p.finally(() => this.flights.delete(p));
  }
}

const live = (bursts: Burst[]): Burst[] => bursts.filter((b) => !b.resolved);
const idsOf = (b: Burst): string[] => [...new Set([...b.itemIds, b.newestId])];
