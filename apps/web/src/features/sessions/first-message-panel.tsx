import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useHandle } from "@/features/agents/use-agent-index";
import { formatModified } from "@/features/files/format";
import { ClampedMarkdown } from "@/features/session/message-block";
import { useIsMobile } from "@/hooks/use-mobile";
import { sessionInfoQueryOptions } from "./api";
import { LEAD_ROW } from "./copy";
import { startedByLine, wasMainLine } from "./started-by";

/** Messages clamp at 40 lines (the chat's rule); on a phone, six, with Show all (design §7). */
const PHONE_LINES = 6;
const CHAT_LINES = 40;

/**
 * The brief under the lead row, in the chat's prose style. Mounted only while expanded, so it is also the only thing
 * that asks for the brief (the toggle's prefetch aside). No transition: it is there or it is not (N5). While the brief
 * loads, one muted line the height of the meta line is reserved, so nothing below jumps when it arrives.
 */
export function FirstMessagePanel({
  agentRef,
  parentRef,
}: {
  agentRef: string;
  parentRef: string;
}) {
  const parentHandle = useHandle(parentRef);
  const q = useQuery(sessionInfoQueryOptions(agentRef));
  const mobile = useIsMobile();
  // A retry of a brief that never loaded puts the query back to pending: the line stays, its button held and busy
  // (it keeps focus; a disabled one would drop it), until the answer comes.
  const [retrying, setRetrying] = useState(false);
  if (q.isError || (retrying && !q.data))
    return (
      <p className="flex items-center gap-1 text-[0.8125rem] leading-[1.125rem] text-muted-foreground">
        <span>{LEAD_ROW.loadFailed} </span>
        <Button
          variant="ghost"
          size="sm"
          aria-disabled={retrying || undefined}
          aria-busy={retrying || undefined}
          onClick={() => {
            if (retrying) return;
            setRetrying(true);
            void q.refetch().finally(() => setRetrying(false));
          }}
        >
          {LEAD_ROW.tryAgain}
        </Button>
      </p>
    );
  if (!q.data)
    return <p data-brief-loading className="h-[1.125rem] text-[0.8125rem] text-muted-foreground" />;
  const { firstMessage, startedBy, startedAt, startedFrom, wasMainUntil } = q.data;
  const brief = firstMessage?.body ?? "";
  const firstMessageId = firstMessage?.id;
  // An ex-main has no starter (M5): it says what it was instead.
  const started = wasMainUntil
    ? wasMainLine(parentHandle, wasMainUntil)
    : startedByLine(startedBy, formatModified(startedAt, new Date()), startedFrom);
  return (
    <div className="grid justify-items-start gap-1.5">
      <div dir="auto" className="min-w-0 max-w-full">
        <ClampedMarkdown
          source={brief}
          variant="default"
          limit={mobile ? PHONE_LINES : CHAT_LINES}
        />
      </div>
      <div className="flex flex-wrap items-center gap-x-2 text-[0.8125rem] leading-[1.125rem] text-muted-foreground">
        {/* The ghost link's label lines up with the text above when it wraps under it (S9): its padding is pulled
            out, and the line before it gives the room back when they share a line. */}
        {started && <span className="pr-2">{started}</span>}
        {firstMessageId && (
          <Button variant="ghost" size="sm" className="-ml-2.5" asChild>
            <Link
              to="/agents/$ref/chat"
              params={{ ref: agentRef }}
              search={{ message: firstMessageId }}
            >
              {LEAD_ROW.jump}
            </Link>
          </Button>
        )}
      </div>
    </div>
  );
}
