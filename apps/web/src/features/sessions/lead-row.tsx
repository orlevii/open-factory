import type { AgentSummary, VisiblePrincipalItem } from "@brownie/shared";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { AgentAvatar } from "@/components/agent-avatar";
import { HumanAvatar } from "@/components/human-avatar";
import { CHIP, HOVER } from "@/components/mention/mention";
import { Button } from "@/components/ui/button";
import { usePrincipal } from "@/features/principals/use-principal";
import { cn } from "@/lib/utils";
import { sessionInfoQueryOptions } from "./api";
import { LEAD_ROW } from "./copy";
import { DeletedName } from "./deleted-name";
import { FirstMessagePanel } from "./first-message-panel";

/**
 * A session page's lead row (design §4.1): "Session of @of-cpo · Show first message" on one 13px line with a hairline under it.
 * The brief opens in place under the line and is not remembered. Pressing Show first message is usually instant: the pointer or
 * focus arriving on it has already asked for the brief.
 */
export function SessionLeadRow({ agent }: { agent: AgentSummary }) {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const panelId = useId();
  const parentRef = agent.session?.parentRef;
  if (!parentRef) return null;
  // Only a session with a first message has one to show: an empty session has no toggle and no separator.
  const hasFirstMessage = agent.session?.firstLine !== "";
  const prefetch = () => void qc.prefetchQuery(sessionInfoQueryOptions(agent.ref));
  return (
    <div data-session-lead className="shrink-0 border-b border-border px-4 md:px-6">
      <div className="flex min-h-9 flex-nowrap items-center gap-1 whitespace-nowrap text-[0.8125rem] leading-[1.125rem]">
        <span className="shrink-0">{LEAD_ROW.sessionOf} </span>
        <MiddleMention principalRef={parentRef} />
        {hasFirstMessage && (
          <>
            <span aria-hidden="true" className="shrink-0 text-muted-foreground">
              {" · "}
            </span>
            <Button
              variant="ghost"
              size="sm"
              // A disclosure, not a menu: no plate while it is open (a click would leave one), only on hover and on a
              // keyboard focus.
              className="shrink-0 text-[0.8125rem] aria-expanded:bg-transparent aria-expanded:hover:bg-muted aria-expanded:focus-visible:bg-muted dark:aria-expanded:hover:bg-muted/50 dark:aria-expanded:focus-visible:bg-muted/50"
              aria-expanded={open}
              aria-controls={panelId}
              onPointerEnter={prefetch}
              onFocus={prefetch}
              onClick={() => setOpen((o) => !o)}
            >
              {open ? LEAD_ROW.hide : LEAD_ROW.show}
            </Button>
          </>
        )}
      </div>
      {open && hasFirstMessage && (
        <div id={panelId} data-testid="first-message-panel" className="pb-3">
          <FirstMessagePanel agentRef={agent.ref} parentRef={parentRef} />
        </div>
      )}
    </div>
  );
}

/**
 * The parent's chip, truncating in the middle (S5): the head of the handle gives way, its last segment stays whole. An
 * explicit sibling of `Mention`, which never truncates: the same chip, with the head/tail split `AgentName` uses.
 */
export function MiddleMention({ principalRef }: { principalRef: string }) {
  const found = usePrincipal(principalRef);
  if (found.status === "found" && found.principal.deleted)
    return <DeletedName name={found.principal.name} />;
  if (found.status !== "found")
    return (
      <span className={cn(CHIP, "shrink-0 text-muted-foreground")}>
        {found.status === "pending" ? "@…" : "@unknown"}
      </span>
    );
  return <ChipLink p={found.principal} />;
}

function ChipLink({ p }: { p: VisiblePrincipalItem }) {
  const ended = p.state !== "live";
  const cut = p.handle.lastIndexOf("-") + 1;
  const head = `@${p.handle.slice(0, cut)}`;
  const tail = p.handle.slice(cut);
  return (
    <Link
      to="/agents/$ref/chat"
      params={{ ref: p.ref }}
      data-bwn-mention={p.ref}
      data-handle={p.handle}
      className={cn(CHIP, HOVER, "flex min-w-0 items-center", ended && "text-muted-foreground")}
    >
      <span aria-hidden="true" className={cn("mr-[0.2em] shrink-0", ended && "opacity-50")}>
        {p.kind === "human" ? (
          <HumanAvatar name={p.name} size={16} />
        ) : (
          <AgentAvatar
            agentRef={p.ref}
            parentRef={p.parentRef}
            avatarVersion={p.avatar?.avatarVersion}
            color={p.avatar?.color ?? null}
            size={16}
          />
        )}
      </span>
      <span data-chip-head aria-hidden="true" className="min-w-0 truncate">
        {head}
      </span>
      <span data-chip-tail aria-hidden="true" className="shrink-0">
        {tail}
      </span>
      <span className="sr-only">
        @{p.handle}, {p.name}
        {ended ? `, ${p.state}` : ""}
      </span>
    </Link>
  );
}
