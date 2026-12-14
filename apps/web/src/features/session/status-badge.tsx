import type { AgentStatus } from "@brownie/shared";
import type { ReactNode, Ref } from "react";
import { StatusMark } from "../../components/agent-avatar";
import { cn } from "../../lib/utils";
import { formatResetTime } from "./format";

const SHORT: Record<AgentStatus, string> = {
  paused: "Paused",
  hibernated: "Hibernated",
  queued: "Queued",
  rate_limited: "Rate-limited",
  working: "Working",
  waiting: "Waiting",
  idle: "Idle",
  errored: "Errored",
  terminated: "Terminated",
};

/** `working`, `waiting`, `queued`, `rate_limited` and `errored` draw their shared `StatusMark`; `terminated` an end state with no dot (S7 UI design §2), like Archived. */
const TOKEN = { hibernated: "hibernated", idle: "idle" } as const;
const TOKEN_REST = new Set<AgentStatus>(["hibernated", "idle"]);

type ResetInput = { rateLimitedUntil?: string | Date; rateLimitExact?: boolean };

/** Who has the browser of a paused agent: `self` when it is the signed-in human (spec §8.5). */
export type Holder = { name: string; self: boolean };

/** The holder of a takeover, from the agent's live field and the signed-in human's mention. */
export function holderOf(
  takeover: { by: string; name: string } | null | undefined,
  selfMention: string | undefined,
): Holder | undefined {
  return takeover ? { name: takeover.name, self: takeover.by === selfMention } : undefined;
}

/** "Waits until you hand back the browser" for the driver; "Waits until the browser is handed back" for
 *  everyone else, since the header already names who has it (design 22, designer's review). */
export const waitsForHandback = (h: Holder): string =>
  h.self ? "Waits until you hand back the browser" : "Waits until the browser is handed back";

/**
 * The one place the fallback rule lives (UI design §2): "until 14:30", or "retrying at 14:30" when
 * the window wasn't reported (`rateLimitExact: false`), so no string claims a time Claude didn't give.
 * `bare` stands alone ("retrying at 14:30"); `joined` follows "rate-limited" (", retrying at 14:30").
 */
export function resetPhrase({
  rateLimitedUntil,
  rateLimitExact,
}: ResetInput): { bare: string; joined: string } | null {
  if (!rateLimitedUntil) return null;
  const until = new Date(rateLimitedUntil);
  if (Number.isNaN(until.getTime())) return null;
  const time = formatResetTime(until, new Date());
  return rateLimitExact === false
    ? { bare: `retrying at ${time}`, joined: `, retrying at ${time}` }
    : { bare: `until ${time}`, joined: ` until ${time}` };
}

/** Long label for the session header and Agent details: rate-limited carries the reset time. */
export function statusLabel(
  status: AgentStatus,
  size: "long" | "short",
  reset: ResetInput & { holder?: Holder | undefined } = {},
): string {
  if (status === "paused" && size === "long" && reset.holder)
    return `Paused · ${reset.holder.self ? "you have" : `${reset.holder.name} has`} its browser`;
  if (status !== "rate_limited" || size === "short") return SHORT[status];
  return `Rate-limited${resetPhrase(reset)?.joined ?? ""}`;
}

/** Screen-reader sentence for a status change (UI design §6). */
export function statusAnnouncement(
  name: string,
  status: AgentStatus,
  reset: ResetInput = {},
): string {
  if (status === "rate_limited")
    return `${name} is rate-limited${resetPhrase(reset)?.joined ?? ""}`;
  if (status === "terminated") return `${name} was terminated`;
  return `${name} is ${status}`;
}

/** The badge's 12px slot and its shape: the one glyph a status has everywhere (a row of the Sessions section draws it too). */
export function StatusGlyph({ status }: { status: AgentStatus }) {
  return (
    <span aria-hidden="true" className="inline-flex size-3 shrink-0 items-center justify-center">
      {status === "terminated" ? null : TOKEN_REST.has(status) ? (
        <span
          data-status-dot
          className="size-1.5 rounded-full"
          style={{ background: `var(--status-${TOKEN[status as keyof typeof TOKEN]})` }}
        />
      ) : (
        <StatusMark status={status} size={6} />
      )}
    </span>
  );
}

/** Shape + label, never colour alone. `working` is the eyes and never a dot (DESIGN.md → The eyes);
 *  `terminated` keeps the empty 12px slot, so its label lines up with the live statuses. */
export function StatusBadge({
  status,
  rateLimitedUntil,
  rateLimitExact,
  holder,
  size,
  labelClassName,
  className,
}: ResetInput & {
  status: AgentStatus;
  /** A paused agent's takeover holder: the long label names them. */
  holder?: Holder | undefined;
  size: "long" | "short";
  /** Classes for the label alone (the Agents tree hides it below md, keeping the shape). */
  labelClassName?: string;
  /** Classes for the badge (the header lets a long one shrink and truncate its label). */
  className?: string;
}) {
  const label = statusLabel(status, size, { rateLimitedUntil, rateLimitExact, holder });
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 text-[0.8125rem] leading-[1.125rem] whitespace-nowrap",
        className,
      )}
    >
      <StatusGlyph status={status} />
      {labelClassName ? <span className={labelClassName}>{label}</span> : label}
    </span>
  );
}

/** An archived agent's end state in place of its status: no dot (its empty slot keeps the label in line with the live
 *  statuses), like `terminated`. */
export function ArchivedBadge({
  labelClassName,
  label = ARCHIVED_LABEL,
}: {
  labelClassName?: string;
  /** An ended session says "Ended" (the UI never says "archived" for a session). */
  label?: string;
}) {
  return (
    <span
      data-archived-badge
      className="inline-flex shrink-0 items-center gap-1.5 text-[0.8125rem] leading-[1.125rem] whitespace-nowrap"
    >
      {/* The live badges' slot, its dot left out: built the same way, so it sits on the same baseline in the header. */}
      <span aria-hidden="true" className="inline-flex size-3 items-center justify-center">
        <span className="size-1.5" />
      </span>
      {labelClassName ? <span className={labelClassName}>{label}</span> : label}
    </span>
  );
}
export const ARCHIVED_LABEL = "Archived";
export const ENDED_LABEL = "Ended";

/** The background tasks trigger (spec §5.2): ONE button, one tab stop and one hit area. It holds the badge
 *  and, when the header line shows the tasks fact (from 640px), that line too. It has no aria-label: the
 *  name comes from its content (the badge word, then the line's text; below 640px the line is display:none
 *  and the sr-only `counts` take its place) followed by an sr-only ": show details". The full counts are
 *  also its `title`. A focus ring, a hover fill and the 40px touch hit area. Shown only while there are
 *  tasks or its popover is open; otherwise the header renders the plain, non-interactive badge. */
export function StatusBadgeTrigger({
  open,
  onToggle,
  ref,
  title,
  counts,
  line,
  children,
}: {
  open: boolean;
  onToggle(): void;
  ref?: Ref<HTMLButtonElement>;
  title?: string | undefined;
  /** The sr-only ", 2 shells, 1 monitor" after the badge word; "" for none. Hidden from 640px when `line` shows. */
  counts: string;
  /** The tasks line (`TasksLineText`), when the header shows the tasks fact. */
  line?: ReactNode;
  /** The badge, which may hold both sizes. */
  children: ReactNode;
}) {
  return (
    <button
      ref={ref}
      type="button"
      data-background-trigger
      aria-haspopup="dialog"
      aria-expanded={open}
      title={title}
      onClick={onToggle}
      className={cn(
        "group/trigger hit-40 relative -mx-1 inline-flex min-w-0 shrink-4 items-center gap-2 rounded-md px-1 outline-none hover:bg-muted aria-expanded:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
        line && "min-w-min sm:grow sm:basis-0",
      )}
    >
      {children}
      {counts !== "" && <span className={line ? "sr-only sm:hidden" : "sr-only"}>{counts}</span>}
      {line}
      <span className="sr-only">: show details</span>
    </button>
  );
}
