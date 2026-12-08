import { accessAsked, capabilityHeading, secretsAsked } from "@open-factory/shared";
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
 * already reads expired): "Asked for a secret" / "Asked for 2 secrets" for a form whose every field is a secret
 * (`secretsAsked`), else "Asked for some details"; once resolved, "Answered · 11:53", "Provided · 11:53", "Declined · 11:54", "Withdrawn · 12:10" or "Expired · 10:22" (call 2: a time on every state); an access request's names its capability, "Approved · Browser · 11:53".
 */
export function formLine(form: FormInfo, now: Date): string {
  const access = form.kind === "access" && form.capability ? accessAsked(form.capability) : null;
  if (form.state === "open")
    return `Asked for ${access ?? secretsAsked(form.fieldCount, form.secretFieldCount) ?? "some details"}`;
  // An access request resolves `answered` with an outcome: it says "Approved" or "Already on", never "Answered".
  const word =
    access && form.state === "answered"
      ? form.outcome === "already_on"
        ? "Already on"
        : "Approved"
      : RESOLVED_WORD[form.state];
  // An expired request's time is when it expired (created_at + 24h, the server's resolvedAt for it).
  // An access request names its capability, as its history entry does: "Approved · Browser · 11:53".
  const head = access && form.capability ? `${word} · ${capabilityHeading(form.capability)}` : word;
  if (!form.resolvedAt) return head;
  return `${head} · ${formatClockTime(form.resolvedAt, now)}`;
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
