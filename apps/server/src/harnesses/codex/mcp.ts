import type { Capabilities, LayerSource } from "@open-factory/shared";

/** The effective MCP servers (spec §7.2): the winners of the default kit, the kits and the agent's own mcp.json. */
export type EffectiveMcp = Capabilities["mcpServers"];

/** One `[mcp_servers.<name>]` table of Codex's config.toml (spec §13.4). Values are literals or env var names, never secrets. */
export type CodexMcpServer = {
  command?: string;
  cwd?: string;
  args?: string[];
  env?: Record<string, string>;
  env_vars?: string[];
  url?: string;
  bearer_token_env_var?: string;
  http_headers?: Record<string, string>;
  env_http_headers?: Record<string, string>;
};

export type CodexMcpIssue = { server: string; layer: string; message: string };

const WHOLE_VAR = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/;
const ANY_VAR = /\$\{|\$[A-Za-z_]/;
const BEARER_VAR = /^Bearer \$\{([A-Za-z_][A-Za-z0-9_]*)\}$/;

const layerName = (s: LayerSource): string =>
  s.kind === "kit"
    ? `kit ${s.name}`
    : s.kind === "default"
      ? "the default kit"
      : "the agent's own mcp.json";

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const strings = (v: unknown): Record<string, string> =>
  isObj(v)
    ? Object.fromEntries(
        Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string"),
      )
    : {};

class Refused extends Error {}

function stdio(v: Record<string, unknown>): CodexMcpServer {
  const out: CodexMcpServer = { command: String(v.command) };
  if (ANY_VAR.test(out.command ?? "")) throw new Refused();
  if (typeof v.cwd === "string") {
    if (ANY_VAR.test(v.cwd)) throw new Refused();
    out.cwd = v.cwd;
  }
  const args = Array.isArray(v.args) ? v.args.map(String) : [];
  // Codex doesn't expand ${VAR} in args; an arg that names one can't be expressed.
  if (args.some((a) => ANY_VAR.test(a))) throw new Refused();
  if (args.length) out.args = args;
  const env: Record<string, string> = {};
  const envVars: string[] = [];
  for (const [name, value] of Object.entries(strings(v.env))) {
    const m = WHOLE_VAR.exec(value);
    if (m) {
      // `env_vars` forwards a variable under its own name only.
      if (m[1] !== name) throw new Refused();
      envVars.push(name);
    } else if (ANY_VAR.test(value)) throw new Refused();
    else env[name] = value;
  }
  if (Object.keys(env).length) out.env = env;
  if (envVars.length) out.env_vars = envVars;
  return out;
}

function http(v: Record<string, unknown>): CodexMcpServer {
  const out: CodexMcpServer = { url: String(v.url) };
  if (ANY_VAR.test(out.url ?? "")) throw new Refused();
  const literal: Record<string, string> = {};
  const fromEnv: Record<string, string> = {};
  for (const [name, value] of Object.entries(strings(v.headers))) {
    const bearer = name.toLowerCase() === "authorization" ? BEARER_VAR.exec(value) : null;
    const whole = WHOLE_VAR.exec(value);
    if (bearer?.[1]) out.bearer_token_env_var = bearer[1];
    else if (whole?.[1]) fromEnv[name] = whole[1];
    else if (ANY_VAR.test(value)) throw new Refused();
    else literal[name] = value;
  }
  if (Object.keys(literal).length) out.http_headers = literal;
  if (Object.keys(fromEnv).length) out.env_http_headers = fromEnv;
  return out;
}

/**
 * Translates the effective MCP servers into Codex's tables (spec §13.4). A header, arg or env value Codex can't express
 * (a `${VAR}` that isn't the whole value, or an env var renamed) refuses the whole set. The `factory` server is always
 * present, authenticated by the agent token's env var; a server of that name from a kit is replaced.
 */
export function toCodexMcp(
  servers: EffectiveMcp,
  factory: { url: string },
): { ok: true; tables: Record<string, CodexMcpServer> } | { ok: false; issues: CodexMcpIssue[] } {
  // No prototype, so a server named `__proto__` is an ordinary key.
  const tables: Record<string, CodexMcpServer> = Object.create(null);
  const issues: CodexMcpIssue[] = [];
  for (const e of servers) {
    if (e.key === "factory") continue;
    const layer = layerName(e.source);
    try {
      if (!isObj(e.value)) throw new Refused();
      // Only stdio and http translate; anything else (`sse`, …) fails the start (spec §13.4).
      if (e.value.type !== undefined && e.value.type !== "stdio" && e.value.type !== "http")
        throw new Refused();
      if (typeof e.value.url === "string") tables[e.key] = http(e.value);
      else if (typeof e.value.command === "string") tables[e.key] = stdio(e.value);
      else throw new Refused();
    } catch (err) {
      if (!(err instanceof Refused)) throw err;
      issues.push({
        server: e.key,
        layer,
        message: `MCP server ${e.key} in ${layer} uses a header Codex can't express.`,
      });
    }
  }
  if (issues.length) return { ok: false, issues };
  tables.factory = { url: factory.url, bearer_token_env_var: "OPEN_FACTORY_AGENT_TOKEN" };
  return { ok: true, tables };
}
