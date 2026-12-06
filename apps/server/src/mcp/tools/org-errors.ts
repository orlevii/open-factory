import type { Actor, ProfileIssue } from "@open-factory/shared";
import { OrgRefusedError } from "../../agents/errors.ts";
import { type OrgActionsPort, refusedAction } from "../../chief-of-staff/org-actions.ts";
import { ApiError, FieldError } from "../../errors.ts";
import { toolError } from "../server.ts";

/** The refused call, when its caller is known: a Chief of Staff's refusal records one `failed` action (spec §6.2). */
export type RefusedCall = {
  actor: Actor;
  tool: string;
  args: unknown;
  actions: OrgActionsPort | undefined;
};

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
 * This is the one place refusals become tool errors, so it is where a refused write is recorded (spec §6.2): an
 * `OrgRefusedError` or `FieldError` for a known caller emits one `failed` action, its verb from the tool's name
 * (`TOOL_ACTIONS`) and its reason the refusal sentence. `OrgActions` stores it only for a Chief of Staff.
 */
export async function toolErrorOf(
  err: unknown,
  call?: RefusedCall,
): Promise<ReturnType<typeof toolError>> {
  if (call?.actions && (err instanceof FieldError || err instanceof OrgRefusedError)) {
    const action = refusedAction(call.tool, call.args, err.message);
    if (action) await call.actions.emit(call.actor, action);
  }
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
