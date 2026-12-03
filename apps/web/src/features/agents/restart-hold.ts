import type { AgentSummary } from "@open-factory/shared";
import { mentionOf } from "@open-factory/shared/mentions";
import { useQuery } from "@tanstack/react-query";
import { holderOf } from "@/features/session/status-badge";
import { sessionQueryOptions } from "@/lib/session";

const toUserRef = (s: { user: { ref: string } } | null) => s?.user.ref;

/**
 * Why a Restart now can't run: a taken-over agent's browser is held, and the server refuses a
 * restart with 409 `taken_over` until it is handed back (spec §5.6). Undefined when it can run.
 */
export function useRestartHold(agent: { takeover?: AgentSummary["takeover"] }): string | undefined {
  const selfRef = useQuery({ ...sessionQueryOptions, select: toUserRef }).data;
  const holder = holderOf(agent.takeover, selfRef ? mentionOf(selfRef) : undefined);
  if (!holder) return undefined;
  return holder.self ? "you have its browser" : `${holder.name} has its browser`;
}
