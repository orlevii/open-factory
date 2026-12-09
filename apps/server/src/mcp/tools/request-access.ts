import {
  capabilityName,
  type RequestAccessArgs,
  requestAccessArgsSchema,
} from "@open-factory/shared";
import { FormRefusedError, type FormService } from "../../forms/form-service.ts";
import type { AgentRecord } from "../../principals/principal-store.ts";
import {
  callerOf,
  type McpServer,
  type ToolContext,
  type ToolRegistration,
  toolError,
} from "../server.ts";

type RequestAccessDeps = {
  /** The agent holding the token, as the registration built it. */
  caller: AgentRecord;
  forms: Pick<FormService, "requestAccess">;
};

/**
 * `request_access(capability, reason)` (spec §4), registered for every agent: asks the first person up the caller's
 * reporting line to turn a capability on for it, as a card in their chat and an Inbox item. The agent keeps working; the
 * answer arrives as a notice. Refusals are tool errors, and nothing is stored on one.
 */
export function requestAccessTool(d: RequestAccessDeps): ToolRegistration {
  return {
    register(server: McpServer) {
      server.registerTool(
        "request_access",
        {
          description:
            "Ask the first person up your reporting line to turn on a capability for you: the Browser (capability browser), when a task needs a browser you don't have, or Docker inside (capability docker), when a task needs Docker of its own, such as a test that starts a database container. They approve it from chat or the Inbox; if they do, you restart with it on and get a notice, and you can keep working meanwhile.",
          inputSchema: requestAccessArgsSchema,
        },
        async (args: RequestAccessArgs, tctx: ToolContext) => {
          if (callerOf(tctx) !== d.caller.id)
            throw new Error("request_access was built for another caller");
          try {
            const r = await d.forms.requestAccess(d.caller, args);
            return {
              content: [
                {
                  type: "text" as const,
                  text: `Asked ${r.addressee} to turn on ${capabilityName(args.capability)} for you (request ${r.id}). If they approve, you restart with it on and get a notice; you can keep working.`,
                },
              ],
            };
          } catch (err) {
            if (err instanceof FormRefusedError) return toolError(err.message);
            throw err;
          }
        },
      );
    },
  };
}
