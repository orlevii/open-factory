import { type AgentStatus, listPeersToolSchema } from "@brownie/shared";
import { agentMentionOf, renderMentions } from "@brownie/shared/mentions";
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

type Relation = "manager" | "peer" | "report" | "below" | "other" | "session";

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
            'List who you can message: agents (your manager, peers and reports) and humans, each with a handle and a mention to write them as. `relation` narrows the agents to "manager", "peers", "reports", "below" (every agent under you, at any depth) or "all" (every agent). An agent session of yours is a report with relation "session", and a session sees its sibling sessions as "peers" with relation "session"; a session row adds `sessionName` and `firstLine` (the first line of its first message); the humans are listed only with no `relation` (or "all") and no `status`. `status` keeps only the agents in those statuses, and archived agents appear only when it includes "archived". Every agent under "below" names its manager.',
          inputSchema: listPeersToolSchema,
        },
        async (
          args: {
            relation?: "manager" | "peers" | "reports" | "below" | "all";
            status?: (AgentStatus | "archived")[];
          },
          tctx: ToolContext,
        ) => {
          const me = callerOf(tctx);
          const o = { archived: args.status?.includes("archived") ?? false };
          // "below" reads its own query; the neighborhood is not needed for it.
          const n =
            args.relation === "below"
              ? undefined
              : await d.neighborhood.of(me, d.viewer, undefined, o);
          const hood: [Relation, AgentRecord][] = n
            ? [
                ...(n.manager ? [["manager", n.manager] as [Relation, AgentRecord]] : []),
                ...n.peers.map((a): [Relation, AgentRecord] => ["peer", a]),
                ...n.reports.map((a): [Relation, AgentRecord] => ["report", a]),
              ]
            : [];
          const below =
            args.relation === "below" ? await d.neighborhood.below(me, d.viewer, o) : [];
          // A session is a report of its parent and a peer of its siblings, and shows as "session" either way. The
          // filters read the plain relation first, so "reports" keeps a parent's sessions and "peers" a session's siblings.
          const asSession = ([r, a]: [Relation, AgentRecord]): [Relation, AgentRecord] =>
            a.kind === "session" && (r === "report" || r === "peer") ? ["session", a] : [r, a];
          const rows: [Relation, AgentRecord][] = (
            args.relation === "manager"
              ? hood.filter(([r]) => r === "manager")
              : args.relation === "peers"
                ? hood.filter(([r]) => r === "peer")
                : args.relation === "reports"
                  ? hood.filter(([r]) => r === "report")
                  : args.relation === "below"
                    ? below.map((a): [Relation, AgentRecord] => [
                        a.depth === 1 ? "report" : "below",
                        a,
                      ])
                    : hood
          ).map(asSession);
          if (args.relation === "all") {
            const seen = new Set([me, ...rows.map(([, a]) => a.id)]);
            for (const a of await d.neighborhood.all(d.viewer, undefined, o)) {
              if (!seen.has(a.id)) rows.push(["other", a]);
            }
          }
          // Humans have no status and no relation: they are listed only when neither filter narrows the list
          // (relation "all" is the whole scope, so it keeps them).
          const withHumans =
            (args.relation === undefined || args.relation === "all") && args.status === undefined;
          // Without a status filter the rows are already live agents (archived ones are read only when asked).
          const matches = (a: AgentRecord): boolean =>
            !args.status ||
            (a.archivedAt !== null
              ? args.status.includes("archived")
              : args.status.includes(d.statusOf(a)));
          // An ex-main (archived by Start over: archived_at = was_main_until) is its owner's to open, never listed here;
          // a restored one is an ordinary session again.
          const isExMain = (a: AgentRecord): boolean =>
            a.wasMainUntil !== null && a.archivedAt?.getTime() === a.wasMainUntil.getTime();
          const kept = rows.filter(([, a]) => !isExMain(a) && matches(a));
          const principals = await d.neighborhood.principalsOf(
            kept.map(([, a]) => a.id),
            d.viewer,
          );
          // Every row of a "below" query names its manager: the agent it reports to (a direct report's is the caller).
          const named = args.relation === "below";
          const managerIds = named ? kept.map(([, a]) => a.reportsTo) : [];
          const managers = managerIds.length
            ? await d.neighborhood.principalsOf(managerIds, d.viewer)
            : undefined;
          const listed = kept.map(([relation, a]) => {
            const p = principals.get(a.id);
            if (!p) throw new Error(`No principal ${a.id}`);
            const mgr = named ? managers?.get(a.reportsTo) : undefined;
            return { relation, a, p, mgr };
          });
          const firstLines = await d.neighborhood.firstLines(
            listed.filter(({ a }) => a.kind === "session").map(({ a }) => a.id),
          );
          const humans = withHumans ? await d.neighborhood.humans() : [];
          const lookup = await d.neighborhood.mentionLookup(
            listed.map(({ a }) => a.description),
            d.viewer,
          );
          return textResult({
            peers: [
              ...listed.map(({ relation, a, p, mgr }) => {
                const background = d.backgroundOf(a);
                return {
                  handle: `@${p.handle}`,
                  mention: agentMentionOf(p),
                  kind: "agent" as const,
                  displayName: inline(a.displayName),
                  description: inline(renderMentions(a.description, lookup, "agent")),
                  relation,
                  ...(a.kind === "session"
                    ? { sessionName: a.sessionName, firstLine: firstLines.get(a.id) ?? "" }
                    : {}),
                  ...(mgr ? { manager: agentMentionOf(mgr) } : {}),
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
