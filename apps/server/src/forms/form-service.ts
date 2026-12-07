import { randomUUID } from "node:crypto";
import { type Db, onCommit, schema } from "@open-factory/db";
import {
  type Actor,
  type AnswerBody,
  type FormField,
  type FormRequestState,
  type FormRequestView,
  looksSecret,
  type RequestFormArgs,
  secretDisplayNameSchema,
  secretKeyFor,
} from "@open-factory/shared";
import { mentionOf } from "@open-factory/shared/mentions";
import { type AnyColumn, and, count, eq, sql } from "drizzle-orm";
import type { ConfigService } from "../agents/config-service.ts";
import type { EventBus } from "../agents/event-bus.ts";
import type { EventStore } from "../agents/event-store.ts";
import type { AgentRuntimes } from "../agents/runtimes.ts";
import { ApiError } from "../errors.ts";
import type { InboxStore } from "../inbox/inbox-store.ts";
import { resolveAgentArg } from "../principals/principal-args.ts";
import type { AgentRecord } from "../principals/principal-store.ts";
import type { Viewer } from "../principals/viewer.ts";
import type { SecretService } from "../secrets/secret-service.ts";
import type { TaskStore } from "../tasks/task-store.ts";
import { answeredNotice, type CheckedAnswer, checkAnswers } from "./answers.ts";
import { formViews } from "./form-view.ts";

const { formRequests, users, principals, secrets } = schema;
type StoredAnswer = NonNullable<(typeof formRequests.$inferSelect)["answers"]>[string];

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
  /** The request's Inbox item, written in its transaction (spec §9.3), and resolved in the answer's. */
  inbox: Pick<InboxStore, "createHumanMessage" | "resolveMessage" | "changed">;
  /** The addressee's `chat_changed`, after the commit. */
  bus: Pick<EventBus, "publishToUser">;
  /** A listener's failure after the commit (the request stands). */
  log: { error: (o: object, msg: string) => void };
  clock: () => Date;
  /** What answering writes through (spec §9.6), built after this service: read when an answer arrives. */
  answering?: () => {
    secrets: Pick<SecretService, "createProvided" | "replaceProvided">;
    configs: Pick<ConfigService, "grantingSecrets">;
    store: Pick<EventStore, "insertNotice" | "pendingRow">;
    runtimes: Pick<AgentRuntimes, "deliver">;
  };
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

  /**
   * `POST /api/form-requests/:id/answer` (spec §9.4, §9.6) by the addressee `user` (a 404 for anyone else, as for a
   * missing id). All of it or none of it:
   * 1. the answers are checked (`checkAnswers`: required, choice options, answer types);
   * 2. each secret answer: `existing` must name a secret that exists and touches no value; `new` creates the secret
   *    `secretKeyFor(name)` (display name from the label) or replaces that key's value, `provided_by` the addressee;
   * 3. each secret is granted to its receiver's agent.yaml as `<name>: <key>` (`ConfigService.grantingSecrets`, as the
   *    addressee; nothing written when already granted so);
   * 4. the request becomes `answered` (`provided` when every field is a secret) with its answers (a secret's as its
   *    mode and key, never a value), and its Inbox item is resolved;
   * 5. the requester gets a `form_answered` notice (`answeredNotice`).
   * The rows are one transaction, which checks the request is still open (locked, so of two answers at once exactly one
   * wins and the other is a 409 `not_open`) and not past its 24 hours by the database's clock. The agent.yaml writes
   * happen inside it after the secret rows, under each receiver's config lock, and are put back if it fails. Only once
   * it has committed: the restarts (a replaced value's users, the grants' own), the notice's delivery and the frames.
   * A secret value goes only into the vault: never a row, notice, log line, error or response.
   */
  async answer(
    user: { id: string; actor: Extract<Actor, { kind: "human" }> },
    id: string,
    body: AnswerBody,
  ): Promise<FormRequestView & { agentRef: string }> {
    const answering = this.d.answering?.();
    if (!answering) throw new Error("FormService.answer: answering isn't wired");
    const request = await this.forAddressee(user.id, id);
    if (request.state !== "open") throw notOpen(request.state, request.resolvedAt ?? "");
    const checked = checkAnswers(request.fields, body.answers, request.agentRef);
    const given = checked.filter(
      (
        c,
      ): c is Extract<CheckedAnswer, { receiver: string }> & {
        answer: NonNullable<Extract<CheckedAnswer, { receiver: string }>["answer"]>;
      } => "receiver" in c && c.answer !== null,
    );
    const afterCommit: (() => Promise<void>)[] = [];
    let noticeId = "";
    await answering.configs.grantingSecrets(
      given.map((c) => c.receiver),
      (grantSecret) =>
        this.d.db.transaction(async (tx) => {
          const [row] = await tx
            .select({
              state: formRequests.state,
              agentId: formRequests.agentId,
              messageId: formRequests.messageId,
              resolved: sql<
                string | null
              >`case when ${formRequests.resolvedAt} is null then null else ${ISO(formRequests.resolvedAt)} end`,
              overdue: sql<boolean>`${formRequests.createdAt} + interval '24 hours' <= now()`,
              due: sql<string>`to_char((${formRequests.createdAt} + interval '24 hours') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
            })
            .from(formRequests)
            .where(and(eq(formRequests.id, id), eq(formRequests.userId, user.id)))
            .for("update");
          if (!row) throw notFound();
          if (row.state !== "open") throw notOpen(row.state, row.resolved ?? "");
          if (row.overdue) throw notOpen("expired", row.due);

          const keys = new Map<string, string>();
          for (const c of given) {
            const key = c.answer.mode === "existing" ? c.answer.key : secretKeyFor(c.field.name);
            const [have] = await tx
              .select({ id: secrets.id })
              .from(secrets)
              .where(eq(secrets.key, key));
            if (c.answer.mode === "existing") {
              if (!have)
                throw new ApiError(400, "validation_error", SECRET_GONE, {
                  fields: { [c.field.name]: SECRET_GONE },
                });
            } else if (have) {
              const r = await answering.secrets.replaceProvided(tx, {
                key,
                value: c.answer.value,
                providedBy: user.id,
              });
              afterCommit.push(r.afterCommit);
            } else {
              const r = await answering.secrets.createProvided(tx, {
                key,
                displayName: displayNameOf(c.field),
                value: c.answer.value,
                providedBy: user.id,
              });
              afterCommit.push(r.afterCommit);
            }
            keys.set(c.field.name, key);
          }
          for (const c of given)
            await grantSecret(tx, c.receiver, c.field.name, keys.get(c.field.name) as string, {
              formGrant: true,
              actor: user.actor,
            });

          const stored = new Map<string, StoredAnswer>();
          for (const c of checked) {
            // A secret's answer is its mode and key: its value (a new one's) goes into the vault only.
            if (c.answer === null) stored.set(c.field.name, null);
            else if ("receiver" in c)
              stored.set(c.field.name, {
                mode: c.answer.mode,
                secretKey: keys.get(c.field.name) as string,
              });
            else stored.set(c.field.name, { value: c.answer.value });
          }
          const now = this.d.clock();
          await tx
            .update(formRequests)
            .set({
              state: checked.every((c) => "receiver" in c) ? "provided" : "answered",
              answers: Object.fromEntries(stored),
              resolvedAt: now,
              resolvedBy: user.id,
            })
            .where(eq(formRequests.id, id));
          if (row.messageId) await this.d.inbox.resolveMessage(tx, row.messageId, now);
          else this.d.inbox.changed(tx, [user.id]);
          const notice = await answering.store.insertNotice(
            {
              toAgentId: row.agentId,
              notice: "form_answered",
              body: answeredNotice({
                by: mentionOf(user.actor.ref),
                title: request.title,
                requestId: id,
                requesterRef: request.agentRef,
                answers: checked,
              }),
            },
            tx,
          );
          noticeId = notice.id;
          onCommit(tx, `chat_changed:${user.id}:${request.agentRef}`, () => {
            try {
              this.d.bus.publishToUser(user.id, { type: "chat_changed", agent: request.agentRef });
            } catch (err) {
              this.d.log.error({ err }, "publishing chat_changed failed");
            }
          });
        }),
    );
    // Committed: what follows never undoes the answer, so a failure is logged.
    for (const run of afterCommit)
      await run().catch((err: unknown) =>
        this.d.log.error({ err }, "restarting after a form's secret failed"),
      );
    try {
      await answering.runtimes.deliver(await answering.store.pendingRow(noticeId), "agent");
    } catch (err) {
      this.d.log.error({ err, message: noticeId }, "delivering form_answered failed");
    }
    return this.forAddressee(user.id, id);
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

/** An `existing` answer names a secret deleted since the card read the feed. */
export const SECRET_GONE = "That secret no longer exists. Pick another or paste a new value.";

/** A new secret's display name: the field's label when it can be one (spec §9.6), else the env name. */
function displayNameOf(field: { name: string; label: string }): string {
  const name = secretDisplayNameSchema.safeParse(field.label.trim().slice(0, 80));
  return name.success ? name.data : field.name;
}
