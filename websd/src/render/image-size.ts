/** Width and height of a PNG, JPEG or WebP file, read from its first bytes, or null. A decoded picture takes four bytes per pixel. */
export function imageSize(b: Uint8Array): [number, number] | null {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength), tag = (at: number): string => String.fromCharCode(...b.subarray(at, at + 4));
  if (b.length < 30) return null;
  if (d.getUint32(0) === 0x89504e47) return [d.getUint32(16), d.getUint32(20)];
  if (tag(0) === 'RIFF' && tag(8) === 'WEBP') {
    const kind = tag(12), u24 = (at: number): number => d.getUint16(at, true) | (b[at + 2]! << 16);
    if (kind === 'VP8X') return [u24(24) + 1, u24(27) + 1];
    if (kind === 'VP8L') { const v = d.getUint32(21, true); return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1]; }
    return kind === 'VP8 ' ? [d.getUint16(26, true) & 0x3fff, d.getUint16(28, true) & 0x3fff] : null;
  }
  if (d.getUint16(0) !== 0xffd8) return null;
  for (let p = 2; p + 9 <= b.length && b[p] === 0xff; ) {
    const m = b[p + 1]!;
    if (m === 0xff) { p++; continue; }
    // Start of a frame. The three other numbers in this range have other meanings.
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [d.getUint16(p + 7), d.getUint16(p + 5)];
    p += 2 + d.getUint16(p + 2);
  }
  return null;
}
