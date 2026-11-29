import { z } from "zod";
import { ENV_NAME } from "./env-names.ts";

/** Limits on config files (spec §5.1). Templates and agents share them. */
export const CONFIG_LIMITS = {
  bytes: 256 * 1024,
  item: 1000,
  value: 32 * 1024,
  listItems: 200,
  mcpServers: 50,
} as const;

/** Constant messages only: a message never carries a value (spec §7.2). Each is at most 40 characters. */
export const CONFIG_MSG = {
  unknownField: "Unknown field.",
  noDefaultMode: "Set in the template, not here.",
  envName: "Use letters, digits and underscores.",
  factoryEnv: "Set by the factory.",
  factoryServer: "That server name is reserved.",
  tooManyServers: "At most 50 MCP servers.",
  tooManyItems: "At most 200 items.",
  itemTooLong: "At most 1,000 characters per item.",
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

/** A schema issue's message as shown: `path: message`, except an unknown field, whose key stays out of the message. */
export const schemaIssueMessage = (path: string, message: string): string =>
  message === CONFIG_MSG.unknownField || !path ? message : `${path}: ${message}`;

const byteLength = (s: string): number => new TextEncoder().encode(s).length;

/** `env:` of agent.yaml and template.yaml: ENV_NAME → string, at most 200 entries, 32 KB per value. */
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
