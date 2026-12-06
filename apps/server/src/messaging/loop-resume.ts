import { schema } from "@open-factory/db";
import { and, eq, inArray } from "drizzle-orm";
import type { EventStore, PendingRow } from "../agents/event-store.ts";
import { ApiError } from "../errors.ts";
import type { InboxStore } from "../inbox/inbox-store.ts";
import type { Tx } from "../principals/principal-store.ts";
import type { LoopGuard } from "./loop-guard.ts";
import type { Router } from "./router.ts";

const { agents, loopHolds, messages, principals } = schema;

/** Spec §6.6: a human resumes a held pair. */
export class LoopResume {
  constructor(
    private readonly d: {
      store: EventStore;
      guard: LoopGuard;
      router: Pick<Router, "handOffResumed">;
      inbox: Pick<InboxStore, "changed">;
    },
  ) {}

  /** Vis row 20: a hold with a Chief of Staff is its owner's; for anyone else it does not exist. */
  private async visibleTo(
    tx: Tx,
    hold: { agentA: string; agentB: string },
    userId: string,
  ): Promise<boolean> {
    const pair = await tx
      .select({ chief: agents.chiefOfStaff, owner: agents.reportsTo })
      .from(agents)
      .where(inArray(agents.id, [hold.agentA, hold.agentB]));
    return pair.every((p) => !p.chief || p.owner === userId);
  }

  /** Opens the hold's window again and sends its held rows on; resolves with how many. */
  async resume(id: string, userId: string): Promise<{ sentOn: number }> {
    const rows = await this.d.store.transaction(async (tx) => {
      const [hold] = await tx.select().from(loopHolds).where(eq(loopHolds.id, id));
      if (!hold || !(await this.visibleTo(tx, hold, userId)))
        throw new ApiError(404, "not_found", "Not found");
      // The pair lock comes before the row lock, always: a send that saw the hold open has committed its held row
      // by the time this reads them.
      await this.d.guard.lockPairs(tx, [{ a: hold.agentA, b: hold.agentB }]);
      const [locked] = await tx.select().from(loopHolds).where(eq(loopHolds.id, id)).for("update");
      if (!locked) throw new ApiError(404, "not_found", "Not found");
      if (locked.resumedAt) {
        const [by] = locked.resumedBy
          ? await tx
              .select({ ref: principals.ref, handle: principals.handle })
              .from(principals)
              .where(eq(principals.id, locked.resumedBy))
          : [];
        throw new ApiError(409, "already_resumed", "This pair was already resumed.", {
          resumedBy: by ?? null,
          resumedAt: locked.resumedAt.toISOString(),
        });
      }
      await tx
        .update(loopHolds)
        .set({ resumedAt: this.d.store.clock(), resumedBy: userId })
        .where(eq(loopHolds.id, id));
      // The hold's notice shows it resumed: everyone's Inbox is told once this commits.
      this.d.inbox.changed(tx, "all");
      const flipped = await tx
        .update(messages)
        .set({ state: "pending" })
        .where(and(eq(messages.loopHoldId, id), eq(messages.state, "loop_held")))
        .returning({ id: messages.id });
      const out: PendingRow[] = [];
      for (const { id: mid } of flipped) out.push(await this.d.store.pendingRow(mid, tx));
      return out.sort(
        (x, y) => x.createdAt.getTime() - y.createdAt.getTime() || (x.id < y.id ? -1 : 1),
      );
    });
    this.d.router.handOffResumed(rows);
    return { sentOn: rows.length };
  }
}
