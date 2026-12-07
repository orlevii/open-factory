import { randomUUID } from "node:crypto";
import { type Db, onCommit, schema } from "@open-factory/db";
import {
  type FormField,
  type FormRequestState,
  type FormRequestView,
  looksSecret,
  type RequestFormArgs,
} from "@open-factory/shared";
import { mentionOf } from "@open-factory/shared/mentions";
import { type AnyColumn, and, count, eq, sql } from "drizzle-orm";
import type { EventBus } from "../agents/event-bus.ts";
import { ApiError } from "../errors.ts";
import type { InboxStore } from "../inbox/inbox-store.ts";
import { resolveAgentArg } from "../principals/principal-args.ts";
import type { AgentRecord } from "../principals/principal-store.ts";
import type { Viewer } from "../principals/viewer.ts";
import type { TaskStore } from "../tasks/task-store.ts";
import { formViews } from "./form-view.ts";

const { formRequests, users, principals } = schema;

/** A request is open for 24 hours from `created_at` (spec §9.7). */
export const FORM_TTL_MS = 24 * 60 * 60 * 1000;

/** Spec §9.4: anyone but the addressee gets exactly what a missing id gets. */
const notFound = () => new ApiError(404, "form_request_not_found", "No such form request.");

/** Spec §9.4: a request that's no longer open, with its true state. */
export const notOpen = (state: FormRequestState, resolvedAt: string) =>
  new ApiError(409, "not_open", "This request is no longer open.", { state, resolvedAt });

const ISO = (col: AnyColumn) =>
  sql<string>`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** Spec §9.1 (exact): a secret field whose receiver would be a spawned agent. */
export const SPAWNED_RECEIVER =
  "A spawned agent can't receive a secret; name a persistent agent with for.";
/** Open requests one agent may hold; agents can't withdraw, so it frees up on an answer or after the 24 hours. */
const OPEN_CAP = 10;
export const TOO_MANY_OPEN = `You already have ${OPEN_CAP} open requests. Wait for an answer, or for one to expire after 24 hours.`;
export const NO_HUMAN_UP = "There's no person up your reporting line to ask.";

/** `request_form` refused: the message is the tool error the agent reads. */
export class FormRefusedError extends Error {}

type FormDeps = {
  db: Db;
  tasks: Pick<TaskStore, "firstHumanUp" | "managerChain">;
  /** The request's Inbox item, written in its transaction (spec §9.3). */
  inbox: Pick<InboxStore, "createHumanMessage">;
  /** The addressee's `chat_changed`, after the commit. */
  bus: Pick<EventBus, "publishToUser">;
  /** A listener's failure after the commit (the request stands). */
  log: { error: (o: object, msg: string) => void };
  clock: () => Date;
};

/** The guard line (spec §9.5) for a text field whose name or label reads like a secret. It never blocks. */
export const guardWarning = (name: string) =>
  `Field ${name} looks like a secret; ask for it as type secret.`;

/**
 * Chief of Staff spec §9: form requests. An agent asks the first human up its reporting line for details; only that
 * human (the addressee) can answer. No secret value exists at request time.
 */
export class FormService {
  constructor(private readonly d: FormDeps) {}

  /**
   * `request_form` (spec §9.1): stores one open request addressed to `firstHumanUp(caller)` (for a Chief of Staff, its
   * owner). Each secret field's receiver (`for`, default the requester) is resolved with `viewer`: the requester, a
   * direct or indirect report, a spawned requester's spawner, or for a Chief of Staff any agent its owner can see. It
   * must be a persistent, live agent. Refusals name only what the caller wrote, so an agent it can't see reads as one
   * that isn't its report. Duplicate field names (so a duplicate secret `(for, name)`) are the args schema's refusal.
   * `warnings` holds the guard line for each text field that looks like a secret.
   *
   * Spec §9.3: in the same transaction, one `form_requested` notice from the requester to the addressee (their Inbox
   * item; not a chat message, so never an unread chat), its id written back as the request's `message_id`. Its body
   * names only the requester: the title, reason and labels never leave the request row. The addressee alone is told
   * (`inbox_changed`, and `chat_changed` for its thread with the requester).
   */
  async request(
    caller: AgentRecord,
    args: RequestFormArgs,
    viewer: Viewer,
  ): Promise<{ id: string; addressee: string; warnings: string[] }> {
    const userId = await this.d.tasks.firstHumanUp(this.d.db, caller.id);
    const [human] = userId
      ? await this.d.db.select({ name: users.name }).from(users).where(eq(users.id, userId))
      : [];
    if (!userId || !human) throw new FormRefusedError(NO_HUMAN_UP);
    const fields: FormField[] = [];
    for (const f of args.fields) {
      if (f.type !== "secret") {
        fields.push(f);
        continue;
      }
      const receiver = await this.receiver(caller, f.for, viewer);
      const { for: _written, ...rest } = f;
      fields.push(receiver === caller.ref ? rest : { ...rest, for: receiver });
    }
    const id = randomUUID();
    // A rare overshoot from concurrent calls is accepted, so there is no lock. An overdue request the sweep hasn't
    // reached yet (spec §9.7: created_at + 24h) doesn't count.
    await this.d.db.transaction(async (tx) => {
      const [open] = await tx
        .select({ n: count() })
        .from(formRequests)
        .where(
          and(
            eq(formRequests.agentId, caller.id),
            eq(formRequests.state, "open"),
            sql`${formRequests.createdAt} + interval '24 hours' > now()`,
          ),
        );
      if ((open?.n ?? 0) >= OPEN_CAP) throw new FormRefusedError(TOO_MANY_OPEN);
      const now = this.d.clock();
      await tx.insert(formRequests).values({
        id,
        agentId: caller.id,
        userId,
        title: args.title,
        reason: args.reason,
        fields,
        createdAt: now,
      });
      const { row } = await this.d.inbox.createHumanMessage(
        {
          kind: "system",
          fromAgentId: caller.id,
          subjectAgentId: caller.id,
          notice: "form_requested",
          formRequestId: id,
          to: { userId },
          body: `${mentionOf(caller.ref)} asked you for some details.`,
          urgent: false,
          createdAt: now,
        },
        tx,
      );
      await tx.update(formRequests).set({ messageId: row.id }).where(eq(formRequests.id, id));
      onCommit(tx, `chat_changed:${userId}:${caller.ref}`, () => {
        try {
          this.d.bus.publishToUser(userId, { type: "chat_changed", agent: caller.ref });
        } catch (err) {
          this.d.log.error({ err }, "publishing chat_changed failed");
        }
      });
    });
    const warnings = args.fields
      .filter((f) => f.type === "text" && (looksSecret(f.name) || looksSecret(f.label)))
      .map((f) => guardWarning(f.name));
    return { id, addressee: human.name, warnings };
  }

  /**
   * Spec §9.4: request `id` as its addressee `userId` reads it, with the requester's ref; a 404 for anyone else, the
   * same as for a missing id. An open request past its 24 hours (spec §9.7) reads `expired`, resolved at `created_at` +
   * 24h: the routes check expiry themselves, so the card never offers a request the answer route would refuse. The
   * row itself is the sweep's to move (and its notice the sweep's to send).
   */
  async forAddressee(userId: string, id: string): Promise<FormRequestView & { agentRef: string }> {
    const [row] = await this.d.db
      .select({
        r: formRequests,
        at: ISO(formRequests.createdAt),
        resolved: sql<
          string | null
        >`case when ${formRequests.resolvedAt} is null then null else ${ISO(formRequests.resolvedAt)} end`,
        agentRef: principals.ref,
      })
      .from(formRequests)
      .innerJoin(principals, eq(principals.id, formRequests.agentId))
      .where(and(eq(formRequests.id, id), eq(formRequests.userId, userId)));
    if (!row) throw notFound();
    const [view] = await formViews(this.d.db, [row]);
    if (!view) throw notFound();
    const due = row.r.createdAt.getTime() + FORM_TTL_MS;
    const overdue = view.state === "open" && this.d.clock().getTime() >= due;
    return {
      ...view,
      ...(overdue ? { state: "expired" as const, resolvedAt: new Date(due).toISOString() } : {}),
      agentRef: row.agentRef,
    };
  }

  /** The receiving agent's ref for a secret field, or a refusal (spec §9.1). */
  private async receiver(
    caller: AgentRecord,
    written: string | undefined,
    viewer: Viewer,
  ): Promise<string> {
    if (written === undefined) {
      if (caller.kind !== "persistent") throw new FormRefusedError(SPAWNED_RECEIVER);
      return caller.ref;
    }
    const anyAgent = viewer.kind === "agent" && viewer.actsFor !== null;
    const found = await resolveAgentArg(this.d.db, written, viewer);
    if (found.kind !== "agent") {
      const label =
        found.kind === "unknown_ref" ? `<@${found.ref}>` : `@${found.name.replace(/^[#@]+/, "")}`;
      throw new FormRefusedError(anyAgent ? `No agent named ${label}.` : notReport(label));
    }
    const row = found.row;
    const label = `@${found.handle}`;
    const reachable =
      row.id === caller.id ||
      anyAgent ||
      (caller.kind === "ephemeral" && caller.reportsTo === row.id) ||
      (await this.d.tasks.managerChain(this.d.db, row.id)).includes(caller.id);
    if (!reachable) throw new FormRefusedError(notReport(label));
    if (row.kind !== "persistent") throw new FormRefusedError(SPAWNED_RECEIVER);
    if (row.archivedAt)
      throw new FormRefusedError(`${label} is archived and can't receive a secret.`);
    return row.ref;
  }
}

const notReport = (label: string) => `${label} isn't you or one of your reports.`;
