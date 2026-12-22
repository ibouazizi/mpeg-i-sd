// MPEG_accessor_timed (5.2.2) and its timed accessor information header (Table 8).
import { COMPONENT_BYTES, COMPONENTS, elementBytes, staticLayout, unpack } from '../gltf/accessor.ts';
import type { AccessorLayout, TypedArray } from '../gltf/accessor.ts';
import type { AccessorType, Gltf } from '../gltf/types.ts';

const TYPES: AccessorType[] = ['SCALAR', 'VEC2', 'VEC3', 'VEC4', 'MAT2', 'MAT3', 'MAT4'];

export interface TimedHeader {
  timestampDelta: number;
  /** Present only when the accessor is not immutable. */
  format?: { componentType: number; type: AccessorType; normalized: boolean };
  byteOffset: number;
  count: number;
  max: number[];
  min: number[];
  bufferViewByteOffset: number;
  bufferViewByteLength: number;
  bufferViewByteStride: number;
}

const get = (d: DataView, p: number, ct: number): number =>
  ct === 5126 ? d.getFloat32(p) : ct === 5125 ? d.getUint32(p) : ct === 5123 ? d.getUint16(p) : ct === 5122 ? d.getInt16(p) : ct === 5121 ? d.getUint8(p) : d.getInt8(p);
const put = (d: DataView, p: number, ct: number, v: number): void => {
  if (ct === 5126) d.setFloat32(p, v);
  else if (ct === 5125) d.setUint32(p, v);
  else if (ct === 5123) d.setUint16(p, v);
  else if (ct === 5122) d.setInt16(p, v);
  else if (ct === 5121) d.setUint8(p, v);
  else d.setInt8(p, v);
};

/** Header fields are big-endian: 5.1.2 reads binary data fields most significant bit first. */
export function parseTimedHeader(b: Uint8Array, immutable: boolean, fallback: { componentType: number; type: AccessorType }): TimedHeader {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let p = 4;
  let format: TimedHeader['format'];
  if (!immutable) {
    const type = TYPES[d.getUint8(8)];
    if (!type) throw new Error(`timed accessor header: reserved type value ${d.getUint8(8)}`);
    format = { componentType: d.getUint32(4), type, normalized: d.getUint8(9) >> 7 === 1 };
    p = 10;
  }
  const { componentType, type } = format ?? fallback;
  const byteOffset = d.getUint32(p);
  const count = d.getUint32(p + 4);
  p += 8;
  const size = COMPONENT_BYTES[componentType];
  if (!size) throw new Error(`timed accessor header: unknown componentType ${componentType}`);
  const list = (): number[] => Array.from({ length: COMPONENTS[type] }, () => { p += size; return get(d, p - size, componentType); });
  const max = list();
  const min = list();
  return {
    timestampDelta: d.getFloat32(0), ...(format ? { format } : {}), byteOffset, count, max, min,
    bufferViewByteOffset: d.getUint32(p), bufferViewByteLength: d.getUint32(p + 4), bufferViewByteStride: d.getUint32(p + 8),
  };
}

export function timedHeaderLength(immutable: boolean, componentType: number, type: AccessorType): number {
  return 4 + (immutable ? 0 : 6) + 8 + 2 * COMPONENTS[type] * COMPONENT_BYTES[componentType]! + 12;
}

export function encodeTimedHeader(h: TimedHeader, fallback: { componentType: number; type: AccessorType }): Uint8Array {
  const { componentType, type } = h.format ?? fallback;
  const o = new Uint8Array(timedHeaderLength(!h.format, componentType, type));
  const d = new DataView(o.buffer);
  d.setFloat32(0, h.timestampDelta);
  let p = 4;
  if (h.format) { d.setUint32(4, componentType); d.setUint8(8, TYPES.indexOf(type)); d.setUint8(9, h.format.normalized ? 0x80 : 0); p = 10; }
  d.setUint32(p, h.byteOffset);
  d.setUint32(p + 4, h.count);
  p += 8;
  const size = COMPONENT_BYTES[componentType]!;
  for (const list of [h.max, h.min]) for (let i = 0; i < COMPONENTS[type]; i++, p += size) put(d, p, componentType, list[i] ?? 0);
  d.setUint32(p, h.bufferViewByteOffset);
  d.setUint32(p + 4, h.bufferViewByteLength);
  d.setUint32(p + 8, h.bufferViewByteStride);
  return o;
}

export const isTimed = (json: Gltf, accessor: number | undefined): boolean =>
  accessor !== undefined && !!json.accessors?.[accessor]?.extensions?.MPEG_accessor_timed;

/** The circular buffer behind a timed accessor. Timed accessors shall only point to circular buffers (5.2.2.1). */
export function timedBufferIndex(json: Gltf, accessor: number): number {
  const bv = json.accessors?.[accessor]?.bufferView;
  const buffer = bv === undefined ? undefined : json.bufferViews?.[bv]?.buffer;
  if (buffer === undefined) throw new Error(`timed accessor ${accessor} has no bufferView`);
  if (!json.buffers?.[buffer]?.extensions?.MPEG_buffer_circular) throw new Error(`timed accessor ${accessor} points to buffer ${buffer}, which is not a circular buffer`);
  const header = json.accessors![accessor]!.extensions!.MPEG_accessor_timed!.bufferView;
  if (header !== undefined && json.bufferViews?.[header]?.buffer !== buffer) throw new Error(`timed accessor ${accessor}: data and header bufferViews shall point to the same buffer`);
  return buffer;
}

/** Layout of the accessor inside one buffer frame. Values from the header take precedence over the document (5.2.2.3). */
export function timedLayout(json: Gltf, accessor: number, frame: Uint8Array): AccessorLayout & { timestampDelta: number; header?: TimedHeader } {
  const base = staticLayout(json, accessor);
  const ext = json.accessors![accessor]!.extensions!.MPEG_accessor_timed!;
  if (ext.bufferView === undefined) return { ...base, timestampDelta: 0 };
  const bv = json.bufferViews![ext.bufferView]!;
  const o = bv.byteOffset ?? 0;
  const h = parseTimedHeader(frame.subarray(o, o + bv.byteLength), ext.immutable ?? true, base);
  const f = h.format ?? base;
  return {
    componentType: f.componentType, type: f.type, normalized: f.normalized, count: h.count, offset: h.bufferViewByteOffset + h.byteOffset,
    stride: h.bufferViewByteStride || elementBytes(f.type, f.componentType), timestampDelta: h.timestampDelta, header: h,
  };
}

export function readTimed(json: Gltf, accessor: number, frame: Uint8Array): { data: TypedArray; layout: AccessorLayout } {
  const layout = timedLayout(json, accessor, frame);
  return { data: unpack(frame, layout), layout };
}
