// The one place a workspace host is canonicalized (spec §5.5, §6). The host is
// a workspace's key in the store and in `/w/<host>/…`, so every form a person
// might type for the same server must come out as the same string, and
// anything that isn't a public https host is refused.

export type HostResult =
  | { ok: true; host: string; origin: string }
  | { ok: false; reason: "empty" | "invalid" | "not-https" | "local"; suggestion?: string };

const SCHEME = /^([a-z][a-z0-9+.-]*):\/\//i;
// ASCII controls, whitespace and backslashes: `new URL` silently drops tabs and
// newlines and reads `\` as `/`, so a host typed with them would parse as
// something other than what the person sees. Refuse them outright.
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching controls is the point
const UNSAFE = /[\u0000- \u007f\\]/;
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
// A scheme typed wrong (`https:/x`, `https:x`, `https//x`): the parser would read `https` as the host. A
// `name:` followed by digits only is a host and port, not a scheme.
const MALFORMED_SCHEME = /^(?:[a-z][a-z0-9+.-]*:(?!\d+(?:[/?#]|$))|https?\/\/)/i;
// What a host may contain once the parser has lowercased it and turned an IDN into punycode. The parser
// lets `*`, `;`, `,`, `_` and the like through, and decodes `%2e` into a dot; none belongs in a key.
const HOST_CHARS = /^[a-z0-9.-]+$/;

/**
 * Names that only resolve on a private network (check 3b: the add field wants a public name): `localhost`,
 * `*.localhost`, `*.local` (mDNS), `*.home.arpa` (RFC 8375), `*.internal` (ICANN's private-use TLD) and `*.lan`.
 * A public name that resolves to a private IP passes: the shell can't see DNS, and that's out of scope.
 */
const PRIVATE_SUFFIXES = [".localhost", ".local", ".home.arpa", ".internal", ".lan"];

function isLocal(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    // The suffix itself (`home.arpa`) is as private as any name under it.
    PRIVATE_SUFFIXES.some((suffix) => hostname.endsWith(suffix) || hostname === suffix.slice(1)) ||
    // A single label (`intranet`, `nas`) only resolves on a private network.
    !hostname.includes(".") ||
    // The URL parser turns every IPv4 form (`2130706433`, `0x7f.1`, `127.1`)
    // into dotted decimal and wraps IPv6 in brackets, so these two checks see
    // every IP literal.
    IPV4.test(hostname) ||
    hostname.startsWith("[")
  );
}

export function canonicalHost(input: string, opts: { dev?: boolean } = {}): HostResult {
  const trimmed = input.trim();
  if (trimmed === "") return { ok: false, reason: "empty" };
  if (UNSAFE.test(trimmed)) return { ok: false, reason: "invalid" };

  const scheme = SCHEME.exec(trimmed)?.[1]?.toLowerCase();
  if (scheme === undefined && MALFORMED_SCHEME.test(trimmed))
    return { ok: false, reason: "invalid" };
  if (scheme !== undefined && scheme !== "https" && scheme !== "http")
    return { ok: false, reason: "invalid" };
  // `https:///x` parses as `https://x/`; a typed URL with an empty authority is a mistake.
  if (scheme !== undefined && trimmed.slice(scheme.length + 3).startsWith("/"))
    return { ok: false, reason: "invalid" };

  let url: URL;
  try {
    url = new URL(scheme === undefined ? `https://${trimmed}` : trimmed);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (url.username !== "" || url.password !== "") return { ok: false, reason: "invalid" };
  // The parser already dropped :443 for https and :80 for http.
  if (url.port === "0") return { ok: false, reason: "invalid" };

  // One trailing dot is the fully qualified form of the same name.
  const hostname = url.hostname.endsWith(".") ? url.hostname.slice(0, -1) : url.hostname;
  if (hostname === "" || hostname.endsWith(".") || hostname.startsWith("."))
    return { ok: false, reason: "invalid" };
  // `%` in the typed authority: the parser decoded it, so the key isn't what the person typed.
  const authority = trimmed
    .slice(scheme === undefined ? 0 : scheme.length + 3)
    .split(/[/?#]/, 1)[0];
  if (authority?.includes("%")) return { ok: false, reason: "invalid" };
  // IPv6 literals are bracketed; isLocal refuses them below.
  if (!hostname.startsWith("[") && !HOST_CHARS.test(hostname))
    return { ok: false, reason: "invalid" };

  if (url.protocol === "http:") {
    // Dev builds only: a local server. The caller passes `import.meta.env.DEV`, and the check repeats it
    // so a production build compiles this branch out whatever it is passed.
    if (import.meta.env.DEV && opts.dev === true && hostname === "localhost" && url.port !== "") {
      const host = `localhost:${url.port}`;
      return { ok: true, host, origin: `http://${host}` };
    }
    if (isLocal(hostname)) return { ok: false, reason: "not-https" };
    const port = url.port === "" || url.port === "443" ? "" : `:${url.port}`;
    return { ok: false, reason: "not-https", suggestion: `https://${hostname}${port}` };
  }
  if (url.protocol !== "https:") return { ok: false, reason: "invalid" };
  if (isLocal(hostname)) return { ok: false, reason: "local" };

  const host = url.port === "" ? hostname : `${hostname}:${url.port}`;
  const origin = `https://${host}`;
  // Belt and braces: the key must round-trip to the same origin.
  if (new URL(origin).origin !== origin) return { ok: false, reason: "invalid" };
  return { ok: true, host, origin };
}
