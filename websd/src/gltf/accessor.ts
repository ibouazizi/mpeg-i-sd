import type { AccessorType, Gltf } from './types.ts';

export type TypedArray = Int8Array | Uint8Array | Int16Array | Uint16Array | Uint32Array | Float32Array;

export const COMPONENTS: Record<AccessorType, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
export const COMPONENT_BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

const ARRAYS = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array } as const;

/** Fully resolved description of where accessor elements lie inside a byte range. */
export interface AccessorLayout {
  componentType: number;
  type: AccessorType;
  normalized: boolean;
  count: number;
  /** From the start of the buffer (or buffer frame) to the first element. */
  offset: number;
  stride: number;
}

/** Bytes of one element, including the 4-byte column alignment that glTF requires for small matrices. */
export function elementBytes(type: AccessorType, componentType: number): number {
  const b = COMPONENT_BYTES[componentType];
  if (!b) throw new Error(`accessor: unknown componentType ${componentType}`);
  if (type === 'MAT2' && b === 1) return 8;
  if (type === 'MAT3' && b < 4) return b === 1 ? 12 : 24;
  return COMPONENTS[type] * b;
}

export function staticLayout(json: Gltf, index: number): AccessorLayout {
  const a = json.accessors?.[index];
  if (!a) throw new Error(`accessor ${index} does not exist`);
  const bv = a.bufferView === undefined ? undefined : json.bufferViews?.[a.bufferView];
  if (a.bufferView !== undefined && !bv) throw new Error(`accessor ${index}: bufferView ${a.bufferView} does not exist`);
  return {
    componentType: a.componentType, type: a.type, normalized: a.normalized ?? false, count: a.count,
    offset: (bv?.byteOffset ?? 0) + (a.byteOffset ?? 0), stride: bv?.byteStride ?? elementBytes(a.type, a.componentType),
  };
}

/** The elements as a tightly packed array of the accessor's component type. With `share`, it is a view of the bytes where they are packed already. */
export function unpack(bytes: Uint8Array, l: AccessorLayout, share = false): TypedArray {
  const n = COMPONENTS[l.type];
  const cb = COMPONENT_BYTES[l.componentType]!;
  const eb = elementBytes(l.type, l.componentType);
  const Type = ARRAYS[l.componentType as keyof typeof ARRAYS];
  if (l.count && l.offset + l.stride * (l.count - 1) + eb > bytes.byteLength) throw new Error('accessor: elements run past the end of the buffer');
  const col = eb !== n * cb ? (l.type === 'MAT2' ? 2 : 3) : n;
  if (share && col === n && l.stride === eb && (bytes.byteOffset + l.offset) % cb === 0) return new Type(bytes.buffer as ArrayBuffer, bytes.byteOffset + l.offset, n * l.count);
  const out = new Type(n * l.count);
  const dst = new Uint8Array(out.buffer);
  const colStride = eb !== n * cb ? eb / (n / col) : eb;
  if (col === n && l.stride === eb) {
    dst.set(bytes.subarray(l.offset, l.offset + eb * l.count));
    return out;
  }
  for (let i = 0; i < l.count; i++) {
    const p = l.offset + i * l.stride;
    for (let c = 0; c < n / col; c++) dst.set(bytes.subarray(p + c * colStride, p + c * colStride + col * cb), (i * n + c * col) * cb);
  }
  return out;
}

const NORM: Record<number, number> = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };

/** Elements as floats, with integer normalisation applied. */
export function toFloat(a: TypedArray, componentType: number, normalized: boolean): Float32Array {
  if (a instanceof Float32Array) return a;
  const o = Float32Array.from(a);
  const d = normalized ? NORM[componentType] : undefined;
  if (d) for (let i = 0; i < o.length; i++) o[i] = Math.max(o[i]! / d, -1);
  return o;
}
