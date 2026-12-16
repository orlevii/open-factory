/**
 * A PNG's header for tests: the 8-byte signature and an IHDR chunk with the given size, padded with zeros to
 * `length` bytes. Enough for `pngSize`; no image library reads it. `fill` varies the padding so two images differ.
 */
export function testPng(width: number, height: number, length = 64, fill = 0): Buffer {
  const head = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0);
  head.writeUInt32BE(13, 8);
  head.write("IHDR", 12, "ascii");
  head.writeUInt32BE(width, 16);
  head.writeUInt32BE(height, 20);
  head.writeUInt8(8, 24); // bit depth
  head.writeUInt8(6, 25); // RGBA
  return Buffer.concat([head, Buffer.alloc(Math.max(0, length - head.length), fill)]);
}

/** A JPEG's first bytes (SOI, APP0 "JFIF"). */
export const testJpeg = (): Buffer =>
  Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
    Buffer.from("JFIF\0", "ascii"),
    Buffer.alloc(64),
  ]);
