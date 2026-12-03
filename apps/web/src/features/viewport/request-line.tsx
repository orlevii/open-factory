import type { AgentSummary, HandoffLive } from "@open-factory/shared";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Isolated, visibleControls } from "@/components/untrusted-text";
import { useAgentSummary } from "@/features/agents/use-agent-summary";
import { formatClockTime } from "@/features/session/format";
import { useSelfRef } from "@/lib/session";
import { agentName, useViewport } from "./viewport-context";

/** The agent's open handoff request (viewport spec §6), or null. */
export const handoffOf = (agent: Pick<AgentSummary, "handoff">): HandoffLive | null =>
  agent.handoff ?? null;

/**
 * The request line (design 7), above the strip: "<agent> asked <you|name> · <time>: “<reason>”" while the agent's
 * live summary has an open request; nothing otherwise. The time comes first so a clamp never hides it, with the date
 * when it isn't today. Inline text, never a toast. The reason is the agent's own words: plain, quoted inside its
 * isolate, controls shown as tokens, never markdown. Below `md` the line clamps to two lines with "Show all", which
 * expands it in place (the factory notice's pattern); from `md` up it is whole.
 */
export function RequestLine() {
  const { meta } = useViewport();
  const agent = useAgentSummary(meta.agent.ref, { refetchOnMount: false });
  const selfRef = useSelfRef();
  const handoff = agent ? handoffOf(agent) : null;
  if (!handoff) return null;
  // Keyed by the request: a new one starts clamped again.
  return (
    <ClampedLine key={`${handoff.at}:${handoff.reason}`}>
      {/* Names are bidi-isolated as the reason is: one can't reorder the words around it. */}
      <Isolated>{agentName(meta.agent)}</Isolated> asked{" "}
      {handoff.to.ref === selfRef ? "you" : <Isolated>{handoff.to.name}</Isolated>}
      {/* A no-break space: the dot never ends a line without its time. */}
      <span className="whitespace-nowrap text-muted-foreground">
        {"\u00a0· "}
        <time
          dateTime={handoff.at}
          title={new Date(handoff.at).toLocaleString()}
          className="tabular-nums"
        >
          {formatClockTime(handoff.at, new Date())}
        </time>
      </span>
      : <Isolated>{`“${visibleControls(handoff.reason)}”`}</Isolated>
    </ClampedLine>
  );
}

/** The line, two lines at most below `md` until Show all; the overflow is measured after layout and on resize. */
function ClampedLine({ children }: { children: ReactNode }) {
  const [all, setAll] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (all || !el) return;
    const measure = () => setOverflows(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [all]);
  return (
    <div>
      <p
        ref={ref}
        className={`text-sm [overflow-wrap:anywhere] ${all ? "" : "max-md:line-clamp-2"}`}
      >
        {children}
      </p>
      {!all && overflows && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="mt-1 rounded-sm text-[0.8125rem] text-muted-foreground underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring pointer-coarse:inline-flex pointer-coarse:min-h-10 pointer-coarse:items-center md:hidden"
        >
          Show all
        </button>
      )}
    </div>
  );
}
