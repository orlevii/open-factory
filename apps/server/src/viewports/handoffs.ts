import { randomUUID } from "node:crypto";
import { type Db, schema } from "@open-factory/db";
import type { HandoffLive } from "@open-factory/shared";
import { mentionOf, scanMentions } from "@open-factory/shared/mentions";
import { and, eq, isNull } from "drizzle-orm";
import type { AgentRuntime } from "../agents/agent-runtime.ts";
import type { EventBus } from "../agents/event-bus.ts";
import type { EventStore, Exec } from "../agents/event-store.ts";
import { resolveArg } from "../principals/principal-args.ts";
import { principalsByRefs } from "../principals/principal-store.ts";
import type { TaskStore } from "../tasks/task-store.ts";
import type { ViewportStore } from "./store.ts";

const { handoffRequests, inboxItems, principals, users } = schema;

/** The agent's open request as the runtime keeps it: the live `handoff` plus its id (a takeover's `requestId`). */
export type OpenHandoff = HandoffLive & { id: string };
export type HandoffResolution = "handed_back" | "replaced" | "agent_ended";
export type HandoffRefusal =
  | "not_local"
  | "no_viewport"
  | "not_human"
  | "unknown"
  | "disabled"
  | "no_human";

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

export const REGISTER_FIRST =
  "Register your browser first: run `agent-browser stream status --json` and call register_viewport with its port";
/** register_viewport's refusal: until the relay reaches into a container (PR 4), neither tool serves a Docker agent. */
export const LOCAL_ONLY = "Viewports are for local agents only for now.";
const LEAVE_OUT = "or leave `to` out for the first person up your reporting line";
const NO_HUMAN =
  "There's no person up your reporting line to ask. Name one with `to`; list_peers lists them.";

type Target = { userId: string; ref: string; name: string; warning?: string };

type HandoffDeps = {
  db: Db;
  store: Pick<EventStore, "createHumanMessage" | "clock">;
  bus: Pick<EventBus, "publishToUser">;
  viewports: Pick<ViewportStore, "get" | "isLocal">;
  tasks: Pick<TaskStore, "firstHumanUp">;
  /** Read lazily: the runtimes are built with this service as their port. */
  runtimes: () => {
    load(agentId: string): Promise<AgentRuntime | undefined>;
    byId(agentId: string): Pick<AgentRuntime, "handoffChanged"> | undefined;
  };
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
   * `request_handoff`: refused for an agent whose runtime of record isn't local (as register_viewport is, until PR 4:
   * the columns survive a move to Docker), without a registered viewport, for a `to` that isn't an enabled human, or
   * with no human up the line. In one transaction, inside the agent's job: the open request resolves as `replaced` (its
   * item read), the new one is inserted with its Inbox item, and `handoff_requested{to, reason}` is appended; the
   * runtime takes the new request in that same job, so a stop queued behind it sees it. Then `inbox_changed`.
   * `warning` is resolveArgs' plain-mention warning for `to`, if any.
   */
  async request(
    agentId: string,
    a: { to?: string; reason: string },
  ): Promise<{ id: string; userId: string; name: string; warning?: string }> {
    if (!(await this.d.viewports.isLocal(agentId)))
      throw new HandoffRefusedError("not_local", LOCAL_ONLY);
    if (!(await this.d.viewports.get(agentId)))
      throw new HandoffRefusedError("no_viewport", REGISTER_FIRST);
    const target = await this.target(agentId, a.to);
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
        const old = await this.resolveIn(tx, agentId, now, {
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
        const [self] = await tx
          .select({ ref: principals.ref })
          .from(principals)
          .where(eq(principals.id, agentId));
        const { row } = await this.d.store.createHumanMessage(
          {
            kind: "system",
            fromAgentId: agentId,
            subjectAgentId: agentId,
            notice: "handoff_requested",
            handoffRequestId: id,
            to: { userId: target.userId },
            // Never the reason: it is the agent's text, read from the request as plain text only.
            body: `${self ? mentionOf(self.ref) : "An agent"} asked you to take over its browser.`,
            urgent: false,
          },
          tx,
        );
        await tx
          .update(handoffRequests)
          .set({ messageId: row.id })
          .where(eq(handoffRequests.id, id));
        return { id, at: now, oldUserId: old?.userId };
      },
      (out) => ({
        id: out.id,
        reason: a.reason,
        to: { ref: target.ref, name: target.name },
        at: out.at.toISOString(),
      }),
    );
    for (const userId of new Set([target.userId, ...(out.oldUserId ? [out.oldUserId] : [])]))
      this.d.bus.publishToUser(userId, { type: "inbox_changed" });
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
    o: { by: string; resolution: Exclude<HandoffResolution, "replaced"> },
  ): Promise<void> {
    const resolvedBy = await this.principalIdOf(o.by);
    const now = this.d.store.clock();
    const old = await this.d.db.transaction((tx) =>
      this.resolveIn(tx, agentId, now, { resolvedBy, resolution: o.resolution }),
    );
    if (!old) return;
    this.d.bus.publishToUser(old.userId, { type: "inbox_changed" });
    this.d.runtimes().byId(agentId)?.handoffChanged(undefined);
  }

  /** The agent's open request, if any: what its runtime loads (D38). */
  async open(agentId: string, tx: Exec = this.d.db): Promise<OpenHandoff | undefined> {
    const [r] = await tx
      .select({
        id: handoffRequests.id,
        reason: handoffRequests.reason,
        createdAt: handoffRequests.createdAt,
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
          at: r.createdAt.toISOString(),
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
    if (old.messageId)
      await tx
        .update(inboxItems)
        .set({ readAt: now })
        .where(and(eq(inboxItems.messageId, old.messageId), isNull(inboxItems.readAt)));
    return { userId: old.userId };
  }

  /** Who gets the request: the named human (resolved as `send_message` resolves recipients), else the first one up. */
  private async target(agentId: string, to: string | undefined): Promise<Target> {
    if (to === undefined || !to.trim()) {
      const id = await this.d.tasks.firstHumanUp(this.d.db, agentId);
      const u = id ? await this.user(id) : undefined;
      if (!u) throw new HandoffRefusedError("no_human", NO_HUMAN);
      return u;
    }
    const r = await resolveArg(this.d.db, to);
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
    return (await principalsByRefs(this.d.db, [ref])).get(ref)?.id ?? null;
  }
}
