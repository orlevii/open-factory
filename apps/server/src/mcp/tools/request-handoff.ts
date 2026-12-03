import { z } from "zod";
import type { AgentRecord } from "../../principals/principal-store.ts";
import { HandoffRefusedError, type HandoffService } from "../../viewports/handoffs.ts";
import {
  callerOf,
  type McpServer,
  type ToolContext,
  type ToolRegistration,
  toolError,
} from "../server.ts";

type RequestHandoffDeps = {
  /** The agent holding the token, as the registration built it. */
  caller: AgentRecord;
  handoffs: Pick<HandoffService, "request">;
};

/** Runs of whitespace and control characters (newlines included) in a reason. */
const SPACING = /[\s\p{Cc}]+/gu;
/** A visible character: neither whitespace, a control character nor a format one (U+200B-U+200D, U+2060, U+FEFF...). */
const VISIBLE = /[^\s\p{Cc}\p{Cf}]/u;
const BLANK_REASON = "Say what you need them to do at the browser.";

/** The reason as stored: whitespace and control characters collapse to single spaces, trimmed (the cap applies after). */
export function collapseReason(s: string): string {
  return s.replace(SPACING, " ").trim();
}

const requestHandoffSchema = z.object({
  to: z
    .string()
    .optional()
    .describe(
      "The person to ask, written as for send_message; leave it out for the first person up your reporting line",
    ),
  reason: z
    .string()
    .overwrite(collapseReason)
    .refine((s) => VISIBLE.test(s), BLANK_REASON) // empty included: one error, whatever made it blank
    .max(500)
    .describe(
      "What you need them to do at the browser, e.g. Log in to X (plain text, up to 500 characters)",
    ),
});

/**
 * `request_handoff(to?, reason)` (viewport spec §6.1), registered for every agent: asks one human to take over the
 * agent's browser with an Inbox item, for local and Docker agents alike. Refused without a registered viewport, for a
 * `to` that isn't an enabled person, and with no person up the line. The result tells the agent to end its turn: the instruction is the mechanism, the
 * takeover the enforcement (D12).
 */
export function requestHandoffTool(d: RequestHandoffDeps): ToolRegistration {
  return {
    register(server: McpServer) {
      server.registerTool(
        "request_handoff",
        {
          description:
            "Ask a person to take over your browser when you need a human there (a login, a 2FA code, a CAPTCHA). They get an Inbox item; when they hand back, you're woken with their note. Register your browser with register_viewport first. After calling this, end your turn and don't use the browser until you're woken.",
          inputSchema: requestHandoffSchema,
        },
        async (args: z.infer<typeof requestHandoffSchema>, tctx: ToolContext) => {
          const id = callerOf(tctx);
          if (id !== d.caller.id) throw new Error("request_handoff was built for another caller");
          try {
            const r = await d.handoffs.request(id, {
              ...(args.to !== undefined ? { to: args.to } : {}),
              reason: args.reason,
            });
            return {
              content: [
                {
                  type: "text" as const,
                  text: `Requested: ${r.name} got an Inbox item. End your turn now. A human will take over your browser; you'll be woken with their hand-back note. Don't use the browser until then.`,
                },
                // `to` resolved by handle: the plain-mention warning send_message gives.
                ...(r.warning ? [{ type: "text" as const, text: r.warning }] : []),
              ],
            };
          } catch (err) {
            if (err instanceof HandoffRefusedError) return toolError(err.message);
            throw err;
          }
        },
      );
    },
  };
}
