// Draws Gaussian splat primitives as sorted, alpha-blended quads.
import { deform, jointMatrices, smoothNormals, triangles } from '../engine/deform.ts';
import type { NodeState, SceneGraph } from '../engine/graph.ts';
import type { AccessorStore } from '../engine/store.ts';
import type { Gltf, GltfPrimitive } from '../gltf/types.ts';
import { aabb, m4 } from '../math/math.ts';
import type { Aabb, Mat4, Vec3 } from '../math/math.ts';
import { DataTexture } from './gl.ts';
import type { ProgramCache } from './gl.ts';
import SortWorker from './sort.worker.ts?worker';
import { buildSplats, sortSplats, splatAccessors, splatTransport, stitchedPositions } from './splat-data.ts';
import type { SplatAttributes } from './splat-data.ts';
import frag from './shaders/splat.frag?raw';
import vert from './shaders/splat.vert?raw';

interface SplatSet {
  id: number; key: string; attributes: SplatAttributes; data: DataTexture; sh: DataTexture; order: WebGLBuffer; vao: WebGLVertexArrayObject;
  drawn: number; sortKey: string; pending: boolean; version: number; bounds: Aabb; synced: boolean;
}
export interface SplatItem { prim: GltfPrimitive; node: NodeState; set: SplatSet; model: Mat4 }

const metricOf = (m: Mat4): number[] => {
  const d = (a: number, b: number): number => m[a * 4]! * m[b * 4]! + m[a * 4 + 1]! * m[b * 4 + 1]! + m[a * 4 + 2]! * m[b * 4 + 2]!;
  return [d(0, 0), d(1, 1), d(2, 2), d(0, 1), d(0, 2), d(1, 2)];
};

export class SplatRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly programs: ProgramCache;
  private readonly sets = new Map<GltfPrimitive, SplatSet>();
  private readonly worker = new SortWorker();
  private nextId = 1;
  onerror: ((m: string) => void) | null = null;

  constructor(gl: WebGL2RenderingContext, programs: ProgramCache) {
    this.gl = gl;
    this.programs = programs;
    this.worker.onmessage = (e: MessageEvent<{ id: number; version: number; order: Uint32Array }>) => {
      const s = [...this.sets.values()].find((x) => x.id === e.data.id);
      if (!s) return;
      s.pending = false;
      if (e.data.version === s.version) this.setOrder(s, e.data.order);
    };
  }

  private setOrder(s: SplatSet, order: Uint32Array): void {
    const { gl } = this;
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, s.order);
    gl.bufferData(gl.ARRAY_BUFFER, order, gl.STREAM_DRAW);
    s.drawn = order.length;
  }

  /** Splats of a primitive in their current state, or null when the mandatory attributes are not there yet. */
  prepare(json: Gltf, store: AccessorStore, graph: SceneGraph, node: NodeState, prim: GltfPrimitive): SplatItem | null {
    const { gl } = this;
    const st = splatTransport(prim)?.stitching;
    const target = st && (st.mesh === undefined ? node.json.mesh : st.mesh);
    const host = st ? (graph.nodes.find((n) => n.json.mesh === target && n.active) ?? node) : null;
    const versions = splatAccessors(prim).map((a) => store.get(a)?.version ?? '-').join();
    let stitched: Float32Array | null = null;
    let poseKey = '';
    try {
      if (st && host) {
        const mp = json.meshes![target!]!.primitives[st.primitive ?? 0]!;
        const joints = jointMatrices(json, store, graph, host);
        poseKey = joints ? Array.from(joints, (x) => x.toFixed(4)).join() : '';
        poseKey += (host.animatedWeights ?? host.weights ?? []).join();
        const old = this.sets.get(prim);
        if (!old || old.key !== `${versions}|${poseKey}`) {
          const pos = deform(store, mp, host.animatedWeights ?? host.weights, joints);
          const tris = pos && triangles(store, mp, pos.length / 3);
          if (!pos || !tris) return null;
          stitched = stitchedPositions(store, st, pos, smoothNormals(pos, tris), tris);
        }
      }
      const key = `${versions}|${poseKey}`;
      let s = this.sets.get(prim);
      if (!s || s.key !== key) {
        const attributes = buildSplats(store, prim, stitched);
        if (!attributes) return null;
        const first = !s;
        if (!s) {
          s = {
            id: this.nextId++, key, attributes, data: new DataTexture(gl), sh: new DataTexture(gl), order: gl.createBuffer(), vao: gl.createVertexArray(), drawn: 0, sortKey: '', pending: false, version: 0,
            bounds: aabb.empty(), synced: false,
          };
          gl.bindVertexArray(s.vao);
          gl.bindBuffer(gl.ARRAY_BUFFER, s.order);
          gl.enableVertexAttribArray(0);
          gl.vertexAttribIPointer(0, 1, gl.UNSIGNED_INT, 0, 0);
          gl.vertexAttribDivisor(0, 1);
          gl.bindVertexArray(null);
          this.sets.set(prim, s);
        }
        const recount = !first && s.attributes.count !== attributes.count;
        s.key = key;
        s.attributes = attributes;
        s.version++;
        s.synced = false;
        s.sortKey = '';
        s.data.upload(attributes.packed, 4096);
        if (attributes.sh) s.sh.upload(padHarmonics(attributes.sh, attributes.count), 4096);
        s.bounds = aabb.empty();
        for (let i = 0; i < attributes.count; i++) aabb.add(s.bounds, [attributes.positions[i * 3]!, attributes.positions[i * 3 + 1]!, attributes.positions[i * 3 + 2]!]);
        // Without a valid order nothing could be drawn: sort here once, and let the worker take over.
        if (first || recount) { s.drawn = 0; s.pending = false; }
      }
      return { prim, node, set: s, model: host ? host.world : node.world };
    } catch (e) { this.onerror?.(`splats: ${(e as Error).message}`); return null; }
  }

  sort(item: SplatItem, camera: Vec3): void {
    const { set: s, model } = item;
    const cam = m4.point(m4.invert(model), camera);
    const key = [...cam.map((x) => x.toFixed(3)), s.version].join();
    if (s.sortKey === key || s.pending) return;
    s.sortKey = key;
    const metric = metricOf(model);
    if (!s.drawn) { this.setOrder(s, sortSplats(s.attributes.positions, cam, metric)); return; }
    s.pending = true;
    // The positions can be a small part of a large buffer, all of which would be sent. So they go as an array of their own.
    const positions = s.synced ? undefined : s.attributes.positions.slice();
    this.worker.postMessage({ id: s.id, version: s.version, camera: cam, metric, ...(positions && { positions }) }, positions ? [positions.buffer] : []);
    s.synced = true;
  }

  draw(items: SplatItem[], view: Mat4, proj: Mat4, camera: Vec3, viewport: [number, number], linear: boolean): void {
    const { gl } = this;
    const list = items.filter((i) => i.set.attributes.linear === linear && i.set.drawn);
    if (!list.length) return;
    const p = this.programs.get('splat', vert, frag).use();
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    const far = (i: SplatItem): number => { const c = m4.point(i.model, aabb.center(i.set.bounds)); return Math.hypot(c[0] - camera[0], c[1] - camera[1], c[2] - camera[2]); };
    for (const i of list.sort((a, b) => far(b) - far(a))) {
      const { set: s, model } = i;
      p.set('uModel', model).set('uView', view).set('uProj', proj).set('uCameraLocal', m4.point(m4.invert(model), camera)).set('uViewport', viewport);
      p.set('uDegree', s.attributes.degree).set('uHasSh', s.attributes.sh ? 1 : 0);
      p.texture('uData', gl.TEXTURE_2D, s.data.handle).texture('uShTex', gl.TEXTURE_2D, s.sh.handle ?? s.data.handle);
      gl.bindVertexArray(s.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, Math.min(s.drawn, s.attributes.count));
    }
    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  prune(prims: Set<GltfPrimitive>): void {
    for (const [p, s] of this.sets) if (!prims.has(p)) {
      this.worker.postMessage({ id: s.id, version: 0 });
      s.data.dispose();
      s.sh.dispose();
      this.gl.deleteBuffer(s.order);
      this.gl.deleteVertexArray(s.vao);
      this.sets.delete(p);
    }
  }

  dispose(): void { this.prune(new Set()); }

  /** Nothing can be drawn after this. */
  end(): void { this.dispose(); this.worker.terminate(); }
}

/** splat.vert reads 273 splats of 15 texels per row of 4096: move the data to that grid. */
export function padHarmonics(sh: Float32Array, count: number): Float32Array {
  const perRow = Math.floor(4096 / 15);
  const rows = Math.ceil(count / perRow);
  const out = new Float32Array(rows * 4096 * 4);
  for (let r = 0; r < rows; r++) out.set(sh.subarray(r * perRow * 60, Math.min(count, (r + 1) * perRow) * 60), r * 4096 * 4);
  return out;
}
