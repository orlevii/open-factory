import type { VisiblePrincipalItem } from "@open-factory/shared";
import { Link } from "@tanstack/react-router";
import { createContext, type ReactNode, use } from "react";
import { AgentAvatar } from "@/components/agent-avatar";
import { AttributedSender, type AttributedSize } from "@/components/attributed-sender";
import { HumanAvatar } from "@/components/human-avatar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { DeletedName } from "@/features/branches/deleted-name";
import { useOwnerLabel, usePrincipal } from "@/features/principals/use-principal";
import { cn } from "@/lib/utils";

/** Set by a link (or any other control) around markdown: a chip inside it can't be a link of its own. */
export const InsideLinkContext = createContext(false);

const ENDED = { archived: "Archived", terminated: "Terminated", disabled: "Disabled" } as const;
const NOBODY = "This mention doesn't match anyone in this factory";

export const CHIP =
  "inline rounded-[4px] bg-muted px-px font-medium dark:bg-selected [&_[data-agent-avatar]]:align-[-0.2em] [&_[data-human-avatar]]:align-[-0.2em]";
export const HOVER =
  "rounded-[4px] [@media(hover:hover)_and_(pointer:fine)]:transition-colors [@media(hover:hover)_and_(pointer:fine)]:duration-150 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-accent dark:[@media(hover:hover)_and_(pointer:fine)]:hover:bg-[color-mix(in_oklch,var(--selected),var(--foreground)_6%)]";
const Sr = ({ children }: { children: ReactNode }) => <span className="sr-only">{children}</span>;

/** `@` and the handle's first segment stay together with the avatar; the rest may break at its hyphens. */
function Handle({ p, ended }: { p: VisiblePrincipalItem; ended: boolean }) {
  const dash = p.handle.indexOf("-");
  const first = dash < 0 ? p.handle : p.handle.slice(0, dash);
  const rest = dash < 0 ? "" : p.handle.slice(dash);
  return (
    <>
      <span className="whitespace-nowrap">
        <span aria-hidden="true" className={cn("mr-[0.2em] inline-block", ended && "opacity-50")}>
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
        @{first}
      </span>
      {rest}
    </>
  );
}

function FoundMention({ p, interactive }: { p: VisiblePrincipalItem; interactive: boolean }) {
  const ended = p.state !== "live";
  const cls = cn(CHIP, ended && "text-muted-foreground");
  const body = (
    <>
      <Handle p={p} ended={ended} />
      <Sr>
        , {p.name}
        {ended ? `, ${p.state}` : ""}
      </Sr>
    </>
  );
  const marks = { "data-of-mention": p.ref, "data-handle": p.handle };
  if (!interactive)
    return (
      <span className={cls} {...marks}>
        {body}
      </span>
    );
  const tip = `${p.name} · ${ended ? ENDED[p.state as keyof typeof ENDED] : p.kind === "agent" ? "Agent" : "Person"}`;
  const trigger =
    p.kind === "agent" ? (
      <Link to="/agents/$ref/chat" params={{ ref: p.ref }} className={cn(cls, HOVER)} {...marks}>
        {body}
      </Link>
    ) : (
      <span className={cls} {...marks}>
        {body}
      </span>
    );
  return (
    <Tooltip>
      <TooltipTrigger asChild>{trigger}</TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  );
}

/**
 * A `<@ref>` as a chip showing the principal's current handle. `interactive={false}` (inside a link) keeps the look only.
 * A Chief of Staff the viewer can't see is the attributed sender instead, at `privateSize` (inline in prose).
 */
export function Mention({
  principalRef,
  interactive = true,
  privateSize = "inline",
}: {
  principalRef: string;
  interactive?: boolean;
  privateSize?: AttributedSize;
}) {
  const found = usePrincipal(principalRef);
  const ownerLabel = useOwnerLabel(principalRef);
  // B4 Q117: a deleted branch has no page: its stored name, marked, with no "@" and no link.
  if (found.status === "found" && found.principal.deleted)
    return <DeletedName name={found.principal.name} />;
  if (found.status === "found")
    return <FoundMention p={found.principal} interactive={interactive} />;
  if (ownerLabel !== undefined)
    return (
      <AttributedSender principalRef={principalRef} ownerLabel={ownerLabel} size={privateSize} />
    );
  if (found.status === "pending")
    return (
      <span className={CHIP}>
        <span
          aria-hidden="true"
          className="mr-[0.2em] inline-block size-4 rounded-full border border-border bg-card align-[-0.2em]"
        />
        @…
      </span>
    );
  const unknown = (
    <span className={cn(CHIP, "text-muted-foreground")}>
      @unknown
      <Sr>, {NOBODY}</Sr>
    </span>
  );
  if (!interactive) return unknown;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{unknown}</TooltipTrigger>
      <TooltipContent>{NOBODY}</TooltipContent>
    </Tooltip>
  );
}

/**
 * An agent a server list names by handle: its Mention chip once the principals cache knows `principalRef`, and until
 * then (or with no ref at all) the same chip's look with the handle alone, never "@…".
 */
export function HandleMention({
  principalRef,
  handle,
}: {
  principalRef: string | undefined;
  handle: string;
}) {
  const found = usePrincipal(principalRef ?? "").status === "found";
  if (principalRef && found) return <Mention principalRef={principalRef} />;
  return (
    <span className={CHIP} data-handle={handle}>
      @{handle}
    </span>
  );
}

/** What `Markdown` renders for an `of-mention` element. */
export function MarkdownMention({ principalRef }: { principalRef?: string }) {
  const inside = use(InsideLinkContext);
  return principalRef ? <Mention principalRef={principalRef} interactive={!inside} /> : null;
}
