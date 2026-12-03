import { useQuery } from "@tanstack/react-query";
import { UntrustedProse } from "@/components/untrusted-text";
import { formatTime } from "@/features/session/format";
import { sessionQueryOptions } from "@/lib/session";

/** An open handoff request: the agent asked a human to take over its browser (viewport spec §6).
 *  PR 3 adds `live.handoff` to the agent's live fields; until then it is always absent. */
export type HandoffLive = {
  /** The person asked. */
  to: { ref: string; name: string };
  /** The agent's own words: plain text, never markdown. */
  reason: string;
  /** When it asked (ISO). */
  at: string;
};

/** The open request on an agent's live fields, or null. The one place that reads `live.handoff`, so
 *  PR 3 replaces this cast with the shared schema's field. */
// PR 3: replace this cast with the shared schema's `handoff` field.
export const handoffOf = (agent: object): HandoffLive | null =>
  (agent as { handoff?: HandoffLive | null }).handoff ?? null;

const toSelfRef = (s: { user: { ref: string } } | null) => s?.user.ref;

/** "<agent> asked <you|name>: <reason>" with the absolute clock time (design 7); nothing while there
 *  is no open request. */
export function RequestLine({
  agentName,
  handoff,
}: {
  agentName: string;
  handoff: HandoffLive | null;
}) {
  const selfRef = useQuery({ ...sessionQueryOptions, select: toSelfRef }).data;
  if (!handoff) return null;
  const who = handoff.to.ref === selfRef ? "you" : handoff.to.name;
  return (
    <p className="text-sm">
      {`${agentName} asked ${who}: `}
      <UntrustedProse text={handoff.reason} />
      <span className="text-muted-foreground">{` · ${formatTime(handoff.at)}`}</span>
    </p>
  );
}
