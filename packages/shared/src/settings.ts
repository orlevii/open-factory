import { z } from "zod";
import { strict } from "./config-base.ts";
import { modelSchema } from "./models.ts";
import { nameSchema, secretKeySchema } from "./names.ts";
import { EFFORTS } from "./profiles.ts";
import { rateLimitStateSchema } from "./usage.ts";

export const credentialKindSchema = z.enum(["oauth_token", "api_key"]);
export type CredentialKind = z.infer<typeof credentialKindSchema>;
const secretValue = (max: number) => z.string().trim().min(1, "Enter a value.").max(max);

export const credentialSummarySchema = z.object({
  name: z.string(),
  kind: credentialKindSchema,
  lastVerifiedAt: z.string().nullable(),
  lastError: z.string().nullable(),
  expiresAt: z.string().nullable(),
  rejected: z.boolean(),
  usedBy: z.array(z.string()),
  archivedUsedBy: z.array(z.string()),
  rateLimit: rateLimitStateSchema.nullable(),
  pausedUntil: z.string().optional(),
  pauseExact: z.boolean().optional(),
});
export type CredentialSummary = z.infer<typeof credentialSummarySchema>;
export const credentialsListSchema = z.object({ credentials: z.array(credentialSummarySchema) });
export const createCredentialBodySchema = z.object({
  name: nameSchema,
  kind: credentialKindSchema,
  value: secretValue(4096),
});
export const replaceCredentialValueBodySchema = z.object({ value: secretValue(4096) });
export const credentialResponseSchema = z.object({ credential: credentialSummarySchema });

export const secretDisplayNameSchema = z.string().trim().min(1).max(80);
const secretValueSchema = z
  .string()
  .min(1, "Enter a value.")
  .max(64 * 1024);

export const secretSummarySchema = z.object({
  key: secretKeySchema,
  displayName: secretDisplayNameSchema,
  updatedAt: z.string(),
  usedBy: z.object({
    /** The kits whose `secrets:` map names the key. */
    kits: z.array(z.string()),
    /** The profiles that map it themselves or carry one of those kits. */
    profiles: z.array(z.string()),
    /** Every non-terminated agent (archived marked) mapping it or carrying one of those kits. */
    agents: z.array(z.object({ handle: z.string(), archived: z.boolean() })),
  }),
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
  /** What an agent that sets none of its own follows (spec §7.1). Unset = no default. */
  defaultModel: modelSchema.optional(),
  defaultEffort: z.enum(EFFORTS).optional(),
  /** Applies to new agents only: an agent's runtime is fixed at creation. */
  defaultRuntime: z.enum(["docker", "local"]).default("docker"),
  /** Unset = `FACTORY_DEFAULT_IMAGE`. */
  defaultImage: z.string().min(1).optional(),
  /** A credential name. */
  defaultCredential: nameSchema.optional(),
});
export type FactorySettingsValues = z.infer<typeof factorySettingsValuesSchema>;

/**
 * Reads the stored object key by key: a missing, hand-edited or out-of-range key reads as its default, so one bad
 * key never stops the factory from booting. (PATCH stays strict.)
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
  const optional = <
    K extends "defaultModel" | "defaultEffort" | "defaultImage" | "defaultCredential",
  >(
    k: K,
  ): Pick<FactorySettingsValues, K> => {
    const v = read(k);
    return (v === undefined ? {} : { [k]: v }) as Pick<FactorySettingsValues, K>;
  };
  return {
    warmWindowMinutes: read("warmWindowMinutes"),
    memberUpdateDebounceSeconds: read("memberUpdateDebounceSeconds"),
    loopGuardMessages: read("loopGuardMessages"),
    loopGuardWindowMinutes: read("loopGuardWindowMinutes"),
    defaultRuntime: read("defaultRuntime"),
    ...optional("defaultModel"),
    ...optional("defaultEffort"),
    ...optional("defaultImage"),
    ...optional("defaultCredential"),
  };
}

/** An agent that inherits a factory default: its handle, never a value. Archived ones don't restart. */
export const defaultInheritorSchema = z.object({ handle: z.string(), archived: z.boolean() });
export type DefaultInheritor = z.infer<typeof defaultInheritorSchema>;
/** The factory defaults whose change restarts the agents inheriting them (runtime applies to new agents only). */
export const INHERITED_DEFAULTS = ["model", "effort", "image", "credential"] as const;
export type InheritedDefault = (typeof INHERITED_DEFAULTS)[number];

export const factorySettingsSchema = factorySettingsValuesSchema.extend({
  allowLocalRuntime: z.boolean(),
  /** The effective default image: the stored `defaultImage`, else `FACTORY_DEFAULT_IMAGE`. */
  defaultImage: z.string(),
  updatedAt: z.string().nullable(),
  /** The @handle of the last editor. */
  updatedBy: z.string().nullable(),
  /** Per default, the non-terminated agents that inherit it (spec §13.2), sorted by handle, archived ones marked. */
  inheritors: z.object({
    model: z.array(defaultInheritorSchema),
    effort: z.array(defaultInheritorSchema),
    image: z.array(defaultInheritorSchema),
    credential: z.array(defaultInheritorSchema),
  }),
});
export type FactorySettingsDto = z.infer<typeof factorySettingsSchema>;

const defaults = factorySettingsValuesSchema.shape;
/**
 * Strict. `null` clears an optional default (the image then reads `FACTORY_DEFAULT_IMAGE`); the runtime default always
 * has a value. That a default credential names one that exists is checked by the route.
 */
export const patchFactorySettingsSchema = z.strictObject({
  warmWindowMinutes: bounded(FACTORY_BOUNDS.warmWindowMinutes).optional(),
  memberUpdateDebounceSeconds: bounded(FACTORY_BOUNDS.memberUpdateDebounceSeconds).optional(),
  loopGuardMessages: bounded(FACTORY_BOUNDS.loopGuardMessages).optional(),
  loopGuardWindowMinutes: bounded(FACTORY_BOUNDS.loopGuardWindowMinutes).optional(),
  defaultModel: defaults.defaultModel.unwrap().nullable().optional(),
  defaultEffort: defaults.defaultEffort.unwrap().nullable().optional(),
  defaultRuntime: defaults.defaultRuntime.unwrap().optional(),
  defaultImage: defaults.defaultImage.unwrap().nullable().optional(),
  defaultCredential: defaults.defaultCredential.unwrap().nullable().optional(),
});
export type PatchFactorySettings = z.infer<typeof patchFactorySettingsSchema>;
