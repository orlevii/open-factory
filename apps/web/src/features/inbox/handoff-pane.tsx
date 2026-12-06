import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { UntrustedReason } from "@/components/untrusted-text";
import { formatClockTime } from "@/features/session/format";
import { useSelfRef } from "@/lib/session";
import type { InboxItem } from "./api";
import { aboutOf } from "./credential-notice";

type Handoff = NonNullable<InboxItem["handoff"]>;

function When({ at }: { at: string }) {
  const d = new Date(at);
  return (
    <time dateTime={at} title={d.toLocaleString()} className="tabular-nums">
      {formatClockTime(at, new Date())}
    </time>
  );
}

/** The live state, from the item's `handoff.state` only (the request's row; viewport spec §6.3, §8.5). */
function StateLine({
  handoff,
  about,
  itemAt,
}: {
  handoff: Handoff;
  about: string | undefined;
  /** When the item was written: the day the pane's header shows. */
  itemAt: string;
}) {
  const selfRef = useSelfRef();
  const by = handoff.resolvedBy;
  let line: ReactNode;
  switch (handoff.state) {
    case "open":
      // `at` is when the request was made while it's open.
      line = (
        <>
          Open since <When at={handoff.at} />
        </>
      );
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
          Ended: {about ? <span className="font-mono">{about}</span> : "the agent"} was archived or
          terminated
        </>
      );
      break;
    case "expired": {
      // Browser spec §8.9: nobody took over within 24 hours. A bare time under a header with another day
      // would read as that day's: an expiry today then says so (another day's carries its date).
      const today = new Date().toDateString();
      const sayToday =
        new Date(handoff.at).toDateString() === today && new Date(itemAt).toDateString() !== today;
      line = (
        <>
          Expired{sayToday ? " today" : ""} · <When at={handoff.at} />
        </>
      );
      break;
    }
  }
  return (
    <p role="status" className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
      {line}
    </p>
  );
}

/**
 * Browser spec §8.9 (A12): an open request's "Updated · <time>" after a same-person update, and its deadline as a
 * clock time, never relative ("Expires at 11:51" today, "Expires 5 Dec, 11:51" another day).
 */
function OpenLines({ handoff }: { handoff: Handoff }) {
  const now = new Date();
  const expires = handoff.expiresAt;
  return (
    <>
      {handoff.updatedAt && (
        <p className="text-sm text-muted-foreground">
          Updated · <When at={handoff.updatedAt} />
        </p>
      )}
      {expires && (
        <p className="text-sm text-muted-foreground">
          Expires {new Date(expires).toDateString() === now.toDateString() ? "at " : ""}
          <When at={expires} />
        </p>
      )}
    </>
  );
}

/**
 * A `handoff_requested` notice (viewport spec §8.5, design 21; an Inbox-only action pane like LoopHoldPane):
 * who asked, the reason as the agent's own plain text, the live state, then Open browser. No reply.
 */
export function HandoffPane({ item, handoff }: { item: InboxItem; handoff: Handoff }) {
  const agentRef = item.link.kind === "session" ? item.link.agentRef : undefined;
  const open = handoff.state === "open";
  const about = aboutOf(item);
  return (
    <div data-pane-body className="relative min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6">
      <div className="grid max-w-[52rem] justify-items-start gap-3">
        <p className="text-sm [overflow-wrap:anywhere]">
          {about ? <span className="font-mono">{about}</span> : "The agent"} asked you to take over
          its browser.
        </p>
        <p className="text-sm">
          <UntrustedReason text={handoff.reason} />
        </p>
        {/* The state and, while open, its update and deadline: one muted block, 4px between lines. */}
        <div className="grid gap-1">
          <StateLine handoff={handoff} about={about} itemAt={item.createdAt} />
          {open && <OpenLines handoff={handoff} />}
        </div>
        {agentRef && handoff.state !== "ended" && handoff.state !== "expired" && (
          // Primary while open; after a hand-back or a replacement the person can still look, as a ghost pulled
          // back by its own padding so its label keeps the text's edge.
          <Button
            asChild
            variant={open ? "default" : "ghost"}
            className={open ? undefined : "mt-1 -ml-2.5"}
          >
            <Link to="/agents/$ref/browser" params={{ ref: agentRef }}>
              Open browser
            </Link>
          </Button>
        )}
      </div>
    </div>
  );
}
