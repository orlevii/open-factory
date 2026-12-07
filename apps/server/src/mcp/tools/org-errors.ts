import type { ProfileIssue } from "@open-factory/shared";
import type { ActionActor, OrgActionsPort } from "../../chief-of-staff/org-actions.ts";
import { ApiError, FieldError } from "../../errors.ts";
import { UnknownMentionsError } from "../../principals/principal-text.ts";
import { callerOf, type ToolContext, toolError } from "../server.ts";

/** What a row says of a refused mention: never the ref the agent typed. */
export const UNKNOWN_MENTION_REASON = "A mention in the text isn't anyone in this factory.";

/** The refused call, when its caller is known: a Chief of Staff's refusal records one `failed` action (spec §6.2). */
export type RefusedCall = {
  actor: ActionActor;
  tool: string;
  args: unknown;
  actions: OrgActionsPort | undefined;
};

/** A write tool's call, as a tool family that knows only its caller's id names it. */
export type Write = { tool: string; args: unknown; tctx: ToolContext };

/** The refused call of `write` by its token's agent, or undefined when there is no write to record. */
export const refusedCall = (
  write: Write | undefined,
  actions: OrgActionsPort | undefined,
): RefusedCall | undefined =>
  write && {
    actor: { kind: "agent", id: callerOf(write.tctx) },
    tool: write.tool,
    args: write.args,
    actions,
  };

/**
 * Records a refused write tool call (spec §6.1 "success or failure"): the one path every tool's refusal takes, the org
 * tools' through `toolErrorOf`, the task, schedule and restart tools' from where they answer. `result` is the tool
 * error the agent gets; its sentence is the row's reason. A read tool, or an actor that isn't a Chief of Staff,
 * records nothing (`OrgActions.refused`).
 */
export async function recordRefusal(
  call: RefusedCall | undefined,
  result: ReturnType<typeof toolError>,
  err?: unknown,
): Promise<ReturnType<typeof toolError>> {
  // An unknown mention's sentence echoes the typed ref, which may be any token: the row says only that it happened.
  const reason =
    err instanceof UnknownMentionsError ? UNKNOWN_MENTION_REASON : (result.content[0]?.text ?? "");
  if (call?.actions) await call.actions.refused(call.actor, call.tool, call.args, reason);
  return result;
}

/** The service's field names are the form's; a tool's parameters are named as the tool's input (spec §7.2). */
const TOOL_FIELD: Record<string, string> = {
  reportsTo: "reports_to",
  displayName: "display_name",
};

/** `path: message`, or the file when the issue has no path. */
const issueLine = (i: ProfileIssue) => {
  const where = i.path ?? i.file;
  return i.message.startsWith(where) ? i.message : `${where}: ${i.message}`;
};

/**
 * An org service's refusal as a tool error (spec §7.2): a `FieldError` becomes `<field>: <message>` (for example
 * "handle: Another agent or person has this handle"), an `invalid_config` (a profile) or `config_invalid` (an agent's
 * files) lists its error issues as
 * `path: message` lines, any other `ApiError` (`OrgRefusedError` included) is its own sentence. Anything else is a bug and is rethrown: the SDK answers it without the message.
 *
 * Every refusal it answers for a known caller is recorded (`recordRefusal`), whatever its kind: a field, an org
 * refusal, in use, stale, not found, an invalid config.
 */
export async function toolErrorOf(
  err: unknown,
  call?: RefusedCall,
): Promise<ReturnType<typeof toolError>> {
  return recordRefusal(call, answerOf(err), err);
}

/** The tool error an `ApiError` answers; anything else is rethrown. */
function answerOf(err: unknown): ReturnType<typeof toolError> {
  if (err instanceof FieldError) {
    const [field] = Object.keys((err.extra.fields as Record<string, string>) ?? {});
    return toolError(field ? `${TOOL_FIELD[field] ?? field}: ${err.message}` : err.message);
  }
  if (err instanceof ApiError) {
    const issues =
      err.code === "invalid_config" || err.code === "config_invalid"
        ? (err.extra.issues as ProfileIssue[] | undefined)
        : undefined;
    const errors = issues?.filter((i) => i.severity === "error") ?? [];
    return toolError(errors.length ? errors.map(issueLine).join("\n") : err.message);
  }
  throw err;
}
