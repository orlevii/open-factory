import { type HarnessId, startSessionToolSchema } from "@brownie/shared";
import type { EventStore } from "../../agents/event-store.ts";
import { ApiError } from "../../errors.ts";
import type { AgentRecord } from "../../principals/principal-store.ts";
import type { StartSession } from "../../sessions/session-service.ts";
import {
  callerOf,
  callIdOf,
  type McpServer,
  type ToolContext,
  type ToolRegistration,
  textResult,
  toolError,
} from "../server.ts";

/** What `start_session` needs of the session service, and the store to read rows and mentions. */
export interface StartSessionPort {
  start(i: StartSession): Promise<{ session: AgentRecord; started: Promise<void> }>;
}

/**
 * `start_session(name, brief)` (B2 §7.2): a session of the caller, forked from its session at its last completed turn.
 * Called by a session, the new one is its sibling: it reports to the original parent and forks the caller's session
 * (§7.4). Returns as soon as the snapshot is taken; the session starts in the background.
 */
export function startSessionTool(d: {
  /** The caller, as the registration built it (a live persistent agent, or a session). */
  caller: AgentRecord;
  sessions: StartSessionPort;
  store: Pick<EventStore, "agentByIdSystem" | "agentMention">;
  /** The caller's harness: how its MCP client names the calling tool row (see `callIdOf`). */
  harness: HarnessId | undefined;
}): ToolRegistration {
  return {
    register(server: McpServer) {
      server.registerTool(
        "start_session",
        {
          description:
            "Start an agent session for a topic that will take its own conversation. It starts knowing everything you knew before this turn, so the brief can be short: say what the topic is and what you want back. The brief becomes its first message, from you. Returns at once with the session's mention.",
          inputSchema: startSessionToolSchema,
        },
        async (args: { name: string; brief: string }, tctx: ToolContext) => {
          if (callerOf(tctx) !== d.caller.id)
            throw new Error("start_session was built for another caller");
          const { store, caller } = d;
          const parent =
            caller.kind === "session" ? await store.agentByIdSystem(caller.reportsTo) : caller;
          if (!parent) return toolError("You can't start a session.");
          let session: AgentRecord;
          try {
            ({ session } = await d.sessions.start({
              parent,
              source: caller,
              starter: { kind: "agent", id: caller.id },
              name: args.name,
              brief: args.brief,
              callId: callIdOf(tctx, d.harness),
            }));
          } catch (err) {
            if (!(err instanceof ApiError)) throw err;
            // The CPO's copy (Q92): an archived session can be restored instead; another archived agent can't.
            return toolError(
              err.code === "handle_taken" &&
                err.extra.state === "archived" &&
                err.extra.session === true
                ? `${err.message} Restore it with unarchive_agent, or pick another name.`
                : err.message,
            );
          }
          const mention = await store.agentMention(session.id);
          return textResult({
            session: mention,
            ...(caller.kind === "session"
              ? {
                  note: `${mention} reports to ${await store.agentMention(parent.id)}, like you.`,
                }
              : {}),
          });
        },
      );
    },
  };
}
