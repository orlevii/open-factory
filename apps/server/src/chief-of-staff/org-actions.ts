import { randomUUID } from "node:crypto";
import { type Db, onCommit, schema } from "@open-factory/db";
import {
  type ActionSubjectKind,
  type ActionVerb,
  type Actor,
  type ChatAction,
  HANDLE_PATTERN,
  NAME_PATTERN,
  normalizeRepo,
  REF_PATTERN,
} from "@open-factory/shared";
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
  /** The second name a sentence needs (`ChatAction.detail`): an assignee's or target's ref, a task's new status. */
  detail?: string;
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
 * The shape of the argument a refused call's subject is read from. A refused argument may be anything the agent
 * typed (a URL with a token in it, a path), so a subject is never the raw text: only an argument that matches its
 * identifier pattern is kept, a repo is its normalised `owner/repo`, and anything else is "".
 */
type SubjectForm = "handle" | "target" | "name" | "repo" | "sourceId" | "factory";

/**
 * The verb a refused tool call was attempting, by tool name (spec §6.2: a refusal emits one `failed` action), with the
 * argument that names its subject and that argument's form. Only writes are here: a read that fails records nothing.
 */
export const TOOL_ACTIONS: Readonly<
  Record<
    string,
    { verb: ActionVerb; subjectKind: ActionSubjectKind; arg: string; form: SubjectForm }
  >
> = {
  create_agent: { verb: "agent_created", subjectKind: "agent", arg: "handle", form: "handle" },
  update_agent: { verb: "agent_updated", subjectKind: "agent", arg: "target", form: "target" },
  write_agent_file: { verb: "agent_updated", subjectKind: "agent", arg: "target", form: "target" },
  archive_agent: { verb: "agent_archived", subjectKind: "agent", arg: "target", form: "target" },
  unarchive_agent: {
    verb: "agent_unarchived",
    subjectKind: "agent",
    arg: "target",
    form: "target",
  },
  restart_agent: { verb: "agent_restarted", subjectKind: "agent", arg: "target", form: "target" },
  create_profile: { verb: "profile_created", subjectKind: "profile", arg: "name", form: "name" },
  write_profile_file: {
    verb: "profile_updated",
    subjectKind: "profile",
    arg: "name",
    form: "name",
  },
  delete_profile: { verb: "profile_deleted", subjectKind: "profile", arg: "name", form: "name" },
  create_kit: { verb: "kit_created", subjectKind: "kit", arg: "name", form: "name" },
  write_kit_file: { verb: "kit_updated", subjectKind: "kit", arg: "name", form: "name" },
  delete_kit: { verb: "kit_deleted", subjectKind: "kit", arg: "name", form: "name" },
  create_project: { verb: "project_created", subjectKind: "project", arg: "name", form: "name" },
  update_project: { verb: "project_updated", subjectKind: "project", arg: "name", form: "name" },
  delete_project: { verb: "project_deleted", subjectKind: "project", arg: "name", form: "name" },
  add_skill_source: { verb: "source_added", subjectKind: "source", arg: "repo", form: "repo" },
  update_skill_source: {
    verb: "source_updated",
    subjectKind: "source",
    arg: "id",
    form: "sourceId",
  },
  remove_skill_source: {
    verb: "source_removed",
    subjectKind: "source",
    arg: "id",
    form: "sourceId",
  },
  rename_secret: { verb: "secret_renamed", subjectKind: "secret", arg: "key", form: "name" },
  delete_secret: { verb: "secret_deleted", subjectKind: "secret", arg: "key", form: "name" },
  delete_credential: {
    verb: "credential_removed",
    subjectKind: "credential",
    arg: "name",
    form: "name",
  },
  update_factory_settings: {
    verb: "settings_changed",
    subjectKind: "settings",
    arg: "",
    form: "factory",
  },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isHandle = (s: string) => s.length >= 2 && s.length <= 40 && HANDLE_PATTERN.test(s);

/** The subject a refused argument may be shown as: an identifier that matches its pattern, else "". */
function safeSubject(form: SubjectForm, args: Record<string, unknown>, arg: string): string {
  if (form === "factory") return "factory";
  const v = args[arg];
  const raw = typeof v === "string" ? v.trim() : "";
  switch (form) {
    case "handle":
      return isHandle(raw) ? raw : "";
    case "target": {
      const h = raw.startsWith("@") ? raw.slice(1) : raw;
      return REF_PATTERN.test(h) || isHandle(h) ? raw : "";
    }
    case "name":
      return NAME_PATTERN.test(raw) ? raw : "";
    case "repo": {
      // A folder's path is never shown; a repo only in its normal form (no userinfo, query or fragment).
      if (args.kind !== "github") return "";
      const n = normalizeRepo(raw);
      return n ? `${n.owner}/${n.repo}` : "";
    }
    case "sourceId":
      return UUID.test(raw) ? raw : "";
  }
}

/** The `failed` action a refused call of `tool` with `args` records, or undefined for a tool that writes nothing. */
export function refusedAction(tool: string, args: unknown, reason: string): OrgAction | undefined {
  const t = TOOL_ACTIONS[tool];
  if (!t) return undefined;
  const a = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  const subject = safeSubject(t.form, a, t.arg);
  return { verb: t.verb, subjectKind: t.subjectKind, subject, failed: true, reason };
}

/**
 * What a failure is logged with: its class and its Postgres code, never the error itself (a driver error's `detail`
 * and a query error's `params` carry the row it refused).
 */
export function errorClass(err: unknown): { error: string; code?: string } {
  const error = err instanceof Error ? err.constructor.name : typeof err;
  for (let x = err as { code?: unknown; cause?: unknown } | undefined; x; x = x.cause as typeof x)
    if (typeof x.code === "string") return { error, code: x.code };
  return { error };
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
      this.d.log.error(
        { ...errorClass(err), verb: action.verb },
        "Publishing an org action failed",
      );
    }
    try {
      await this.record(actor.id, action);
    } catch (err) {
      this.d.log.error(
        { ...errorClass(err), verb: action.verb, agent: actor.id },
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
      detail: action.detail ?? null,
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
