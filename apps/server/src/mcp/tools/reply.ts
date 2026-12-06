import { type HarnessId, replyToolSchema } from "@open-factory/shared";
import type { Router } from "../../messaging/router.ts";
import { UnknownMentionsError } from "../../principals/principal-text.ts";
import {
  callerOf,
  callIdOf,
  type McpServer,
  type ToolContext,
  type ToolRegistration,
  textResult,
  toolError,
} from "../server.ts";
import { statusLabel } from "./status-label.ts";

/**
 * `reply(message_id, body)` (vis §6.1): answers the sender of a message the caller received, when that sender is a
 * Chief of Staff (hidden from the caller, so `send_message` can't reach it). The two refusals' sentences are the
 * spec's; a message that doesn't exist and one the caller didn't receive answer the same.
 */
export function replyTool(
  router: Pick<Router, "reply">,
  harness: HarnessId | undefined,
): ToolRegistration {
  return {
    register(server: McpServer) {
      server.registerTool(
        "reply",
        {
          description:
            "Answer a message from someone's Chief of Staff, by the id its envelope shows. It is the only way to reach a Chief of Staff: send_message can't. The reply goes to that message's sender only.",
          inputSchema: replyToolSchema,
        },
        async (args: { message_id: string; body: string }, tctx: ToolContext) => {
          let out: Awaited<ReturnType<typeof router.reply>>;
          try {
            out = await router.reply(
              { agentId: callerOf(tctx), callId: callIdOf(tctx, harness) },
              args.message_id,
              args.body,
            );
          } catch (e) {
            if (e instanceof UnknownMentionsError) return toolError(e.message);
            throw e;
          }
          if (out.status === "miss") return toolError(`No message ${args.message_id} to you.`);
          if (out.status === "not_chief")
            return toolError("reply is only for a Chief of Staff's messages; use send_message.");
          const r = out.result;
          if (r.status === "refused") return toolError(r.reason);
          return textResult(
            "recipient_status" in r
              ? { ...r, recipient_status: statusLabel(r.recipient_status) }
              : r,
          );
        },
      );
    },
  };
}
