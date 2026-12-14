import { ENV_REFERENCE } from "./env-names.ts";

/** How one MCP server relates to the granted secrets (spec §5.5, §5.7). */
export type McpSecretPlan =
  | { kind: "plain" }
  | { kind: "wrap"; aliases: [target: string, secret: string][]; dropEnv: string[] }
  | { kind: "refused"; reason: "remote" | "placement"; path: (string | number)[] };

export const MCP_SECRET_MSG = {
  remote:
    "Secrets can't go in a remote server's headers: the agent would be able to read them. Run the server locally (stdio) instead.",
  placement:
    'Secrets can only be a whole env value of a local server: set `NAME: "${SECRET}"` in its env.',
} as const;

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const WHOLE = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/;

const refsSecret = (v: unknown, secrets: ReadonlySet<string>): boolean =>
  typeof v === "string" && [...v.matchAll(ENV_REFERENCE)].some((m) => secrets.has(m[1] as string));

/** Classifies one MCP server entry: left alone, wrapped in `bwn run`, or refused (the first offending value). */
export function planMcpSecrets(server: unknown, secretNames: ReadonlySet<string>): McpSecretPlan {
  if (!isRec(server)) return { kind: "plain" };
  const refused = (reason: "remote" | "placement", path: (string | number)[]): McpSecretPlan => ({
    kind: "refused",
    reason,
    path,
  });

  if (typeof server.url === "string") {
    if (refsSecret(server.url, secretNames)) return refused("remote", ["url"]);
    if (isRec(server.headers))
      for (const [k, v] of Object.entries(server.headers))
        if (refsSecret(v, secretNames)) return refused("remote", ["headers", k]);
    return { kind: "plain" };
  }

  if (typeof server.command !== "string") return { kind: "plain" };
  if (refsSecret(server.command, secretNames)) return refused("placement", ["command"]);
  if (Array.isArray(server.args))
    for (const [i, a] of server.args.entries())
      if (refsSecret(a, secretNames)) return refused("placement", ["args", i]);
  if (refsSecret(server.cwd, secretNames)) return refused("placement", ["cwd"]);

  const aliases: [string, string][] = [];
  const dropEnv: string[] = [];
  if (isRec(server.env))
    for (const [target, v] of Object.entries(server.env)) {
      if (!refsSecret(v, secretNames)) continue;
      const whole = typeof v === "string" ? WHOLE.exec(v)?.[1] : undefined;
      if (!whole || !secretNames.has(whole)) return refused("placement", ["env", target]);
      dropEnv.push(target);
      if (target !== whole) aliases.push([target, whole]);
    }
  return dropEnv.length ? { kind: "wrap", aliases, dropEnv } : { kind: "plain" };
}
