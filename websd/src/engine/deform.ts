// CPU deformation of a primitive (morph targets, skinning) and the mesh linking of 5.3.2 and Annex E.
import { m4, v3 } from '../math/math.ts';
import type { Mat4, Vec3 } from '../math/math.ts';
import type { Gltf, GltfPrimitive } from '../gltf/types.ts';
import type { SceneGraph, NodeState } from './graph.ts';
import type { AccessorStore } from './store.ts';

/** Joint matrices relative to the mesh node: inverse(mesh) * joint * inverseBind. `space` replaces the node as the frame of reference. */
export function jointMatrices(json: Gltf, store: AccessorStore, graph: SceneGraph, node: NodeState, space = node): Float32Array | null {
  const skin = node.json.skin === undefined ? undefined : json.skins?.[node.json.skin];
  if (!skin) return null;
  const inv = m4.invert(space.world);
  const ibm = store.floats(skin.inverseBindMatrices);
  const out = new Float32Array(skin.joints.length * 16);
  for (const [i, j] of skin.joints.entries()) {
    const m = m4.mul(inv, graph.nodes[j]!.world);
    out.set(ibm ? m4.mul(m, ibm.subarray(i * 16, i * 16 + 16) as Mat4) : m, i * 16);
  }
  return out;
}

/** Formula (E.1): morph targets first, then skinning. */
export function deform(store: AccessorStore, prim: GltfPrimitive, weights: ArrayLike<number> | null, joints: Float32Array | null): Float32Array | null {
  const base = store.floats(prim.attributes.POSITION);
  if (!base) return null;
  if (!joints && !weights?.length) return base;
  const out = Float32Array.from(base);
  for (const [i, target] of (prim.targets ?? []).entries()) {
    const w = weights?.[i] ?? 0;
    const d = w ? store.floats(target.POSITION) : null;
    if (d) for (let k = 0; k < out.length; k++) out[k] = out[k]! + w * d[k]!;
  }
  if (!joints) return out;
  const sets: { j: ArrayLike<number>; w: Float32Array }[] = [];
  for (let s = 0; ; s++) {
    const j = store.get(prim.attributes[`JOINTS_${s}`]);
    const w = store.floats(prim.attributes[`WEIGHTS_${s}`]);
    if (!j || !w) break;
    sets.push({ j: j.data, w });
  }
  if (!sets.length) return out;
  const p: Vec3 = [0, 0, 0];
  for (let i = 0; i < out.length / 3; i++) {
    p[0] = out[i * 3]!; p[1] = out[i * 3 + 1]!; p[2] = out[i * 3 + 2]!;
    let x = 0, y = 0, z = 0;
    for (const { j, w } of sets) for (let k = 0; k < 4; k++) {
      const a = w[i * 4 + k]!;
      if (!a) continue;
      const o = j[i * 4 + k]! * 16;
      x += a * (joints[o]! * p[0] + joints[o + 4]! * p[1] + joints[o + 8]! * p[2] + joints[o + 12]!);
      y += a * (joints[o + 1]! * p[0] + joints[o + 5]! * p[1] + joints[o + 9]! * p[2] + joints[o + 13]!);
      z += a * (joints[o + 2]! * p[0] + joints[o + 6]! * p[1] + joints[o + 10]! * p[2] + joints[o + 14]!);
    }
    out[i * 3] = x; out[i * 3 + 1] = y; out[i * 3 + 2] = z;
  }
  return out;
}

/** Triangle list of a primitive, whatever its mode. */
export function triangles(store: AccessorStore, prim: GltfPrimitive, vertexCount: number): Uint32Array | null {
  const mode = prim.mode ?? 4;
  if (mode < 4) return new Uint32Array(0);
  const idx = prim.indices === undefined ? null : store.get(prim.indices);
  if (prim.indices !== undefined && !idx) return null;
  const n = idx ? idx.count : vertexCount;
  const at = (i: number): number => (idx ? idx.data[i]! : i);
  if (mode === 4) {
    const list = new Uint32Array(n - (n % 3));
    if (idx) list.set(idx.data.subarray(0, list.length)); else for (let i = 0; i < list.length; i++) list[i] = i;
    return list;
  }
  const out = new Uint32Array(Math.max(0, n - 2) * 3);
  for (let i = 0; i + 2 < n; i++) out.set(mode === 6 ? [at(0), at(i + 1), at(i + 2)] : i % 2 ? [at(i + 1), at(i), at(i + 2)] : [at(i), at(i + 1), at(i + 2)], i * 3);
  return out;
}

const at3 = (a: Float32Array, i: number): Vec3 => [a[i * 3]!, a[i * 3 + 1]!, a[i * 3 + 2]!];

export interface Link { face: number; u: number; v: number; w: number; distance: number }

/** Formulae (E.2) to (E.9): position of a vertex relative to a face. The distance carries the sign of (E.5). */
export function linkVertex(p: Vec3, a: Vec3, b: Vec3, c: Vec3): Omit<Link, 'face'> {
  const cross = v3.cross(v3.sub(b, a), v3.sub(c, a));
  const area2 = v3.dot(cross, cross);
  if (area2 < 1e-24) return { u: 0, v: 0, w: 1, distance: v3.dist(p, a) };
  const n = v3.scale(cross, 1 / Math.sqrt(area2));
  const distance = v3.dot(v3.sub(p, a), n);
  const q = v3.mad(p, n, -distance);
  // Signed areas, so that points whose projection lies outside the face keep their place.
  const u = v3.dot(v3.cross(v3.sub(b, a), v3.sub(q, a)), cross) / area2;
  const v = v3.dot(v3.cross(v3.sub(q, a), v3.sub(c, a)), cross) / area2;
  return { u, v, w: 1 - u - v, distance };
}

/** Formulae (E.10) to (E.12). */
export function unlinkVertex(l: Omit<Link, 'face'>, a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const n = v3.norm(v3.cross(v3.sub(b, a), v3.sub(c, a)));
  const p: Vec3 = [0, 1, 2].map((i) => l.w * a[i]! + l.v * b[i]! + l.u * c[i]!) as Vec3;
  return v3.mad(p, n, l.distance);
}

export function linkMesh(dependent: Float32Array, faces: ArrayLike<number>, shadow: Float32Array, tris: Uint32Array): Link[] {
  if (faces.length * 3 !== dependent.length) throw new Error(`mesh linking: ${faces.length} correspondence values for ${dependent.length / 3} vertices`);
  return Array.from(faces, (face, i) => {
    if ((face + 1) * 3 > tris.length) throw new Error(`mesh linking: face ${face} is outside the shadow mesh`);
    return { face, ...linkVertex(at3(dependent, i), at3(shadow, tris[face * 3]!), at3(shadow, tris[face * 3 + 1]!), at3(shadow, tris[face * 3 + 2]!)) };
  });
}

export function followMesh(links: Link[], shadow: Float32Array, tris: Uint32Array): Float32Array {
  const out = new Float32Array(links.length * 3);
  for (const [i, l] of links.entries()) out.set(unlinkVertex(l, at3(shadow, tris[l.face * 3]!), at3(shadow, tris[l.face * 3 + 1]!), at3(shadow, tris[l.face * 3 + 2]!)), i * 3);
  return out;
}

/** Area-weighted smooth normals. */
export function smoothNormals(pos: Float32Array, tris: Uint32Array): Float32Array {
  const out = new Float32Array(pos.length);
  for (let i = 0; i < tris.length; i += 3) {
    const [a, b, c] = [tris[i]!, tris[i + 1]!, tris[i + 2]!];
    const n = v3.cross(v3.sub(at3(pos, b), at3(pos, a)), v3.sub(at3(pos, c), at3(pos, a)));
    for (const k of [a, b, c]) for (let j = 0; j < 3; j++) out[k * 3 + j] = out[k * 3 + j]! + n[j]!;
  }
  for (let i = 0; i < out.length; i += 3) out.set(v3.norm([out[i]!, out[i + 1]!, out[i + 2]!]), i);
  return out;
}
