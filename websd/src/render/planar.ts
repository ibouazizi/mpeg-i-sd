// Mirrors: finds flat, smooth surfaces such as still water, and the camera that sees the scene in them. No WebGL here.
import { aabb, m4, v3 } from '../math/math.ts';
import type { Aabb, Mat4, Vec3 } from '../math/math.ts';
import type { GltfMaterial } from '../gltf/types.ts';

/** Mean plane of a surface: `normal · p = offset`. `back` is the offset of its other side, which faces along -normal. */
export interface FlatSurface { normal: Vec3; offset: number; back: number | null; thickness: number }

/** Rougher surfaces blur their reflection so much that the environment map serves them as well. */
const SMOOTH = 0.1;
/** Triangles that are looked at. Timed water changes in every frame, so the test has to be cheap. */
const SAMPLES = 3000;

/** Materials that show a clear reflection: smooth, and either metallic or transmissive. */
export function isMirror(m: GltfMaterial): boolean {
  const x = m.extensions ?? {}, pbr = m.pbrMetallicRoughness ?? {};
  if (x.KHR_materials_unlit || x.KHR_materials_pbrSpecularGlossiness || m.alphaMode === 'BLEND') return false;
  return (pbr.roughnessFactor ?? 1) <= SMOOTH && ((x.KHR_materials_transmission?.transmissionFactor ?? 0) > 0.5 || (pbr.metallicFactor ?? 1) > 0.5);
}

/** The mean plane of a triangle list in world space, or null when it is not nearly flat. Waves and thin slabs count as flat. */
export function flatSurface(pos: ArrayLike<number>, index: ArrayLike<number> | null, world: Mat4, doubleSided = false): FlatSurface | null {
  const n = Math.floor((index?.length ?? pos.length / 3) / 3);
  if (!n) return null;
  const step = Math.max(1, Math.ceil(n / SAMPLES));
  const tris: { c: Vec3; a: Vec3; area: number }[] = [];
  let big: { c: Vec3; area: number } | null = null;
  const box = aabb.empty();
  for (let i = 0; i < n; i += step) {
    const [a, b, c] = [0, 1, 2].map((k) => { const o = (index ? index[i * 3 + k]! : i * 3 + k) * 3; return m4.point(world, [pos[o]!, pos[o + 1]!, pos[o + 2]!]); }) as [Vec3, Vec3, Vec3];
    const cross = v3.cross(v3.sub(b, a), v3.sub(c, a));
    const t = { c: cross, a: v3.scale(v3.add(v3.add(a, b), c), 1 / 3), area: v3.len(cross) };
    for (const p of [a, b, c]) aabb.add(box, p);
    tris.push(t);
    if (!big || t.area > big.area) big = t;
  }
  if (!big?.area) return null;
  // Both sides of a slab point along one axis, so the normals are flipped to one side before they are added.
  let sum: Vec3 = [0, 0, 0], total = 0;
  for (const t of tris) { sum = v3.mad(sum, t.c, v3.dot(t.c, big.c) < 0 ? -1 : 1); total += t.area; }
  let axis = v3.norm(sum);
  const facing = (s: number): number => tris.reduce((x, t) => x + Math.max(0, s * v3.dot(t.c, axis)), 0);
  let front = facing(1), rear = facing(-1);
  if (front + rear < 0.9 * total) return null;
  const slab = Math.min(front, rear) > 0.2 * (front + rear);
  if (slab ? axis[1] < 0 : rear > front) { axis = v3.scale(axis, -1); [front, rear] = [rear, front]; }
  const mean = (s: number, weight: number): number => tris.reduce((x, t) => x + Math.max(0, s * v3.dot(t.c, axis)) * v3.dot(t.a, axis), 0) / weight;
  // Extent along the plane, and the height of everything above and below it.
  const u = v3.norm(v3.cross(axis, Math.abs(axis[0]) < 0.7 ? [1, 0, 0] : [0, 1, 0])), v = v3.cross(axis, u);
  const span = (d: Vec3): number => { let lo = Infinity, hi = -Infinity; for (const t of tris) { const x = v3.dot(t.a, d); lo = Math.min(lo, x); hi = Math.max(hi, x); } return hi - lo; };
  // Two triangles have only two centres, so the corners of the box take part as well.
  const wide = (d: Vec3): number => Math.max(span(d), Math.abs(d[0]) * (box.max[0] - box.min[0]) * 0.5 + Math.abs(d[1]) * (box.max[1] - box.min[1]) * 0.5 + Math.abs(d[2]) * (box.max[2] - box.min[2]) * 0.5);
  const thickness = span(axis);
  if (thickness > 0.1 * Math.sqrt(wide(u) * wide(v))) return null;
  const offset = mean(1, front);
  return { normal: axis, offset, back: slab ? mean(-1, rear) : doubleSided ? offset : null, thickness };
}

/** The side of a surface that an eye sees, or null when it looks at the back of a single-sided one. */
export function facingPlane(s: FlatSurface, eye: Vec3): { normal: Vec3; offset: number } | null {
  if (v3.dot(s.normal, eye) > s.offset) return s;
  return s.back !== null && v3.dot(s.normal, eye) < s.back ? { normal: v3.scale(s.normal, -1), offset: -s.back } : null;
}

/** Reflection about a plane. */
export function reflectionMatrix([x, y, z]: Vec3, d: number): Mat4 {
  return m4.from([1 - 2 * x * x, -2 * x * y, -2 * x * z, 0, -2 * x * y, 1 - 2 * y * y, -2 * y * z, 0, -2 * x * z, -2 * y * z, 1 - 2 * z * z, 0, 2 * d * x, 2 * d * y, 2 * d * z, 1]);
}

/**
 * Moves the near plane of a perspective projection onto a plane in world space, so that nothing behind it is drawn (E. Lengyel,
 * "Oblique View Frustum Depth Projection and Clipping"). Null when no part of the view lies in front of the plane.
 */
export function clipBehind(projection: Mat4, view: Mat4, [x, y, z]: Vec3, d: number): Mat4 | null {
  const w = m4.invert(view);
  const c = [0, 4, 8, 12].map((k) => x * w[k]! + y * w[k + 1]! + z * w[k + 2]! - d * w[k + 3]!) as [number, number, number, number];
  const p = m4.from(projection);
  const q = [(Math.sign(c[0]) + p[8]!) / p[0]!, (Math.sign(c[1]) + p[9]!) / p[5]!, -1, (1 + p[10]!) / p[14]!];
  const far = c[0] * q[0]! + c[1] * q[1]! + c[2] * q[2]! + c[3] * q[3]!;
  if (far < 1e-6) return null;
  p[2] = (2 * c[0]) / far; p[6] = (2 * c[1]) / far; p[10] = (2 * c[2]) / far + 1; p[14] = (2 * c[3]) / far;
  return p;
}

/** Share of the view that a box covers at most. */
export function coverage(vp: Mat4, b: Aabb): number {
  const lo = [1, 1], hi = [-1, -1];
  for (const p of aabb.corners(b)) {
    const [x, y, , w] = m4.clip(vp, p);
    if (w < 1e-3) return 1;
    for (const [k, v] of [x / w, y / w].entries()) { lo[k] = Math.max(-1, Math.min(lo[k]!, v)); hi[k] = Math.min(1, Math.max(hi[k]!, v)); }
  }
  return (Math.max(0, hi[0]! - lo[0]!) * Math.max(0, hi[1]! - lo[1]!)) / 4;
}
