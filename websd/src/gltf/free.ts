/**
 * Gives the memory of an array back at once. Browsers do it only when they get to it, and small devices stop a page before that.
 * Nobody can use the array afterwards. An array that shares its memory with others is left alone.
 */
export function free(a: ArrayBufferView): void {
  const b = a.buffer as ArrayBuffer & { transfer?(size: number): ArrayBuffer };
  if (a.byteLength === b.byteLength) try { b.transfer?.(0); } catch { /* somebody else has it already */ }
}
