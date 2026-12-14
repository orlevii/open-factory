// Fetches the agent's granted secrets from the Brownie agent listener (POST /api/secrets).
// Error messages never carry the token, a secret value, or a response body (the one
// exception is the server's own `error.message` on 409, once validated as a string).

import type { Secret } from "./patterns.ts";

export class RunError extends Error {
  constructor(
    message: string,
    readonly code: 125 | 126 | 127,
  ) {
    super(message);
    this.name = "RunError";
  }
}

const TIMEOUT_MS = 10_000;

const MAX_SERVER_MESSAGE = 300;

// Drops control characters (C0, DEL, C1: no ESC, so no ANSI) and caps the length.
function sanitize(text: string): string {
  let out = "";
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f)) continue;
    out += ch;
  }
  return out.slice(0, MAX_SERVER_MESSAGE);
}

const fail = (message: string): RunError => new RunError(`bwn run: ${message}`, 125);

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return undefined;
  }
}

function parseSecrets(body: unknown): Secret[] | undefined {
  const list = (body as { secrets?: unknown } | null | undefined)?.secrets;
  if (!Array.isArray(list)) return undefined;
  const out: Secret[] = [];
  for (const item of list) {
    const { env, value } = (item ?? {}) as { env?: unknown; value?: unknown };
    if (typeof env !== "string" || typeof value !== "string") return undefined;
    out.push({ name: env, value });
  }
  return out;
}

export async function fetchSecrets(
  env: Record<string, string | undefined>,
  fetchFn: typeof fetch,
  opts?: { timeoutMs?: number },
): Promise<Secret[]> {
  const rawUrl = env.BROWNIE_URL;
  const token = env.BROWNIE_AGENT_TOKEN;
  if (!rawUrl || !token) throw new RunError("bwn run works only inside a Brownie agent.", 125);

  const base = rawUrl.replace(/\/+$/, "");
  let shown: string;
  try {
    // Always print only the origin: userinfo, query and fragment can carry a credential.
    shown = new URL(base).origin;
  } catch {
    throw fail("BROWNIE_URL is not a valid URL.");
  }

  let res: Response;
  try {
    res = await fetchFn(`${base}/api/secrets`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      redirect: "error",
      signal: AbortSignal.timeout(opts?.timeoutMs ?? TIMEOUT_MS),
    });
  } catch {
    throw fail(`can't reach Brownie at ${shown}.`);
  }

  if (res.status === 401) throw fail("this agent's token was refused.");
  if (res.status === 409) {
    const message = ((await readJson(res)) as { error?: { message?: unknown } } | null)?.error
      ?.message;
    const clean = typeof message === "string" ? sanitize(message) : "";
    throw fail(clean || "Brownie could not provide the secrets.");
  }
  if (res.status !== 200) throw fail(`Brownie answered ${res.status}.`);

  let secrets: Secret[] | undefined;
  try {
    secrets = parseSecrets(await readJson(res));
  } catch {
    secrets = undefined;
  }
  if (!secrets) throw fail("Brownie sent an unexpected answer.");
  return secrets;
}
