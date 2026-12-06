import { type AgentStatus, listPeersToolSchema } from "@open-factory/shared";
import { agentMentionOf, renderMentions } from "@open-factory/shared/mentions";
import { inline } from "../../messaging/inline.ts";
import type { Neighborhood } from "../../messaging/neighborhood.ts";
import type { AgentRecord } from "../../principals/principal-store.ts";
import type { Viewer } from "../../principals/viewer.ts";
import {
  callerOf,
  type McpServer,
  type ToolContext,
  type ToolRegistration,
  textResult,
} from "../server.ts";
import { statusLabel } from "./status-label.ts";

type Relation = "manager" | "peer" | "report" | "other";

export function listPeersTool(d: {
  neighborhood: Neighborhood;
  /** The caller as the viewer of every lookup (vis §4.2), built once for this request. */
  viewer: Viewer;
  /** The live status (a loaded runtime) or what the row says. */
  statusOf(agent: AgentRecord): AgentStatus;
  /** The background counts, present only while it waits on background work (never a command). */
  backgroundOf(agent: AgentRecord): string | undefined;
}): ToolRegistration {
  return {
    register(server: McpServer) {
      server.registerTool(
        "list_peers",
        {
          description:
            'List who you can message: agents (your manager, peers and reports) and humans, each with a handle and a mention to write them as. Pass scope "all" to see every agent.',
          inputSchema: listPeersToolSchema,
        },
        async (args: { scope?: "neighborhood" | "all" }, tctx: ToolContext) => {
          const me = callerOf(tctx);
          const n = await d.neighborhood.of(me, d.viewer);
          const rows: [Relation, AgentRecord][] = [
            ...(n.manager ? [["manager", n.manager] as [Relation, AgentRecord]] : []),
            ...n.peers.map((a): [Relation, AgentRecord] => ["peer", a]),
            ...n.reports.map((a): [Relation, AgentRecord] => ["report", a]),
          ];
          if (args.scope === "all") {
            const seen = new Set([me, ...rows.map(([, a]) => a.id)]);
            for (const a of await d.neighborhood.all(d.viewer)) {
              if (!seen.has(a.id)) rows.push(["other", a]);
            }
          }
          const humans = await d.neighborhood.humans();
          const principals = await d.neighborhood.principalsOf(
            rows.map(([, a]) => a.id),
            d.viewer,
          );
          const listed = rows.map(([relation, a]) => {
            const p = principals.get(a.id);
            if (!p) throw new Error(`No principal ${a.id}`);
            return { relation, a, p };
          });
          const lookup = await d.neighborhood.mentionLookup(
            listed.map(({ a }) => a.description),
            d.viewer,
          );
          return textResult({
            peers: [
              ...listed.map(({ relation, a, p }) => {
                const background = d.backgroundOf(a);
                return {
                  handle: `@${p.handle}`,
                  mention: agentMentionOf(p),
                  kind: "agent" as const,
                  displayName: inline(a.displayName),
                  description: inline(renderMentions(a.description, lookup, "agent")),
                  relation,
                  status: statusLabel(d.statusOf(a)),
                  ...(background ? { background } : {}),
                };
              }),
              ...humans.map((h) => ({
                handle: `@${h.handle}`,
                mention: agentMentionOf(h),
                kind: "human" as const,
                name: inline(h.name),
              })),
            ],
          });
        },
      );
    },
  };
}
