/**
 * A fixture font for the character checks (assets-check.test.mjs, explore-assets.test.mjs): a file holding only a cmap table.
 */
import { brotliCompressSync } from "node:zlib";

/** A font file holding only a cmap (format 4) that maps `text`'s characters, as TrueType or as WOFF2 (one Brotli stream). */
export function fixtureFont(text, { woff2 = false } = {}) {
  const cps = [...new Set([...text].map((one) => one.codePointAt(0)))].sort((a, b) => a - b);
  const segs = [...cps.map((cp) => [cp, cp]), [0xffff, 0xffff]];
  const sub = Buffer.alloc(16 + segs.length * 8);
  sub.writeUInt16BE(4, 0);
  sub.writeUInt16BE(sub.length, 2);
  sub.writeUInt16BE(segs.length * 2, 6);
  segs.forEach(([cp], n) => {
    sub.writeUInt16BE(cp, 14 + n * 2);
    sub.writeUInt16BE(cp, 16 + segs.length * 2 + n * 2);
    sub.writeInt16BE(cp === 0xffff ? 1 : ((n + 1 - cp) << 16) >> 16, 16 + segs.length * 4 + n * 2);
  });
  const cmap = Buffer.concat([Buffer.from([0, 0, 0, 1, 0, 3, 0, 1, 0, 0, 0, 12]), sub]);
  if (!woff2) {
    const head = Buffer.alloc(28);
    head.writeUInt32BE(0x00010000, 0);
    head.writeUInt16BE(1, 4);
    head.write("cmap", 12, "latin1");
    head.writeUInt32BE(28, 20);
    head.writeUInt32BE(cmap.length, 24);
    return Buffer.concat([head, cmap]);
  }
  const packed = brotliCompressSync(cmap);
  const header = Buffer.alloc(48);
  header.write("wOF2", 0, "latin1");
  header.writeUInt32BE(0x00010000, 4);
  header.writeUInt16BE(1, 12);
  header.writeUInt32BE(packed.length, 20);
  const length = [];
  for (let rest = cmap.length; ; rest = Math.floor(rest / 128)) {
    length.unshift(rest % 128);
    if (rest < 128) break;
  }
  const entry = Buffer.from([0x00, ...length.map((byte, n) => (n < length.length - 1 ? byte | 0x80 : byte))]);
  return Buffer.concat([header, entry, packed]);
}
