// Rigid-body simulation for the physics objects of clause 8.2 (Tables 65 and 66): sequential impulses at a fixed time step.
import { aabb, quat, v3 } from '../math/math.ts';
import type { Aabb, Quat, Vec3 } from '../math/math.ts';
import { collide, shapeBounds, transformShape } from './shapes.ts';
import type { Contact, Hull, Shape } from './shapes.ts';

export interface BodyParams {
  mass: number; useGravity: boolean; restitution: number; staticFriction: number; dynamicFriction: number; linearDamping: number; angularDamping: number; precise: boolean;
}

export interface WorldParams { gravity: number; frameRate: number; bounceThreshold: number; highPrecision: boolean }

/** Defaults of Table 65. */
export const DEFAULT_WORLD: WorldParams = { gravity: -9.81, frameRate: 50, bounceThreshold: 1, highPrecision: false };

type M3 = [number, number, number, number, number, number, number, number, number]; // row-major

const mulM3 = (m: M3, v: Vec3): Vec3 => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];

function invertM3(m: M3): M3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  const s = Math.abs(det) > 1e-30 ? 1 / det : 0;
  return [(e * i - f * h) * s, (c * h - b * i) * s, (b * f - c * e) * s, (f * g - d * i) * s, (a * i - c * g) * s, (c * d - a * f) * s, (d * h - e * g) * s, (b * g - a * h) * s, (a * e - b * d) * s];
}

/** Volume, centre of mass and inertia (unit density, about the centre of mass) of a closed hull. */
export function hullMass(h: Hull): { volume: number; center: Vec3; inertia: M3 } {
  let vol = 0;
  let c: Vec3 = [0, 0, 0];
  const s = [0, 0, 0, 0, 0, 0]; // xx yy zz xy xz yz second moments
  for (const f of h.faces) for (let i = 1; i + 1 < f.length; i++) {
    const [p, q, r] = [h.verts[f[0]!]!, h.verts[f[i]!]!, h.verts[f[i + 1]!]!];
    const d = v3.dot(p, v3.cross(q, r));
    vol += d / 6;
    c = v3.mad(c, v3.add(v3.add(p, q), r), d / 24);
    const m = (a: number, b: number): number => (d / 120) * (2 * (p[a]! * p[b]! + q[a]! * q[b]! + r[a]! * r[b]!) + p[a]! * q[b]! + p[b]! * q[a]! + p[a]! * r[b]! + p[b]! * r[a]! + q[a]! * r[b]! + q[b]! * r[a]!);
    [[0, 0], [1, 1], [2, 2], [0, 1], [0, 2], [1, 2]].forEach(([a, b], k) => { s[k] = s[k]! + m(a!, b!); });
  }
  if (!(vol > 0)) return { volume: 0, center: [0, 0, 0], inertia: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
  const g = v3.scale(c, 1 / vol);
  const xx = s[0]! - vol * g[0] * g[0], yy = s[1]! - vol * g[1] * g[1], zz = s[2]! - vol * g[2] * g[2];
  const xy = s[3]! - vol * g[0] * g[1], xz = s[4]! - vol * g[0] * g[2], yz = s[5]! - vol * g[1] * g[2];
  return { volume: vol, center: g, inertia: [yy + zz, -xy, -xz, -xy, xx + zz, -yz, -xz, -yz, xx + yy] };
}

function shapeMass(s: Shape): ReturnType<typeof hullMass> {
  if (s.kind === 'hull') return hullMass(s.hull);
  if (s.kind === 'mesh') return { volume: 0, center: [0, 0, 0], inertia: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
  const r = s.radius;
  const ball = (4 / 3) * Math.PI * r ** 3;
  if (s.kind === 'sphere') { const i = 0.4 * ball * r * r; return { volume: ball, center: s.center, inertia: [i, 0, 0, 0, i, 0, 0, 0, i] }; }
  const l = v3.dist(s.a, s.b);
  const cyl = Math.PI * r * r * l;
  const along = 0.5 * cyl * r * r + 0.4 * ball * r * r;
  const across = cyl * (r * r / 4 + (l * l) / 12) + ball * (0.4 * r * r + (l * l) / 4 + (3 / 8) * l * r);
  const u = v3.norm(v3.sub(s.b, s.a));
  const e = (a: number, b: number): number => (a === b ? across : 0) + (along - across) * u[a]! * u[b]!;
  return { volume: ball + cyl, center: v3.lerp(s.a, s.b, 0.5), inertia: [e(0, 0), e(0, 1), e(0, 2), e(1, 0), e(1, 1), e(1, 2), e(2, 0), e(2, 1), e(2, 2)] };
}

export class Body {
  readonly id: number;
  /** Shapes in body space, or in world space for static meshes. */
  readonly shapes: Shape[];
  readonly params: BodyParams | null;
  /** Node pose. The centre of mass is at `pos + rot * com`. */
  pos: Vec3;
  rot: Quat;
  velocity: Vec3 = [0, 0, 0];
  angular: Vec3 = [0, 0, 0];
  readonly com: Vec3 = [0, 0, 0];
  readonly invMass: number;
  private readonly invInertia: M3;
  /** Moved by something other than the simulation in this step (animation, manipulation). */
  kinematic = false;
  /** Pulled by a hand: it does not bounce. */
  held = false;
  asleep = false;
  still = 0;
  /** Pseudo-velocities that only push overlapping bodies apart, so that the correction adds no energy. */
  push: Vec3 = [0, 0, 0];
  turn: Vec3 = [0, 0, 0];
  world: Shape[] = [];
  bounds: Aabb = aabb.empty();

  constructor(id: number, shapes: Shape[], pos: Vec3, rot: Quat, params: BodyParams | null) {
    this.id = id;
    this.shapes = shapes;
    this.pos = pos;
    this.rot = rot;
    this.params = params;
    this.invMass = params && params.mass > 0 ? 1 / params.mass : 0;
    const parts = shapes.map(shapeMass);
    const volume = parts.reduce((n, p) => n + p.volume, 0);
    if (volume > 0) this.com = v3.scale(parts.reduce<Vec3>((c, p) => v3.mad(c, p.center, p.volume), [0, 0, 0]), 1 / volume);
    const I: M3 = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const p of parts) {
      const d = v3.sub(p.center, this.com);
      const dd = v3.dot(d, d);
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) I[a * 3 + b] = I[a * 3 + b]! + p.inertia[a * 3 + b]! + p.volume * ((a === b ? dd : 0) - d[a]! * d[b]!);
    }
    const density = volume > 0 ? 1 / this.invMass / volume : 0;
    this.invInertia = this.invMass && volume > 0 ? invertM3(I.map((x) => x * density) as M3) : [0, 0, 0, 0, 0, 0, 0, 0, 0];
    this.refresh();
  }

  get dynamic(): boolean { return this.invMass > 0 && !this.kinematic; }
  get active(): boolean { return this.dynamic && !this.asleep; }
  get im(): number { return this.active ? this.invMass : 0; }
  center(): Vec3 { return v3.add(this.pos, quat.rotate(this.rot, this.com)); }
  applyInverseInertia(v: Vec3): Vec3 { return this.active ? quat.rotate(this.rot, mulM3(this.invInertia, quat.rotate(quat.conj(this.rot), v))) : [0, 0, 0]; }
  velocityAt(r: Vec3): Vec3 { return v3.add(this.velocity, v3.cross(this.angular, r)); }

  refresh(): void {
    this.world = this.shapes.map((s) => (s.kind === 'mesh' ? s : transformShape(s, (p) => v3.add(this.pos, quat.rotate(this.rot, p)))));
    this.bounds = aabb.empty();
    for (const s of this.world) aabb.union(this.bounds, shapeBounds(s));
  }

  wake(): void { this.asleep = false; this.still = 0; }
}

interface Constraint {
  a: Body; b: Body; ra: Vec3; rb: Vec3; n: Vec3; t: [Vec3, Vec3]; mn: number; mt: [number, number]; bias: number; bounce: number; jn: number; jp: number; jt: [number, number]; mus: number; mud: number; point: Vec3;
}

const overlaps = (a: Aabb, b: Aabb): boolean => a.min[0] <= b.max[0] && a.max[0] >= b.min[0] && a.min[1] <= b.max[1] && a.max[1] >= b.min[1] && a.min[2] <= b.max[2] && a.max[2] >= b.min[2];
export const pairKey = (a: number, b: number): string => (a < b ? `${a},${b}` : `${b},${a}`);

/** A body that something else moves, such as a walking avatar, wakes what it touches. */
const stirs = (mover: Body, sleeper: Body): boolean => mover.kinematic && sleeper.asleep && v3.len(mover.velocity) + v3.len(mover.angular) > 0.01;

export class PhysicsWorld {
  params: WorldParams;
  readonly bodies = new Map<number, Body>();
  /** Pairs that touched since the last call of `takeContacts`, with a contact point. */
  private touched = new Map<string, Vec3>();
  /** Pairs of bodies that are both immobile but whose contact matters for a trigger. */
  watched = new Set<string>();
  private cache = new Map<string, Constraint[]>();
  private accumulator = 0;

  constructor(params: Partial<WorldParams> = {}) { this.params = { ...DEFAULT_WORLD, ...params }; }

  add(b: Body): void { this.bodies.set(b.id, b); }
  remove(id: number): void { this.bodies.delete(id); this.wakeAll(); }
  wakeAll(): void { for (const b of this.bodies.values()) b.wake(); }

  /** Advances by a frame time in fixed steps, so that the result does not depend on the rendering rate. */
  private get stepLength(): number {
    const { frameRate, highPrecision } = this.params;
    return 1 / (Math.max(1, frameRate) * (highPrecision ? 4 : 1) * ([...this.bodies.values()].some((b) => b.params?.precise) ? 2 : 1));
  }

  /** Time that `advance(dt)` is going to simulate: whole steps only. */
  span(dt: number): number { const h = this.stepLength; return Math.floor((this.accumulator + Math.min(dt, 0.25)) / h + 1e-9 / h) * h; }

  advance(dt: number, before?: (h: number) => void): number {
    const h = this.stepLength;
    this.accumulator += Math.min(dt, 0.25);
    let steps = 0;
    while (this.accumulator >= h - 1e-9) { before?.(h); this.step(h); this.accumulator -= h; steps++; }
    return steps;
  }

  takeContacts(): Map<string, Vec3> { const t = this.touched; this.touched = new Map(); return t; }

  step(h: number): void {
    const list = [...this.bodies.values()];
    const { gravity } = this.params;
    for (const b of list) {
      if (!b.active) continue;
      const p = b.params!;
      if (p.useGravity) b.velocity = v3.add(b.velocity, [0, gravity * h, 0]);
      // Table 66: V(t + dt) = V(t) * (1 - damping * dt), clamped to 0.
      b.velocity = v3.scale(b.velocity, Math.max(0, 1 - p.linearDamping * h));
      b.angular = v3.scale(b.angular, Math.max(0, 1 - p.angularDamping * h));
    }
    const constraints: Constraint[] = [];
    const next = new Map<string, Constraint[]>();
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i]!, b = list[j]!;
      const key = pairKey(a.id, b.id);
      const active = a.active || b.active || stirs(a, b) || stirs(b, a);
      if ((!active && !this.watched.has(key)) || !overlaps(a.bounds, b.bounds)) continue;
      const contacts: Contact[] = a.world.flatMap((x) => b.world.flatMap((y) => collide(x, y)));
      if (!contacts.length) continue;
      this.touched.set(key, contacts[0]!.point);
      if (!active) continue;
      for (const [x, y] of [[a, b], [b, a]] as const) if (stirs(y, x) || (x.asleep && y.active && v3.len(y.velocity) + v3.len(y.angular) > 0.1)) x.wake();
      const old = this.cache.get(key) ?? [];
      const cs = contacts.map((c) => this.prepare(a, b, c, h, old));
      next.set(key, cs);
      constraints.push(...cs);
    }
    this.cache = next;
    for (const c of constraints) this.impulse(c, v3.add(v3.add(v3.scale(c.n, c.jn), v3.scale(c.t[0], c.jt[0])), v3.scale(c.t[1], c.jt[1])));
    const iterations = this.params.highPrecision ? 20 : 12;
    for (let k = 0; k < iterations; k++) for (const c of constraints) this.solve(c);
    for (const b of list) {
      if (!b.active) continue;
      const c = v3.mad(b.center(), v3.add(b.velocity, b.push), h);
      const w = v3.add(b.angular, b.turn);
      const dq = quat.mul([w[0] * h * 0.5, w[1] * h * 0.5, w[2] * h * 0.5, 0], b.rot);
      b.rot = quat.norm([b.rot[0] + dq[0], b.rot[1] + dq[1], b.rot[2] + dq[2], b.rot[3] + dq[3]]);
      b.pos = v3.sub(c, quat.rotate(b.rot, b.com));
      b.push = [0, 0, 0];
      b.turn = [0, 0, 0];
      b.refresh();
    }
    this.rest(list, constraints, h);
  }

  /** Puts groups of touching bodies to sleep together, once all of them have been still for half a second. */
  private rest(list: Body[], constraints: Constraint[], h: number): void {
    const parent = new Map<Body, Body>();
    const root = (b: Body): Body => { let r = b; while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!; return r; };
    for (const { a, b } of constraints) {
      for (const x of [a, b]) if (x.active && !parent.has(x)) parent.set(x, x);
      if (a.active && b.active) { const ra = root(a); const rb = root(b); if (ra !== rb) parent.set(ra, rb); }
    }
    const least = new Map<Body, number>();
    for (const b of list) {
      if (!b.active) continue;
      b.still = parent.has(b) && v3.len(b.velocity) < 0.05 && v3.len(b.angular) < 0.08 ? b.still + h : 0;
      if (parent.has(b)) { const r = root(b); least.set(r, Math.min(least.get(r) ?? Infinity, b.still)); }
    }
    const done = [...parent.keys()].filter((b) => (least.get(root(b)) ?? 0) > 0.5);
    for (const b of done) { b.asleep = true; b.velocity = [0, 0, 0]; b.angular = [0, 0, 0]; }
  }

  private prepare(a: Body, b: Body, c: Contact, h: number, old: Constraint[]): Constraint {
    const { point, normal: n, depth } = c;
    const ra = v3.sub(point, a.center()), rb = v3.sub(point, b.center());
    const t0 = v3.norm(Math.abs(n[0]) > 0.7 ? v3.cross(n, [0, 1, 0]) : v3.cross(n, [1, 0, 0]));
    const t: [Vec3, Vec3] = [t0, v3.cross(n, t0)];
    const mass = (d: Vec3): number => {
      const k = a.im + b.im + v3.dot(d, v3.cross(a.applyInverseInertia(v3.cross(ra, d)), ra)) + v3.dot(d, v3.cross(b.applyInverseInertia(v3.cross(rb, d)), rb));
      return k > 0 ? 1 / k : 0;
    };
    // The values of both nodes are combined by their mean (8.2.3 leaves the rule to the application).
    const mix = (k: 'restitution' | 'staticFriction' | 'dynamicFriction'): number => {
      const v = [a.params?.[k], b.params?.[k]].filter((x) => x !== undefined);
      return v.length ? v.reduce((s, x) => s + x, 0) / v.length : k === 'restitution' ? 0 : 0.5;
    };
    const vn = v3.dot(v3.sub(b.velocityAt(rb), a.velocityAt(ra)), n);
    const size = Math.min(...[a, b].map((x) => v3.len(aabb.size(x.bounds))));
    const slop = Math.min(0.005, size * 0.01);
    const warm = old.find((o) => v3.dist(o.point, point) < size * 0.03 && v3.dot(o.n, n) > 0.98);
    return {
      a, b, ra, rb, n, t, mn: mass(n), mt: [mass(t[0]), mass(t[1])], bias: (0.2 / h) * Math.max(0, depth - slop), bounce: -vn > this.params.bounceThreshold && !a.held && !b.held ? -mix('restitution') * vn : 0,
      jn: warm?.jn ?? 0, jp: 0, jt: warm ? [warm.jt[0] * 0.9, warm.jt[1] * 0.9] : [0, 0], mus: mix('staticFriction'), mud: mix('dynamicFriction'), point,
    };
  }

  private impulse(c: Constraint, j: Vec3): void {
    const { a, b } = c;
    if (a.active) { a.velocity = v3.mad(a.velocity, j, -a.im); a.angular = v3.sub(a.angular, a.applyInverseInertia(v3.cross(c.ra, j))); }
    if (b.active) { b.velocity = v3.mad(b.velocity, j, b.im); b.angular = v3.add(b.angular, b.applyInverseInertia(v3.cross(c.rb, j))); }
  }

  private solve(c: Constraint): void {
    let rel = v3.sub(c.b.velocityAt(c.rb), c.a.velocityAt(c.ra));
    // Coulomb friction: hold while the static cone is respected, else slide with the dynamic coefficient.
    const want: [number, number] = [c.jt[0] - v3.dot(rel, c.t[0]) * c.mt[0], c.jt[1] - v3.dot(rel, c.t[1]) * c.mt[1]];
    const len = Math.hypot(...want);
    if (len > c.mus * c.jn) { const s = len > 1e-12 ? (Math.min(c.mud, c.mus || c.mud) * c.jn) / len : 0; want[0] *= s; want[1] *= s; }
    this.impulse(c, v3.add(v3.scale(c.t[0], want[0] - c.jt[0]), v3.scale(c.t[1], want[1] - c.jt[1])));
    c.jt = want;
    rel = v3.sub(c.b.velocityAt(c.rb), c.a.velocityAt(c.ra));
    const jn = Math.max(0, c.jn + (c.bounce - v3.dot(rel, c.n)) * c.mn);
    this.impulse(c, v3.scale(c.n, jn - c.jn));
    c.jn = jn;
    if (!c.bias && !c.jp) return;
    const { a, b } = c;
    const vp = v3.dot(v3.sub(v3.add(b.push, v3.cross(b.turn, c.rb)), v3.add(a.push, v3.cross(a.turn, c.ra))), c.n);
    const jp = Math.max(0, c.jp + (c.bias - vp) * c.mn);
    const j = v3.scale(c.n, jp - c.jp);
    c.jp = jp;
    if (a.active) { a.push = v3.mad(a.push, j, -a.im); a.turn = v3.sub(a.turn, a.applyInverseInertia(v3.cross(c.ra, j))); }
    if (b.active) { b.push = v3.mad(b.push, j, b.im); b.turn = v3.add(b.turn, b.applyInverseInertia(v3.cross(c.rb, j))); }
  }
}
