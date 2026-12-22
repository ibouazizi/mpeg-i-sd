// Collision shapes and the contact tests between them.
import { aabb, v3 } from '../math/math.ts';
import type { Aabb, Ray, Vec3 } from '../math/math.ts';
import type { TriangleBvh } from '../math/bvh.ts';

/** `sides` holds the two faces at each edge. */
export interface Hull { verts: Vec3[]; faces: number[][]; normals: Vec3[]; edges: [number, number][]; sides: [number, number][] }
export type Shape =
  | { kind: 'sphere'; center: Vec3; radius: number }
  | { kind: 'capsule'; a: Vec3; b: Vec3; radius: number }
  | { kind: 'hull'; hull: Hull }
  | { kind: 'mesh'; bvh: TriangleBvh };

/** Contact with the normal pointing from the first shape to the second. */
export interface Contact { point: Vec3; normal: Vec3; depth: number }

const newell = (verts: Vec3[], face: number[]): Vec3 => {
  let n: Vec3 = [0, 0, 0];
  for (let i = 1; i + 1 < face.length; i++) n = v3.add(n, v3.cross(v3.sub(verts[face[i]!]!, verts[face[0]!]!), v3.sub(verts[face[i + 1]!]!, verts[face[0]!]!)));
  return v3.norm(n);
};

function finish(verts: Vec3[], faces: number[][]): Hull {
  const edges = new Map<number, { edge: [number, number]; sides: [number, number] }>();
  for (const [k, f] of faces.entries()) for (let i = 0; i < f.length; i++) {
    const a = f[i]!, b = f[(i + 1) % f.length]!, key = Math.min(a, b) * 65536 + Math.max(a, b);
    const e = edges.get(key);
    if (e) { e.edge = [a, b]; e.sides[1] = k; } else edges.set(key, { edge: [a, b], sides: [k, k] });
  }
  const list = [...edges.values()];
  return { verts, faces, normals: faces.map((f) => newell(verts, f)), edges: list.map((e) => e.edge), sides: list.map((e) => e.sides) };
}

export function boxHull(center: Vec3, half: Vec3): Hull {
  const verts = Array.from({ length: 8 }, (_, i): Vec3 => [center[0] + (i & 1 ? 1 : -1) * half[0], center[1] + (i & 2 ? 1 : -1) * half[1], center[2] + (i & 4 ? 1 : -1) * half[2]]);
  return finish(verts, [[1, 3, 7, 5], [0, 4, 6, 2], [2, 6, 7, 3], [0, 1, 5, 4], [4, 5, 7, 6], [0, 2, 3, 1]]);
}

/** Prism along z, as Table 35 puts the length of a primitive on z+. */
export function cylinderHull(center: Vec3, radius: number, length: number, sides = 16): Hull {
  const verts: Vec3[] = [];
  for (const z of [-0.5, 0.5]) for (let i = 0; i < sides; i++) verts.push([center[0] + radius * Math.cos((2 * Math.PI * i) / sides), center[1] + radius * Math.sin((2 * Math.PI * i) / sides), center[2] + z * length]);
  const faces = [Array.from({ length: sides }, (_, i) => sides - 1 - i), Array.from({ length: sides }, (_, i) => sides + i)];
  for (let i = 0; i < sides; i++) { const j = (i + 1) % sides; faces.push([i, j, sides + j, sides + i]); }
  return finish(verts, faces);
}

/** Directions that are spread evenly over the sphere, after the six axes. */
const directions = (n: number): Vec3[] => [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], ...Array.from({ length: n }, (_, i): Vec3 => {
  const y = 1 - (2 * (i + 0.5)) / n, r = Math.sqrt(1 - y * y), a = i * 2.399963229728653;
  return [r * Math.cos(a), y, r * Math.sin(a)];
})];

/** The outermost point in each direction, and how far out it is. */
function extremes(pts: Vec3[], dirs: Vec3[]): { p: Vec3; d: number }[] {
  return dirs.map(([x, y, z]) => {
    let best = -Infinity, at = 0;
    for (let i = 0; i < pts.length; i++) { const p = pts[i]!, d = p[0] * x + p[1] * y + p[2] * z; if (d > best) { best = d; at = i; } }
    return { p: pts[at]!, d: best };
  });
}

/** Bodies get at most about this many corners. The cost of a contact grows with the square of it. */
const CORNERS = 40;
const FINE = directions(128), COARSE = directions(CORNERS - 6);
/** How round a body has to be to count as a ball. */
const ROUND = 0.04;

/**
 * Collision shape of a movable object: a ball when it is one, so that it rolls smoothly, else its convex hull. A hull with many corners
 * is built again from its outermost points in a few directions. Sides along the axes stay flat, so that things can stand and be stacked.
 */
export function bodyShape(points: Vec3[]): Shape | null {
  if (points.length < 4) return null;
  const far = extremes(points, FINE);
  const c = [0, 2, 4].map((k) => (far[k]!.d - far[k + 1]!.d) / 2) as Vec3;
  // Both the corners and the planes between them have the same distance from the centre. The corners of a cube have it, too.
  const reach = far.map(({ p }) => v3.dist(p, c)), planes = far.map(({ d }, i) => d - v3.dot(FINE[i]!, c));
  const radius = reach.reduce((a, b) => a + b, 0) / reach.length;
  if (radius > 0 && [...reach, ...planes].every((r) => Math.abs(r - radius) < ROUND * radius)) return { kind: 'sphere', center: c, radius };
  const hull = convexHull(points);
  if (!hull || hull.verts.length <= CORNERS) return hull && { kind: 'hull', hull };
  const keep = new Set(extremes(points, COARSE).map((e) => e.p));
  const slack = radius * 0.01;
  for (let k = 0; k < 6; k++) {
    const side = points.filter((p) => far[k]!.d - v3.dot(p, FINE[k]!) < slack);
    const a = (k >> 1) + 1, u: Vec3 = [0, 0, 0], w: Vec3 = [0, 0, 0];
    u[a % 3] = 1; w[(a + 1) % 3] = 1;
    if (side.length > 2) for (const e of extremes(side, Array.from({ length: 8 }, (_, i) => v3.mad(v3.scale(u, Math.cos((i * Math.PI) / 4)), w, Math.sin((i * Math.PI) / 4))))) keep.add(e.p);
  }
  const small = convexHull([...keep]);
  return { kind: 'hull', hull: small ?? hull };
}

/**
 * Convex hull by incremental insertion, with coplanar triangles merged into polygons. Null for flat input. Corners that nearly coincide,
 * like those around the pole of a turned shape, count as one: the faces between them have no reliable normals, and the hull would get holes.
 */
export const convexHull = (input: Vec3[], maxPoints = 64): Hull | null => buildHull(input, maxPoints, 1e-3) ?? buildHull(input, maxPoints, 0);

/** The corners of a flat face in order. Points inside the face or on its edges are no corners. */
function outline(list: number[], pts: Vec3[], n: Vec3, eps: number): number[] {
  const x = v3.norm(v3.cross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n)), y = v3.cross(n, x);
  const flat = list.map((k) => ({ k, u: v3.dot(pts[k]!, x), v: v3.dot(pts[k]!, y) })).sort((a, b) => a.u - b.u || a.v - b.v);
  const half = (from: typeof flat): typeof flat => {
    const out: typeof flat = [];
    for (const p of from) {
      for (;;) {
        const b = out.at(-1), a = out.at(-2);
        if (!a || !b || (b.u - a.u) * (p.v - a.v) - (b.v - a.v) * (p.u - a.u) > eps * Math.hypot(p.u - a.u, p.v - a.v)) break;
        out.pop();
      }
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(flat), ...half(flat.reverse())].map((p) => p.k);
}

function buildHull(input: Vec3[], maxPoints: number, merge: number): Hull | null {
  const seen = new Map<string, Vec3>();
  const b = aabb.empty();
  for (const p of input) aabb.add(b, p);
  const size = v3.len(aabb.size(b));
  if (!(size > 0)) return null;
  const eps = size * 1e-5;
  for (const p of input) seen.set(p.map((x) => Math.round(x / eps / 4)).join(), p);
  let pts = [...seen.values()];
  if (pts.length > maxPoints) {
    // Keep the extreme points of evenly spread directions.
    pts = [...new Set(extremes(pts, directions(maxPoints * 2)).map((e) => e.p))];
  }
  if (merge) pts = pts.reduce<Vec3[]>((kept, p) => { if (!kept.some((q) => v3.dist(p, q) < size * merge)) kept.push(p); return kept; }, []);
  if (pts.length < 4) return null;
  // Initial tetrahedron.
  const far = (f: (p: Vec3) => number): number => pts.reduce((m, p, i) => (f(p) > f(pts[m]!) ? i : m), 0);
  const i0 = far((p) => p[0] + p[1] * 1e-3 + p[2] * 1e-6);
  const i1 = far((p) => v3.dist(p, pts[i0]!));
  const d01 = v3.norm(v3.sub(pts[i1]!, pts[i0]!));
  const i2 = far((p) => v3.len(v3.cross(d01, v3.sub(p, pts[i0]!))));
  const n = v3.norm(v3.cross(d01, v3.sub(pts[i2]!, pts[i0]!)));
  const i3 = far((p) => Math.abs(v3.dot(n, v3.sub(p, pts[i0]!))));
  if (Math.abs(v3.dot(n, v3.sub(pts[i3]!, pts[i0]!))) < eps * 10) return null;
  interface Tri { v: [number, number, number]; n: Vec3; d: number }
  const inside = v3.scale(v3.add(v3.add(pts[i0]!, pts[i1]!), v3.add(pts[i2]!, pts[i3]!)), 0.25);
  const tri = (a: number, b2: number, c: number): Tri => {
    let m = v3.norm(v3.cross(v3.sub(pts[b2]!, pts[a]!), v3.sub(pts[c]!, pts[a]!)));
    let v: Tri['v'] = [a, b2, c];
    if (v3.dot(m, v3.sub(inside, pts[a]!)) > 0) { m = v3.scale(m, -1); v = [a, c, b2]; }
    return { v, n: m, d: v3.dot(m, pts[a]!) };
  };
  let tris = [tri(i0, i1, i2), tri(i0, i1, i3), tri(i0, i2, i3), tri(i1, i2, i3)];
  for (let i = 0; i < pts.length; i++) {
    if (i === i0 || i === i1 || i === i2 || i === i3) continue;
    const visible = tris.filter((t) => v3.dot(t.n, pts[i]!) - t.d > eps);
    if (!visible.length) continue;
    const horizon = new Map<string, [number, number]>();
    for (const t of visible) for (let k = 0; k < 3; k++) {
      const a = t.v[k]!, c = t.v[(k + 1) % 3]!;
      if (!horizon.delete(`${c},${a}`)) horizon.set(`${a},${c}`, [a, c]);
    }
    const gone = new Set(visible);
    tris = tris.filter((t) => !gone.has(t));
    for (const [a, c] of horizon.values()) tris.push(tri(a, c, i));
  }
  // Merge coplanar neighbours: collect the corners in each plane and take their outline.
  const planes: { n: Vec3; d: number; v: Set<number> }[] = [];
  for (const t of tris) {
    if (v3.len(t.n) < 0.5) continue;
    let p = planes.find((q) => v3.dot(q.n, t.n) > 0.9999 && Math.abs(q.d - t.d) < eps * 20);
    if (!p) planes.push((p = { n: t.n, d: t.d, v: new Set() }));
    for (const k of t.v) p.v.add(k);
  }
  const faces = planes.map((p) => outline([...p.v], pts, p.n, eps)).filter((f) => f.length > 2);
  const used = [...new Set(faces.flat())];
  const index = new Map(used.map((k, i) => [k, i]));
  return finish(used.map((k) => pts[k]!), faces.map((f) => f.map((k) => index.get(k)!)));
}

export function shapeBounds(s: Shape): Aabb {
  const b = aabb.empty();
  if (s.kind === 'hull') for (const v of s.hull.verts) aabb.add(b, v);
  else if (s.kind === 'mesh') aabb.union(b, s.bvh.box);
  else for (const c of s.kind === 'sphere' ? [s.center] : [s.a, s.b]) { aabb.add(b, [c[0] - s.radius, c[1] - s.radius, c[2] - s.radius]); aabb.add(b, [c[0] + s.radius, c[1] + s.radius, c[2] + s.radius]); }
  return b;
}

export function transformShape(s: Shape, f: (p: Vec3) => Vec3, scale = 1): Shape {
  if (s.kind === 'sphere') return { kind: 'sphere', center: f(s.center), radius: s.radius * scale };
  if (s.kind === 'capsule') return { kind: 'capsule', a: f(s.a), b: f(s.b), radius: s.radius * scale };
  if (s.kind === 'hull') { const verts = s.hull.verts.map(f); return { kind: 'hull', hull: { ...s.hull, verts, normals: s.hull.faces.map((x) => newell(verts, x)) } }; }
  throw new Error('static meshes are kept in world space');
}

const closestOnSegment = (p: Vec3, a: Vec3, b: Vec3): Vec3 => {
  const d = v3.sub(b, a);
  const l = v3.dot(d, d);
  return l < 1e-18 ? a : v3.mad(a, d, Math.min(1, Math.max(0, v3.dot(v3.sub(p, a), d) / l)));
};

function closestBetweenSegments(p1: Vec3, q1: Vec3, p2: Vec3, q2: Vec3): [Vec3, Vec3] {
  const d1 = v3.sub(q1, p1), d2 = v3.sub(q2, p2), r = v3.sub(p1, p2);
  const a = v3.dot(d1, d1), e = v3.dot(d2, d2), f = v3.dot(d2, r), c = v3.dot(d1, r), b = v3.dot(d1, d2);
  const den = a * e - b * b;
  let s = den > 1e-12 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0.5;
  let t = e > 1e-12 ? (b * s + f) / e : 0;
  if (t < 0 || t > 1) { t = Math.min(1, Math.max(0, t)); s = a > 1e-12 ? Math.min(1, Math.max(0, (b * t - c) / a)) : 0; }
  return [v3.mad(p1, d1, s), v3.mad(p2, d2, t)];
}

/** Where a ray enters a hull, or where it leaves it when it starts inside. */
export function rayHull(r: Ray, h: Hull): { t: number; n: Vec3 } | null {
  let enter = -Infinity, leave = Infinity;
  let first: Vec3 = [0, 1, 0], last: Vec3 = [0, 1, 0];
  for (const [i, n] of h.normals.entries()) {
    const d = v3.dot(n, r.dir), gap = v3.dot(n, v3.sub(h.verts[h.faces[i]![0]!]!, r.origin));
    if (Math.abs(d) < 1e-12) { if (gap < 0) return null; continue; }
    const t = gap / d;
    if (d < 0) { if (t > enter) { enter = t; first = n; } } else if (t < leave) { leave = t; last = n; }
  }
  if (enter > leave || leave < 1e-6) return null;
  return enter > 1e-6 ? { t: enter, n: first } : { t: leave, n: last };
}

/** Signed distance of a point to a hull, the closest surface point, and the outward direction. */
function pointHull(p: Vec3, h: Hull): { d: number; q: Vec3; n: Vec3 } {
  let best = -Infinity;
  let face = 0;
  for (let i = 0; i < h.faces.length; i++) {
    const d = v3.dot(h.normals[i]!, v3.sub(p, h.verts[h.faces[i]![0]!]!));
    if (d > best) { best = d; face = i; }
  }
  if (best <= 0) return { d: best, q: v3.mad(p, h.normals[face]!, -best), n: h.normals[face]! };
  let near: Vec3 | null = null;
  let nd = Infinity;
  for (let i = 0; i < h.faces.length; i++) {
    const n = h.normals[i]!;
    const f = h.faces[i]!;
    const d = v3.dot(n, v3.sub(p, h.verts[f[0]!]!));
    if (d <= 0 || d >= nd) continue;
    const proj = v3.mad(p, n, -d);
    let q = proj;
    let out = false;
    let ed = Infinity;
    for (let k = 0; k < f.length; k++) {
      const a = h.verts[f[k]!]!, b = h.verts[f[(k + 1) % f.length]!]!;
      if (v3.dot(v3.cross(v3.sub(b, a), v3.sub(proj, a)), n) >= 0) continue;
      out = true;
      const c = closestOnSegment(p, a, b);
      const l = v3.dist(p, c);
      if (l < ed) { ed = l; q = c; }
    }
    const l = out ? ed : d;
    if (l < nd) { nd = l; near = q; }
  }
  return { d: nd, q: near!, n: v3.norm(v3.sub(p, near!)) };
}

const roundHull = (center: Vec3, radius: number, h: Hull): Contact | null => {
  const r = pointHull(center, h);
  return r.d < radius ? { point: r.q, normal: v3.scale(r.n, -1), depth: radius - r.d } : null;
};

const range = (verts: Vec3[], n: Vec3): [number, number] => {
  let lo = Infinity, hi = -Infinity;
  for (const v of verts) { const d = v3.dot(v, n); if (d < lo) lo = d; if (d > hi) hi = d; }
  return [lo, hi];
};

function clip(poly: Vec3[], n: Vec3, d: number): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
    const da = v3.dot(n, a) - d, db = v3.dot(n, b) - d;
    if (da <= 0) out.push(a);
    if (da * db < 0) out.push(v3.lerp(a, b, da / (da - db)));
  }
  return out;
}

/** For each edge the normals of its two faces and their cross product, nine numbers in a row. */
function arcs(h: Hull): Float64Array {
  const out = new Float64Array(h.sides.length * 9);
  for (const [i, [p, q]] of h.sides.entries()) { const x = h.normals[p]!, y = h.normals[q]!; out.set(x, i * 9); out.set(y, i * 9 + 3); out.set(v3.cross(y, x), i * 9 + 6); }
  return out;
}

/** The arc of edge i crosses that of edge j of the other hull, whose normals count with the opposite sign. */
function crossing(a: Float64Array, i: number, b: Float64Array, j: number): boolean {
  const x = a[i + 6]!, y = a[i + 7]!, z = a[i + 8]!;
  const cba = b[j]! * x + b[j + 1]! * y + b[j + 2]! * z, dba = b[j + 3]! * x + b[j + 4]! * y + b[j + 5]! * z;
  if (cba * dba >= 0) return false;
  const u = b[j + 6]!, v = b[j + 7]!, w = b[j + 8]!;
  const adc = a[i]! * u + a[i + 1]! * v + a[i + 2]! * w, bdc = a[i + 3]! * u + a[i + 4]! * v + a[i + 5]! * w;
  return adc * bdc < 0 && cba * bdc < 0;
}

/** Separating axis test with face clipping. `flat` marks b as a two-sided triangle. */
function hullHull(a: Hull, b: Hull): Contact[] {
  let best = -Infinity;
  let kind: 'a' | 'b' | 'edge' = 'a';
  let face = 0;
  let axis: Vec3 = [0, 1, 0];
  for (const [h, o, k] of [[a, b, 'a'], [b, a, 'b']] as const) {
    for (let i = 0; i < h.faces.length; i++) {
      const n = h.normals[i]!;
      const s = range(o.verts, n)[0] - v3.dot(n, h.verts[h.faces[i]![0]!]!);
      if (s > 0) return [];
      if (s > best + 1e-5) { best = s; kind = k; face = i; axis = n; }
    }
  }
  const ca = v3.scale(a.verts.reduce<Vec3>((s, v) => v3.add(s, v), [0, 0, 0]), 1 / a.verts.length);
  const cb = v3.scale(b.verts.reduce<Vec3>((s, v) => v3.add(s, v), [0, 0, 0]), 1 / b.verts.length);
  const tested = new Set<string>();
  // Between closed hulls, only edges that form a face of the Minkowski difference can be closest to each other: those whose arcs
  // between the normals of their faces cross on the unit sphere. Two triangles are not closed.
  const closed = a.faces.length > 3 && b.faces.length > 3;
  const arcsA = closed ? arcs(a) : null, arcsB = closed ? arcs(b) : null;
  for (let ia = 0; ia < a.edges.length; ia++) {
    const [i, j] = a.edges[ia]!, da = v3.sub(a.verts[j]!, a.verts[i]!);
    const out = closed ? v3.add(a.normals[a.sides[ia]![0]]!, a.normals[a.sides[ia]![1]]!) : v3.sub(cb, ca);
    for (let ib = 0; ib < b.edges.length; ib++) {
      if (arcsA && arcsB && !crossing(arcsA, ia * 9, arcsB, ib * 9)) continue;
      const [k, l] = b.edges[ib]!;
      let n = v3.cross(da, v3.sub(b.verts[l]!, b.verts[k]!));
      const len = v3.len(n);
      if (len < 1e-9 * (v3.len(da) || 1)) continue;
      n = v3.scale(n, 1 / len);
      if (v3.dot(n, out) < 0) n = v3.scale(n, -1);
      const key = n.map((x) => Math.round(x * 1000)).join();
      if (tested.has(key)) continue;
      tested.add(key);
      const s = range(b.verts, n)[0] - range(a.verts, n)[1];
      if (s > 0) return [];
      // Face contacts give a full manifold, so an edge axis has to be clearly better.
      if (s > best * 0.9 + 1e-4 && s > best + 1e-4) { best = s; kind = 'edge'; axis = n; }
    }
  }
  if (kind === 'edge') {
    const pick = (h: Hull, n: Vec3): [Vec3, Vec3] => {
      let e = h.edges[0]!;
      let m = -Infinity;
      for (const c of h.edges) { const d = v3.dot(h.verts[c[0]]!, n) + v3.dot(h.verts[c[1]]!, n); if (d > m) { m = d; e = c; } }
      return [h.verts[e[0]]!, h.verts[e[1]]!];
    };
    const [p, q] = closestBetweenSegments(...pick(a, axis), ...pick(b, v3.scale(axis, -1)));
    return [{ point: v3.lerp(p, q, 0.5), normal: axis, depth: -best }];
  }
  const [ref, inc] = kind === 'a' ? [a, b] : [b, a];
  const n = ref.normals[face]!;
  let other = 0;
  let least = Infinity;
  for (let i = 0; i < inc.faces.length; i++) { const d = v3.dot(inc.normals[i]!, n); if (d < least) { least = d; other = i; } }
  let poly = inc.faces[other]!.map((i) => inc.verts[i]!);
  const f = ref.faces[face]!;
  for (let i = 0; i < f.length && poly.length; i++) {
    const p = ref.verts[f[i]!]!, q = ref.verts[f[(i + 1) % f.length]!]!;
    const side = v3.norm(v3.cross(v3.sub(q, p), n));
    poly = clip(poly, side, v3.dot(side, p));
  }
  const d = v3.dot(n, ref.verts[f[0]!]!);
  const normal = kind === 'a' ? n : v3.scale(n, -1);
  const out = poly.map((p) => ({ p, s: v3.dot(n, p) - d })).filter((x) => x.s <= 0).map(({ p, s }): Contact => ({ point: v3.mad(p, n, -s / 2), normal, depth: -s }));
  return reduce(out);
}

/** At most four points, or five on a face. */
function reduce(c: Contact[]): Contact[] {
  if (c.length <= 4) return c;
  const n = c[0]!.normal;
  if (c.every((x) => v3.dot(x.normal, n) > 0.999)) {
    // The outermost points of the face. They stay the same from step to step, whatever small differences the depths have, and a stack
    // only comes to rest on contacts that last. The directions are turned a little, so that no two corners of a regular face tie.
    const u = v3.norm(v3.cross(n, Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), w = v3.cross(n, u);
    const out = new Set([0.31, 1.88, 3.45, 5.02].map((a) => { const d = v3.mad(v3.scale(u, Math.cos(a)), w, Math.sin(a)); return c.reduce((m, x) => (v3.dot(x.point, d) > v3.dot(m.point, d) + 1e-5 ? x : m)); }));
    const deepest = c.reduce((m, x) => (x.depth > m.depth ? x : m));
    if ([...out].every((x) => x.depth < deepest.depth * 0.8)) out.add(deepest);
    return [...out];
  }
  // The deepest, then those that span the largest area.
  const out = [c.reduce((m, x) => (x.depth > m.depth ? x : m))];
  while (out.length < 4) out.push(c.filter((x) => !out.includes(x)).reduce((m, x) => { const d = (y: Contact): number => Math.min(...out.map((o) => v3.dist(o.point, y.point))); return d(x) > d(m) ? x : m; }));
  return out;
}

const triangleHull = (t: [Vec3, Vec3, Vec3]): Hull => finish(t, [[0, 1, 2], [2, 1, 0]]);
const flip = (c: Contact[]): Contact[] => c.map((x) => ({ ...x, normal: v3.scale(x.normal, -1) }));

/** Contacts between two world-space shapes. */
export function collide(a: Shape, b: Shape): Contact[] {
  if (a.kind === 'mesh') {
    if (b.kind === 'mesh') return [];
    return flip(collide(b, a));
  }
  if (b.kind === 'mesh') {
    const out: Contact[] = [];
    for (const i of b.bvh.query(shapeBounds(a))) {
      const t = b.bvh.triangle(i);
      const h = triangleHull(t);
      if (v3.len(h.normals[0]!) < 0.5) continue;
      for (const c of collide(a, { kind: 'hull', hull: h })) {
        // Triangles are one-sided: push out along the face normal, never through the surface.
        if (v3.dot(c.normal, h.normals[0]!) < 0.05) out.push(c);
      }
    }
    return reduce(out);
  }
  if (a.kind === 'hull') {
    if (b.kind === 'hull') return hullHull(a.hull, b.hull);
    return flip(collide(b, a));
  }
  const pa = a.kind === 'sphere' ? [a.center, a.center] as const : [a.a, a.b] as const;
  if (b.kind === 'hull') {
    if (a.kind === 'sphere') { const c = roundHull(a.center, a.radius, b.hull); return c ? [c] : []; }
    // The distance to a convex set is convex along the segment: search its minimum, and test both ends for a stable manifold.
    let lo = 0, hi = 1;
    for (let i = 0; i < 24; i++) {
      const x = lo + (hi - lo) / 3, y = hi - (hi - lo) / 3;
      if (pointHull(v3.lerp(a.a, a.b, x), b.hull).d < pointHull(v3.lerp(a.a, a.b, y), b.hull).d) hi = y; else lo = x;
    }
    const m = (lo + hi) / 2;
    return [0, 1, ...(m > 0.02 && m < 0.98 ? [m] : [])].map((t) => roundHull(v3.lerp(a.a, a.b, t), a.radius, b.hull)).filter((c) => c !== null);
  }
  const pb = b.kind === 'sphere' ? [b.center, b.center] as const : [b.a, b.b] as const;
  const [p, q] = closestBetweenSegments(pa[0], pa[1], pb[0], pb[1]);
  const d = v3.dist(p, q);
  if (d >= a.radius + b.radius) return [];
  const n: Vec3 = d > 1e-9 ? v3.scale(v3.sub(q, p), 1 / d) : [0, 1, 0];
  return [{ point: v3.mad(p, n, a.radius - (a.radius + b.radius - d) / 2), normal: n, depth: a.radius + b.radius - d }];
}

/** True when the point lies in the shape. Used by the regions of Table 35. */
export function contains(s: Shape, p: Vec3): boolean {
  if (s.kind === 'sphere') return v3.dist(p, s.center) <= s.radius;
  if (s.kind === 'capsule') return v3.dist(p, closestOnSegment(p, s.a, s.b)) <= s.radius;
  if (s.kind === 'hull') return s.hull.faces.every((f, i) => v3.dot(s.hull.normals[i]!, v3.sub(p, s.hull.verts[f[0]!]!)) <= 1e-9);
  return false;
}
