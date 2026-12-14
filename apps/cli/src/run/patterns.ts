// Byte patterns `bwn run` scrubs from a child's output (spec §5.4): each injected value
// raw, base64 (both alphabets, unpadded, plus the alignment cores that survive embedding
// in a larger payload) and URL-encoded, each replaced with "••••NAME".

export type Secret = { name: string; value: string };
export type Pattern = { bytes: Buffer; label: Buffer };

/** Values (and base64 cores) shorter than this many bytes are not scrubbed. */
const MIN_BYTES = 6;

const urlSafe = (b64: string): string => b64.replace(/\+/g, "-").replace(/\//g, "_");

/**
 * The base64 characters that encode only the value's bits, for the value starting at byte
 * offset k (mod 3) of a larger payload. Character i covers bits [6i, 6i+6) and the value
 * covers [8k, 8(k+n)), so the core is i in [ceil(8k/6), floor(8(k+n)/6)). Whatever comes
 * before or after the value, its encoding contains this core.
 */
function base64Core(v: Buffer, k: number): string {
  const enc = Buffer.concat([Buffer.alloc(k), v]).toString("base64");
  return enc.slice(Math.ceil((8 * k) / 6), Math.floor((8 * (k + v.length)) / 6));
}

function variants(value: string): string[] {
  const raw = Buffer.from(value, "utf8");
  const out = [value];

  const b64 = raw.toString("base64").replace(/=+$/, "");
  out.push(b64, urlSafe(b64));
  for (let k = 0; k < 3; k++) {
    const core = base64Core(raw, k);
    if (Buffer.byteLength(core) >= MIN_BYTES) out.push(core, urlSafe(core));
  }

  const lowerHex = (s: string) => s.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
  const uri = encodeURIComponent(value);
  const form = uri.replace(/%20/g, "+");
  // application/x-www-form-urlencoded also escapes !'()~, which encodeURIComponent keeps.
  const searchParams = new URLSearchParams([["", value]]).toString().slice(1);
  for (const s of [uri, form, searchParams]) out.push(s, lowerHex(s));

  return out;
}

export function buildPatterns(secrets: Secret[]): { patterns: Pattern[]; unmasked: string[] } {
  const unmasked: string[] = [];
  const byBytes = new Map<string, Pattern>();
  for (const { name, value } of secrets) {
    if (Buffer.byteLength(value, "utf8") < MIN_BYTES) {
      unmasked.push(name);
      continue;
    }
    const label = Buffer.from(`••••${name}`, "utf8");
    for (const v of variants(value)) {
      const bytes = Buffer.from(v, "utf8");
      const key = bytes.toString("hex");
      // First name in input order wins; identical variants (URL encoding that changes
      // nothing) collapse into the raw pattern.
      if (!byBytes.has(key)) byBytes.set(key, { bytes, label });
    }
  }
  // Array.prototype.sort is stable, so equal lengths keep input order.
  const patterns = [...byBytes.values()].sort((a, b) => b.bytes.length - a.bytes.length);
  return { patterns, unmasked };
}
