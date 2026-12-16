const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * A PNG's size from its header, or null when the bytes are not a PNG (spec §4.4: no image library, the IHDR is read
 * directly). The 8-byte signature, then the first chunk, which must be IHDR (type at bytes 12–15), then its width and
 * height as big-endian u32 at bytes 16 and 20.
 */
export function pngSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24) return null;
  if (!buf.subarray(0, 8).equals(SIGNATURE)) return null;
  if (buf.toString("latin1", 12, 16) !== "IHDR") return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}
