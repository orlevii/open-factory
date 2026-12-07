/**
 * Form requests (spec §9): what the server and the card must agree on. The field schema, the `request_form` args, the
 * "looks like a secret" guard, the key a secret field's value is stored under, the existing-secret match that
 * preselects a picker option, and the answer body.
 */
import { z } from "zod";
import { ENV_NAME, isReservedEnvName } from "./env-names.ts";

export const FORM_MAX_FIELDS = 8;
export const FORM_CHOICE_MIN_OPTIONS = 2;
export const FORM_CHOICE_MAX_OPTIONS = 20;
export const FORM_NOTE_MAX = 500;

const fieldName = z.string().min(1).max(64);
const fieldLabel = z.string().trim().min(1).max(120);
const option = z.string().min(1).max(120);

const textFieldSchema = z
  .object({
    name: fieldName,
    label: fieldLabel,
    type: z.literal("text"),
    required: z.boolean().default(true),
    default: z.string().max(500).optional(),
  })
  .strict();

const choiceFieldSchema = z
  .object({
    name: fieldName,
    label: fieldLabel,
    type: z.literal("choice"),
    required: z.boolean().default(true),
    options: z.array(option).min(FORM_CHOICE_MIN_OPTIONS).max(FORM_CHOICE_MAX_OPTIONS),
    default: option.optional(),
  })
  .strict()
  .superRefine((f, ctx) => {
    if (new Set(f.options).size !== f.options.length)
      ctx.addIssue({ code: "custom", path: ["options"], message: "Options must be distinct." });
    if (f.default !== undefined && !f.options.includes(f.default))
      ctx.addIssue({
        code: "custom",
        path: ["default"],
        message: "The default must be one of the options.",
      });
  });

const secretFieldSchema = z
  .object({
    /** The env var the secret is granted as. */
    name: z
      .string()
      .regex(ENV_NAME, "Not a valid env name.")
      .refine((n) => !isReservedEnvName(n), "That env name is reserved."),
    label: fieldLabel,
    type: z.literal("secret"),
    required: z.boolean().default(true),
    /** An agent ref: who receives the secret. Whether the requester may name it is the server's check. */
    for: z.string().min(1).max(200).optional(),
  })
  .strict();

/** One field of a form request. `for` exists only on a secret field; a text or choice field refuses it. */
export const formFieldSchema = z.discriminatedUnion("type", [
  textFieldSchema,
  choiceFieldSchema,
  secretFieldSchema,
]);
export type FormField = z.infer<typeof formFieldSchema>;

const collapsed = z
  .string()
  .transform((s) => s.replace(/\s+/g, " ").trim())
  .pipe(z.string().min(1).max(500));

/** `request_form` args (spec §9.1). Cross-field rules (duplicates, `for` reachability) are the server's. */
export const requestFormArgsSchema = z.object({
  title: z.string().trim().min(1).max(80),
  reason: collapsed,
  fields: z.array(formFieldSchema).min(1).max(FORM_MAX_FIELDS),
});
export type RequestFormArgs = z.infer<typeof requestFormArgsSchema>;

const SECRET_WORDS = /password|passphrase|token|api ?key|secret|private ?key|credential/;

/** Whether a field name or label reads like a secret (spec §9.5): case-insensitive, `_`, `-` and spaces alike. Never blocks. */
export function looksSecret(s: string): boolean {
  return SECRET_WORDS.test(s.toLowerCase().replace(/[_\-\s]+/g, " "));
}

/** The key a secret field's new value is stored under: `GH_TOKEN` → `gh-token`. */
export function secretKeyFor(env: string): string {
  return env.toLowerCase().replace(/_/g, "-");
}

/** The key of the secret to preselect: one whose key is `secretKeyFor(name)` first, else whose display name equals the label. */
export function matchExistingSecret(
  field: { name: string; label: string },
  secrets: { key: string; displayName: string }[],
): string | null {
  const key = secretKeyFor(field.name);
  if (secrets.some((s) => s.key === key)) return key;
  const label = field.label.trim().toLowerCase();
  return secrets.find((s) => s.displayName.trim().toLowerCase() === label)?.key ?? null;
}

const secretAnswerSchema = z.object({
  secret: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("new"), value: z.string().min(1) }),
    z.object({ mode: z.literal("existing"), key: z.string().min(1) }),
  ]),
});

/** `POST /api/form-requests/:id/answer` (spec §9.4): a value, a secret choice, or `null` to skip an optional field. */
export const answerBodySchema = z.object({
  answers: z.record(
    z.string(),
    z.union([z.object({ value: z.string() }), secretAnswerSchema, z.null()]),
  ),
});
export type AnswerBody = z.infer<typeof answerBodySchema>;
