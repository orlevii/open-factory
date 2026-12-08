import { randomUUID } from "node:crypto";
import { type Db, schema } from "@open-factory/db";
import { HANDOFF_TTL_MS, type HandoffLive } from "@open-factory/shared";
import { mentionOf, scanMentions } from "@open-factory/shared/mentions";
import { and, eq, isNull, type SQL, sql } from "drizzle-orm";
import type { AgentRuntime, RuntimeLog } from "../agents/agent-runtime.ts";
import type { EventStore, Exec } from "../agents/event-store.ts";
import { notices } from "../agents/notices.ts";
import type { InboxStore } from "../inbox/inbox-store.ts";
import { CHIEF_TO_HUMAN_REFUSAL } from "../messaging/router.ts";
import { resolveArg } from "../principals/principal-args.ts";
import { principalsByRefs } from "../principals/principal-store.ts";
import { SYSTEM, viewerOfAgent } from "../principals/viewer.ts";
import type { TaskStore } from "../tasks/task-store.ts";

const { agents, handoffRequests, messages, principals, pushBursts, users } = schema;

/** Browser spec §11: a request is due to expire at `coalesce(updated_at, created_at) + HANDOFF_TTL` (derived, no index). */
const dueBy = (now: Date): SQL =>
  sql`coalesce(${handoffRequests.updatedAt}, ${handoffRequests.createdAt}) + ${HANDOFF_TTL_MS} * interval '1 millisecond' <= ${now.toISOString()}::timestamptz`;

/** The agent's open request as the runtime keeps it: the live `handoff` plus its id (a takeover's `requestId`). */
export type OpenHandoff = HandoffLive & { id: string };
export type HandoffResolution = "handed_back" | "replaced" | "agent_ended" | "expired";
export type HandoffRefusal =
  | "browser_off"
  | "not_human"
  | "unknown"
  | "disabled"
  | "no_human"
  | "chief_other_human";

/** What the runtime asks of the handoff service (viewport spec §6, D38). */
export type HandoffPort = Pick<HandoffService, "open" | "resolveOpen">;

/** `request_handoff` refused: the message is the tool error the agent reads. */
export class HandoffRefusedError extends Error {
  constructor(
    readonly code: HandoffRefusal,
    message: string,
  ) {
    super(message);
  }
}

/** Browser spec §11 (P5): only an agent with the Browser setting on has a browser to hand over. */
export const BROWSER_OFF =
  "Your Browser setting is off. Ask for it with request_access (capability browser); a human approves it.";
const LEAVE_OUT = "or leave `to` out for the first person up your reporting line";
const NO_HUMAN =
  "There's no person up your reporting line to ask. Name one with `to`; list_peers lists them.";

type Target = { userId: string; ref: string; name: string; warning?: string };

type HandoffDeps = {
  db: Db;
  store: Pick<EventStore, "clock">;
  inbox: Pick<InboxStore, "createHumanMessage" | "resolveMessage" | "reopen" | "changed">;
  /** Whether the agent's Browser setting is on (agent.yaml's `browser.enabled`); false for an agent the factory doesn't know. */
  browserOn: (agentId: string) => Promise<boolean>;
  tasks: Pick<TaskStore, "firstHumanUp">;
  /** Read lazily: the runtimes are built with this service as their port. */
  runtimes: () => {
    load(agentId: string): Promise<AgentRuntime | undefined>;
    byId(agentId: string): Pick<AgentRuntime, "handoffChanged"> | undefined;
  };
  /** The sweep's after-commit failures (ids only, never content). */
  log?: Pick<RuntimeLog, "error">;
};

/**
 * Viewport spec §6: an agent asks a human to take over its browser. One open request per agent (`handoff_requests`);
 * each is one `system` Inbox item for its human, from the agent, with the request id on the message (like a loop
 * hold). The reason is the agent's own text: it is stored on the request only, never in the message body or a push.
 * After every commit the agent's runtime is told (`handoffChanged`), so its busy pin follows the row (D38).
 */
export class HandoffService {
  constructor(private readonly d: HandoffDeps) {}

  /**
   * `request_handoff`, for local and Docker agents alike: refused with the Browser setting off (an agent the factory
   * doesn't know has it off), for a `to` that isn't an enabled human, or with no human up the line. In one transaction, inside the agent's job:
   * - an open request to the same person is updated in place (browser spec §11): its reason and `updated_at` (which
   *   restarts the expiry), its Inbox item unread again and moved to the top, and its push burst marked seen, so no
   *   second push is sent; the row id stays, so a takeover's `requestId` still points at it;
   * - otherwise the open request resolves as `replaced` (its item read), and the new one is inserted with its Inbox
   *   item (pushed as new);
   * and `handoff_requested{to, reason}` is appended either way. The runtime takes the request in that same job, so a
   * stop queued behind it sees it. The Inbox tells each person whose item changed once it commits.
   * `warning` is resolveArgs' plain-mention warning for `to`, if any.
   */
  async request(
    agentId: string,
    a: { to?: string; reason: string },
  ): Promise<{ id: string; userId: string; name: string; warning?: string }> {
    if (!(await this.d.browserOn(agentId)))
      throw new HandoffRefusedError("browser_off", BROWSER_OFF);
    const target = await this.target(agentId, a.to);
    // Vis §6.3: a Chief of Staff may reach only its owner; another person couldn't open its session.
    const [me] = await this.d.db
      .select({ chief: agents.chiefOfStaff, owner: agents.reportsTo })
      .from(agents)
      .where(eq(agents.id, agentId));
    if (me?.chief && me.owner !== target.userId)
      throw new HandoffRefusedError("chief_other_human", CHIEF_TO_HUMAN_REFUSAL);
    const rt = await this.d.runtimes().load(agentId);
    if (!rt) throw new Error(`agent ${agentId} not found`);
    const event = {
      type: "handoff_requested",
      to: mentionOf(target.ref),
      reason: a.reason,
    } as const;
    const out = await rt.recordHandoff(
      event,
      async (tx) => {
        const now = this.d.store.clock();
        const [self] = await tx
          .select({ ref: principals.ref })
          .from(principals)
          .where(eq(principals.id, agentId));
        // Never the reason: it is the agent's text, read from the request as plain text only.
        const body = `${self ? mentionOf(self.ref) : "An agent"} asked you to take over its browser.`;
        const [open] = await tx
          .select({
            id: handoffRequests.id,
            userId: handoffRequests.userId,
            messageId: handoffRequests.messageId,
          })
          .from(handoffRequests)
          .where(and(eq(handoffRequests.agentId, agentId), isNull(handoffRequests.resolvedAt)))
          .for("update");
        if (open && open.userId === target.userId) {
          await this.updateIn(tx, open, { reason: a.reason, body, now });
          return { id: open.id, at: now };
        }
        await this.resolveIn(tx, agentId, now, {
          resolvedBy: agentId,
          resolution: "replaced",
        });
        const id = randomUUID();
        await tx.insert(handoffRequests).values({
          id,
          agentId,
          userId: target.userId,
          reason: a.reason,
          createdAt: now,
        });
        const { row } = await this.d.inbox.createHumanMessage(
          {
            kind: "system",
            fromAgentId: agentId,
            subjectAgentId: agentId,
            notice: "handoff_requested",
            handoffRequestId: id,
            to: { userId: target.userId },
            body,
            urgent: false,
          },
          tx,
        );
        await tx
          .update(handoffRequests)
          .set({ messageId: row.id })
          .where(eq(handoffRequests.id, id));
        return { id, at: now };
      },
      (out) => ({
        id: out.id,
        reason: a.reason,
        to: { ref: target.ref, name: target.name },
        at: out.at.toISOString(),
      }),
    );
    return {
      id: out.id,
      userId: target.userId,
      name: target.name,
      ...(target.warning ? { warning: target.warning } : {}),
    };
  }

  /**
   * Resolves the agent's open request, if any, and marks its Inbox item read. `by` is a `<@ref>` mention (the human who
   * handed back, who archived or terminated) or `@factory` (stored as null). Never for a cancelled or `stop_failed`
   * hand-back: the caller decides (D43).
   */
  async resolveOpen(
    agentId: string,
    o: { by: string; resolution: Exclude<HandoffResolution, "replaced" | "expired"> },
  ): Promise<void> {
    const resolvedBy = await this.principalIdOf(o.by);
    const now = this.d.store.clock();
    const old = await this.d.db.transaction((tx) =>
      this.resolveIn(tx, agentId, now, { resolvedBy, resolution: o.resolution }),
    );
    if (!old) return;
    this.d.runtimes().byId(agentId)?.handoffChanged(undefined);
  }

  /**
   * Browser spec §11 (P6): the sweep, on the scheduler's tick. Each open request whose 24 h ran out by `now` resolves
   * as `expired` (by the factory), its item read; the person's Inbox is told, the runtime drops it (the busy pin and
   * the browser hold go with it), and the agent gets a passive notice for its next wake. A takeover in progress is
   * left alone: its hand-back then finds no open request. Returns how many expired.
   */
  async expireDue(now: Date): Promise<number> {
    const due = await this.d.db
      .select({ id: handoffRequests.id })
      .from(handoffRequests)
      .where(and(isNull(handoffRequests.resolvedAt), dueBy(now)));
    let n = 0;
    for (const { id } of due) {
      // Re-checked under the update: a same-person request may have restarted the expiry since the read.
      const expired = await this.d.db.transaction(async (tx) => {
        const [r] = await tx
          .update(handoffRequests)
          .set({ resolvedAt: now, resolvedBy: null, resolution: "expired" })
          .where(and(eq(handoffRequests.id, id), isNull(handoffRequests.resolvedAt), dueBy(now)))
          .returning({
            agentId: handoffRequests.agentId,
            userId: handoffRequests.userId,
            messageId: handoffRequests.messageId,
          });
        if (!r) return undefined;
        if (r.messageId) await this.d.inbox.resolveMessage(tx, r.messageId, now);
        else this.d.inbox.changed(tx, [r.userId]);
        const [u] = await tx.select({ name: users.name }).from(users).where(eq(users.id, r.userId));
        return { ...r, name: u?.name ?? "a person" };
      });
      if (!expired) continue;
      n++;
      // Per row: one runtime's failure never costs another row its notice.
      try {
        await this.afterExpiry(expired);
      } catch (err) {
        this.d.log?.error(
          { err, agent: expired.agentId, request: id },
          "telling the runtime its handoff request expired failed",
        );
      }
    }
    return n;
  }

  /** After an expiry's commit: the runtime drops the request (its busy pin) and queues the passive notice. */
  private async afterExpiry(e: { agentId: string; name: string }): Promise<void> {
    let rt: AgentRuntime | undefined;
    try {
      rt = await this.d.runtimes().load(e.agentId);
    } catch (err) {
      // A runtime already in memory still drops the pin (one not loaded reads the row when it loads).
      this.d.runtimes().byId(e.agentId)?.handoffChanged(undefined);
      throw err;
    }
    if (!rt) return;
    // The row is resolved: unread, the runtime holds none (a newer request tells it itself).
    rt.handoffChanged(await this.open(e.agentId).catch(() => undefined));
    await rt.postNotice("handoff_expired", notices.handoffExpired(e.name));
  }

  /** The agent's open request, if any: what its runtime loads (D38). */
  async open(agentId: string, tx: Exec = this.d.db): Promise<OpenHandoff | undefined> {
    const [r] = await tx
      .select({
        id: handoffRequests.id,
        reason: handoffRequests.reason,
        createdAt: handoffRequests.createdAt,
        updatedAt: handoffRequests.updatedAt,
        ref: principals.ref,
        name: users.name,
      })
      .from(handoffRequests)
      .innerJoin(principals, eq(principals.id, handoffRequests.userId))
      .innerJoin(users, eq(users.id, handoffRequests.userId))
      .where(and(eq(handoffRequests.agentId, agentId), isNull(handoffRequests.resolvedAt)));
    return r
      ? {
          id: r.id,
          reason: r.reason,
          to: { ref: r.ref, name: r.name },
          // Browser spec §11: a same-person update moves the request's time.
          at: (r.updatedAt ?? r.createdAt).toISOString(),
        }
      : undefined;
  }

  /** Boot (viewport spec §6, D38): the agents with an open request. */
  async openRequests(): Promise<string[]> {
    const rows = await this.d.db
      .select({ agentId: handoffRequests.agentId })
      .from(handoffRequests)
      .where(isNull(handoffRequests.resolvedAt));
    return rows.map((r) => r.agentId);
  }

  /** Resolves the open request in `tx` and marks its item read; the resolved row's user, or undefined when none was open. */
  private async resolveIn(
    tx: Exec,
    agentId: string,
    now: Date,
    s: { resolvedBy: string | null; resolution: HandoffResolution },
  ): Promise<{ userId: string } | undefined> {
    const [old] = await tx
      .update(handoffRequests)
      .set({ resolvedAt: now, resolvedBy: s.resolvedBy, resolution: s.resolution })
      .where(and(eq(handoffRequests.agentId, agentId), isNull(handoffRequests.resolvedAt)))
      .returning({ userId: handoffRequests.userId, messageId: handoffRequests.messageId });
    if (!old) return undefined;
    if (old.messageId) await this.d.inbox.resolveMessage(tx, old.messageId, now);
    else this.d.inbox.changed(tx, [old.userId]);
    return { userId: old.userId };
  }

  /**
   * Browser spec §11: the same-person update, in `tx`. The row keeps its id, user and message; the item is unread
   * again and dated now (it moves to the top), and its push burst (`handoff:<id>`, the item) is written as seen, so
   * the push service finds nothing new in it: no second push, even after the person read the first.
   */
  private async updateIn(
    tx: Exec,
    open: { id: string; userId: string; messageId: string | null },
    u: { reason: string; body: string; now: Date },
  ): Promise<void> {
    await tx
      .update(handoffRequests)
      .set({ reason: u.reason, updatedAt: u.now })
      .where(eq(handoffRequests.id, open.id));
    if (!open.messageId) return;
    await tx.update(messages).set({ body: u.body }).where(eq(messages.id, open.messageId));
    const seenIds = await this.d.inbox.reopen(tx, {
      messageId: open.messageId,
      userId: open.userId,
      at: u.now,
    });
    if (!seenIds.length) return;
    await tx
      .insert(pushBursts)
      .values({ userId: open.userId, key: `handoff:${open.id}`, seenIds })
      .onConflictDoUpdate({ target: [pushBursts.userId, pushBursts.key], set: { seenIds } });
  }

  /** Who gets the request: the named human (resolved as `send_message` resolves recipients), else the first one up. */
  private async target(agentId: string, to: string | undefined): Promise<Target> {
    if (to === undefined || !to.trim()) {
      const id = await this.d.tasks.firstHumanUp(this.d.db, agentId);
      const u = id ? await this.user(id) : undefined;
      if (!u) throw new HandoffRefusedError("no_human", NO_HUMAN);
      return u;
    }
    // As the requesting agent sees it (humans are always visible; vis §4.3).
    const r = await resolveArg(this.d.db, to, await viewerOfAgent(this.d.db, agentId));
    if (r.kind !== "principal") {
      const label =
        r.kind === "unknown_ref"
          ? `<@${r.ref}>`
          : r.kind === "none" || r.kind === "reserved"
            ? `@${r.name}`
            : r.name;
      throw new HandoffRefusedError(
        "unknown",
        `No person named ${label}. Name one list_peers lists, ${LEAVE_OUT}.`,
      );
    }
    if (r.p.kind !== "human")
      throw new HandoffRefusedError(
        "not_human",
        `@${r.p.handle} is an agent: only a person can take over your browser. Name a person, ${LEAVE_OUT}.`,
      );
    const u = await this.user(r.p.id);
    if (!u || u.disabled)
      throw new HandoffRefusedError(
        "disabled",
        `@${r.p.handle}'s account is disabled. Name another person, ${LEAVE_OUT}.`,
      );
    return r.warning ? { ...u, warning: r.warning } : u;
  }

  private async user(id: string): Promise<(Target & { disabled: boolean }) | undefined> {
    const [u] = await this.d.db
      .select({ name: users.name, disabledAt: users.disabledAt, ref: principals.ref })
      .from(users)
      .innerJoin(principals, eq(principals.id, users.id))
      .where(eq(users.id, id));
    return u
      ? { userId: id, ref: u.ref, name: u.name, disabled: u.disabledAt !== null }
      : undefined;
  }

  /** A `<@ref>` mention's principal id; null for `@factory` or a ref no longer known. */
  private async principalIdOf(by: string): Promise<string | null> {
    const ref = scanMentions(by).tokens[0]?.ref;
    if (!ref) return null;
    // A mention a stored row holds: the system's read.
    return (await principalsByRefs(this.d.db, [ref], SYSTEM)).get(ref)?.id ?? null;
  }
}
