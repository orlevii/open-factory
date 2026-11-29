import { z } from "zod";

/** Limits on config files (spec §5.1). Templates and agents share them. */
export const CONFIG_LIMITS = {
  bytes: 256 * 1024,
  item: 1000,
  value: 32 * 1024,
  listItems: 200,
  mcpServers: 50,
} as const;

export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Env names the factory sets itself: no config file can override them (spec §5.1). */
export const FACTORY_ENV_NAMES: readonly string[] = [
  "CLAUDE_CONFIG_DIR",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "ANTHROPIC_API_KEY",
  "GIT_AUTHOR_NAME",
  "GIT_AUTHOR_EMAIL",
  "GIT_COMMITTER_NAME",
  "GIT_COMMITTER_EMAIL",
  "DISABLE_AUTOUPDATER",
  "DISABLE_UPDATES",
];
const FACTORY_ENV_PREFIX = "OPEN_FACTORY_";
export const isFactoryEnvName = (name: string): boolean =>
  FACTORY_ENV_NAMES.includes(name) || name.startsWith(FACTORY_ENV_PREFIX);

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
 * A strict object whose unknown-key issue is a custom issue with a constant message. Zod's own
 * `unrecognized_keys` issue carries the raw keys, and a key can be a pasted secret.
 */
export const strict = <T extends z.ZodRawShape>(shape: T) =>
  z
    .unknown()
    .superRefine((v, ctx) => {
      if (isRecord(v) && Object.keys(v).some((k) => !(k in shape)))
        ctx.addIssue({ code: "custom", message: CONFIG_MSG.unknownField });
    })
    .pipe(z.object(shape));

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
