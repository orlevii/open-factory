import { type HarnessId, sendMessageToolSchema } from "@open-factory/shared";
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
 * `send_message(to[], body, urgent?)` (spec §6.1, I1 §4.4). The sender is always the token's agent; returns once the row is
 * committed and handed to the recipient, never waiting for a wake or a start.
 */
export function sendMessageTool(
  router: Pick<Router, "send">,
  /** The caller's harness: how its MCP client names the calling tool row (see `callIdOf`). */
  harness: HarnessId | undefined,
): ToolRegistration {
  return {
    register(server: McpServer) {
      server.registerTool(
        "send_message",
        {
          description:
            "Send a message to one or more agents or people, up to 10, each as their mention <@ref|handle>, ref, or @handle. Every recipient sees the full list. This is how you answer a message: your text output doesn't reach its sender. Set urgent only when what a working agent is doing is now wrong: it stops the agent's current tool and turn.",
          inputSchema: sendMessageToolSchema,
        },
        async (args: { to: string[]; body: string; urgent?: boolean }, tctx: ToolContext) => {
          let sent: Awaited<ReturnType<typeof router.send>>;
          try {
            sent = await router.send(
              { agentId: callerOf(tctx), callId: callIdOf(tctx, harness) },
              args.to,
              args.body,
              args.urgent ?? false,
            );
          } catch (e) {
            if (e instanceof UnknownMentionsError) return toolError(e.message);
            throw e;
          }
          const { results, warnings } = sent;
          if (results.every((r) => r.status === "refused"))
            return toolError(
              results.map((r) => (r.status === "refused" ? r.reason : "")).join("\n"),
            );
          // The router names each recipient by its mention.
          return textResult({
            results: results.map((r) =>
              "recipient_status" in r
                ? { ...r, recipient_status: statusLabel(r.recipient_status) }
                : r,
            ),
            ...(warnings.length ? { warnings } : {}),
          });
        },
      );
    },
  };
}
