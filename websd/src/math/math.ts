// Column-major 4x4 matrices, xyzw quaternions, right-handed coordinates: the glTF 2.0 conventions.

export type Vec3 = [number, number, number];
export type Vec4 = [number, number, number, number];
export type Quat = Vec4;
export type Mat4 = Float32Array;

export const v3 = {
  add: (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s],
  mul: (a: Vec3, b: Vec3): Vec3 => [a[0] * b[0], a[1] * b[1], a[2] * b[2]],
  /** a + b * s */
  mad: (a: Vec3, b: Vec3, s: number): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s],
  dot: (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a: Vec3): number => Math.hypot(a[0], a[1], a[2]),
  dist: (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
  norm: (a: Vec3): Vec3 => {
    const l = Math.hypot(a[0], a[1], a[2]);
    return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
  },
  lerp: (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
};

export const quat = {
  identity: (): Quat => [0, 0, 0, 1],
  mul: (a: Quat, b: Quat): Quat => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ],
  conj: (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]],
  norm: (q: Quat): Quat => {
    const l = Math.hypot(q[0], q[1], q[2], q[3]);
    return l > 1e-12 ? [q[0] / l, q[1] / l, q[2] / l, q[3] / l] : [0, 0, 0, 1];
  },
  axisAngle: (axis: Vec3, angle: number): Quat => {
    const a = v3.norm(axis);
    const s = Math.sin(angle / 2);
    return [a[0] * s, a[1] * s, a[2] * s, Math.cos(angle / 2)];
  },
  /** Shortest rotation that takes one unit vector to another. */
  between: (a: Vec3, b: Vec3): Quat => {
    const d = v3.dot(a, b);
    if (d < -0.999999) return quat.axisAngle(v3.cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]), Math.PI);
    return quat.norm([...v3.cross(a, b), 1 + d]);
  },
  rotate: (q: Quat, v: Vec3): Vec3 => {
    const u: Vec3 = [q[0], q[1], q[2]];
    const t = v3.scale(v3.cross(u, v), 2);
    return v3.add(v3.mad(v, t, q[3]), v3.cross(u, t));
  },
  slerp: (a: Quat, b: Quat, t: number): Quat => {
    let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    const s = d < 0 ? -1 : 1;
    d *= s;
    let wa = 1 - t;
    let wb = t * s;
    if (d < 0.9995) {
      const th = Math.acos(d);
      const sn = Math.sin(th);
      wa = Math.sin((1 - t) * th) / sn;
      wb = (Math.sin(t * th) / sn) * s;
    }
    return quat.norm([a[0] * wa + b[0] * wb, a[1] * wa + b[1] * wb, a[2] * wa + b[2] * wb, a[3] * wa + b[3] * wb]);
  },
  /** Rotation whose columns are the orthonormal axes x, y, z. */
  fromAxes: (x: Vec3, y: Vec3, z: Vec3): Quat => {
    const tr = x[0] + y[1] + z[2];
    if (tr > 0) {
      const s = Math.sqrt(tr + 1) * 2;
      return quat.norm([(y[2] - z[1]) / s, (z[0] - x[2]) / s, (x[1] - y[0]) / s, s / 4]);
    }
    if (x[0] > y[1] && x[0] > z[2]) {
      const s = Math.sqrt(1 + x[0] - y[1] - z[2]) * 2;
      return quat.norm([s / 4, (y[0] + x[1]) / s, (z[0] + x[2]) / s, (y[2] - z[1]) / s]);
    }
    if (y[1] > z[2]) {
      const s = Math.sqrt(1 + y[1] - x[0] - z[2]) * 2;
      return quat.norm([(y[0] + x[1]) / s, s / 4, (z[1] + y[2]) / s, (z[0] - x[2]) / s]);
    }
    const s = Math.sqrt(1 + z[2] - x[0] - y[1]) * 2;
    return quat.norm([(z[0] + x[2]) / s, (z[1] + y[2]) / s, s / 4, (x[1] - y[0]) / s]);
  },
};

export interface Trs {
  t: Vec3;
  r: Quat;
  s: Vec3;
}

export const m4 = {
  identity: (): Mat4 => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
  from: (a: ArrayLike<number>): Mat4 => Float32Array.from(a),
  mul: (a: Mat4, b: Mat4, out: Mat4 = new Float32Array(16)): Mat4 => {
    const r = out === a || out === b ? new Float32Array(16) : out;
    for (let c = 0; c < 4; c++) {
      const x = b[c * 4]!, y = b[c * 4 + 1]!, z = b[c * 4 + 2]!, w = b[c * 4 + 3]!;
      for (let i = 0; i < 4; i++) r[c * 4 + i] = a[i]! * x + a[4 + i]! * y + a[8 + i]! * z + a[12 + i]! * w;
    }
    if (r !== out) out.set(r);
    return out;
  },
  compose: (t: Vec3, q: Quat, s: Vec3, o: Mat4 = new Float32Array(16)): Mat4 => {
    const [x, y, z, w] = q;
    o[0] = (1 - 2 * (y * y + z * z)) * s[0]; o[1] = 2 * (x * y + w * z) * s[0]; o[2] = 2 * (x * z - w * y) * s[0]; o[3] = 0;
    o[4] = 2 * (x * y - w * z) * s[1]; o[5] = (1 - 2 * (x * x + z * z)) * s[1]; o[6] = 2 * (y * z + w * x) * s[1]; o[7] = 0;
    o[8] = 2 * (x * z + w * y) * s[2]; o[9] = 2 * (y * z - w * x) * s[2]; o[10] = (1 - 2 * (x * x + y * y)) * s[2]; o[11] = 0;
    o[12] = t[0]; o[13] = t[1]; o[14] = t[2]; o[15] = 1;
    return o;
  },
  decompose: (m: Mat4): Trs => {
    let x: Vec3 = [m[0]!, m[1]!, m[2]!];
    let y: Vec3 = [m[4]!, m[5]!, m[6]!];
    let z: Vec3 = [m[8]!, m[9]!, m[10]!];
    const s: Vec3 = [v3.len(x), v3.len(y), v3.len(z)];
    if (v3.dot(v3.cross(x, y), z) < 0) s[0] = -s[0];
    x = v3.scale(x, 1 / (s[0] || 1));
    y = v3.scale(y, 1 / (s[1] || 1));
    z = v3.scale(z, 1 / (s[2] || 1));
    return { t: [m[12]!, m[13]!, m[14]!], r: quat.fromAxes(x, y, z), s };
  },
  invert: (m: Mat4, out: Mat4 = new Float32Array(16)): Mat4 => {
    const a = Array.from(m) as number[];
    const b0 = a[0]! * a[5]! - a[1]! * a[4]!, b1 = a[0]! * a[6]! - a[2]! * a[4]!, b2 = a[0]! * a[7]! - a[3]! * a[4]!;
    const b3 = a[1]! * a[6]! - a[2]! * a[5]!, b4 = a[1]! * a[7]! - a[3]! * a[5]!, b5 = a[2]! * a[7]! - a[3]! * a[6]!;
    const b6 = a[8]! * a[13]! - a[9]! * a[12]!, b7 = a[8]! * a[14]! - a[10]! * a[12]!, b8 = a[8]! * a[15]! - a[11]! * a[12]!;
    const b9 = a[9]! * a[14]! - a[10]! * a[13]!, b10 = a[9]! * a[15]! - a[11]! * a[13]!, b11 = a[10]! * a[15]! - a[11]! * a[14]!;
    const det = b0 * b11 - b1 * b10 + b2 * b9 + b3 * b8 - b4 * b7 + b5 * b6;
    if (Math.abs(det) < 1e-30) return out.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), out;
    const d = 1 / det;
    out[0] = (a[5]! * b11 - a[6]! * b10 + a[7]! * b9) * d;
    out[1] = (a[2]! * b10 - a[1]! * b11 - a[3]! * b9) * d;
    out[2] = (a[13]! * b5 - a[14]! * b4 + a[15]! * b3) * d;
    out[3] = (a[10]! * b4 - a[9]! * b5 - a[11]! * b3) * d;
    out[4] = (a[6]! * b8 - a[4]! * b11 - a[7]! * b7) * d;
    out[5] = (a[0]! * b11 - a[2]! * b8 + a[3]! * b7) * d;
    out[6] = (a[14]! * b2 - a[12]! * b5 - a[15]! * b1) * d;
    out[7] = (a[8]! * b5 - a[10]! * b2 + a[11]! * b1) * d;
    out[8] = (a[4]! * b10 - a[5]! * b8 + a[7]! * b6) * d;
    out[9] = (a[1]! * b8 - a[0]! * b10 - a[3]! * b6) * d;
    out[10] = (a[12]! * b4 - a[13]! * b2 + a[15]! * b0) * d;
    out[11] = (a[9]! * b2 - a[8]! * b4 - a[11]! * b0) * d;
    out[12] = (a[5]! * b7 - a[4]! * b9 - a[6]! * b6) * d;
    out[13] = (a[0]! * b9 - a[1]! * b7 + a[2]! * b6) * d;
    out[14] = (a[13]! * b1 - a[12]! * b3 - a[14]! * b0) * d;
    out[15] = (a[8]! * b3 - a[9]! * b1 + a[10]! * b0) * d;
    return out;
  },
  /** Inverse transpose of the upper 3x3, for normals. */
  normal: (m: Mat4): Float32Array => {
    const i = m4.invert(m);
    return new Float32Array([i[0]!, i[4]!, i[8]!, i[1]!, i[5]!, i[9]!, i[2]!, i[6]!, i[10]!]);
  },
  perspective: (yfov: number, aspect: number, near: number, far?: number): Mat4 => {
    const f = 1 / Math.tan(yfov / 2);
    const o = new Float32Array(16);
    o[0] = f / aspect; o[5] = f; o[11] = -1;
    if (far === undefined || !Number.isFinite(far)) { o[10] = -1; o[14] = -2 * near; }
    else { o[10] = (far + near) / (near - far); o[14] = (2 * far * near) / (near - far); }
    return o;
  },
  orthographic: (xmag: number, ymag: number, near: number, far: number): Mat4 => {
    const o = new Float32Array(16);
    o[0] = 1 / xmag; o[5] = 1 / ymag; o[10] = 2 / (near - far); o[14] = (far + near) / (near - far); o[15] = 1;
    return o;
  },
  /** World matrix of a camera (or light) at eye that looks along -Z at target. */
  lookAt: (eye: Vec3, target: Vec3, up: Vec3 = [0, 1, 0]): Mat4 => {
    const z = v3.norm(v3.sub(eye, target));
    let x = v3.norm(v3.cross(up, z));
    if (v3.len(x) < 1e-6) x = v3.norm(v3.cross([0, 0, 1], z));
    if (v3.len(x) < 1e-6) x = [1, 0, 0];
    const y = v3.cross(z, x);
    return new Float32Array([...x, 0, ...y, 0, ...z, 0, ...eye, 1]);
  },
  point: (m: Mat4, p: Vec3): Vec3 => [
    m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!,
    m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!,
    m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2] + m[14]!,
  ],
  dir: (m: Mat4, p: Vec3): Vec3 => [
    m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2],
    m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2],
    m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2],
  ],
  /** Homogeneous transform with the clip-space w kept. */
  clip: (m: Mat4, p: Vec3): Vec4 => [
    m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!,
    m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!,
    m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2] + m[14]!,
    m[3]! * p[0] + m[7]! * p[1] + m[11]! * p[2] + m[15]!,
  ],
  pos: (m: Mat4): Vec3 => [m[12]!, m[13]!, m[14]!],
};

export interface Aabb {
  min: Vec3;
  max: Vec3;
}

export const aabb = {
  empty: (): Aabb => ({ min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }),
  valid: (b: Aabb): boolean => b.min[0] <= b.max[0],
  add: (b: Aabb, p: Vec3): void => {
    for (let i = 0; i < 3; i++) {
      if (p[i]! < b.min[i]!) b.min[i] = p[i]!;
      if (p[i]! > b.max[i]!) b.max[i] = p[i]!;
    }
  },
  corners: (b: Aabb): Vec3[] => {
    const o: Vec3[] = [];
    for (let i = 0; i < 8; i++) o.push([i & 1 ? b.max[0] : b.min[0], i & 2 ? b.max[1] : b.min[1], i & 4 ? b.max[2] : b.min[2]]);
    return o;
  },
  union: (a: Aabb, b: Aabb): void => {
    if (!aabb.valid(b)) return;
    aabb.add(a, b.min);
    aabb.add(a, b.max);
  },
  transform: (b: Aabb, m: Mat4): Aabb => {
    const o = aabb.empty();
    if (aabb.valid(b)) for (const c of aabb.corners(b)) aabb.add(o, m4.point(m, c));
    return o;
  },
  center: (b: Aabb): Vec3 => v3.scale(v3.add(b.min, b.max), 0.5),
  size: (b: Aabb): Vec3 => v3.sub(b.max, b.min),
};

/** Half-spaces of a view volume: a point is inside when n · p + d >= 0 for all of them. */
export const frustum = {
  planes: (vp: Mat4): Vec4[] => [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]].map(([r, s]) => [0, 4, 8, 12].map((c) => vp[c + 3]! + s! * vp[c + r!]!) as Vec4),
  /** False when the box is outside for certain. With `sweep`, everything behind the box in that direction counts too, such as its shadow. */
  sees: (planes: Vec4[], b: Aabb, sweep?: Vec3): boolean => !aabb.valid(b) || planes.every((p) => p[0] * (p[0] > 0 ? b.max[0] : b.min[0]) + p[1] * (p[1] > 0 ? b.max[1] : b.min[1]) + p[2] * (p[2] > 0 ? b.max[2] : b.min[2]) + p[3] >= 0
    || (!!sweep && p[0] * sweep[0] + p[1] * sweep[1] + p[2] * sweep[2] > 0)),
};

export interface Ray {
  origin: Vec3;
  dir: Vec3;
}

export function rayAabb(r: Ray, b: Aabb): number | null {
  let t0 = 0;
  let t1 = Infinity;
  for (let i = 0; i < 3; i++) {
    const d = r.dir[i]!;
    const o = r.origin[i]!;
    if (Math.abs(d) < 1e-12) {
      if (o < b.min[i]! || o > b.max[i]!) return null;
      continue;
    }
    let a = (b.min[i]! - o) / d;
    let c = (b.max[i]! - o) / d;
    if (a > c) [a, c] = [c, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, c);
    if (t0 > t1) return null;
  }
  return t0;
}

/** Two-sided Möller–Trumbore intersection; returns the ray parameter. */
export function rayTriangle(r: Ray, a: Vec3, b: Vec3, c: Vec3): number | null {
  const e1 = v3.sub(b, a);
  const e2 = v3.sub(c, a);
  const p = v3.cross(r.dir, e2);
  const det = v3.dot(e1, p);
  if (Math.abs(det) < 1e-14) return null;
  const inv = 1 / det;
  const s = v3.sub(r.origin, a);
  const u = v3.dot(s, p) * inv;
  if (u < 0 || u > 1) return null;
  const q = v3.cross(s, e1);
  const v = v3.dot(r.dir, q) * inv;
  if (v < 0 || u + v > 1) return null;
  const t = v3.dot(e2, q) * inv;
  return t > 1e-6 ? t : null;
}

export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
