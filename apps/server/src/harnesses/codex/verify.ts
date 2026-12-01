import type { VerifyResult } from "../types.ts";

const MODELS_URL = "https://api.openai.com/v1/models";
const UNVERIFIED = "Couldn't reach OpenAI. Try again.";

/**
 * Spec §8.2: a free `GET /v1/models` with the key. 200 verified, 401/403 rejected, anything else (or a network error)
 * "couldn't verify". The result carries fixed messages only: nothing from the response or the error, which could echo the key.
 */
export async function verifyCodexKey(
  key: string,
  fetchFn: typeof fetch = fetch,
): Promise<VerifyResult> {
  try {
    const res = await fetchFn(MODELS_URL, {
      method: "GET",
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 200) return { ok: true };
    if (res.status === 401 || res.status === 403)
      return { ok: false, kind: "rejected", message: "OpenAI rejected this key." };
  } catch {
    // fall through: the error text is never used
  }
  return { ok: false, kind: "unreachable", message: UNVERIFIED };
}
