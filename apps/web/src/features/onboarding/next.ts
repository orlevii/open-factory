/** Where onboarding sends a user whose `next` is missing or refused (spec §7.2). */
export const ONBOARDING_FALLBACK = "/inbox";

const BASE = "http://onboarding.invalid";
/** Any C0 control or DEL: browsers drop tabs and newlines from a URL, so "/\t/evil" would become "//evil". */
const hasControl = (s: string) => [...s].some((c) => c <= "\u001f" || c === "\u007f");
/** Enough rounds to peel any encoding a person types; a value still changing after them is refused. */
const MAX_DECODES = 4;

/** A path on this origin: one leading "/", never "//" or "/\" (both mean another host to a browser). */
const localPath = (s: string) =>
  s.startsWith("/") && s[1] !== "/" && s[1] !== "\\" && !hasControl(s);

/** What a browser resolves `s` to on this origin: dot segments collapse, so "/.//evil" becomes "//evil" (a host). */
const resolved = (s: string) => new URL(s, BASE);
const reachesAnotherHost = (s: string) =>
  s.includes("\\") || resolved(s).origin !== BASE || resolved(s).pathname.startsWith("//");

/**
 * `next` when it is a same-origin path (spec §7.2), else undefined. Every decoded form must also be one, so an encoded
 * "//" or "\" (which a later decode could turn into another host) is refused, and so is a path back into onboarding,
 * which would only bounce. A value with a malformed %-escape is refused. The normalised path is returned, never the raw
 * value. Known cost: a legitimate `next` with an encoded literal percent ("/a%25b") decodes to a bare "%" the next round,
 * which is malformed, so it falls back to /inbox too.
 */
export function safeNext(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  let s = raw;
  for (let round = 0; ; round++) {
    if (!localPath(s) || reachesAnotherHost(s)) return undefined;
    let decoded: string;
    try {
      decoded = decodeURIComponent(s);
    } catch {
      // A malformed %-escape: the rounds can't check what a more lenient decoder would make of the rest, so refuse it.
      return undefined;
    }
    if (decoded === s) break;
    if (round === MAX_DECODES) return undefined;
    s = decoded;
  }
  // Decoded, so "/%6Fnboarding" is caught too.
  const path = resolved(s).pathname.toLowerCase().replace(/\/+$/, "");
  if (path === "/onboarding") return undefined;
  // The normalised form, so no later consumer can re-emit a "//host" shape from the raw one.
  const url = resolved(raw);
  return url.pathname + url.search + url.hash;
}
