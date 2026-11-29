/**
 * The one module for env-name rules (spec §7.4), in two tiers:
 * 1. reserved for everyone (`isReservedEnvName`): the `ENV_NAME` syntax, the names the factory injects and the
 *    process-critical ones. Refused in `env:`, `secrets:` and MCP server `env`, whoever writes;
 * 2. refused for agent actors (`isRefusedEnv`): tier 1 plus proxies, TLS, loaders and Claude Code's own names, and
 *    `${X}` references to them. A human may still set `HTTPS_PROXY` or `CLAUDE_CODE_MAX_OUTPUT_TOKENS`.
 */

export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Whether a name is plain enough to echo in a start message: upper-case, digits and `_`, at most 64 characters. */
export const isStrictEnvDisplayName = (name: string): boolean =>
  /^[A-Z_][A-Z0-9_]{0,63}$/.test(name);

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

/** Names a process can't run without as the factory set them. */
const PROCESS_CRITICAL_ENV = {
  names: ["PATH", "HOME", "USER", "SHELL", "TMPDIR"],
  prefixes: ["LD_", "DYLD_"],
} as const;

/** Tier 1: whether no actor may set this name (a bad name, a factory-owned or a process-critical one). */
export function isReservedEnvName(name: string): boolean {
  return (
    !ENV_NAME.test(name) ||
    isFactoryEnvName(name) ||
    (PROCESS_CRITICAL_ENV.names as readonly string[]).includes(name) ||
    PROCESS_CRITICAL_ENV.prefixes.some((p) => name.startsWith(p))
  );
}

/**
 * Tier 2: env names an agent can't set or reference (spec §6.2 rule 4), compared upper-cased, beside everything tier 1
 * refuses.
 */
export const AGENT_REFUSED_ENV = {
  names: [
    // Traffic routing and TLS: these would man-in-the-middle the API traffic and its credential.
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "ALL_PROXY",
    "NO_PROXY",
    "NODE_EXTRA_CA_CERTS",
    "NODE_TLS_REJECT_UNAUTHORIZED",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    // Loaders: these would run code or swap binaries before the agent's harness.
    "NODE_OPTIONS",
    "LD_PRELOAD",
    "LD_LIBRARY_PATH",
    "BASH_ENV",
    "PATH",
  ],
  // Claude Code and the credential path (`ANTHROPIC_BASE_URL` would send the credential to any host), and the factory's own.
  prefixes: ["ANTHROPIC_", "CLAUDE_CODE_", "OPEN_FACTORY_"],
  suffixes: ["_HELPER"],
} as const satisfies {
  names: readonly string[];
  prefixes: readonly string[];
  suffixes: readonly string[];
};

/** Tier 2: whether an agent may not set or reference this env name (case-insensitive). */
export function isRefusedEnv(name: string): boolean {
  const n = name.toUpperCase();
  return (
    isReservedEnvName(n) ||
    (AGENT_REFUSED_ENV.names as readonly string[]).includes(n) ||
    AGENT_REFUSED_ENV.prefixes.some((p) => n.startsWith(p)) ||
    AGENT_REFUSED_ENV.suffixes.some((s) => n.endsWith(s))
  );
}

const RESERVED_SECRET_EXACT = new Set([
  "PATH",
  "HOME",
  "USER",
  "SHELL",
  "LANG",
  "TERM",
  "TMPDIR",
  "NODE_OPTIONS",
]);
const RESERVED_SECRET_PREFIXES = [
  "LC_",
  "LD_",
  "DYLD_",
  "CLAUDE_",
  "ANTHROPIC_",
  "GIT_AUTHOR_",
  "GIT_COMMITTER_",
  "OPEN_FACTORY_",
];
/** A secret's name is the env var it sets (until PR 3), so these names can't be secrets. */
export const isReservedSecretName = (n: string) =>
  RESERVED_SECRET_EXACT.has(n) || RESERVED_SECRET_PREFIXES.some((p) => n.startsWith(p));
