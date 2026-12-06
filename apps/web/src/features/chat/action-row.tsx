import type { ChatEntry, TaskStatus } from "@open-factory/shared";
import { TASK_STATUSES } from "@open-factory/shared";
import { Link } from "@tanstack/react-router";
import { ArrowRight, CircleAlert, type LucideIcon } from "lucide-react";
import { memo, type ReactNode, useState } from "react";
import { Mention } from "@/components/mention/mention";
import { Button } from "@/components/ui/button";
import { UntrustedReason, visibleControls } from "@/components/untrusted-text";
import { usePrincipal } from "@/features/principals/use-principal";
import { STATUS } from "@/features/tasks/status-label";
import {
  ACTION_COPY,
  isReviewKey,
  KEY_ICON,
  listPath,
  REVIEW_SECTION,
  subjectPath,
} from "./action-copy";

export type ActionEntry = Extract<ChatEntry, { kind: "action" }>;

const isStatus = (s: string | null): s is TaskStatus =>
  s !== null && (TASK_STATUSES as readonly string[]).includes(s);

/** A row's line box: 28px (an 18px line and 5px above and below), muted 13px, aligned to the message body (the
 *  speaker avatar's column); 2px apart is the caller's gap. */
const LINE =
  "group/action flex min-w-0 items-start py-[5px] pr-8 pl-8 text-[0.8125rem] leading-[1.125rem] text-muted-foreground";
const LINK = "rounded-[4px] font-medium text-foreground underline-offset-2 hover:underline";

/** The 12px glyph, in a box one line tall beside the first line of the text. */
function Glyph({ Icon, className = "" }: { Icon: LucideIcon; className?: string }) {
  return (
    <span aria-hidden="true" className="mr-2 inline-flex h-[1.125rem] shrink-0 items-center">
      <Icon className={`size-3 ${className}`} />
    </span>
  );
}

/** An agent subject that is gone, or never was (a failed create names the handle it tried): plain text. A ref the
 *  cache can't name reads as words ("an agent"), never the raw ref; "Created agent" then reads "Created an agent". */
function PlainAgent({ entry, lead }: { entry: ActionEntry; lead: string | undefined }) {
  // A tried handle is no ref: it is never looked up (it may have a ref's shape).
  if (entry.verb === "agent_created" && entry.failed)
    return <AgentWords handle={entry.subject} lead={lead} />;
  return <LookedUpAgent principalRef={entry.subject} lead={lead} />;
}

function LookedUpAgent({ principalRef, lead }: { principalRef: string; lead: string | undefined }) {
  return <AgentWords handle={usePrincipal(principalRef).principal?.handle} lead={lead} />;
}

function AgentWords({ handle, lead }: { handle: string | undefined; lead: string | undefined }) {
  const before =
    lead === undefined ? "" : handle === undefined ? `${lead.replace(/ agent$/, "")} ` : `${lead} `;
  return (
    <>
      {before}
      <span className="font-medium">{handle === undefined ? "an agent" : `@${handle}`}</span>
    </>
  );
}

/** The trailing arrow of a linked subject, at the end of the sentence: on hover or focus only. Its box is zero wide, so
 *  hidden it adds no space, and showing it never moves the text (it overhangs into the row's right padding). */
const Arrow = () => (
  <span aria-hidden="true" className="inline-flex h-[1.125rem] w-0 items-center align-top">
    <ArrowRight className="ml-0.5 size-3 shrink-0 opacity-0 transition-opacity duration-150 group-focus-within/action:opacity-100 pointer-fine:group-hover/action:opacity-100" />
  </span>
);

/** Whether the row's subject is a link (`Subject`), so its sentence ends with the arrow. */
const subjectLinked = (entry: ActionEntry) =>
  entry.subjectExists && Boolean(ACTION_COPY[entry.verb].shown ?? entry.subject);

/** The subject, after `lead` (the row's verb words) when given: an agent as its Mention chip (to its Chat), anything
 *  else as a link to its page or list; plain text, no link, when it no longer exists or the row is a failure (the
 *  caller adds the arrow after a linked one's sentence). */
function Subject({ entry, linked, lead }: { entry: ActionEntry; linked: boolean; lead?: string }) {
  const shown = ACTION_COPY[entry.verb].shown;
  const text = shown ?? entry.subject;
  const before = lead === undefined ? "" : `${lead} `;
  if (!text) return lead ?? null;
  if (entry.subjectKind === "agent" && shown === undefined) {
    if (!linked) return <PlainAgent entry={entry} lead={lead} />;
    return (
      <>
        {before}
        <Mention principalRef={entry.subject} />
      </>
    );
  }
  // A name can be text an agent set (a secret's display name, a folder's name): isolated, its controls shown.
  if (!linked)
    return (
      <>
        {before}
        <span className="font-medium">
          <UntrustedReason text={text} />
        </span>
      </>
    );
  return (
    <>
      {before}
      <Link to={subjectPath(entry.subjectKind, entry.subject)} className={LINK}>
        <UntrustedReason text={text} />
      </Link>
    </>
  );
}

/** What follows the subject: the assignee, the new status, the schedule's target. */
function tail(entry: ActionEntry): ReactNode {
  const { verb, detail } = entry;
  if (verb === "task_status" && isStatus(detail)) return <> to {STATUS[detail].label}</>;
  if ((verb === "task_assigned" || verb === "schedule_created") && detail)
    return (
      <>
        {" "}
        to <Mention principalRef={detail} interactive={!entry.failed} />
      </>
    );
  return null;
}

/** Review: the Config section (`?section=`, the arrival tint) of the agent a sensitive change reached; a kit's row
 *  with several carriers opens the kit. None for a change with nothing to review (Browser turned off), or when its
 *  subject, or the one carrier it opens, is gone (the row ends in its text). Visible "Review"; its accessible name
 *  says what it reviews. */
function Review({ entry }: { entry: ActionEntry }) {
  if (!entry.subjectExists || !isReviewKey(entry.detail)) return null;
  if (entry.carrierRef) return <CarrierReview entry={entry} carrierRef={entry.carrierRef} />;
  const section = REVIEW_SECTION[entry.detail];
  const label = reviewLabel(entry);
  if (entry.subjectKind === "agent")
    return (
      <ReviewButton>
        <Link
          to="/agents/$ref/config"
          params={{ ref: entry.subject }}
          search={{ section }}
          aria-label={label}
        >
          Review
        </Link>
      </ReviewButton>
    );
  if (entry.subjectKind === "kit")
    return (
      <ReviewButton>
        <Link to="/kits/$name" params={{ name: entry.subject }} aria-label={label}>
          Review
        </Link>
      </ReviewButton>
    );
  return null;
}

/** Review of a kit row's one carrier: only once the cache knows that agent (one gone, or hidden, has none). */
function CarrierReview({ entry, carrierRef }: { entry: ActionEntry; carrierRef: string }) {
  const carrier = usePrincipal(carrierRef);
  if (carrier.status !== "found" || !isReviewKey(entry.detail)) return null;
  return (
    <ReviewButton>
      <Link
        to="/agents/$ref/config"
        params={{ ref: carrierRef }}
        search={{ section: REVIEW_SECTION[entry.detail] }}
        aria-label={reviewLabel(entry)}
      >
        Review
      </Link>
    </ReviewButton>
  );
}

const reviewLabel = (entry: ActionEntry) => `Review ${visibleControls(entry.effect ?? "")}`.trim();

/** " · Review": the dot never wraps away from the link (one unit, nowrap); the line may break only before the dot. */
function ReviewButton({ children }: { children: ReactNode }) {
  return (
    <>
      {" "}
      <span className="whitespace-nowrap">
        <span aria-hidden="true">· </span>
        <Button asChild variant="ghost" size="xs" className="-my-1 text-muted-foreground">
          {children}
        </Button>
      </span>
    </>
  );
}

/**
 * One org write of a Chief of Staff (spec §6.2): a 12px glyph and one muted line. A sensitive change reads its stored
 * effect and ends with a ghost Review; a failure is a crimson glyph and "Couldn't …", with the reason muted after it.
 * Names only: a secret is its display name, never a value. `live` (decided at mount) fades it in once.
 */
export const ActionRow = memo(function ActionRow({
  entry,
  live,
  gap,
}: {
  entry: ActionEntry;
  live: boolean;
  gap: string;
}) {
  const [fades] = useState(live);
  const c = ACTION_COPY[entry.verb];
  const marks = { "data-action-row": entry.id, ...(fades ? { "data-live": "" } : {}) };
  if (entry.failed) {
    const subject = <Subject entry={entry} linked={false} />;
    return (
      <p {...marks} className={`${LINE} ${gap}`}>
        <Glyph Icon={CircleAlert} className="text-destructive" />
        <span className="min-w-0">
          <span className="text-destructive">Couldn't {c.doing}</span>
          {entry.subject || c.shown ? <> {subject}</> : null}
          {tail(entry)}
          {/* The reason can carry an agent's words: isolated, its controls shown as tokens. */}
          {entry.reason && (
            <>
              {" · "}
              <UntrustedReason text={entry.reason} />
            </>
          )}
        </span>
      </p>
    );
  }
  // A kit's grant keeps its verb (`kit_updated`) but is about a secret: the key.
  const Icon = entry.effect && entry.subjectKind === "kit" ? KEY_ICON : c.Icon;
  return (
    <p {...marks} className={`${LINE} ${gap}`}>
      <Glyph Icon={Icon} />
      <span className="min-w-0">
        {/* The effect quotes names (a secret's display name): isolated, its controls shown. */}
        {entry.effect !== null ? (
          <UntrustedReason text={entry.effect} />
        ) : (
          <>
            <Subject entry={entry} linked={entry.subjectExists} lead={c.did} />
            {tail(entry)}
            {subjectLinked(entry) && <Arrow />}
          </>
        )}
        <Review entry={entry} />
      </span>
    </p>
  );
});

/** "and N more" after the first five rows of a turn's group: a link to the list when the rest are one plain kind of
 *  thing (Agents, Profiles, Kits …), else it shows them in place. A sensitive or failed row is the trust surface and
 *  no list shows it, so any among the rest shows them in place too. */
export function MoreActions({
  rest,
  onExpand,
  gap,
}: {
  rest: readonly ActionEntry[];
  onExpand(): void;
  gap: string;
}) {
  const kinds = new Set(rest.map((e) => e.subjectKind));
  const plain = rest.every((e) => e.effect === null && !e.failed);
  const [only] = plain && kinds.size === 1 ? [...kinds] : [];
  const label = `and ${rest.length} more`;
  return (
    <p className={`${LINE} ${gap}`}>
      {/* On the text's edge, past the rows' glyph box. */}
      <span className="ml-5">
        {only ? (
          <Link to={listPath(only)} className={LINK}>
            {label}
          </Link>
        ) : (
          <button type="button" aria-expanded={false} onClick={onExpand} className={LINK}>
            {label}
          </button>
        )}
      </span>
    </p>
  );
}
