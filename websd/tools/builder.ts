// A small glTF writer for the samples: geometry, images, accessors and the timed accessors of the MPEG extensions.
import { deflateSync } from 'node:zlib';
import type { Gltf, GltfAccessor, GltfMaterial, GltfNode, MpegMediaItem } from '../src/gltf/types.ts';

export interface Geometry { position: number[]; normal: number[]; uv: number[]; index: number[] }

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc = (b: Uint8Array): number => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** RGBA picture as PNG. */
export function png(width: number, height: number, pixel: (x: number, y: number) => number[]): Buffer {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = pixel(x, y);
    for (let c = 0; c < 4; c++) raw[y * (width * 4 + 1) + 1 + x * 4 + c] = Math.round(Math.max(0, Math.min(1, p[c] ?? 1)) * 255);
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** 16-bit PCM WAV file. */
export function wav(rate: number, channels: Float32Array[]): Buffer {
  const n = channels[0]!.length, c = channels.length;
  const b = Buffer.alloc(44 + n * c * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * c * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(c, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * c * 2, 28); b.writeUInt16LE(c * 2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * c * 2, 40);
  for (let i = 0; i < n; i++) for (let k = 0; k < c; k++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, channels[k]![i]!)) * 32767), 44 + (i * c + k) * 2);
  return b;
}

export const shapes = {
  sphere(r = 0.5, seg = 48, rings = 24): Geometry {
    const g: Geometry = { position: [], normal: [], uv: [], index: [] };
    for (let j = 0; j <= rings; j++) for (let i = 0; i <= seg; i++) {
      const th = (j / rings) * Math.PI, ph = (i / seg) * 2 * Math.PI;
      const n = [-Math.cos(ph) * Math.sin(th), Math.cos(th), Math.sin(ph) * Math.sin(th)];
      g.normal.push(...n); g.position.push(...n.map((x) => x * r)); g.uv.push(i / seg, j / rings);
      if (i < seg && j < rings) { const a = j * (seg + 1) + i, b = a + seg + 1; g.index.push(a, b, a + 1, a + 1, b, b + 1); }
    }
    return g;
  },
  box(w = 1, h = w, d = w): Geometry {
    const g: Geometry = { position: [], normal: [], uv: [], index: [] };
    for (const [n, u, v] of [[[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]], [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]]] as number[][][]) {
      const o = g.position.length / 3;
      for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        g.position.push(...[0, 1, 2].map((i) => (n![i]! + u![i]! * s + v![i]! * t) * [w, h, d][i]! * 0.5));
        g.normal.push(...n!); g.uv.push((s + 1) / 2, (1 - t) / 2);
      }
      g.index.push(o, o + 1, o + 2, o, o + 2, o + 3);
    }
    return g;
  },
  /** In the xy plane, facing +z. */
  plane(w = 1, h = 1, nx = 1, ny = 1, z: (x: number, y: number) => number = () => 0): Geometry {
    const g: Geometry = { position: [], normal: [], uv: [], index: [] };
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
      const x = (i / nx - 0.5) * w, y = (0.5 - j / ny) * h, e = 1e-3;
      const dx = (z(x + e, y) - z(x - e, y)) / (2 * e), dy = (z(x, y + e) - z(x, y - e)) / (2 * e), l = Math.hypot(dx, dy, 1);
      g.position.push(x, y, z(x, y)); g.normal.push(-dx / l, -dy / l, 1 / l); g.uv.push(i / nx, j / ny);
      if (i < nx && j < ny) { const a = j * (nx + 1) + i, b = a + nx + 1; g.index.push(a, b, a + 1, a + 1, b, b + 1); }
    }
    return g;
  },
  cylinder(r = 0.5, h = 1, seg = 40, top = r): Geometry {
    const g: Geometry = { position: [], normal: [], uv: [], index: [] };
    const slope = (r - top) / h, l = Math.hypot(1, slope);
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a);
      for (const [y, q] of [[-h / 2, r], [h / 2, top]] as const) { g.position.push(c * q, y, s * q); g.normal.push(c / l, slope / l, s / l); g.uv.push(1 - i / seg, y < 0 ? 1 : 0); }
      if (i < seg) { const o = i * 2; g.index.push(o, o + 1, o + 2, o + 2, o + 1, o + 3); }
    }
    for (const [y, q, up] of [[-h / 2, r, -1], [h / 2, top, 1]] as const) {
      const o = g.position.length / 3;
      g.position.push(0, y, 0); g.normal.push(0, up, 0); g.uv.push(0.5, 0.5);
      for (let i = 0; i <= seg; i++) { const a = (i / seg) * 2 * Math.PI; g.position.push(Math.cos(a) * q, y, Math.sin(a) * q); g.normal.push(0, up, 0); g.uv.push(0.5 + Math.cos(a) / 2, 0.5 + Math.sin(a) / 2); if (i < seg) g.index.push(o, up > 0 ? o + i + 2 : o + i + 1, up > 0 ? o + i + 1 : o + i + 2); }
    }
    return g;
  },
  torus(R = 0.5, r = 0.15, seg = 64, sides = 24): Geometry {
    const g: Geometry = { position: [], normal: [], uv: [], index: [] };
    for (let i = 0; i <= seg; i++) for (let j = 0; j <= sides; j++) {
      const a = (i / seg) * 2 * Math.PI, b = (j / sides) * 2 * Math.PI, c = Math.cos(b), s = Math.sin(b);
      g.position.push((R + r * c) * Math.cos(a), r * s, (R + r * c) * Math.sin(a)); g.normal.push(c * Math.cos(a), s, c * Math.sin(a)); g.uv.push(i / seg, j / sides);
      if (i < seg && j < sides) { const o = i * (sides + 1) + j, p = o + sides + 1; g.index.push(o, o + 1, p, p, o + 1, p + 1); }
    }
    return g;
  },
};

const SIZE: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

export class Builder {
  readonly json: Gltf = { asset: { version: '2.0', generator: 'websd samples' }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [] };
  readonly files = new Map<string, Uint8Array>();
  private readonly parts: Buffer[] = [];
  private length = 0;
  private readonly name: string;

  constructor(name: string) { this.name = name; this.json.buffers!.push({ uri: `${name}.bin`, byteLength: 0 }); }

  use(...ext: string[]): void { this.json.extensionsUsed = [...new Set([...(this.json.extensionsUsed ?? []), ...ext])]; }

  private push<T>(list: 'nodes' | 'meshes' | 'materials' | 'accessors' | 'bufferViews' | 'buffers' | 'images' | 'textures' | 'samplers' | 'cameras' | 'animations' | 'skins', x: T): number {
    const l = (this.json[list] ??= [] as never) as unknown as T[];
    l.push(x);
    return l.length - 1;
  }

  view(data: Uint8Array): number {
    const pad = (4 - (this.length % 4)) % 4;
    this.parts.push(Buffer.alloc(pad), Buffer.from(data.buffer, data.byteOffset, data.byteLength));
    const byteOffset = this.length + pad;
    this.length = byteOffset + data.byteLength;
    return this.push('bufferViews', { buffer: 0, byteOffset, byteLength: data.byteLength });
  }

  accessor(values: ArrayLike<number>, type: GltfAccessor['type'], componentType = 5126, extra: Partial<GltfAccessor> = {}): number {
    const T = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[componentType]!;
    const data = T.from(values);
    const n = SIZE[type]!;
    const a: GltfAccessor = { bufferView: this.view(new Uint8Array(data.buffer)), componentType, type, count: data.length / n, ...extra };
    if (type === 'VEC3' || type === 'SCALAR') { a.min = Array.from({ length: n }, (_, c) => { let m = Infinity; for (let i = c; i < data.length; i += n) m = Math.min(m, data[i]!); return m; }); a.max = Array.from({ length: n }, (_, c) => { let m = -Infinity; for (let i = c; i < data.length; i += n) m = Math.max(m, data[i]!); return m; }); }
    return this.push('accessors', a);
  }

  mesh(g: Geometry, material?: number, name?: string): number {
    const indices = this.accessor(g.index, 'SCALAR', g.position.length / 3 > 65535 ? 5125 : 5123);
    return this.push('meshes', { ...(name ? { name } : {}), primitives: [{ attributes: { POSITION: this.accessor(g.position, 'VEC3'), NORMAL: this.accessor(g.normal, 'VEC3'), TEXCOORD_0: this.accessor(g.uv, 'VEC2') }, indices, ...(material === undefined ? {} : { material }) }] });
  }

  material(name: string, color: number[], metallic = 0, roughness = 0.6, extra: Partial<GltfMaterial> = {}): number {
    if (extra.extensions) this.use(...Object.keys(extra.extensions));
    const { pbrMetallicRoughness, ...rest } = extra;
    return this.push('materials', { name, pbrMetallicRoughness: { baseColorFactor: color.length === 3 ? [...color, 1] : color, metallicFactor: metallic, roughnessFactor: roughness, ...pbrMetallicRoughness }, ...rest });
  }

  image(file: string, data: Uint8Array): number { this.files.set(file, data); return this.push('textures', { source: this.push('images', { uri: file }), sampler: this.sampler() }); }
  private repeat: number | null = null;
  sampler(): number { return (this.repeat ??= this.push('samplers', { magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 })); }

  node(n: GltfNode, parent?: number): number {
    if (n.extensions) this.use(...Object.keys(n.extensions));
    const i = this.push('nodes', n);
    if (parent === undefined) this.json.scenes![0]!.nodes!.push(i);
    else (this.json.nodes![parent]!.children ??= []).push(i);
    return i;
  }

  camera(eye: number[], target: number[], yfov = 0.7, extra: Partial<GltfNode> = {}): number {
    const d = [0, 1, 2].map((i) => target[i]! - eye[i]!), yaw = Math.atan2(-d[0]!, -d[2]!), pitch = Math.atan2(d[1]!, Math.hypot(d[0]!, d[2]!));
    const [sy, cy, sp, cp] = [Math.sin(yaw / 2), Math.cos(yaw / 2), Math.sin(pitch / 2), Math.cos(pitch / 2)];
    return this.node({ name: 'Camera', camera: this.push('cameras', { type: 'perspective', perspective: { yfov, znear: 0.05, zfar: 200 } }), translation: eye, rotation: [cy * sp, sy * cp, -sy * sp, cy * cp], ...extra });
  }

  sceneExtension(name: string, value: unknown): void { this.use(name); (this.json.scenes![0]!.extensions ??= {})[name] = value; }
  extension(name: string, value: unknown): void { this.use(name); (this.json.extensions ??= {})[name] = value; }

  light(type: 'directional' | 'point' | 'spot', color: number[], intensity: number, node: GltfNode, extra: Record<string, unknown> = {}, parent?: number): { node: number; light: number } {
    this.use('KHR_lights_punctual');
    const lights = (((this.json.extensions ??= {}).KHR_lights_punctual ??= { lights: [] }) as { lights: unknown[] }).lights;
    lights.push({ type, color, intensity, ...extra });
    return { light: lights.length - 1, node: this.node({ ...node, extensions: { ...node.extensions, KHR_lights_punctual: { light: lights.length - 1 } } }, parent) };
  }

  animation(name: string, channels: { node: number; path: 'translation' | 'rotation' | 'scale' | 'weights'; times: number[]; values: number[][]; interpolation?: 'LINEAR' | 'STEP' }[]): number {
    const type = { translation: 'VEC3', rotation: 'VEC4', scale: 'VEC3', weights: 'SCALAR' } as const;
    return this.push('animations', {
      name, channels: channels.map((c, sampler) => ({ sampler, target: { node: c.node, path: c.path } })),
      samplers: channels.map((c) => ({ input: this.accessor(c.times, 'SCALAR'), output: this.accessor(c.values.flat(), type[c.path]), interpolation: c.interpolation ?? 'LINEAR' as const })),
    });
  }

  media(m: MpegMediaItem): number {
    this.use('MPEG_media');
    const list = (((this.json.extensions ??= {}).MPEG_media ??= { media: [] }) as { media: MpegMediaItem[] }).media;
    list.push({ autoplay: true, loop: true, ...m });
    return list.length - 1;
  }

  /** A circular buffer with one accessor per layout entry, laid out one after the other in each frame. */
  timed(media: number, layout: { type: GltfAccessor['type']; componentType?: number; count: number; normalized?: boolean; mutable?: boolean }[], o: { count?: number; tracks?: number[] } = {}): number[] {
    this.use('MPEG_buffer_circular', 'MPEG_accessor_timed');
    const bytes: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
    let offset = 0;
    const buffer = this.push('buffers', { byteLength: 0, extensions: { MPEG_buffer_circular: { count: o.count ?? 5, media, ...(o.tracks ? { tracks: o.tracks } : {}) } } });
    const out = layout.map((l) => {
      const componentType = l.componentType ?? 5126;
      const size = bytes[componentType]! * SIZE[l.type]! * l.count;
      let header: number | undefined;
      if (l.mutable) { header = this.push('bufferViews', { buffer, byteOffset: offset, byteLength: 64 }); offset += 64; }
      const bufferView = this.push('bufferViews', { buffer, byteOffset: offset, byteLength: size });
      offset += size + ((4 - (size % 4)) % 4);
      return this.push('accessors', { bufferView, componentType, type: l.type, count: l.count, ...(l.normalized ? { normalized: true } : {}), extensions: { MPEG_accessor_timed: { immutable: !l.mutable, ...(header === undefined ? {} : { bufferView: header }) } } });
    });
    this.json.buffers![buffer]!.byteLength = offset;
    return out;
  }

  videoTexture(media: number, width: number, height: number, tracks?: number[]): number {
    this.use('MPEG_texture_video');
    const [accessor] = this.timed(media, [{ type: 'VEC4', componentType: 5121, normalized: true, count: width * height }], { count: 4, ...(tracks ? { tracks } : {}) });
    return this.push('textures', { extensions: { MPEG_texture_video: { accessor, width, height, format: 'RGBA' } } });
  }

  finish(): Map<string, Uint8Array> {
    const { buffers } = this.json;
    // The first buffer keeps its place when others follow, because buffer views refer to them by index.
    const bin = this.length || buffers!.length === 1 ? Buffer.concat(this.parts) : Buffer.alloc(4);
    this.json.buffers![0]!.byteLength = bin.length;
    for (const k of ['materials', 'meshes', 'accessors', 'bufferViews'] as const) if (!this.json[k]!.length) delete this.json[k];
    if (bin.length) this.files.set(`${this.name}.bin`, bin); else delete this.json.buffers;
    this.files.set(`${this.name}.gltf`, Buffer.from(JSON.stringify(this.json, null, 1)));
    return this.files;
  }
}
