import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { UntrustedReason } from "@/components/untrusted-text";
import { formatInboxTime } from "@/features/session/format";
import { useSelfRef } from "@/features/viewport/viewport-context";
import type { InboxItem } from "./api";

type Handoff = NonNullable<InboxItem["handoff"]>;

/** The state's one word, for the row (line one) and its accessible name. */
export const HANDOFF_STATE_WORD: Record<Handoff["state"], string> = {
  open: "Open",
  handed_back: "Handed back",
  replaced: "Replaced",
  ended: "Ended",
};

function When({ at }: { at: string }) {
  const d = new Date(at);
  return (
    <time dateTime={at} title={d.toLocaleString()} className="tabular-nums">
      {formatInboxTime(d, new Date())}
    </time>
  );
}

/** The live state, from the item's `handoff.state` only (the request's row; viewport spec §6.3, §8.5). */
function StateLine({ handoff, about }: { handoff: Handoff; about: string | undefined }) {
  const selfRef = useSelfRef();
  const by = handoff.resolvedBy;
  let line: ReactNode;
  switch (handoff.state) {
    case "open":
      line = "Open";
      break;
    case "handed_back":
      line =
        by && by.ref === selfRef ? (
          <>
            You handed it back · <When at={handoff.at} />
          </>
        ) : by ? (
          <>
            Handed back by <span className="font-mono">@{by.handle}</span> ·{" "}
            <When at={handoff.at} />
          </>
        ) : (
          <>
            Handed back · <When at={handoff.at} />
          </>
        );
      break;
    case "replaced":
      line = "Replaced by a newer request";
      break;
    case "ended":
      // `agent_ended` covers an archive and a termination alike: the item can't tell which.
      line = (
        <>
          Ended: {about ? <span className="font-mono">@{about}</span> : "the agent"} was archived or
          terminated
        </>
      );
      break;
  }
  return (
    <p role="status" className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
      {line}
    </p>
  );
}

/**
 * A `handoff_requested` notice (viewport spec §8.5, design 21; an Inbox-only action pane like LoopHoldPane):
 * who asked, the reason as the agent's own plain text, the live state, then Open browser. No reply.
 */
export function HandoffPane({ item, handoff }: { item: InboxItem; handoff: Handoff }) {
  const agentRef = item.link.kind === "session" ? item.link.agentRef : undefined;
  const open = handoff.state === "open";
  return (
    <div data-pane-body className="relative min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6">
      <div className="grid max-w-[52rem] justify-items-start gap-3">
        <p className="text-sm [overflow-wrap:anywhere]">
          {item.about ? <span className="font-mono">@{item.about}</span> : "The agent"} asked you to
          take over its browser.
        </p>
        <p className="text-sm">
          <UntrustedReason text={handoff.reason} />
        </p>
        <StateLine handoff={handoff} about={item.about} />
        {agentRef && handoff.state !== "ended" && (
          <Button asChild variant={open ? "default" : "outline"} className="mt-1">
            <Link to="/agents/$ref/browser" params={{ ref: agentRef }}>
              Open browser
            </Link>
          </Button>
        )}
      </div>
    </div>
  );
}
