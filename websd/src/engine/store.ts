// Accessor access for the whole engine: static buffers and the current frame of each circular buffer behind one interface.
import { COMPONENTS, COMPONENT_BYTES, staticLayout, toFloat, unpack } from '../gltf/accessor.ts';
import type { AccessorLayout, TypedArray } from '../gltf/accessor.ts';
import { GLB_BUFFER } from '../gltf/document.ts';
import type { Resources } from '../gltf/document.ts';
import type { AccessorType, Gltf, GltfAccessor, GltfBuffer } from '../gltf/types.ts';
import type { CircularBuffer, Frame } from '../mpeg/buffer.ts';
import { isTimed, readTimed, timedBufferIndex } from '../mpeg/timed-accessor.ts';

/** Elements of one accessor. The object stays the same for the life of the accessor; `version` grows when the data changes. */
export interface AccessorView {
  data: TypedArray;
  componentType: number;
  type: AccessorType;
  normalized: boolean;
  count: number;
  version: number;
  timed: boolean;
}

export interface CircularState { buffer: CircularBuffer; current: Frame | null; version: number }

const ZERO = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array } as const;

export class AccessorStore {
  json: Gltf;
  readonly circular = new Map<GltfBuffer, CircularState>();
  private readonly resources: Resources;
  private readonly buffers = new Map<GltfBuffer, { uri: string; bytes: Uint8Array | null }>();
  private readonly views = new Map<GltfAccessor, { view: AccessorView; signature: string; frameVersion: number }>();
  private readonly floats_ = new WeakMap<AccessorView, { version: number; data: Float32Array }>();

  constructor(json: Gltf, resources: Resources) { this.json = json; this.resources = resources; }

  /** Fetches the static buffers that are not in memory yet. `only` limits the call to the buffers of these accessors. */
  async load(only?: Iterable<number>): Promise<void> {
    const want = only && new Set([...only].flatMap((a) => {
      const x = this.json.accessors?.[a];
      const list = [x?.bufferView, x?.sparse?.indices.bufferView, x?.sparse?.values.bufferView];
      return list.flatMap((v) => (v === undefined ? [] : [this.json.bufferViews![v]!.buffer]));
    }));
    await Promise.all((this.json.buffers ?? []).map(async (b, i) => {
      if (want && !want.has(i)) return;
      if (b.extensions?.MPEG_buffer_circular) return;
      const uri = b.uri ?? (i === 0 ? GLB_BUFFER : undefined);
      if (uri === undefined || (this.buffers.get(b)?.uri === uri && this.buffers.get(b)?.bytes)) return;
      const bytes = await this.resources.bytes(uri);
      if (bytes.length < b.byteLength) throw new Error(`buffer ${i} has ${bytes.length} bytes, fewer than its byteLength of ${b.byteLength}`);
      this.buffers.set(b, { uri, bytes });
    }));
  }

  /** Forgets cached views whose accessor or bufferView changed in a scene update. */
  revalidate(json: Gltf): void {
    this.json = json;
    const live = new Set(json.accessors);
    for (const [a, c] of this.views) if (!live.has(a) || c.signature !== this.signature(a)) this.views.delete(a);
    const buffers = new Set(json.buffers);
    for (const b of this.buffers.keys()) if (!buffers.has(b)) this.buffers.delete(b);
  }

  private signature(a: GltfAccessor): string {
    const bv = a.bufferView === undefined ? undefined : this.json.bufferViews?.[a.bufferView];
    return JSON.stringify([a, bv, bv && this.json.buffers?.[bv.buffer]?.uri]);
  }

  bufferViewBytes(index: number): Uint8Array {
    const v = this.json.bufferViews?.[index];
    const b = v && this.buffers.get(this.json.buffers![v.buffer]!)?.bytes;
    if (!v || !b) throw new Error(`bufferView ${index} is not available`);
    return b.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
  }

  state(accessor: number): CircularState | undefined {
    return this.circular.get(this.json.buffers![timedBufferIndex(this.json, accessor)]!);
  }

  isTimed(accessor: number | undefined): boolean { return isTimed(this.json, accessor); }

  /** Null when the data is not there yet: a static buffer that is still loading, or a circular buffer without a due frame. */
  get(index: number | undefined): AccessorView | null {
    if (index === undefined) return null;
    const a = this.json.accessors?.[index];
    if (!a) throw new Error(`accessor ${index} does not exist`);
    let c = this.views.get(a);
    if (isTimed(this.json, index)) {
      const s = this.state(index);
      if (!s?.current) return null;
      if (c && c.frameVersion === s.version) return c.view;
      const { data, layout } = readTimed(this.json, index, s.current.data);
      if (!c) this.views.set(a, (c = { view: { data, ...pick(layout), version: 0, timed: true }, signature: this.signature(a), frameVersion: -1 }));
      Object.assign(c.view, pick(layout), { data, version: c.view.version + 1 });
      c.frameVersion = s.version;
      return c.view;
    }
    if (c) return c.view;
    const layout = staticLayout(this.json, index);
    let data: TypedArray;
    if (a.bufferView === undefined) data = new ZERO[a.componentType as keyof typeof ZERO](COMPONENTS[a.type] * a.count);
    else {
      const b = this.buffers.get(this.json.buffers![this.json.bufferViews![a.bufferView]!.buffer]!)?.bytes;
      if (!b) return null;
      // Meshes are large, so they are not copied. Sparse elements are written into the array.
      data = unpack(b, layout, !a.sparse);
    }
    if (a.sparse) {
      const { count, indices, values } = a.sparse;
      const bi = this.sparse(indices.bufferView, indices.byteOffset, indices.componentType, 'SCALAR', count);
      const bv = this.sparse(values.bufferView, values.byteOffset, a.componentType, a.type, count);
      if (!bi || !bv) return null;
      const n = COMPONENTS[a.type];
      for (let i = 0; i < count; i++) data.set(bv.subarray(i * n, i * n + n), bi[i]! * n);
    }
    const view = { data, ...pick(layout), version: 1, timed: false };
    this.views.set(a, { view, signature: this.signature(a), frameVersion: 0 });
    return view;
  }

  private sparse(view: number, offset = 0, componentType: number, type: AccessorType, count: number): TypedArray | null {
    const v = this.json.bufferViews![view]!;
    const b = this.buffers.get(this.json.buffers![v.buffer]!)?.bytes;
    return b ? unpack(b, { componentType, type, count, normalized: false, offset: (v.byteOffset ?? 0) + offset, stride: COMPONENTS[type] * COMPONENT_BYTES[componentType]! }) : null;
  }

  /** The elements as floats. Do not modify the result. */
  floats(index: number | undefined): Float32Array | null {
    const v = this.get(index);
    return v && this.viewFloats(v);
  }

  viewFloats(v: AccessorView): Float32Array {
    let f = this.floats_.get(v);
    if (!f || f.version !== v.version) this.floats_.set(v, (f = { version: v.version, data: toFloat(v.data, v.componentType, v.normalized) }));
    return f.data;
  }
}

const pick = (l: AccessorLayout): Pick<AccessorView, 'componentType' | 'type' | 'normalized' | 'count'> => ({ componentType: l.componentType, type: l.type, normalized: l.normalized, count: l.count });
