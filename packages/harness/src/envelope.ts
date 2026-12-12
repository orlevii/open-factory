import type { Envelope, MessageKind } from "@open-factory/shared";
import { MENTION_SHAPE } from "@open-factory/shared/mentions";
import type { FactoryMessage } from "./types.ts";

const escapeAttr = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

/**
 * An attribute value: an exact `<@ref>` / `<@ref|handle>` mention (a validated ref and handle, so it holds no quote or
 * angle bracket beyond its own) is written as is; everything else is escaped.
 */
const attr = (s: string) => {
  let out = "";
  let at = 0;
  for (const m of s.matchAll(MENTION_SHAPE)) {
    out += escapeAttr(s.slice(at, m.index)) + m[0];
    at = m.index + m[0].length;
  }
  return out + escapeAttr(s.slice(at));
};

/** Any spelling of an opening or closing factory-message tag (case, inner spaces). */
const TAG = /<(\s*\/?\s*)factory-message/gi;

/** Only the envelope tag is neutralised in a body; everything else reaches the model unchanged. */
export const neutraliseEnvelopeTags = (s: string) => s.replace(TAG, "&lt;$1factory-message");

/** Bodies are already escaped (groupEnvelopes is the one owner), so this writes `m.body` as given. */
function one(m: FactoryMessage): string {
  const id = m.ids && m.ids.length > 1 ? `ids="${attr(m.ids.join(" "))}"` : `id="${attr(m.id)}"`;
  const about = m.about ? ` about="${attr(m.about)}"` : "";
  const task = m.taskKey ? ` task="${attr(m.taskKey)}"` : "";
  const sched =
    (m.scheduleKey ? ` schedule="${attr(m.scheduleKey)}"` : "") +
    (m.by ? ` by="${attr(m.by)}"` : "") +
    (m.due ? ` due="${attr(m.due)}"` : "") +
    (m.firings && m.firings > 1 ? ` firings="${m.firings}"` : "") +
    (m.late ? ' late="true"' : "");
  const to = m.kind === "message" && m.to?.length ? ` to="${attr(m.to.join(" "))}"` : "";
  // B3 §8.3: a row meant for an archived branch, delivered to its parent, names the branch and says so in the body.
  const forAttr = m.redirectedFrom ? ` for="${attr(m.redirectedFrom)}"` : "";
  const note = m.redirectedFrom ? `(for ${m.redirectedFrom}, archived) ` : "";
  return (
    `<factory-message from="${attr(m.from)}" from_kind="${m.fromKind}" kind="${m.kind}"${to}${forAttr} urgent="${m.urgent}" ${id}${about}${task}${sched}>\n` +
    `${note}${m.body}\n</factory-message>`
  );
}

/** One user turn: the envelopes in order, separated by a blank line (Message concept). */
export function renderEnvelopes(messages: FactoryMessage[]): string {
  return messages.map(one).join("\n\n");
}

export const QUOTE_CAP = 2000;

/**
 * Quotes reported text (spec §9.2): capped, envelope tags neutralised with the same helper the envelope uses, every
 * line prefixed. `max` (default QUOTE_CAP) is the length cap. The neutralising is idempotent, so groupEnvelopes escaping the stored body again changes nothing.
 */
export function quoteReported(intro: string, text: string, max: number = QUOTE_CAP): string {
  const capped = neutraliseEnvelopeTags(
    text.length > max ? `${text.slice(0, max)}[truncated]` : text,
  );
  return [intro, ...capped.split("\n").map((l) => `> ${l}`)].join("\n");
}

export type BatchRow = {
  id: string;
  kind: MessageKind;
  from: string;
  fromKind: FactoryMessage["fromKind"];
  /** The recipients of a `kind: "message"` row, as mentions. */
  to?: string[];
  urgent: boolean;
  body: string;
  createdAt: Date;
  about?: string;
  fact?: string;
  subject?: NonNullable<Envelope["subject"]>;
  /** UI-only: the report's event a fact came from; `one()` never renders it. */
  subjectSeq?: number;
  /** S8: the task a task message is about. */
  taskKey?: string;
  taskTitle?: string;
  commentId?: string;
  /** S9: a `scheduled` row. `by` is its author's mention, `due` is ISO 8601 with the schedule zone's offset. */
  scheduleKey?: string;
  by?: string;
  /** UI-only: what `by` is; `one()` never renders it. */
  byKind?: "human" | "agent";
  due?: string;
  firings?: number;
  late?: boolean;
  /** UI-only: a `system` notice's kind (the reminder); `one()` never renders it. */
  notice?: string;
  /** U3 §13.2: the sender's optimistic-row id, for the UI only; `one()` never renders it. */
  clientMessageId?: string;
  /** U3 §13.5: the confirmed uploads, for the UI only; `one()` never renders them (the body has the lines). */
  attachments?: Envelope["attachments"];
  /** B3 §8.3: the archived branch a redirected row was meant for, as a mention; `one()` renders `for` and the body note. */
  redirectedFrom?: string;
};

const ORDER: Record<MessageKind, number> = {
  system: 0,
  message: 1,
  peer_joined: 3,
  peer_left: 3,
  // S8: task messages are direct messages; they sort with `message`, in created order.
  task_assigned: 1,
  task_comment: 1,
  task_update: 1,
  scheduled: 1,
};

const part = (r: BatchRow) => ({ id: r.id, body: r.body, createdAt: r.createdAt.toISOString() });

const scheduleFields = (r: BatchRow) => ({
  ...(r.scheduleKey ? { scheduleKey: r.scheduleKey } : {}),
  ...(r.by ? { by: r.by } : {}),
  ...(r.byKind ? { byKind: r.byKind } : {}),
  ...(r.due ? { due: r.due } : {}),
  ...(r.firings ? { firings: r.firings } : {}),
  ...(r.late ? { late: true } : {}),
});

const taskFields = (r: BatchRow) => ({
  ...(r.taskKey ? { taskKey: r.taskKey } : {}),
  ...(r.taskTitle ? { taskTitle: r.taskTitle } : {}),
  ...(r.commentId ? { commentId: r.commentId } : {}),
});

function single(r: BatchRow): FactoryMessage {
  return {
    id: r.id,
    from: r.from,
    fromKind: r.fromKind,
    kind: r.kind,
    ...(r.to?.length ? { to: r.to } : {}),
    urgent: r.urgent,
    body: neutraliseEnvelopeTags(r.body),
    ...(r.about ? { about: r.about } : {}),
    ...(r.fact ? { fact: r.fact } : {}),
    ...(r.subject ? { subject: r.subject } : {}),
    ...(r.subjectSeq !== undefined ? { subjectSeq: r.subjectSeq } : {}),
    ...(r.redirectedFrom ? { redirectedFrom: r.redirectedFrom } : {}),
    ...taskFields(r),
    ...scheduleFields(r),
    ...(r.notice ? { notice: r.notice } : {}),
    ...(r.clientMessageId ? { clientMessageId: r.clientMessageId } : {}),
    ...(r.attachments?.length ? { attachments: r.attachments } : {}),
    parts: [part(r)],
  };
}

/** Builds every batch: notices, messages, then peer events. */
export function groupEnvelopes(rows: BatchRow[]): FactoryMessage[] {
  const byTime = [...rows].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
  );
  const bucket = (k: number) => byTime.filter((r) => ORDER[r.kind] === k);
  const out: FactoryMessage[] = [...bucket(0), ...bucket(1)].map(single);
  out.push(...bucket(3).map(single));
  return out;
}
