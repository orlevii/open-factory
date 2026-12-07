import { z } from "zod";
import { strict } from "./config-base.ts";
import { credentialKindSchema } from "./harnesses/credential-kind.ts";
import { HARNESSES, harnessIdSchema } from "./harnesses/index.ts";
import { hasUnsafeText, nameSchema, secretKeySchema } from "./names.ts";
import { rateLimitStateSchema } from "./usage.ts";

export { type CredentialKind, credentialKindSchema } from "./harnesses/credential-kind.ts";

const secretValue = (max: number) => z.string().trim().min(1, "Enter a value.").max(max);

export const credentialSummarySchema = z.object({
  name: z.string(),
  harness: harnessIdSchema,
  kind: credentialKindSchema,
  lastVerifiedAt: z.string().nullable(),
  lastError: z.string().nullable(),
  expiresAt: z.string().nullable(),
  rejected: z.boolean(),
  usedBy: z.array(z.string()),
  archivedUsedBy: z.array(z.string()),
  /** How many profiles name it (a delete is refused while any does). */
  profilesUsing: z.number().int().nonnegative(),
  rateLimit: rateLimitStateSchema.nullable(),
  pausedUntil: z.string().optional(),
  pauseExact: z.boolean().optional(),
  /** The id of the human who added it; null for one added before this was recorded, or whose adder was deleted. */
  createdBy: z.string().nullable(),
  /** ISO time it was added: onboarding preselects the viewer's newest. */
  createdAt: z.string(),
});
export type CredentialSummary = z.infer<typeof credentialSummarySchema>;
export const credentialsListSchema = z.object({ credentials: z.array(credentialSummarySchema) });
export const createCredentialBodySchema = z
  .object({
    name: nameSchema,
    harness: harnessIdSchema,
    kind: credentialKindSchema,
    value: secretValue(4096),
  })
  .superRefine((b, ctx) => {
    if (!HARNESSES[b.harness].credentialKinds.includes(b.kind))
      ctx.addIssue({
        code: "custom",
        path: ["kind"],
        message: `${HARNESSES[b.harness].label} has no ${b.kind} credentials.`,
      });
  });
export const replaceCredentialValueBodySchema = z.object({ value: secretValue(4096) });
export const credentialResponseSchema = z.object({ credential: credentialSummarySchema });

const secretDisplayNameText = z.string().trim().min(1).max(80);
/** A display name a principal sets: no control or bidi character, since it is quoted in sentences others read. */
export const secretDisplayNameSchema = secretDisplayNameText.refine(
  (s) => !hasUnsafeText(s),
  "A secret's name can't contain control or text-direction characters.",
);
const secretValueSchema = z
  .string()
  .min(1, "Enter a value.")
  .max(64 * 1024);

export const secretSummarySchema = z.object({
  key: secretKeySchema,
  // A row stored before the rule above still lists.
  displayName: secretDisplayNameText,
  updatedAt: z.string(),
  usedBy: z.object({
    /** The kits whose `secrets:` map names the key. */
    kits: z.array(z.string()),
    /** The profiles that map it themselves or carry one of those kits. */
    profiles: z.array(z.string()),
    /** Every non-terminated agent (archived marked) mapping it or carrying one of those kits. */
    agents: z.array(z.object({ handle: z.string(), archived: z.boolean() })),
  }),
  /**
   * Chief of Staff spec §9.8: who last provided its value through a form (that human's name) and when. Absent when no
   * form did, or that human was deleted.
   */
  provided: z.object({ by: z.string(), at: z.string() }).optional(),
});
export type SecretSummary = z.infer<typeof secretSummarySchema>;
export const secretsListSchema = z.object({ secrets: z.array(secretSummarySchema) });
export const createSecretBodySchema = strict({
  key: secretKeySchema,
  displayName: secretDisplayNameSchema,
  value: secretValueSchema,
});
export const patchSecretBodySchema = strict({ displayName: secretDisplayNameSchema });
export const replaceSecretValueBodySchema = z.object({ value: secretValueSchema });
export const secretKeyParamsSchema = z.object({ key: secretKeySchema });

export const projectSummarySchema = z.object({
  name: z.string(),
  hostPath: z.string(),
  grantedTo: z.array(z.string()),
  archivedGrantedTo: z.array(z.string()),
});
export type ProjectSummary = z.infer<typeof projectSummarySchema>;
export const projectsListSchema = z.object({ projects: z.array(projectSummarySchema) });
export const createProjectBodySchema = z.object({
  name: nameSchema,
  hostPath: z.string().trim().min(1),
});
export const patchProjectBodySchema = z.object({ hostPath: z.string().trim().min(1) });
export const projectResponseSchema = z.object({ project: projectSummarySchema });

export const FACTORY_BOUNDS = {
  warmWindowMinutes: [1, 1440],
  memberUpdateDebounceSeconds: [0, 86_400],
  loopGuardMessages: [2, 1000],
  loopGuardWindowMinutes: [1, 1440],
} as const;

const bounded = ([lo, hi]: readonly [number, number]) => {
  const msg = `Enter a whole number from ${lo} to ${hi}.`;
  // The type error too (a string, null): every rejection of the field is the §12.10 sentence.
  return z.number({ error: msg }).int(msg).min(lo, msg).max(hi, msg);
};

/** The values stored in `factory_settings.settings`; a missing key reads as its default. */
export const factorySettingsValuesSchema = z.object({
  warmWindowMinutes: bounded(FACTORY_BOUNDS.warmWindowMinutes).default(70),
  memberUpdateDebounceSeconds: bounded(FACTORY_BOUNDS.memberUpdateDebounceSeconds).default(30),
  loopGuardMessages: bounded(FACTORY_BOUNDS.loopGuardMessages).default(10),
  loopGuardWindowMinutes: bounded(FACTORY_BOUNDS.loopGuardWindowMinutes).default(10),
});
export type FactorySettingsValues = z.infer<typeof factorySettingsValuesSchema>;

/**
 * Reads the stored object key by key: a missing, hand-edited or out-of-range key reads as its default, so one bad
 * key never stops the factory from booting. Unknown keys are ignored. (PATCH stays strict.)
 */
export function readFactorySettingsValues(raw: unknown): FactorySettingsValues {
  const stored: Record<string, unknown> =
    typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const defaults = factorySettingsValuesSchema.parse({});
  const read = <K extends keyof FactorySettingsValues>(k: K): FactorySettingsValues[K] => {
    const r = factorySettingsValuesSchema.shape[k].safeParse(stored[k]);
    return (r.success ? r.data : defaults[k]) as FactorySettingsValues[K];
  };
  return {
    warmWindowMinutes: read("warmWindowMinutes"),
    memberUpdateDebounceSeconds: read("memberUpdateDebounceSeconds"),
    loopGuardMessages: read("loopGuardMessages"),
    loopGuardWindowMinutes: read("loopGuardWindowMinutes"),
  };
}

export const factorySettingsSchema = factorySettingsValuesSchema.extend({
  allowLocalRuntime: z.boolean(),
  updatedAt: z.string().nullable(),
  /** The @handle of the last editor. */
  updatedBy: z.string().nullable(),
});
export type FactorySettingsDto = z.infer<typeof factorySettingsSchema>;

/** Strict: an unknown field is refused. */
export const patchFactorySettingsSchema = z.strictObject({
  warmWindowMinutes: bounded(FACTORY_BOUNDS.warmWindowMinutes).optional(),
  memberUpdateDebounceSeconds: bounded(FACTORY_BOUNDS.memberUpdateDebounceSeconds).optional(),
  loopGuardMessages: bounded(FACTORY_BOUNDS.loopGuardMessages).optional(),
  loopGuardWindowMinutes: bounded(FACTORY_BOUNDS.loopGuardWindowMinutes).optional(),
});
export type PatchFactorySettings = z.infer<typeof patchFactorySettingsSchema>;
