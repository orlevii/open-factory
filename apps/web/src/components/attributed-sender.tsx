import { AgentAvatar } from "@/components/agent-avatar";
import { cn } from "@/lib/utils";

/**
 * Where it sits (DESIGN.md Avatars): `inline` in prose, the Mention chip's `min(1em, 16px)`; `row` in Inbox rows and
 * pickers, 16px; `sender` as a chat or session sender, 20px.
 */
export type AttributedSize = "inline" | "row" | "sender";

/**
 * The attributed sender (vis §5.1, CoS spec §8): a Chief of Staff the viewer can't see, as the default face drawn from
 * its ref and its owner label ("Or's Chief of Staff"). No chip fill, link, hover card or handle, and never focusable:
 * there is nothing to open. Outside prose the label truncates before whatever follows (the time) and keeps the full
 * text in `title`.
 */
export function AttributedSender({
  principalRef,
  ownerLabel,
  size,
  className,
}: {
  principalRef: string;
  ownerLabel: string;
  size: AttributedSize;
  className?: string;
}) {
  if (size === "inline")
    return (
      <span title={ownerLabel} className={cn("font-medium", className)}>
        <span
          aria-hidden="true"
          // The avatar draws at 16px and scales down with the text, like the Mention chip's.
          className="mr-[0.2em] inline-block size-[min(1em,16px)] align-[-0.2em] [&_[data-agent-avatar]]:size-full! [&_svg]:size-full"
        >
          <AgentAvatar agentRef={principalRef} color={null} size={16} />
        </span>
        {ownerLabel}
      </span>
    );
  return (
    <span title={ownerLabel} className={cn("flex min-w-0 items-center gap-1.5", className)}>
      <AgentAvatar agentRef={principalRef} color={null} size={size === "sender" ? 20 : 16} />
      <span className="min-w-0 truncate">{ownerLabel}</span>
    </span>
  );
}
