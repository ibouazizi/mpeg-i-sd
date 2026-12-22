import { parseIsobmff } from './isobmff.ts';
import type { IsoFile } from './isobmff.ts';

/** One parsed file is shared by everything that reads it. */
const parsed = new WeakMap<Uint8Array, IsoFile>();

export function parseShared(bytes: Uint8Array): IsoFile {
  let f = parsed.get(bytes);
  if (!f) parsed.set(bytes, (f = parseIsobmff(bytes)));
  return f;
}
