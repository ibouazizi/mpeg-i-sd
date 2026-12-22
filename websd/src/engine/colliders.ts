// Binds the node-level collision triggers of MPEG_node_interactivity (Tables 52 and 66) to the physics simulation.
import { aabb, m4, quat, rayAabb, v3 } from '../math/math.ts';
import type { Aabb, Mat4, Ray, Vec3 } from '../math/math.ts';
import { TriangleBvh } from '../math/bvh.ts';
import type { Gltf, NodeTrigger, ScenePhysics, TriggerPrimitive } from '../gltf/types.ts';
import { bodyShape, boxHull, collide, contains, convexHull, cylinderHull, rayHull, shapeBounds, transformShape } from '../physics/shapes.ts';
import type { Shape } from '../physics/shapes.ts';
import { Body, pairKey, PhysicsWorld } from '../physics/world.ts';
import { triangles } from './deform.ts';
import type { NodeState, SceneGraph } from './graph.ts';
import type { AccessorStore } from './store.ts';

const vec = (a: number[] | undefined): Vec3 => [a?.[0] ?? 0, a?.[1] ?? 0, a?.[2] ?? 0];

/** Geometry of a trigger primitive (Tables 35 and 36) in the space that it is placed in. */
export function primitiveShape(p: TriggerPrimitive, m: Mat4): Shape {
  const t = p.transformationMatrix ? m4.mul(m, m4.from(p.transformationMatrix)) : m;
  const s = m4.decompose(t).s.map(Math.abs) as Vec3;
  const scale = Math.max(...s);
  const w = p.width ?? 1, h = p.height ?? 1, l = p.length ?? 1, r = p.radius ?? 0.5;
  const at = (x: Vec3): Vec3 => m4.point(t, x);
  switch (p.type ?? 4) {
    case 0: return transformShape({ kind: 'hull', hull: boxHull(vec(p.centroid), [w / 2, h / 2, l / 2]) }, at);
    // A region of a plane. It gets a small thickness so that overlap is defined.
    case 1: return transformShape({ kind: 'hull', hull: boxHull(vec(p.centroid), [w / 2, h / 2, 0.005]) }, at);
    case 2: return transformShape({ kind: 'hull', hull: cylinderHull(vec(p.centroid), r, l) }, at);
    case 3: return transformShape({ kind: 'capsule', a: vec(p.baseCentroid), b: vec(p.topCentroid), radius: r }, at, scale);
    case 4: return transformShape({ kind: 'sphere', center: vec(p.centroid), radius: r }, at, scale);
    default: throw new Error(`trigger primitive type ${p.type} is not defined`);
  }
}

/** The same primitive reduced by its boundary, or null when the whole volume counts (Table 35). */
function inner(p: TriggerPrimitive): TriggerPrimitive | null {
  const b = p.boundary ?? 0;
  if (b <= 0) return null;
  const less = (x: number | undefined, d: number): number => Math.max(0, (x ?? 1) - d);
  return { ...p, width: less(p.width, 2 * b), height: less(p.height, 2 * b), length: less(p.length, 2 * b), radius: less(p.radius ?? 0.5, b) };
}

export function insidePrimitive(p: TriggerPrimitive, m: Mat4, point: Vec3): boolean {
  const i = inner(p);
  return contains(primitiveShape(p, m), point) && !(i && contains(primitiveShape(i, m), point));
}

/** A shape touches the region of a primitive. With a boundary, a shape that is entirely in the hollow core does not. */
export function touchesPrimitive(p: TriggerPrimitive, m: Mat4, shapes: Shape[]): boolean {
  const region = primitiveShape(p, m);
  const i = inner(p);
  const core = i && primitiveShape(i, m);
  return shapes.some((s) => collide(s, region).length > 0 && !(core && corners(s).every((c) => contains(core, c))));
}

const corners = (s: Shape): Vec3[] => {
  if (s.kind === 'hull') return s.hull.verts;
  const b = shapeBounds(s);
  return [0, 1, 2, 3, 4, 5, 6, 7].map((i): Vec3 => [i & 1 ? b.max[0] : b.min[0], i & 2 ? b.max[1] : b.min[1], i & 4 ? b.max[2] : b.min[2]]);
};

export const nodeTrigger = (n: NodeState, type: number): NodeTrigger | undefined => (n.json.extensions?.MPEG_node_interactivity?.triggers as NodeTrigger[] | undefined)?.find((t) => t.type === type);

/** Avatars walk about. A collider that they carry is therefore not a fixed part of the scene, even if it says that it is static. */
const carried = (n: NodeState): boolean => { for (let p: NodeState | null = n; p; p = p.parent) if (p.json.extensions?.MPEG_node_avatar) return true; return false; };
const isFixed = (n: NodeState, t: NodeTrigger): boolean => t.isStatic === true && !carried(n);

/** Speeds in m/s at which a held node follows the hand, at which it leaves it, and from which a move of a node is a jump. */
const MAX_PULL = 25, MAX_THROW = 8, JUMP = 20;

interface Entry { node: NodeState; trigger: NodeTrigger; body: Body; key: string; world: Mat4 }

export class Colliders {
  world: PhysicsWorld | null = null;
  /** The simulation can be paused with the presentation. */
  private entries = new Map<NodeState, Entry>();
  private contacts = new Map<string, Vec3>();
  private json: Gltf = { asset: { version: '2.0' } };
  private readonly store: AccessorStore;
  private readonly graph: SceneGraph;
  private nextId = 0;
  /** Nodes that a user holds: they follow the hand as far as solid things let them, and push others. */
  held = new Set<NodeState>();
  private shapes = new Map<string, Shape[]>();
  /** Changes whenever a fixed collider appears, moves or goes away. */
  version = 0;

  constructor(store: AccessorStore, graph: SceneGraph) { this.store = store; this.graph = graph; }

  rebuild(json: Gltf, physics: ScenePhysics | undefined): void {
    this.json = json;
    const params = {
      gravity: physics?.gravity ?? -9.81, frameRate: physics?.recommendedPhysicsFrameRate ?? 50,
      bounceThreshold: physics?.bounceThreshold ?? 1, highPrecision: physics?.recommendedPhysicsHighPrecision ?? false,
    };
    this.world ??= new PhysicsWorld(params);
    this.world.params = params;
    this.shapes.clear();
    const live = new Set(this.graph.nodes);
    for (const [n, e] of this.entries) if (!live.has(n) || nodeTrigger(n, 0) === undefined || e.key !== this.key(n)) this.drop(n);
  }

  get count(): { bodies: number; dynamic: number; awake: number } {
    const l = [...this.entries.values()].map((e) => e.body);
    return { bodies: l.length, dynamic: l.filter((b) => b.invMass > 0).length, awake: l.filter((b) => b.active).length };
  }

  /** True when the scene has a body for the simulation to move. */
  get simulates(): boolean { return [...this.entries.values()].some((e) => e.body.invMass > 0); }

  private key(n: NodeState): string { return JSON.stringify(nodeTrigger(n, 0) ?? null); }

  private drop(n: NodeState): void {
    const e = this.entries.get(n);
    if (e) { this.world!.remove(e.body.id); this.entries.delete(n); if (isFixed(n, e.trigger)) this.version++; }
  }

  /** Collider geometry in node space with the world scale baked in, or in world space for static meshes. */
  private build(n: NodeState, t: NodeTrigger | undefined, scale: Vec3, still: Mat4 | null): Shape[] | null {
    const out: Shape[] = [];
    const mesh = t?.collider ?? n.json.mesh;
    const place = still ?? m4.compose([0, 0, 0], [0, 0, 0, 1], scale);
    const parts: Vec3[][] = [];
    if (mesh !== undefined) for (const p of this.json.meshes?.[mesh]?.primitives ?? []) {
      const f = this.store.floats(p.attributes.POSITION);
      const tris = f && triangles(this.store, p, f.length / 3);
      if (!f || !tris) return null;
      const pts: Vec3[] = [];
      for (let i = 0; i + 2 < f.length; i += 3) pts.push(m4.point(place, [f[i]!, f[i + 1]!, f[i + 2]!]));
      if (still) out.push({ kind: 'mesh', bvh: new TriangleBvh(pts.flat(), tris) });
      // Primitives can share their vertices, so only those of the triangles count.
      else parts.push([...new Set(tris)].map((i) => pts[i]!));
    }
    for (const pts of t?.physics?.mass && !t.isStatic ? joined(parts) : parts) { const s = bodyShape(pts); if (s) out.push(s); }
    for (const p of t?.primitives ?? []) if (mesh === undefined) out.push(primitiveShape(p, place));
    return out;
  }

  private create(n: NodeState, t: NodeTrigger): Entry | null {
    const { t: pos, r, s } = m4.decompose(n.world);
    const still = isFixed(n, t);
    const shapes = this.build(n, t, s, still ? n.world : null);
    if (!shapes?.length) return null;
    const p = t.isStatic ? null : t.physics;
    const body = new Body(this.nextId++, shapes, still ? [0, 0, 0] : pos, still ? quat.identity() : r, p ? {
      mass: p.mass, useGravity: p.useGravity, restitution: p.restitution, staticFriction: p.staticFriction, dynamicFriction: p.dynamicFriction,
      linearDamping: p.linearDamping ?? 0, angularDamping: p.angularDamping ?? 0, precise: p.needPreciseCollisionDetection ?? false,
    } : staticParams(t));
    const e = { node: n, trigger: t, body, key: this.key(n), world: m4.from(n.world) };
    this.entries.set(n, e);
    this.world!.add(body);
    if (still) this.version++;
    return e;
  }

  /** Runs the simulation for the frame time and writes the poses back to the nodes. */
  update(dt: number): void {
    const w = this.world;
    if (!w) return;
    for (const n of this.graph.nodes) {
      const t = nodeTrigger(n, 0);
      if (!t) continue;
      if (!n.active) { this.drop(n); continue; }
      const e = this.entries.get(n) ?? this.create(n, t);
      if (!e) continue;
      const { body } = e;
      const moved = !same(e.world, n.world);
      if (isFixed(n, t)) {
        if (moved) { this.drop(n); this.create(n, t); }
        continue;
      }
      const wasHeld = body.held;
      body.held = this.held.has(n) && !n.blocked && body.invMass > 0;
      body.kinematic = n.blocked || body.invMass === 0;
      if (body.held) {
        // The hand pulls with the velocity that brings the node to it within this frame. Contacts can still stop the node.
        const span = w.span(dt);
        if (span <= 0) continue;
        const { t: pos, r } = m4.decompose(n.world);
        const v = v3.scale(v3.sub(pos, body.pos), 1 / span), speed = v3.len(v);
        body.velocity = speed > MAX_PULL ? v3.scale(v, MAX_PULL / speed) : v;
        const d = quat.mul(r, quat.conj(body.rot));
        body.angular = v3.scale([d[0], d[1], d[2]], (d[3] < 0 ? -2 : 2) / span);
        body.wake();
        continue;
      }
      if (moved || (body.kinematic && dt > 0)) {
        const { t: pos, r } = m4.decompose(n.world);
        const v = v3.scale(v3.sub(pos, body.pos), 1 / Math.max(dt, 1e-6));
        if (body.kinematic && dt > 0 && v3.len(v) < JUMP) {
          // The motion of a node that something else moves is passed on to what it touches. A jump to another place is no motion.
          body.velocity = v;
          const d = quat.mul(r, quat.conj(body.rot));
          body.angular = v3.scale([d[0], d[1], d[2]], (d[3] < 0 ? -2 : 2) / dt);
        } else { body.velocity = [0, 0, 0]; body.angular = [0, 0, 0]; }
        if (moved) { body.pos = pos; body.rot = r; body.wake(); body.refresh(); }
        e.world = m4.from(n.world);
      }
      if (wasHeld && !body.kinematic) { body.wake(); const v = v3.len(body.velocity); if (v > MAX_THROW) body.velocity = v3.scale(body.velocity, MAX_THROW / v); }
    }
    if (dt <= 0) return;
    // Between two fixed steps the last contacts still hold.
    if (w.advance(dt)) this.contacts = w.takeContacts();
    for (const e of this.entries.values()) {
      const { body, node } = e;
      if (!body.dynamic || body.asleep) continue;
      const { s } = m4.decompose(node.world);
      node.world = m4.compose(body.pos, body.rot, s);
      node.setWorld(node.world);
      e.world = m4.from(node.world);
    }
  }

  /** Colliders that stay where they are: ground, walls and furniture, in world space. */
  fixed(): { node: NodeState; shape: Shape; box: Aabb }[] {
    return [...this.entries.values()].filter((e) => isFixed(e.node, e.trigger)).flatMap((e) => e.body.world.map((shape) => ({ node: e.node, shape: solid(shape), box: shapeBounds(shape) })));
  }

  /** Nearest fixed collider along a ray, seen from both sides. */
  static raycast(list: { shape: Shape; box: Aabb }[], ray: Ray, max = Infinity): { distance: number; point: Vec3; normal: Vec3 } | null {
    let best: { t: number; n: Vec3 } | null = null;
    for (const { shape: s, box } of list) {
      const enter = rayAabb(ray, box);
      if (enter === null || enter > (best?.t ?? max)) continue;
      if (s.kind === 'mesh') {
        const h = s.bvh.raycast(ray, best?.t ?? max);
        if (h && h.t < (best?.t ?? max)) { const [a, b, c] = s.bvh.triangle(h.triangle); best = { t: h.t, n: v3.norm(v3.cross(v3.sub(b, a), v3.sub(c, a))) }; }
      } else if (s.kind === 'hull') { const h = rayHull(ray, s.hull); if (h && h.t < (best?.t ?? max)) best = h; }
    }
    return best && { distance: best.t, point: v3.mad(ray.origin, ray.dir, best.t), normal: v3.dot(best.n, ray.dir) > 0 ? v3.scale(best.n, -1) : best.n };
  }

  /** Current collider of a node in world space, for trigger tests outside the simulation. */
  worldShapes(n: NodeState): Shape[] {
    const e = this.entries.get(n);
    if (e) return e.body.world;
    const { t, r, s } = m4.decompose(n.world);
    const key = `${n.json.mesh}|${s.map((x) => x.toFixed(4)).join()}`;
    let shapes = this.shapes.get(key);
    if (!shapes) {
      const own = this.build(n, undefined, s, null);
      if (!own) return [];
      this.shapes.set(key, (shapes = own));
    }
    return shapes.map((x) => transformShape(x, (p) => v3.add(quat.rotate(r, p), t)));
  }

  /** Contact between two nodes, seen by the simulation or by a direct test. */
  touching(a: NodeState, b: NodeState): boolean {
    const x = this.entries.get(a), y = this.entries.get(b);
    if (x && y) {
      const k = pairKey(x.body.id, y.body.id);
      this.world!.watched.add(k);
      if (this.contacts.has(k)) return true;
    }
    if (!a.active || !b.active) return false;
    // Primitives at node level take the place of the collider for the trigger (Table 52).
    for (const [n, o] of [[a, b], [b, a]] as const) {
      const region = nodeTrigger(n, 0)?.primitives;
      if (region?.length) return region.some((p) => touchesPrimitive(p, n.world, this.worldShapes(o)));
    }
    const other = this.worldShapes(b);
    return this.worldShapes(a).some((s) => other.some((o) => collide(s, o).length > 0));
  }

  colliderNodes(): NodeState[] { return this.graph.nodes.filter((n) => nodeTrigger(n, 0) && n.active); }

  /** Pushes a body, for example when a user throws or kicks it. */
  impulse(n: NodeState, velocity: Vec3): void {
    const b = this.entries.get(n)?.body;
    if (b?.dynamic) { b.wake(); b.velocity = v3.add(b.velocity, velocity); }
  }
}

/** Primitives that overlap are the materials of one object. They get one hull together. */
function joined(parts: Vec3[][]): Vec3[][] {
  const out: { pts: Vec3[]; box: Aabb }[] = [];
  for (const pts of parts) {
    const box = aabb.empty();
    for (const p of pts) aabb.add(box, p);
    const own = { pts, box };
    for (let i = out.length - 1; i >= 0; i--) {
      const o = out[i]!;
      if (![0, 1, 2].every((k) => o.box.min[k]! <= box.max[k]! && o.box.max[k]! >= box.min[k]!)) continue;
      own.pts = [...o.pts, ...own.pts];
      aabb.union(box, o.box);
      out.splice(i, 1);
      i = out.length;
    }
    out.push(own);
  }
  return out.map((o) => o.pts);
}

/** Round shapes as hulls, so that rays only have to know hulls and meshes. */
function solid(s: Shape): Shape {
  if (s.kind === 'hull' || s.kind === 'mesh') return s;
  const [a, b] = s.kind === 'sphere' ? [s.center, s.center] : [s.a, s.b];
  const points = [a, b].flatMap((c) => Array.from({ length: 32 }, (_, i): Vec3 => {
    const y = 1 - (2 * (i + 0.5)) / 32, r = Math.sqrt(1 - y * y), w = i * 2.399963229728653;
    return v3.mad(c, [r * Math.cos(w), y, r * Math.sin(w)], s.radius);
  }));
  const hull = convexHull(points);
  return hull ? { kind: 'hull', hull } : s;
}

/** Surface values of an immobile body. Without a physics object, those of the other body apply alone. */
const staticParams = ({ physics: p }: NodeTrigger): Body['params'] => (p ? {
  mass: 0, useGravity: false, restitution: p.restitution, staticFriction: p.staticFriction, dynamicFriction: p.dynamicFriction, linearDamping: 0, angularDamping: 0, precise: false,
} : null);

function same(a: Mat4, b: Mat4): boolean {
  for (let i = 0; i < 16; i++) if (Math.abs(a[i]! - b[i]!) > 1e-5 * Math.max(1, Math.abs(a[i]!))) return false;
  return true;
}
