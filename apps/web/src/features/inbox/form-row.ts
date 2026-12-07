import { formatClockTime } from "@/features/session/format";
import type { InboxItem } from "./api";

type FormInfo = NonNullable<InboxItem["form"]>;

const RESOLVED_WORD: Record<Exclude<FormInfo["state"], "open">, string> = {
  answered: "Answered",
  provided: "Provided",
  declined: "Declined",
  expired: "Expired",
  withdrawn: "Withdrawn",
};

/**
 * A form request's row line (Chief of Staff design §10.4), from the state the server sends (an overdue open request
 * already reads expired): "Asked for a secret" for a form of exactly one field that is a secret, else "Asked for some
 * details"; once resolved, "Answered · 11:53", "Provided · 11:53", "Declined · 11:54", "Withdrawn · 12:10", or "Expired" (no time).
 */
export function formLine(form: FormInfo, now: Date): string {
  if (form.state === "open")
    return form.fieldCount === 1 && form.secretFieldCount === 1
      ? "Asked for a secret"
      : "Asked for some details";
  const word = RESOLVED_WORD[form.state];
  if (form.state === "expired" || !form.resolvedAt) return word;
  return `${word} · ${formatClockTime(form.resolvedAt, now)}`;
}

/** The requester of a `form_requested` item: its ref (the item's link) and, for a Chief of Staff the viewer can't
 *  see, its owner label. */
export function requesterOf(
  item: InboxItem,
): { ref: string; ownerLabel?: string | undefined } | undefined {
  if (!item.form || item.link.kind !== "session") return undefined;
  const ownerLabel = typeof item.about === "object" ? item.about.private.ownerLabel : undefined;
  return { ref: item.link.agentRef, ownerLabel };
}
