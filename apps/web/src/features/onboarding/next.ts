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

/**
 * `next` when it is a same-origin path (spec §7.2), else undefined. Every decoded form must also be one, so an encoded
 * "//" or "\" (which a later decode could turn into another host) is refused, and so is a path back into onboarding,
 * which would only bounce. The value is used as given.
 */
export function safeNext(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  let s = raw;
  for (let round = 0; ; round++) {
    if (!localPath(s)) return undefined;
    let decoded: string;
    try {
      decoded = decodeURIComponent(s);
    } catch {
      // A stray "%": it can't decode into anything else either.
      break;
    }
    if (decoded === s) break;
    if (round === MAX_DECODES) return undefined;
    s = decoded;
  }
  if (new URL(raw, BASE).origin !== BASE) return undefined;
  // Decoded, so "/%6Fnboarding" is caught too.
  const path = new URL(s, BASE).pathname.toLowerCase().replace(/\/+$/, "");
  if (path === "/onboarding") return undefined;
  return raw;
}
