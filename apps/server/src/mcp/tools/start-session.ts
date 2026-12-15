import { type HarnessId, type SessionFrom, startSessionToolSchema } from "@brownie/shared";
import type { EventStore } from "../../agents/event-store.ts";
import { ApiError } from "../../errors.ts";
import type { AgentRecord } from "../../principals/principal-store.ts";
import { FORK_FAILED, type StartSession } from "../../sessions/session-service.ts";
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
 * `start_session(brief, name?, from?)` (spec §5.1): a session of the agent, forked from main's session at its last
 * completed turn (`from: "main"`), or a fresh one in the same workspace and memory (`from: "empty"`). Called by a
 * session, the new one is its sibling: it reports to the agent, and From main is still main's conversation, never the
 * caller's. Returns as soon as the snapshot is taken; the session starts in the background.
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
            "Start an agent session for a topic that will take its own conversation. The brief becomes its first message, from you. From main means main's conversation, never the caller's: a brief from a session carries what the new session needs from it. Returns at once with the session's mention.",
          inputSchema: startSessionToolSchema,
        },
        async (args: { name?: string; brief: string; from: SessionFrom }, tctx: ToolContext) => {
          if (callerOf(tctx) !== d.caller.id)
            throw new Error("start_session was built for another caller");
          const { store, caller } = d;
          const parent =
            caller.kind === "session" ? await store.agentByIdSystem(caller.reportsTo) : caller;
          if (!parent) return toolError("You can't start a session.");
          let session: AgentRecord;
          try {
            ({ session } = await d.sessions.start({
              agent: parent,
              starter: { kind: "agent", id: caller.id },
              from: args.from,
              ...(args.name !== undefined ? { name: args.name } : {}),
              firstMessage: args.brief,
              callId: callIdOf(tctx, d.harness),
            }));
          } catch (err) {
            if (!(err instanceof ApiError)) throw err;
            if (err.code === "fork_failed")
              return toolError(
                `${FORK_FAILED} Call start_session again with from: "empty" to start a fresh session.`,
              );
            if (err.code === "no_completed_turn")
              return toolError(
                `${err.message} Call start_session again with from: "empty" to start a fresh session.`,
              );
            return toolError(err.message);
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
