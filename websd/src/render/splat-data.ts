// Attributes of a Gaussian splat primitive (KHR_gaussian_splatting) with the transport of G.5: three SH layouts, DC from
// COLOR_0, progressive stages and stitching to a mesh. No WebGL in here, so that it can be tested alone.
import type { AccessorStore } from '../engine/store.ts';
import type { GltfPrimitive, SplatStitching, SplatTransport } from '../gltf/types.ts';
import { v3 } from '../math/math.ts';
import type { Vec3 } from '../math/math.ts';

export const SH_C0 = 0.28209479177387814;

export interface SplatAttributes {
  count: number;
  positions: Float32Array;
  /** 16 floats per splat, as read by splat.vert. */
  packed: Float32Array;
  /** 15 RGBA texels per splat, or null at degree 0. */
  sh: Float32Array | null;
  degree: number;
  linear: boolean;
}

export const splatExtension = (p: GltfPrimitive): any => p.extensions?.KHR_gaussian_splatting;
export const splatTransport = (p: GltfPrimitive): SplatTransport | undefined => splatExtension(p)?.extensions?.MPEG_gaussian_splatting_transport;
export const splatStages = (t: SplatTransport | undefined): { accessors: number[] }[] => t?.progressive?.stages ?? t?.shEncoding.progressive?.stages ?? [];

/** Attribute names of the released extension first, then those of its draft. */
function attribute(p: GltfPrimitive, name: string, draft?: string): { index: number; draft: boolean } | null {
  const a = p.attributes[`KHR_gaussian_splatting:${name}`];
  if (a !== undefined) return { index: a, draft: false };
  const b = draft === undefined ? undefined : p.attributes[draft];
  return b === undefined ? null : { index: b, draft: true };
}

/** All accessors that the primitive can use; with these, changes of timed data are detected. */
export function splatAccessors(p: GltfPrimitive): number[] {
  const e = splatTransport(p)?.shEncoding;
  const s = splatTransport(p)?.stitching;
  return [...Object.values(p.attributes), e?.mpegProgressive?.first, e?.mpegProgressive?.second, e?.mpegProgressive?.third, e?.mpegPerChannel?.r, e?.mpegPerChannel?.g, e?.mpegPerChannel?.b, s?.vertices, s?.faces, s?.weights, s?.distances, s?.displacement].filter((x) => x !== undefined);
}

/**
 * Coefficients of degrees 1 to 3 as [coefficient][splat * 3 + channel] getters. Returns the highest complete degree, so that a
 * partly downloaded asset is rendered with what is there (G.5.3, progressive download).
 */
export function readHarmonics(store: AccessorStore, p: GltfPrimitive, count: number): { degree: number; sh: Float32Array | null } {
  const e = splatTransport(p)?.shEncoding;
  const layout = e?.layout ?? 'khrPacked';
  const max = Math.min(3, e?.maxDegree ?? 3);
  if (max < 1) return { degree: 0, sh: null };
  const out = new Float32Array(count * 60);
  let degree = 0;
  if (layout === 'khrPacked') {
    for (let l = 1, k = 0; l <= max; l++) {
      const c = Array.from({ length: 2 * l + 1 }, (_, n) => { const a = attribute(p, `SH_DEGREE_${l}_COEF_${n}`, `_SH_DEGREE_${l}_COEF_${n}`); return a && store.floats(a.index); });
      if (c.some((x) => !x)) break;
      for (const f of c) { for (let i = 0; i < count; i++) for (let j = 0; j < 3; j++) out[i * 60 + k * 4 + j] = f![i * 3 + j]!; k++; }
      degree = l;
    }
  } else if (layout === 'mpegProgressive') {
    const groups = [e!.mpegProgressive?.first, e!.mpegProgressive?.second, e!.mpegProgressive?.third];
    for (let l = 1, k = 0; l <= max; l++) {
      const n = 2 * l + 1;
      const f = store.floats(groups[l - 1]);
      if (!f) break;
      if (f.length < count * n * 3) throw new Error(`mpegProgressive: degree ${l} needs ${n * 3} values per splat`);
      for (let i = 0; i < count; i++) for (let c = 0; c < n; c++) for (let j = 0; j < 3; j++) out[i * 60 + (k + c) * 4 + j] = f[(i * n + c) * 3 + j]!;
      k += n;
      degree = l;
    }
  } else if (layout === 'mpegPerChannel') {
    const ch = [e!.mpegPerChannel?.r, e!.mpegPerChannel?.g, e!.mpegPerChannel?.b].map((a) => store.floats(a));
    if (ch.every((x) => x)) {
      if (ch.some((f) => f!.length < count * 15)) throw new Error('mpegPerChannel: each channel needs 15 values per splat');
      for (let i = 0; i < count; i++) for (let c = 0; c < 15; c++) for (let j = 0; j < 3; j++) out[i * 60 + c * 4 + j] = ch[j]![i * 15 + c]!;
      degree = max;
    }
  } else throw new Error(`SH layout ${layout as string} is not defined`);
  return { degree, sh: degree ? out : null };
}

export function buildSplats(store: AccessorStore, p: GltfPrimitive, stitched?: Float32Array | null): SplatAttributes | null {
  const pos = stitched ?? store.floats(p.attributes.POSITION);
  const rot = attribute(p, 'ROTATION', '_ROTATION');
  const scl = attribute(p, 'SCALE', '_SCALE');
  const r = rot && store.floats(rot.index);
  const s = scl && store.floats(scl.index);
  if (!pos || !r || !s) return null;
  const count = pos.length / 3;
  const colorView = store.get(p.attributes.COLOR_0);
  const color = colorView && store.viewFloats(colorView);
  const cn = colorView?.type === 'VEC3' ? 3 : 4;
  const op = attribute(p, 'OPACITY');
  const opacity = op && store.floats(op.index);
  const dcAttr = attribute(p, 'SH_DEGREE_0_COEF_0', '_SH_DEGREE_0_COEF_0');
  const dc = splatTransport(p)?.shEncoding.dcFromColor0 ? null : dcAttr && store.floats(dcAttr.index);
  const packed = new Float32Array(count * 16);
  for (let i = 0; i < count; i++) {
    const o = i * 16;
    packed[o] = pos[i * 3]!; packed[o + 1] = pos[i * 3 + 1]!; packed[o + 2] = pos[i * 3 + 2]!;
    packed[o + 3] = opacity ? opacity[i]! : color && cn === 4 ? color[i * 4 + 3]! : 1;
    // Covariance R S S^T R^T.
    let x = r[i * 4]!, y = r[i * 4 + 1]!, z = r[i * 4 + 2]!, w = r[i * 4 + 3]!;
    const q = 1 / (Math.hypot(x, y, z, w) || 1);
    x *= q; y *= q; z *= q; w *= q;
    const f = (k: number): number => (scl.draft ? s[i * 3 + k]! : Math.exp(s[i * 3 + k]!));
    const a = f(0), b = f(1), c = f(2);
    const m0 = (1 - 2 * (y * y + z * z)) * a, m1 = 2 * (x * y + w * z) * a, m2 = 2 * (x * z - w * y) * a;
    const m3 = 2 * (x * y - w * z) * b, m4 = (1 - 2 * (x * x + z * z)) * b, m5 = 2 * (y * z + w * x) * b;
    const m6 = 2 * (x * z + w * y) * c, m7 = 2 * (y * z - w * x) * c, m8 = (1 - 2 * (x * x + y * y)) * c;
    packed[o + 4] = m0 * m0 + m3 * m3 + m6 * m6;
    packed[o + 5] = m0 * m1 + m3 * m4 + m6 * m7;
    packed[o + 6] = m0 * m2 + m3 * m5 + m6 * m8;
    packed[o + 7] = m1 * m1 + m4 * m4 + m7 * m7;
    packed[o + 8] = m1 * m2 + m4 * m5 + m7 * m8;
    packed[o + 9] = m2 * m2 + m5 * m5 + m8 * m8;
    for (let k = 0; k < 3; k++) packed[o + 12 + k] = dc ? 0.5 + SH_C0 * dc[i * 3 + k]! : color ? color[i * cn + k]! : 0.5;
  }
  const { degree, sh } = readHarmonics(store, p, count);
  return { count, positions: pos, packed, sh, degree, linear: String(splatExtension(p)?.colorSpace ?? '').startsWith('lin_') };
}

/** Splat centres from the mesh they are stitched to (Table G.27). */
export function stitchedPositions(store: AccessorStore, s: SplatStitching, vertices: Float32Array, normals: Float32Array, tris: Uint32Array): Float32Array | null {
  const at = (a: Float32Array, i: number): Vec3 => [a[i * 3]!, a[i * 3 + 1]!, a[i * 3 + 2]!];
  const vi = store.get(s.vertices);
  const fi = store.get(s.faces);
  const w = store.floats(s.weights);
  const dist = store.floats(s.distances);
  const disp = store.floats(s.displacement);
  if (s.vertices !== undefined && s.faces !== undefined) throw new Error('stitching: "vertices" and "faces" exclude each other');
  if (!vi && !fi) return null;
  if (fi && !w) throw new Error('stitching: "faces" needs "weights"');
  const n = (vi ?? fi)!.count;
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    let p: Vec3, normal: Vec3;
    if (vi) { p = at(vertices, vi.data[i]!); normal = at(normals, vi.data[i]!); }
    else {
      const f = fi!.data[i]! * 3;
      const a = at(vertices, tris[f]!), b = at(vertices, tris[f + 1]!), c = at(vertices, tris[f + 2]!);
      p = [0, 1, 2].map((k) => w![i * 3]! * a[k]! + w![i * 3 + 1]! * b[k]! + w![i * 3 + 2]! * c[k]!) as Vec3;
      normal = v3.norm(v3.cross(v3.sub(b, a), v3.sub(c, a)));
    }
    if (dist) p = v3.mad(p, normal, dist[i]!);
    if (disp) p = v3.add(p, at(disp, i));
    out.set(p, i * 3);
  }
  return out;
}

const BINS = 65536;
/** Work arrays of the sorting, which happens many times per second. */
const start = new Uint32Array(BINS + 1);
let d = new Float32Array(0), bin = new Uint16Array(0);

/** Order of splats from the farthest to the nearest, by a 16-bit counting sort over the distance to the camera. */
export function sortSplats(pos: Float32Array, cam: ArrayLike<number>, metric: ArrayLike<number>): Uint32Array {
  const n = pos.length / 3;
  if (d.length < n) { d = new Float32Array(n); bin = new Uint16Array(n); }
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3]! - cam[0]!, y = pos[i * 3 + 1]! - cam[1]!, z = pos[i * 3 + 2]! - cam[2]!;
    // `metric` is M^T M of the model matrix, so that distances are those of world space.
    const v = metric[0]! * x * x + metric[1]! * y * y + metric[2]! * z * z + 2 * (metric[3]! * x * y + metric[4]! * x * z + metric[5]! * y * z);
    d[i] = Math.sqrt(Math.max(0, v));
    if (d[i]! < lo) lo = d[i]!;
    if (d[i]! > hi) hi = d[i]!;
  }
  const k = hi > lo ? (BINS - 1) / (hi - lo) : 0;
  start.fill(0);
  for (let i = 0; i < n; i++) { bin[i] = BINS - 1 - ((d[i]! - lo) * k) | 0; start[bin[i]! + 1] = start[bin[i]! + 1]! + 1; }
  for (let i = 0; i < BINS; i++) start[i + 1] = start[i + 1]! + start[i]!;
  const out = new Uint32Array(n);
  for (let i = 0; i < n; i++) { out[start[bin[i]!]!] = i; start[bin[i]!] = start[bin[i]!]! + 1; }
  return out;
}
