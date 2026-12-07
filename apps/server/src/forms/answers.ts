import type { AnswerBody, FormRequestView } from "@open-factory/shared";
import { mentionOf } from "@open-factory/shared/mentions";
import { oneLine } from "../agents/notices.ts";
import { ApiError } from "../errors.ts";

type Field = FormRequestView["fields"][number];
type SecretField = Extract<Field, { type: "secret" }>;

/** One field's answer, checked against the field (spec §9.6 step 1); `null` is a skipped optional field. */
export type CheckedAnswer =
  | { field: Exclude<Field, SecretField>; answer: { value: string } | null }
  | {
      field: SecretField;
      /** The agent that receives the secret: the field's `for`, else the requester. */
      receiver: string;
      answer: { mode: "new"; value: string } | { mode: "existing"; key: string } | null;
    };

export const NEEDS_ANSWER = "This field needs an answer.";
export const NOT_AN_OPTION = "Pick one of the options.";
export const TAKES_SECRET = "This field takes a secret.";
export const TAKES_TEXT = "This field takes text, not a secret.";
export const UNKNOWN_FIELD = "An answer names a field this request doesn't have.";

/**
 * Spec §9.6 step 1: `answers` checked against the request's `fields`, in field order. A missing answer is a skip.
 * Refused with a 400 `validation_error`: an answer to a field the request doesn't have, a required field skipped (or
 * only whitespace), a choice that isn't one of its options, a value where a secret goes or a secret where text goes.
 * `fields` names each refused field by its name; no message ever holds what was typed. A new secret's value loses its
 * trailing whitespace (a pasted PEM's last newline) and keeps every other character; text and choice values are kept
 * as typed. Answers are read as a Map of the body's own keys, so no field name reaches an object's prototype.
 */
export function checkAnswers(
  fields: readonly Field[],
  answers: AnswerBody["answers"],
  requesterRef: string,
): CheckedAnswer[] {
  const given = new Map(Object.entries(answers));
  const names = new Set(fields.map((f) => f.name));
  if ([...given.keys()].some((k) => !names.has(k)))
    throw new ApiError(400, "validation_error", UNKNOWN_FIELD, { fields: {} });
  const refused = new Map<string, string>();
  const out: CheckedAnswer[] = [];
  for (const field of fields) {
    const a = given.get(field.name) ?? null;
    const skip = () => {
      if (field.required) refused.set(field.name, NEEDS_ANSWER);
      return null;
    };
    if (field.type === "secret") {
      const receiver = field.for ?? requesterRef;
      let answer: Extract<CheckedAnswer, { receiver: string }>["answer"] = null;
      if (a === null) answer = skip();
      else if (!("secret" in a)) refused.set(field.name, TAKES_SECRET);
      else if (a.secret.mode === "existing") answer = { mode: "existing", key: a.secret.key };
      else {
        const value = a.secret.value.trimEnd();
        answer = value ? { mode: "new", value } : skip();
      }
      out.push({ field, receiver, answer });
      continue;
    }
    let answer: { value: string } | null = null;
    if (a === null) answer = skip();
    else if (!("value" in a)) refused.set(field.name, TAKES_TEXT);
    else if (!a.value.trim()) answer = skip();
    else if (field.type === "choice" && !field.options.includes(a.value))
      refused.set(field.name, NOT_AN_OPTION);
    else answer = { value: a.value };
    out.push({ field, answer });
  }
  const [first] = refused.values();
  if (first !== undefined)
    throw new ApiError(400, "validation_error", first, { fields: Object.fromEntries(refused) });
  return out;
}

/**
 * Spec §9.6 step 5: the `form_answered` notice the requester reads. Text and choice answers word for word on one line
 * (`oneLine`, so an answer can't forge a line of its own), a secret as
 * "GH_TOKEN provided" ("… provided for <@ref>" when another agent receives it), a skipped field as skipped. It never
 * holds a secret's value or key.
 */
export function answeredNotice(o: {
  by: string;
  title: string;
  requestId: string;
  requesterRef: string;
  answers: readonly CheckedAnswer[];
}): string {
  const lines = o.answers.map((c) => {
    if (c.answer === null) return `- ${c.field.name} skipped`;
    if (!("receiver" in c)) return `- ${c.field.name}: ${oneLine(c.answer.value)}`;
    return c.receiver === o.requesterRef
      ? `- ${c.field.name} provided`
      : `- ${c.field.name} provided for ${mentionOf(c.receiver)}`;
  });
  return [`${o.by} answered your request "${o.title}" (request ${o.requestId}):`, ...lines].join(
    "\n",
  );
}
