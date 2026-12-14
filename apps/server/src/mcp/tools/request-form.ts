import { type RequestFormArgs, requestFormArgsSchema } from "@brownie/shared";
import { FormRefusedError, type FormService } from "../../forms/form-service.ts";
import type { AgentRecord } from "../../principals/principal-store.ts";
import type { Viewer } from "../../principals/viewer.ts";
import {
  callerOf,
  type McpServer,
  type ToolContext,
  type ToolRegistration,
  toolError,
} from "../server.ts";

type RequestFormDeps = {
  /** The agent holding the token, as the registration built it. */
  caller: AgentRecord;
  /** The caller as the viewer of every lookup (vis §4.2), built once for this request. */
  viewer: Viewer;
  forms: Pick<FormService, "request">;
};

/**
 * `request_form(title, reason, fields)` (Chief of Staff spec §9.1), registered for every agent: asks the first person
 * up the caller's reporting line for details, as a card in their chat with the caller and an Inbox item. The agent
 * keeps working; the answer arrives as a notice in its inbox. A text field that looks like a secret adds a warning, never a refusal.
 */
export function requestFormTool(d: RequestFormDeps): ToolRegistration {
  return {
    register(server: McpServer) {
      server.registerTool(
        "request_form",
        {
          description:
            "Ask the first person up your reporting line for details you can't get yourself: text, a choice, or a secret. A secret field's name is the name it's granted under, to you or to the agent named in for (one of your reports; a spawned agent names its spawner; a Chief of Staff may name any agent its owner can see); you never see its value, and the receiver restarts with it granted. It isn't in the environment: the receiver uses it through `bwn run -- <command>`. The person answers in a form; their answer arrives as a notice in your inbox, so keep working.",
          inputSchema: requestFormArgsSchema,
        },
        async (args: RequestFormArgs, tctx: ToolContext) => {
          if (callerOf(tctx) !== d.caller.id)
            throw new Error("request_form was built for another caller");
          try {
            const r = await d.forms.request(d.caller, args, d.viewer);
            return {
              content: [
                {
                  type: "text" as const,
                  text: `Asked ${r.addressee} (request ${r.id}). Their answer arrives as a notice in your inbox; you can keep working.`,
                },
                ...r.warnings.map((w) => ({ type: "text" as const, text: w })),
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
