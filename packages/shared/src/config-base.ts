import { z } from "zod";
import { ENV_NAME } from "./env-names.ts";
import { MSG } from "./messages.ts";
import { secretKeySchema } from "./names.ts";

/** Limits on config files (spec §5.1). Profiles and agents share them. */
export const CONFIG_LIMITS = {
  bytes: 256 * 1024,
  value: 32 * 1024,
  listItems: 200,
  mcpServers: 50,
} as const;

/** Constant messages only: a message never carries a value (spec §7.2). Each is at most 40 characters. */
export const CONFIG_MSG = {
  unknownField: "Unknown field.",
  envName: "Use letters, digits and underscores.",
  factoryServer: "That server name is reserved.",
  tooManyServers: "At most 50 MCP servers.",
  tooManyItems: "At most 200 items.",
  valueTooLong: "At most 32 KB per value.",
} as const;

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * A strict object: each unknown key is a custom issue with a constant message and the key as its path, so an editor
 * can point at it. Zod's own `unrecognized_keys` issue puts the raw keys in its message, and a key can be a pasted
 * secret. Own keys only: `constructor` or `toString` is unknown too.
 */
export const strict = <T extends z.ZodRawShape>(shape: T) =>
  z
    .unknown()
    .superRefine((v, ctx) => {
      if (!isRecord(v)) return;
      for (const k of Object.keys(v))
        if (!Object.hasOwn(shape, k))
          ctx.addIssue({ code: "custom", path: [k], message: CONFIG_MSG.unknownField });
    })
    .pipe(z.object(shape));

/**
 * A schema issue's message as shown: `path: message`, except an unknown field, whose key stays out of the message,
 * and a `secrets:` entry, whose path is an env name a pasted token could stand in for (spec §6: constants only).
 */
export const schemaIssueMessage = (path: string, message: string): string =>
  message === CONFIG_MSG.unknownField ||
  message === MSG.secretEnvName ||
  !path ||
  path.startsWith("secrets.")
    ? message
    : `${path}: ${message}`;

const byteLength = (s: string): number => new TextEncoder().encode(s).length;

/** `env:` of agent.yaml and profile.yaml: ENV_NAME → string, at most 200 entries, 32 KB per value. */
export const envMapSchema = z.record(z.string(), z.string()).superRefine((m, ctx) => {
  const entries = Object.entries(m);
  if (entries.length > CONFIG_LIMITS.listItems)
    ctx.addIssue({ code: "custom", message: CONFIG_MSG.tooManyItems });
  for (const [name, value] of entries) {
    if (!ENV_NAME.test(name))
      ctx.addIssue({ code: "custom", path: [name], message: CONFIG_MSG.envName });
    else if (byteLength(value) > CONFIG_LIMITS.value)
      ctx.addIssue({ code: "custom", path: [name], message: CONFIG_MSG.valueTooLong });
  }
});

/** `secrets:` of agent.yaml and profile.yaml: ENV_NAME → secret key, at most 200 entries. */
export const secretsMapSchema = z.record(z.string(), secretKeySchema).superRefine((m, ctx) => {
  const names = Object.keys(m);
  if (names.length > CONFIG_LIMITS.listItems)
    ctx.addIssue({ code: "custom", message: CONFIG_MSG.tooManyItems });
  // Reported at the map itself, never at the name: a pasted token can be the key (spec §6: constants only).
  if (names.some((name) => !ENV_NAME.test(name)))
    ctx.addIssue({ code: "custom", message: MSG.secretEnvName });
});

/** A name set in both `env:` and `secrets:` of one layer: one issue at `secrets.<NAME>`. */
export function inLayerEnvIssues(yaml: {
  env: Record<string, string>;
  secrets: Record<string, string>;
}): { path: string[]; message: string }[] {
  return Object.keys(yaml.secrets)
    .filter((name) => Object.hasOwn(yaml.env, name))
    .map((name) => ({ path: ["secrets", name], message: MSG.inLayerEnv }));
}

/** Adds `inLayerEnvIssues` of a parsed yaml to a refinement context. */
export function addInLayerEnvIssues(
  yaml: { env: Record<string, string>; secrets: Record<string, string> },
  ctx: z.RefinementCtx,
): void {
  for (const i of inLayerEnvIssues(yaml)) ctx.addIssue({ code: "custom", ...i });
}
