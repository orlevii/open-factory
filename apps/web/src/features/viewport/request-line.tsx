import type { AgentSummary, HandoffLive } from "@open-factory/shared";
import { Isolated, UntrustedReason } from "@/components/untrusted-text";
import { useAgentSummary } from "@/features/agents/use-agent-summary";
import { formatTime } from "@/features/session/format";
import { useSelfRef } from "@/lib/session";
import { agentName, useViewport } from "./viewport-context";

/** The agent's open handoff request (viewport spec §6), or null. */
export const handoffOf = (agent: Pick<AgentSummary, "handoff">): HandoffLive | null =>
  agent.handoff ?? null;

/**
 * The request line (design 7), above the strip: "<agent> asked <you|name>: <reason>" with the absolute clock
 * time, while the agent's live summary has an open request; nothing otherwise. Inline text, never a toast. The
 * reason is the agent's own words: plain, bidi-isolated, wrapping, never markdown.
 */
export function RequestLine() {
  const { meta } = useViewport();
  const agent = useAgentSummary(meta.agent.ref, { refetchOnMount: false });
  const selfRef = useSelfRef();
  const handoff = agent ? handoffOf(agent) : null;
  if (!handoff) return null;
  // Names are bidi-isolated as the reason is: one can't reorder the words around it.
  return (
    <p className="text-sm [overflow-wrap:anywhere]">
      <Isolated>{agentName(meta.agent)}</Isolated> asked{" "}
      {handoff.to.ref === selfRef ? "you" : <Isolated>{handoff.to.name}</Isolated>}:{" "}
      <UntrustedReason text={handoff.reason} />
      {/* A no-break space: the dot never ends a line without its time. */}
      <span className="whitespace-nowrap text-muted-foreground">
        {"\u00a0· "}
        <time
          dateTime={handoff.at}
          title={new Date(handoff.at).toLocaleString()}
          className="tabular-nums"
        >
          {formatTime(handoff.at)}
        </time>
      </span>
    </p>
  );
}
