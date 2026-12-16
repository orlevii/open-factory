import { createHmac, timingSafeEqual } from "node:crypto";
import { deriveKey } from "../crypto/keys.ts";

/**
 * Spike: short-lived signed URLs for what a browser loads without an Authorization header (<img>, downloads,
 * WebSocket upgrades). The signature binds the user, the expiry, the path and the other query params.
 */
const QUERY_KEYS = ["uid", "exp", "sig"] as const;

function mac(root: string, uid: string, exp: number, pathname: string, params: URLSearchParams) {
  const rest = new URLSearchParams(
    [...params].filter(([k]) => !(QUERY_KEYS as readonly string[]).includes(k)),
  );
  rest.sort();
  return createHmac("sha256", deriveKey(root, "signed-link"))
    .update(`${uid}\n${exp}\n${pathname}\n${rest.toString()}`)
    .digest("base64url");
}

/** `pathAndQuery` (starting with /api/) with uid, exp and sig added. */
export function signLink(root: string, uid: string, pathAndQuery: string, ttlSec = 60): string {
  const u = new URL(pathAndQuery, "http://x");
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const sig = mac(root, uid, exp, u.pathname, u.searchParams);
  u.searchParams.set("uid", uid);
  u.searchParams.set("exp", String(exp));
  u.searchParams.set("sig", sig);
  return `${u.pathname}${u.search}`;
}

/** The user id a valid, unexpired signed URL names, else null. */
export function verifyLink(root: string, rawUrl: string): string | null {
  const u = new URL(rawUrl, "http://x");
  const uid = u.searchParams.get("uid");
  const exp = Number(u.searchParams.get("exp"));
  const sig = u.searchParams.get("sig");
  if (!uid || !sig || !Number.isFinite(exp) || exp < Date.now() / 1000) return null;
  const want = Buffer.from(mac(root, uid, exp, u.pathname, u.searchParams));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got) ? uid : null;
}
