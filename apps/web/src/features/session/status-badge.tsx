import type { AgentStatus } from "@open-factory/shared";
import type { ReactNode, Ref } from "react";
import { StatusMark } from "../../components/agent-avatar";
import { formatResetTime } from "./format";

const SHORT: Record<AgentStatus, string> = {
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
  reset: ResetInput = {},
): string {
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

/** Shape + label, never colour alone. `working` is the tooth and never a dot (DESIGN.md → The pitch);
 *  `terminated` keeps the empty 12px slot, so its label lines up with the live statuses. */
export function StatusBadge({
  status,
  rateLimitedUntil,
  rateLimitExact,
  size,
  labelClassName,
}: ResetInput & {
  status: AgentStatus;
  size: "long" | "short";
  /** Classes for the label alone (the Agents tree hides it below md, keeping the shape). */
  labelClassName?: string;
}) {
  const label = statusLabel(status, size, { rateLimitedUntil, rateLimitExact });
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-[0.8125rem] leading-[1.125rem] whitespace-nowrap">
      <span aria-hidden="true" className="inline-flex size-3 items-center justify-center">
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
      {labelClassName ? <span className={labelClassName}>{label}</span> : label}
    </span>
  );
}

/** The badge as the background tasks trigger (spec §5.2): a button around the badge (`children`, which
 *  may hold both sizes), with a focus ring, a hover fill and the 40px touch hit area. Shown only while
 *  there are tasks or its popover is open; otherwise the header renders the plain, non-interactive badge. */
export function StatusBadgeTrigger({
  name,
  open,
  onToggle,
  ref,
  children,
}: {
  name: string;
  open: boolean;
  onToggle(): void;
  ref?: Ref<HTMLButtonElement>;
  children: ReactNode;
}) {
  return (
    <button
      ref={ref}
      type="button"
      data-background-trigger
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={name}
      onClick={onToggle}
      className="hit-40 relative -mx-1 shrink-0 rounded-md px-1 outline-none hover:bg-muted aria-expanded:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
    </button>
  );
}
