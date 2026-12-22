// GPU copies of accessors, vertex array objects, morph target and joint textures.
import type { AccessorStore, AccessorView } from '../engine/store.ts';
import { COMPONENTS } from '../gltf/accessor.ts';
import { free } from '../gltf/free.ts';
import type { GltfPrimitive } from '../gltf/types.ts';
import { DataTexture } from './gl.ts';

const LOCATIONS: Record<string, number> = { POSITION: 0, NORMAL: 1, TANGENT: 2, TEXCOORD_0: 3, TEXCOORD_1: 4, COLOR_0: 5, JOINTS_0: 6, WEIGHTS_0: 7, JOINTS_1: 8, WEIGHTS_1: 9 };

export interface Geometry {
  vao: WebGLVertexArrayObject;
  has: Record<string, boolean>;
  count: number;
  index: { type: number } | null;
  morph: WebGLTexture | null;
  morphCount: number;
}

interface GpuBuffer { buffer: WebGLBuffer; version: number }

export class GeometryCache {
  private readonly gl: WebGL2RenderingContext;
  private readonly buffers = new Map<AccessorView, GpuBuffer>();
  private readonly vaos = new Map<GltfPrimitive, { key: string; vao: WebGLVertexArrayObject; views: AccessorView[] }>();
  private readonly morphs = new Map<GltfPrimitive, { tex: WebGLTexture; key: string }>();
  private readonly joints = new Map<object, DataTexture>();

  constructor(gl: WebGL2RenderingContext) { this.gl = gl; }

  private buffer(v: AccessorView, target: number): WebGLBuffer {
    const { gl } = this;
    let b = this.buffers.get(v);
    if (!b) this.buffers.set(v, (b = { buffer: gl.createBuffer(), version: -1 }));
    if (b.version !== v.version) {
      gl.bindBuffer(target, b.buffer);
      gl.bufferData(target, v.data, v.timed ? gl.STREAM_DRAW : gl.STATIC_DRAW);
      b.version = v.version;
    }
    return b.buffer;
  }

  /** Null while an attribute has no data yet; the primitive is then not rendered (4.3). */
  get(prim: GltfPrimitive, store: AccessorStore, replace?: Record<string, AccessorView>): Geometry | null {
    const { gl } = this;
    const list: [number, AccessorView][] = [];
    const has: Record<string, boolean> = {};
    for (const [name, a] of Object.entries(prim.attributes)) {
      const loc = LOCATIONS[name];
      const v = replace?.[name] ?? store.get(a);
      if (!v) return null;
      if (loc === undefined) continue;
      list.push([loc, v]);
      has[name] = true;
    }
    for (const [name, v] of Object.entries(replace ?? {})) if (!has[name]) { list.push([LOCATIONS[name]!, v]); has[name] = true; }
    const position = list.find(([l]) => l === 0)?.[1];
    if (!position) return null;
    const idx = prim.indices === undefined ? null : store.get(prim.indices);
    if (prim.indices !== undefined && !idx) return null;
    gl.bindVertexArray(null);
    for (const [, v] of list) this.buffer(v, gl.ARRAY_BUFFER);
    if (idx) this.buffer(idx, gl.ELEMENT_ARRAY_BUFFER);
    const key = list.map(([l, v]) => `${l}:${v.componentType}:${v.type}:${v.normalized}`).join();
    const views = [...list.map(([, v]) => v), ...(idx ? [idx] : [])];
    let e = this.vaos.get(prim);
    if (!e || e.key !== key || e.views.length !== views.length || e.views.some((v, i) => v !== views[i])) {
      if (e) gl.deleteVertexArray(e.vao);
      e = { key, vao: gl.createVertexArray(), views };
      gl.bindVertexArray(e.vao);
      for (const [loc, v] of list) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.get(v)!.buffer);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, COMPONENTS[v.type], v.componentType, v.normalized, 0, 0);
      }
      if (idx) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buffers.get(idx)!.buffer);
      gl.bindVertexArray(null);
      this.vaos.set(prim, e);
    }
    const morph = replace ? null : this.morph(prim, store, position.count);
    return { vao: e.vao, has, count: idx ? idx.count : position.count, index: idx ? { type: idx.componentType } : null, morph, morphCount: morph ? prim.targets!.length : 0 };
  }

  private morph(prim: GltfPrimitive, store: AccessorStore, count: number): WebGLTexture | null {
    const targets = prim.targets;
    if (!targets?.length) return null;
    const views = targets.flatMap((t) => [t.POSITION, t.NORMAL].map((a) => (a === undefined ? null : store.get(a))));
    if (targets.some((t, i) => (t.POSITION !== undefined && !views[2 * i]) || (t.NORMAL !== undefined && !views[2 * i + 1]))) return null;
    const key = views.map((v) => v?.version ?? '-').join();
    let m = this.morphs.get(prim);
    if (m?.key === key) return m.tex;
    const { gl } = this;
    if (m) gl.deleteTexture(m.tex);
    const w = Math.min(2048, count);
    const h = Math.ceil(count / w);
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA32F, w, h, views.length);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    for (const [layer, v] of views.entries()) {
      const px = new Float32Array(w * h * 4);
      const f = v && store.viewFloats(v);
      if (f) for (let i = 0; i < count; i++) { px[i * 4] = f[i * 3]!; px[i * 4 + 1] = f[i * 3 + 1]!; px[i * 4 + 2] = f[i * 3 + 2]!; }
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, w, h, 1, gl.RGBA, gl.FLOAT, px);
      free(px);
    }
    m = { tex, key };
    this.morphs.set(prim, m);
    return tex;
  }

  jointTexture(owner: object, matrices: Float32Array): WebGLTexture {
    let t = this.joints.get(owner);
    if (!t) this.joints.set(owner, (t = new DataTexture(this.gl)));
    t.upload(matrices, 4);
    return t.handle!;
  }

  /** Frees what belongs to primitives and nodes that left the document. */
  prune(prims: Set<GltfPrimitive>, owners: Set<object>): void {
    const { gl } = this;
    for (const [p, v] of this.vaos) if (!prims.has(p)) { gl.deleteVertexArray(v.vao); this.vaos.delete(p); }
    for (const [p, m] of this.morphs) if (!prims.has(p)) { gl.deleteTexture(m.tex); this.morphs.delete(p); }
    for (const [o, t] of this.joints) if (!owners.has(o)) { t.dispose(); this.joints.delete(o); }
    const used = new Set([...this.vaos.values()].flatMap((v) => v.views));
    for (const [v, b] of this.buffers) if (!used.has(v)) { gl.deleteBuffer(b.buffer); this.buffers.delete(v); }
  }

  dispose(): void { this.prune(new Set(), new Set()); }
}
