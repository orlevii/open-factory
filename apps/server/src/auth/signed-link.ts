import { createHmac, timingSafeEqual } from "node:crypto";
import { deriveKey } from "../crypto/keys.ts";

/**
 * Spec §4.6: short-lived signed links for what a browser loads by URL, with no Authorization header and, inside the
 * shell's cross-site frame, no cookie (<img>, downloads, WebSocket upgrades). A link names a user and one of their
 * login sessions (`uid`, `sid`: ids, not secrets) and carries `exp` (unix seconds) and `sig`, a base64url
 * HMAC-SHA256 under the HKDF subkey `signed-link` of BROWNIE_SECRET_KEY over
 *
 *   v1\n<uid>\n<sid>\n<exp>\n<GET|UPGRADE>\n<pathname>\n<the other query parameters, sorted>
 *
 * The pathname and the parameters are bound byte for byte as they arrive, so a link is good for exactly its path and
 * query: another path, an extra or repeated parameter, or another method class is refused. This module checks only
 * the link; `getUser` also requires the session to be live and its user enabled.
 */

export const DEFAULT_TTL_S = 60;
export const MAX_TTL_S = 300;

/** A link's life in seconds: `ttlS` (60 by default) clamped to 1..300. */
export const linkTtlS = (ttlS?: number): number =>
  Math.min(MAX_TTL_S, Math.max(1, Math.floor(ttlS ?? DEFAULT_TTL_S)));

const RESERVED = new Set(["uid", "sid", "exp", "sig"]);
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const EXP = /^[1-9][0-9]{0,11}$/;
const SIG = /^[A-Za-z0-9_-]{43}$/;

const keys = new Map<string, Buffer>();
function keyOf(secretKey: string): Buffer {
  let k = keys.get(secretKey);
  if (!k) {
    k = deriveKey(secretKey, "signed-link");
    keys.set(secretKey, k);
  }
  return k;
}

function mac(
  secretKey: string,
  f: { uid: string; sid: string; exp: string; upgrade: boolean; pathname: string; query: string[] },
): Buffer {
  const query = [...f.query].sort().join("&");
  return createHmac("sha256", keyOf(secretKey))
    .update(
      `v1\n${f.uid}\n${f.sid}\n${f.exp}\n${f.upgrade ? "UPGRADE" : "GET"}\n${f.pathname}\n${query}`,
    )
    .digest();
}

export interface SignLinkInput {
  userId: string;
  sessionId: string;
  /** A same-origin path and query, e.g. `/api/workspace/raw?path=a.txt`. */
  path: string;
  /** A WebSocket upgrade link (refused for a GET, and the reverse). */
  upgrade: boolean;
  /** Milliseconds since the epoch. */
  now: number;
  /** The link's life, 60 s by default, clamped to 1..300. */
  ttlS?: number;
}

/**
 * `input.path` with `uid`, `sid`, `exp` and `sig` added. The path and query are first normalized as a browser would
 * send them (spaces encoded, a bare `?download` becoming `download=`), so the request the browser makes verifies.
 * Throws on a path that isn't same-origin, has a fragment, already carries a reserved parameter, or repeats one.
 */
export function signLink(secretKey: string, input: SignLinkInput): string {
  if (!ID.test(input.userId) || !ID.test(input.sessionId))
    throw new Error("signLink: malformed user or session id");
  if (!input.path.startsWith("/") || input.path.startsWith("//") || input.path.startsWith("/\\"))
    throw new Error("signLink: not a same-origin path");
  const u = new URL(input.path, "http://signed-link.invalid");
  if (u.origin !== "http://signed-link.invalid" || u.hash)
    throw new Error("signLink: not a same-origin path");
  const names = [...u.searchParams.keys()];
  if (names.some((k) => RESERVED.has(k)) || new Set(names).size !== names.length)
    throw new Error("signLink: reserved or repeated query parameter");
  const query = u.searchParams.toString();
  const pairs = query ? query.split("&") : [];
  const exp = String(Math.floor(input.now / 1000) + linkTtlS(input.ttlS));
  const sig = mac(secretKey, {
    uid: input.userId,
    sid: input.sessionId,
    exp,
    upgrade: input.upgrade,
    pathname: u.pathname,
    query: pairs,
  }).toString("base64url");
  const tail = `uid=${input.userId}&sid=${input.sessionId}&exp=${exp}&sig=${sig}`;
  return `${u.pathname}?${[...pairs, tail].join("&")}`;
}

function decode(s: string): string | null {
  try {
    return decodeURIComponent(s.replaceAll("+", " "));
  } catch {
    return null;
  }
}

/**
 * The user and session a valid, unexpired link for this request names, else null. `url` is the request's raw path
 * and query. A GET link answers GET and HEAD; an upgrade link answers only a GET that is a WebSocket upgrade. Every
 * other method (anything that mutates, and OPTIONS) is refused.
 */
export function verifyLink(
  secretKey: string,
  method: string,
  url: string,
  isUpgrade: boolean,
  now: number,
): { userId: string; sessionId: string } | null {
  if (isUpgrade ? method !== "GET" : method !== "GET" && method !== "HEAD") return null;
  const q = url.indexOf("?");
  if (q < 0 || url.includes("#")) return null;
  const pathname = url.slice(0, q);
  if (!pathname.startsWith("/")) return null;
  const reserved = new Map<string, string>();
  const rest: string[] = [];
  const seen = new Set<string>();
  for (const pair of url.slice(q + 1).split("&")) {
    const eq = pair.indexOf("=");
    if (eq <= 0) return null;
    const rawKey = pair.slice(0, eq);
    const key = decode(rawKey);
    if (key === null || seen.has(key)) return null;
    seen.add(key);
    if (RESERVED.has(key)) {
      // A reserved name only in its plain form, so no second spelling of it can slip into the signed query.
      if (rawKey !== key) return null;
      reserved.set(key, pair.slice(eq + 1));
    } else rest.push(pair);
  }
  const uid = reserved.get("uid");
  const sid = reserved.get("sid");
  const exp = reserved.get("exp");
  const sig = reserved.get("sig");
  if (!uid || !sid || !exp || !sig) return null;
  if (!ID.test(uid) || !ID.test(sid) || !EXP.test(exp) || !SIG.test(sig)) return null;
  const expS = Number(exp);
  const nowS = Math.floor(now / 1000);
  if (nowS > expS || expS - nowS > MAX_TTL_S) return null;
  // Compared as text, so a second base64url spelling of the same bytes is refused too.
  const want = Buffer.from(
    mac(secretKey, { uid, sid, exp, upgrade: isUpgrade, pathname, query: rest }).toString(
      "base64url",
    ),
  );
  const got = Buffer.from(sig);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  return { userId: uid, sessionId: sid };
}
