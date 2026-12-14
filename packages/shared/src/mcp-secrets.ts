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

/** Path to the first string (a value or an object key) at any depth that references a secret, skipping `skip` paths. */
function findRef(
  v: unknown,
  secrets: ReadonlySet<string>,
  path: (string | number)[] = [],
  skip?: (path: (string | number)[]) => boolean,
): (string | number)[] | undefined {
  if (skip?.(path)) return undefined;
  if (typeof v === "string") return refsSecret(v, secrets) ? path : undefined;
  if (Array.isArray(v)) {
    for (const [i, x] of v.entries()) {
      const hit = findRef(x, secrets, [...path, i], skip);
      if (hit) return hit;
    }
  } else if (isRec(v)) {
    for (const [k, x] of Object.entries(v)) {
      if (refsSecret(k, secrets)) return [...path, k];
      const hit = findRef(x, secrets, [...path, k], skip);
      if (hit) return hit;
    }
  }
  return undefined;
}

/**
 * Classifies one MCP server entry: left alone, wrapped in `bwn run`, or refused (the first offending value).
 * Fails closed: after the precise rules, any secret reference left anywhere in the entry (an odd shape, an unknown
 * field, a non-conforming container) is refused too.
 */
export function planMcpSecrets(server: unknown, secretNames: ReadonlySet<string>): McpSecretPlan {
  const remote = isRec(server) && typeof server.url === "string";
  const refused = (path: (string | number)[]): McpSecretPlan => ({
    kind: "refused",
    reason: remote ? "remote" : "placement",
    path,
  });
  if (!isRec(server)) {
    const hit = findRef(server, secretNames);
    return hit ? refused(hit) : { kind: "plain" };
  }

  if (remote) {
    if (refsSecret(server.url, secretNames)) return refused(["url"]);
    if (isRec(server.headers))
      for (const [k, v] of Object.entries(server.headers))
        if (refsSecret(v, secretNames)) return refused(["headers", k]);
  } else if (typeof server.command === "string") {
    if (refsSecret(server.command, secretNames)) return refused(["command"]);
    if (Array.isArray(server.args))
      for (const [i, a] of server.args.entries())
        if (refsSecret(a, secretNames)) return refused(["args", i]);
    if (refsSecret(server.cwd, secretNames)) return refused(["cwd"]);

    const aliases: [string, string][] = [];
    const dropEnv: string[] = [];
    if (isRec(server.env))
      for (const [target, v] of Object.entries(server.env)) {
        if (!refsSecret(v, secretNames)) continue;
        const whole = typeof v === "string" ? WHOLE.exec(v)?.[1] : undefined;
        if (!whole || !secretNames.has(whole)) return refused(["env", target]);
        dropEnv.push(target);
        if (target !== whole) aliases.push([target, whole]);
      }
    const dropped = new Set(dropEnv);
    const hidden = findRef(
      server,
      secretNames,
      [],
      (p) => p.length === 2 && p[0] === "env" && dropped.has(p[1] as string),
    );
    if (hidden) return refused(hidden);
    return dropEnv.length ? { kind: "wrap", aliases, dropEnv } : { kind: "plain" };
  }

  const hit = findRef(server, secretNames);
  return hit ? refused(hit) : { kind: "plain" };
}
