import { randomUUID } from "node:crypto";
import { type Db, onCommit, schema } from "@open-factory/db";
import type { ActionSubjectKind, ActionVerb, Actor, ChatAction } from "@open-factory/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { EventBus } from "../agents/event-bus.ts";

/** One org write, as a service reports it: what was done to what. Names and references only, never a value. */
export type OrgAction = {
  verb: ActionVerb;
  subjectKind: ActionSubjectKind;
  subject: string;
  /** A sensitive change's sentence (spec §6.2). */
  effect?: string;
  /** A refused write: `reason` is the refusal sentence. */
  failed?: boolean;
  reason?: string;
};

/** Who acted. A service that knows only the principal's id (schedules) passes that. */
export type ActionActor = Actor | { kind: "agent" | "human"; id: string };

/** What a service needs of `OrgActions`: an optional dependency, so a service built without it emits nothing. */
export type OrgActionsPort = Pick<OrgActions, "emit">;

/** The kinds every human hears about from an agent actor (I7 §8.3): today's `org_action` frames. */
const BROADCAST: ReadonlySet<ActionVerb> = new Set([
  "agent_created",
  "agent_archived",
  "agent_unarchived",
  "profile_created",
]);

/**
 * The verb a refused tool call was attempting, by tool name (spec §6.2: a refusal emits one `failed` action), with the
 * argument that names its subject. Only writes are here: a read that fails records nothing.
 */
export const TOOL_ACTIONS: Readonly<
  Record<string, { verb: ActionVerb; subjectKind: ActionSubjectKind; arg: string }>
> = {
  create_agent: { verb: "agent_created", subjectKind: "agent", arg: "handle" },
  update_agent: { verb: "agent_updated", subjectKind: "agent", arg: "target" },
  write_agent_file: { verb: "agent_updated", subjectKind: "agent", arg: "target" },
  archive_agent: { verb: "agent_archived", subjectKind: "agent", arg: "target" },
  unarchive_agent: { verb: "agent_unarchived", subjectKind: "agent", arg: "target" },
  restart_agent: { verb: "agent_restarted", subjectKind: "agent", arg: "target" },
  create_profile: { verb: "profile_created", subjectKind: "profile", arg: "name" },
  write_profile_file: { verb: "profile_updated", subjectKind: "profile", arg: "name" },
  delete_profile: { verb: "profile_deleted", subjectKind: "profile", arg: "name" },
  create_kit: { verb: "kit_created", subjectKind: "kit", arg: "name" },
  write_kit_file: { verb: "kit_updated", subjectKind: "kit", arg: "name" },
  delete_kit: { verb: "kit_deleted", subjectKind: "kit", arg: "name" },
  create_project: { verb: "project_created", subjectKind: "project", arg: "name" },
  update_project: { verb: "project_updated", subjectKind: "project", arg: "name" },
  delete_project: { verb: "project_deleted", subjectKind: "project", arg: "name" },
  add_skill_source: { verb: "source_added", subjectKind: "source", arg: "repo" },
  update_skill_source: { verb: "source_updated", subjectKind: "source", arg: "id" },
  remove_skill_source: { verb: "source_removed", subjectKind: "source", arg: "id" },
  rename_secret: { verb: "secret_renamed", subjectKind: "secret", arg: "key" },
  delete_secret: { verb: "secret_deleted", subjectKind: "secret", arg: "key" },
  delete_credential: { verb: "credential_removed", subjectKind: "credential", arg: "name" },
  update_factory_settings: { verb: "settings_changed", subjectKind: "settings", arg: "" },
};

/** The `failed` action a refused call of `tool` with `args` records, or undefined for a tool that writes nothing. */
export function refusedAction(tool: string, args: unknown, reason: string): OrgAction | undefined {
  const t = TOOL_ACTIONS[tool];
  if (!t) return undefined;
  const raw =
    t.arg && args && typeof args === "object"
      ? (args as Record<string, unknown>)[t.arg]
      : undefined;
  const subject = typeof raw === "string" ? raw.trim() : "";
  return { verb: t.verb, subjectKind: t.subjectKind, subject, failed: true, reason };
}

/**
 * The one recording path for org writes (spec §6.2, CTO R2): every service write that takes an actor calls `emit`
 * once its write has committed. An agent actor's four broadcast kinds go to every human as today's `org_action`
 * frame; a Chief of Staff's every action is also stored as a `chat_action` row from it to its owner, delivered, with
 * no Inbox item (it is inserted here, never through `createHumanMessage`).
 *
 * `emit` never throws: the write it follows stands whatever happens here, and a failure is logged with the verb only.
 */
export class OrgActions {
  constructor(
    private readonly d: {
      db: Db;
      bus: Pick<EventBus, "publishAll">;
      log: Pick<FastifyBaseLogger, "error">;
      now?: () => Date;
    },
  ) {}

  /** With `tx`, after that transaction commits (never when it rolls back); otherwise now. */
  async emit(actor: ActionActor, action: OrgAction, tx?: object): Promise<void> {
    if (tx) {
      onCommit(tx, `org_action:${randomUUID()}`, () => void this.emit(actor, action));
      return;
    }
    if (actor.kind !== "agent") return;
    try {
      if ("ref" in actor && BROADCAST.has(action.verb))
        this.d.bus.publishAll({
          type: "org_action",
          action: action.verb as "agent_created",
          by: actor.ref,
          subject: action.subject,
        });
    } catch (err) {
      this.d.log.error({ err, verb: action.verb }, "Publishing an org action failed");
    }
    try {
      await this.record(actor.id, action);
    } catch (err) {
      this.d.log.error(
        { err, verb: action.verb, agent: actor.id },
        "Recording a Chief of Staff's action failed",
      );
    }
  }

  /** Stores the action as a `chat_action` row when `agentId` is a Chief of Staff with an owner; else nothing. */
  async record(agentId: string, action: OrgAction): Promise<void> {
    const { db } = this.d;
    const [agent] = await db
      .select({ chiefOfStaff: schema.agents.chiefOfStaff, owner: schema.agents.reportsTo })
      .from(schema.agents)
      .where(eq(schema.agents.id, agentId));
    if (!agent?.chiefOfStaff || !agent.owner) return;
    // The turn the write happened in: the agent's open one (a tool call runs inside a turn).
    const [turn] = await db
      .select({ id: schema.turns.id })
      .from(schema.turns)
      .where(and(eq(schema.turns.agentId, agentId), isNull(schema.turns.endedAt)))
      .orderBy(desc(schema.turns.startedAt))
      .limit(1);
    const payload: ChatAction = {
      verb: action.verb,
      subjectKind: action.subjectKind,
      subject: action.subject,
      effect: action.effect ?? null,
      failed: action.failed ?? false,
      reason: action.reason ?? null,
      turnId: turn?.id ?? null,
    };
    const now = this.d.now?.() ?? new Date();
    await db.insert(schema.messages).values({
      id: randomUUID(),
      kind: "system",
      notice: "chat_action",
      fromId: agentId,
      toId: agent.owner,
      body: "",
      state: "delivered",
      createdAt: now,
      deliveredAt: now,
      action: payload,
    });
  }
}
