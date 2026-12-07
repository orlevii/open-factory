import {
  type AnswerBody,
  DECLINE_NOTE_MAX,
  type FormPickerFeed,
  type FormRequestState,
  type FormRequestView,
} from "@open-factory/shared";
import { trimSecret } from "@/components/secret-textarea";

/**
 * The form request card's pure parts (design §10.1–10.2, spec §9.4, §9.8): what each field holds, the checks run on
 * submit, the answer body, and the derived copy choices. Values live only in the card's own state (this reducer):
 * never a query cache, URL, draft store or log.
 */

export type Field = FormRequestView["fields"][number];
export type SecretField = Extract<Field, { type: "secret" }>;
export type SecretMode = "existing" | "new";

export type FieldValue =
  | { type: "text"; value: string }
  | { type: "choice"; value: string }
  | {
      type: "secret";
      mode: SecretMode;
      /** The picked existing secret's key ("" for none). */
      key: string;
      /** A typed new value: cleared on a mode switch, on submit and on a failed submit. */
      value: string;
      /** The person changed this field, so a picker feed that arrives late doesn't move it. */
      touched: boolean;
    };

export type Values = Record<string, FieldValue>;

export type CardState = {
  values: Values;
  /** By field name: the note line's error ("Required.", "Enter a value."), or nothing. */
  errors: Record<string, string | undefined>;
  phase: "open" | "submitting" | "declining" | "declineSubmitting";
  /** The decline note, as typed (sent untrimmed, the requester reads it word for word). */
  note: string;
  noteError: string | undefined;
  /** A failed send, above the buttons. */
  failure: string | undefined;
  /** Text and choice fields the person has changed: only those are checked when left. */
  dirty: Record<string, true>;
  /** Bumped by every submit that found an error, so the card focuses the first invalid field once per attempt. */
  attempt: number;
};

export const MSG = {
  required: "Required.",
  enterValue: "Enter a value.",
  chooseSecret: "Choose a secret.",
  enterAgain: "Enter it again.",
  sendFailed: "Couldn't send it. Try again.",
  declineFailed: "Couldn't decline it. Try again.",
  noteTooLong: "At most 500 characters.",
  guard: "This looks like a secret but will be shown to the agent.",
  feedFailed: "Couldn't load your secrets. Enter a new value instead.",
} as const;

export function initialValues(fields: readonly Field[]): Values {
  const out: Values = {};
  for (const f of fields) {
    if (f.type === "secret")
      out[f.name] = { type: "secret", mode: "new", key: "", value: "", touched: false };
    else out[f.name] = { type: f.type, value: f.default ?? "" };
  }
  return out;
}

export const initialState = (fields: readonly Field[]): CardState => ({
  values: initialValues(fields),
  errors: {},
  dirty: {},
  phase: "open",
  note: "",
  noteError: undefined,
  failure: undefined,
  attempt: 0,
});

/** Whether a field's value would answer it (an optional field may stay empty). */
function checkField(f: Field, v: FieldValue | undefined): string | undefined {
  if (!f.required || !v) return undefined;
  if (v.type === "secret") {
    if (v.mode === "existing") return v.key ? undefined : MSG.chooseSecret;
    return trimSecret(v.value) ? undefined : MSG.enterValue;
  }
  return v.value.trim() ? undefined : MSG.required;
}

export function validate(
  fields: readonly Field[],
  values: Values,
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const f of fields) {
    const e = checkField(f, values[f.name]);
    if (e) out[f.name] = e;
  }
  return out;
}

/** The answer body (spec §9.4): text and choice verbatim, a secret by mode, `null` for a skipped optional field. */
export function answerBody(fields: readonly Field[], values: Values): AnswerBody {
  const answers: AnswerBody["answers"] = {};
  for (const f of fields) {
    const v = values[f.name];
    if (!v) continue;
    if (v.type === "secret") {
      if (v.mode === "existing")
        answers[f.name] = v.key ? { secret: { mode: "existing", key: v.key } } : null;
      else {
        const value = trimSecret(v.value);
        answers[f.name] = value ? { secret: { mode: "new", value } } : null;
      }
    } else answers[f.name] = v.value.trim() ? { value: v.value } : null;
  }
  return { answers };
}

/** The decline note's check, counted as the server counts it (UTF-16 units, untrimmed: `z.string().max`). */
export const noteTooLong = (note: string): boolean => note.length > DECLINE_NOTE_MAX;
/** The decline body: a note that is only whitespace is no note. */
export const declineNote = (note: string): string | undefined =>
  note.trim() === "" ? undefined : note;

export type Action =
  | { type: "text"; name: string; value: string }
  | { type: "secretValue"; name: string; value: string }
  | { type: "secretMode"; name: string; mode: SecretMode }
  | { type: "secretKey"; name: string; key: string }
  | { type: "feed"; fields: readonly Field[]; feed: FormPickerFeed }
  | { type: "blur"; field: Field }
  | { type: "submit"; fields: readonly Field[] }
  | { type: "failed"; message: string; fieldErrors?: Record<string, string> }
  | { type: "openDecline" }
  | { type: "cancelDecline" }
  | { type: "note"; value: string }
  | { type: "declineSubmit" }
  | { type: "declineFailed"; message: string; noteError?: boolean };

const withValue = (s: CardState, name: string, v: FieldValue, clearError = true): CardState => ({
  ...s,
  values: { ...s.values, [name]: v },
  // An error is only ever set on leave or submit; changing the value takes it away (never re-checked while typing).
  errors: clearError ? { ...s.errors, [name]: undefined } : s.errors,
});

/** Every typed secret value emptied: on submit (the body is already built) and after a failure. */
const clearSecrets = (values: Values): Values =>
  Object.fromEntries(
    Object.entries(values).map(([k, v]) => [k, v.type === "secret" ? { ...v, value: "" } : v]),
  );

export function reducer(s: CardState, a: Action): CardState {
  switch (a.type) {
    case "text": {
      const v = s.values[a.name];
      if (!v || v.type === "secret") return s;
      return {
        ...withValue(s, a.name, { ...v, value: a.value }),
        dirty: { ...s.dirty, [a.name]: true },
      };
    }
    case "secretValue": {
      const v = s.values[a.name];
      if (v?.type !== "secret") return s;
      return withValue(s, a.name, { ...v, value: a.value, touched: true });
    }
    case "secretMode": {
      const v = s.values[a.name];
      if (v?.type !== "secret" || v.mode === a.mode) return s;
      // Design §10.1: switching clears whatever was typed (a hidden half-typed secret must not linger); the picker
      // keeps its selection.
      return withValue(s, a.name, { ...v, mode: a.mode, value: "", touched: true });
    }
    case "secretKey": {
      const v = s.values[a.name];
      if (v?.type !== "secret") return s;
      return withValue(s, a.name, { ...v, key: a.key, touched: true });
    }
    case "feed": {
      // Preselect per the feed, only on a field the person hasn't touched (typing never waits for the list).
      if (a.feed.secrets.length === 0) return s;
      let values = s.values;
      for (const f of a.fields) {
        const v = values[f.name];
        const pre = a.feed.fields[f.name]?.preselect;
        if (f.type !== "secret" || v?.type !== "secret" || v.touched || v.value || !pre) continue;
        if (v.mode === "existing" && v.key === pre) continue;
        values = { ...values, [f.name]: { ...v, mode: "existing", key: pre } };
      }
      return values === s.values ? s : { ...s, values };
    }
    case "blur": {
      // A required field is checked when it's left (if changed): a text or choice whose value is now empty.
      const v = s.values[a.field.name];
      if (!v || v.type === "secret" || !s.dirty[a.field.name]) return s;
      const e = checkField(a.field, v);
      return e === s.errors[a.field.name]
        ? s
        : { ...s, errors: { ...s.errors, [a.field.name]: e } };
    }
    case "submit": {
      const errors = validate(a.fields, s.values);
      if (Object.keys(errors).length > 0)
        return { ...s, errors, failure: undefined, attempt: s.attempt + 1 };
      return {
        ...s,
        errors: {},
        failure: undefined,
        phase: "submitting",
        values: clearSecrets(s.values),
      };
    }
    case "failed": {
      // Design §10.2 "Failed to send": text and choice answers are kept; a typed secret is cleared and says so.
      const errors: Record<string, string | undefined> = { ...a.fieldErrors };
      const values = clearSecrets(s.values);
      for (const [name, v] of Object.entries(s.values))
        if (v.type === "secret" && v.mode === "new" && !errors[name]) errors[name] = MSG.enterAgain;
      const named = Object.keys(a.fieldErrors ?? {}).length > 0;
      return {
        ...s,
        phase: "open",
        values,
        errors,
        failure: a.message || undefined,
        attempt: named ? s.attempt + 1 : s.attempt,
      };
    }
    case "openDecline":
      return { ...s, phase: "declining", note: "", noteError: undefined, failure: undefined };
    case "cancelDecline":
      return { ...s, phase: "open", note: "", noteError: undefined, failure: undefined };
    case "note":
      return { ...s, note: a.value, noteError: undefined };
    case "declineSubmit":
      if (noteTooLong(s.note)) return { ...s, noteError: MSG.noteTooLong };
      return { ...s, phase: "declineSubmitting", noteError: undefined, failure: undefined };
    case "declineFailed":
      return a.noteError
        ? { ...s, phase: "declining", noteError: a.message }
        : { ...s, phase: "declining", failure: a.message };
  }
}

/** Submit says Provide when every field is a secret (design §10.1). */
export const allSecret = (fields: readonly Field[]): boolean =>
  fields.length > 0 && fields.every((f) => f.type === "secret");

/** Which summary line the card shows (design §10.1). */
export function summaryKind(fields: readonly Field[]): "both" | "plain" | "secrets" {
  const secrets = fields.filter((f) => f.type === "secret").length;
  if (secrets === 0) return "plain";
  return secrets === fields.length ? "secrets" : "both";
}

/** A choice of up to four options is a radio group; more is a Select (design §10.1). */
export const RADIO_MAX = 4;

/** The receiver of a secret field: its `for`, else the requester. */
export const receiverOf = (f: SecretField, requesterRef: string): string => f.for ?? requesterRef;

/**
 * The secret field's destination note (design §10.1), as data the card renders with chips and links:
 * - `grant`: an existing secret, not yet granted as this name ("@dev gets *X* as `ENV` until you revoke it…");
 * - `already`: the receiver already has it as this name ("@dev already has *X* as `ENV`.");
 * - `pick`: existing mode with nothing picked yet;
 * - `new` / `replace`: a typed value, stored fresh or replacing the current one; `unknown` when the feed didn't load,
 *   so whether it replaces isn't known.
 * `alsoAs`: the receiver already maps the chosen key under another env name (answering adds a second mapping).
 * `replacing`: this env name already maps a different key on the receiver (answering replaces that mapping).
 */
export type SecretNote = {
  /** The requester, when the receiver differs ("Asked by @cto for @dev."). */
  askedBy: string | undefined;
  receiver: string;
  env: string;
  kind: "grant" | "already" | "pick" | "new" | "replace" | "unknown";
  /** The chosen existing secret's display name (its key when the list doesn't name it). */
  secretName: string | undefined;
  alsoAs: string | undefined;
  replacing: string | undefined;
};

export function secretNote(
  f: SecretField,
  v: Extract<FieldValue, { type: "secret" }>,
  requesterRef: string,
  feed: FormPickerFeed | undefined,
): SecretNote {
  const receiver = receiverOf(f, requesterRef);
  const base = {
    askedBy: receiver !== requesterRef ? requesterRef : undefined,
    receiver,
    env: f.name,
  };
  const info = feed?.fields[f.name];
  const nameOf = (key: string) => feed?.secrets.find((s) => s.key === key)?.displayName ?? key;
  if (!feed || !info)
    return {
      ...base,
      kind: "unknown",
      secretName: undefined,
      alsoAs: undefined,
      replacing: undefined,
    };
  const existing = v.mode === "existing" && feed.secrets.length > 0;
  const key = existing ? v.key : info.newValueKey;
  if (existing && !key)
    return {
      ...base,
      kind: "pick",
      secretName: undefined,
      alsoAs: undefined,
      replacing: undefined,
    };
  const mapped = info.grantedAs[key];
  const alsoAs = mapped !== undefined && mapped !== f.name ? mapped : undefined;
  const other = Object.entries(info.grantedAs).find(([k, env]) => env === f.name && k !== key);
  const replacing = other ? nameOf(other[0]) : undefined;
  if (existing)
    return {
      ...base,
      kind: mapped === f.name ? "already" : "grant",
      secretName: nameOf(key),
      alsoAs,
      replacing,
    };
  return {
    ...base,
    kind: info.replaces ? "replace" : "new",
    secretName: undefined,
    alsoAs,
    replacing,
  };
}

/** The resolved states a 409 `not_open` can carry, with the line each shows (spec §9.4). */
export type NotOpen = { state: Exclude<FormRequestState, "open">; resolvedAt: string };

/** The view after a 409 `not_open`: the request with its true state; anything typed is discarded. */
export const withNotOpen = (r: FormRequestView, n: NotOpen): FormRequestView => ({
  ...r,
  state: n.state,
  resolvedAt: n.resolvedAt || r.resolvedAt,
});
