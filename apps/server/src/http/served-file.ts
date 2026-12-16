import type { FastifyReply } from "fastify";

/** `filename="…"` gets the safe ASCII form; `filename*` carries the original (RFC 6266). */
export function contentDisposition(
  type: "inline" | "attachment",
  asciiName: string,
  originalName: string,
): string {
  // RFC 5987 attr-char: encodeURIComponent leaves ' ( ) * ! unescaped, and ' delimits the ext-value.
  const ext = encodeURIComponent(originalName).replace(
    /['()*!]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${type}; filename="${asciiName}"; filename*=UTF-8''${ext}`;
}

/** The ASCII fallback for `filename="…"`: printable ASCII only; the original name travels in `filename*`. */
export const asciiFileName = (name: string): string => name.replace(/[^\x20-\x7e]|["\\]/g, "_");

/**
 * The headers every served user file carries: its type, no sniffing, a sandboxing CSP (or the caller's), no caching,
 * and no Referer (spec §4.6: its URL carries a signed link, which a link in the file must never pass on).
 * Whichever CSP, no page may frame the file (spec §4.3): it is never part of a UI a Brownie app frames.
 */
export function servedFileHeaders(
  reply: FastifyReply,
  o: {
    mime: string;
    type: "inline" | "attachment";
    asciiName: string;
    originalName: string;
    csp?: string;
  },
): FastifyReply {
  return reply
    .header("content-type", o.mime)
    .header("x-content-type-options", "nosniff")
    .header(
      "content-security-policy",
      `${o.csp ?? "default-src 'none'; sandbox"}; frame-ancestors 'none'`,
    )
    .header("cache-control", "private, no-store")
    .header("referrer-policy", "no-referrer")
    .header("content-disposition", contentDisposition(o.type, o.asciiName, o.originalName));
}
