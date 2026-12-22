// MPEG_node_avatar (8.3): addresses the parts of an avatar by path, so that applications and trackers can pose them. Avatars turn
// their head to the user, play gestures, and walk where the user sends them (walker.ts).
import type { Gltf } from '../gltf/types.ts';
import { m4, quat, v3 } from '../math/math.ts';
import type { Mat4, Quat, Vec3 } from '../math/math.ts';
import type { AnimationSystem } from './animation.ts';
import type { Colliders } from './colliders.ts';
import type { NodeState, SceneGraph } from './graph.ts';
import type { AccessorStore } from './store.ts';
import { extent } from './extent.ts';
import { pickGround, Terrain, Walker } from './walker.ts';

export const REFERENCE_AVATAR = 'urn:mpeg:sd:2023:avatar';
/** ACTION_SET_AVATAR with this prefix plays the animation of the given name, or a built-in gesture. The standard leaves the URNs open. */
export const GESTURE = 'urn:websd:avatar:';
/** Names of animations that wait until they are asked for. */
const CLIPS = ['idle', 'walk', 'wave', 'bow'];
/** How far a neck turns in radians, and the angles beyond which the user is behind a standing or a walking avatar. */
const YAW = 1.1, PITCH = 0.5, BEHIND = 2.1, ASIDE = 1.2;

/** The standard writes the little finger as "litttle". Both spellings address the same part. */
export const avatarPath = (p: string): string => `/${p.toLowerCase().replace(/li+t+le/g, 'little').split('/').filter(Boolean).join('/')}`;

export class Avatar {
  readonly node: NodeState;
  readonly type: string;
  readonly parts = new Map<string, NodeState>();
  readonly problems: string[] = [];
  private readonly rest = new Map<NodeState, Quat>();
  /** Rotation of each part in the rest pose relative to the avatar, which faces +z with y up. Joints can have any axes of their own. */
  private readonly frames = new Map<NodeState, Quat>();
  /** Animations by name that move nothing but this avatar. */
  readonly clips = new Map<string, number>();
  /** Animations that move any part of the avatar. */
  drivers: number[] = [];
  walker: Walker | null = null;
  private gaze = { yaw: 0, pitch: 0 };
  private eyes: Vec3 | null = null;
  /** State set by ACTION_SET_AVATAR, by URN. */
  readonly state = new Map<string, unknown>();
  gesture: { name: string; start: number } | null = null;

  constructor(node: NodeState, graph: SceneGraph) {
    this.node = node;
    const ext = node.json.extensions!.MPEG_node_avatar as { type: string; mappings?: { path: string; node: number }[] };
    this.type = ext.type;
    if (ext.type !== REFERENCE_AVATAR) this.problems.push(`avatar type ${ext.type} is not known, its nodes are rendered as they are`);
    for (const m of ext.mappings ?? []) {
      const n = graph.nodes[m.node];
      if (!n) { this.problems.push(`${m.path}: node ${m.node} does not exist`); continue; }
      this.parts.set(avatarPath(m.path), n);
      this.rest.set(n, n.local.r);
      let q = n.local.r;
      for (let p = n.parent; p && n !== node; p = p === node ? null : p.parent) if (p !== node) q = quat.mul(p.local.r, q);
      this.frames.set(n, quat.norm(q));
    }
    // Table 53: the path of a parent node is a prefix of the paths of its children.
    for (const [path, n] of this.parts) for (let p = n.parent; p; p = p.parent) {
      const up = [...this.parts].find(([, x]) => x === p)?.[0];
      if (up) { if (!path.startsWith(`${up}/`)) this.problems.push(`${path}: the path of its parent, ${up}, is not a prefix`); break; }
    }
  }

  /** A part by full path or by its last element. */
  part(name: string): NodeState | undefined {
    const p = avatarPath(name);
    return this.parts.get(p) ?? [...this.parts].find(([k]) => k.endsWith(p))?.[1];
  }

  /** Rotates a part relative to its rest pose. */
  pose(name: string, q: Quat, weight = 1): boolean {
    const n = this.part(name);
    if (!n || n.blocked) return false;
    const rest = this.rest.get(n)!;
    n.local = { ...n.local, r: quat.slerp(rest, quat.norm(quat.mul(rest, q)), weight) };
    return true;
  }

  relax(): void { for (const [n, r] of this.rest) if (!n.blocked) n.local = { ...n.local, r }; }

  /** Bends a part for this frame only, on top of what animates it. The rotation is given in the axes of the avatar. */
  bend(name: string, q: Quat, weight: number): boolean {
    const n = this.part(name);
    if (!n || n.blocked) return false;
    const f = this.frames.get(n)!;
    n.animated.r = quat.slerp(n.animated.r ?? n.local.r, quat.norm(quat.mul(this.rest.get(n)!, quat.mul(quat.conj(f), quat.mul(q, f)))), weight);
    return true;
  }

  /** Point right in front of the eyes, on up to date world transforms. */
  eye(store: AccessorStore, graph: SceneGraph): Vec3 | null {
    const head = this.part('head');
    if (!head) return null;
    if (!this.eyes) {
      const e = extent(store, graph, head);
      // Halfway up the head, and just outside of the face, so that nothing of it is in the way.
      this.eyes = quat.rotate(quat.conj(this.frames.get(head)!), e ? [0, Math.max(0, e.lo[1]) * 0.5 + e.hi[1] * 0.5, e.hi[2] + 0.01] : [0, 0.09, 0.14]);
    }
    return m4.point(head.world, this.eyes);
  }

  /** Turns the head from its animated pose towards a point, within what a neck allows. Without a target it turns back. */
  lookAt(target: Vec3 | null, dt: number, walking = false): void {
    const head = this.part('head');
    if (!head || head.blocked) return;
    const f = quat.conj(this.frames.get(head)!);
    const ahead = quat.rotate(f, [0, 0, 1]), up = quat.rotate(f, [0, 1, 0]), left = quat.rotate(f, [1, 0, 0]);
    const g = this.gaze;
    let yaw = 0, pitch = 0;
    if (target) {
      const d = v3.norm(m4.dir(m4.invert(head.world), v3.sub(target, m4.pos(head.world))));
      const y = Math.atan2(v3.dot(d, left), v3.dot(d, ahead));
      if (Math.abs(y) < (walking ? ASIDE : BEHIND)) { yaw = Math.max(-YAW, Math.min(YAW, y)); pitch = Math.max(-PITCH, Math.min(PITCH, Math.asin(Math.max(-1, Math.min(1, v3.dot(d, up)))))); }
    }
    const k = 1 - Math.exp(-dt * 5);
    g.yaw += (yaw - g.yaw) * k;
    g.pitch += (pitch - g.pitch) * k;
    if (Math.abs(g.yaw) + Math.abs(g.pitch) > 1e-4) head.animated.r = quat.norm(quat.mul(head.animated.r ?? head.local.r, quat.mul(quat.axisAngle(up, g.yaw), quat.axisAngle(left, -g.pitch))));
  }
}

export interface AvatarContext { graph: SceneGraph; animations: AnimationSystem; colliders: Colliders; store: AccessorStore }

export class AvatarSystem {
  avatars: Avatar[] = [];
  /** Avatars turn their head to the user, as a visible sign that the mapping works. */
  attentive = true;
  /** The user looks through the eyes of the avatar, so it does not turn its head to them. */
  worn = false;
  private byNode = new Map<NodeState, Avatar>();
  private signatures = new Map<NodeState, string>();
  private readonly ctx: AvatarContext;
  readonly terrain: Terrain;
  /** Animations that only play on request. */
  readonly reserved = new Set<number>();
  /** The author of a scene can switch click-to-walk off with `extras.clickToWalk: false` at the scene. */
  private allowed = true;

  constructor(ctx: AvatarContext) { this.ctx = ctx; this.terrain = new Terrain(ctx.colliders, ctx.graph, ctx.store); }

  /** Finds the avatars and their clips. `gestures` are the names that the actions of the scene use. */
  rebuild(json: Gltf, scene: number, gestures: string[]): void {
    const { graph } = this.ctx;
    this.allowed = (json.scenes?.[scene]?.extras as { clickToWalk?: boolean } | undefined)?.clickToWalk !== false;
    this.reserved.clear();
    const next = new Map<NodeState, Avatar>();
    this.avatars = graph.nodes.filter((n) => n.json.extensions?.MPEG_node_avatar && n.inScene).map((n) => {
      const sig = JSON.stringify(n.json.extensions!.MPEG_node_avatar);
      const a = this.signatures.get(n) === sig ? this.byNode.get(n)! : new Avatar(n, graph);
      this.signatures.set(n, sig);
      next.set(n, a);
      this.bind(a, json, [...CLIPS, ...gestures]);
      return a;
    });
    this.byNode = next;
  }

  private bind(a: Avatar, json: Gltf, names: string[]): void {
    const own = new Set([...a.node.subtree()].map((n) => n.index));
    a.clips.clear();
    a.drivers = [];
    for (const [i, x] of (json.animations ?? []).entries()) {
      const targets = x.channels.map((c) => c.target.node).filter((n) => n !== undefined);
      if (!targets.some((n) => own.has(n))) continue;
      a.drivers.push(i);
      if (x.name && targets.every((n) => own.has(n))) a.clips.set(x.name.toLowerCase(), i);
    }
    const waiting = names.map((n) => a.clips.get(n)).filter((i) => i !== undefined);
    // An avatar that nothing else animates stands and breathes.
    const idle = a.drivers.every((i) => waiting.includes(i)) ? a.clips.get('idle') : undefined;
    for (const i of waiting) if (i !== idle) this.reserved.add(i);
    if (a.clips.size) a.walker ??= new Walker(a, this.ctx.graph, this.ctx.animations, this.terrain);
  }

  /** The avatar that walks where the user clicks. */
  get walker(): Walker | null { return this.avatars.find((a) => a.walker?.able && a.node.active)?.walker ?? null; }

  get canWalk(): boolean { return this.allowed && this.walker !== null && !this.terrain.empty; }

  /** Keeps the avatar walking in a direction, as long as this is called. */
  steer(dir: Vec3, now: number): void {
    const w = this.walker;
    if (!w || !this.canWalk || now - this.steered < 0.12) return;
    this.steered = now;
    // When the way straight ahead is blocked, a shorter one or one a little to the side may be free.
    for (const [far, turn] of [[1, 0], [0.5, 0], [0.8, 0.5], [0.8, -0.5]] as const) {
      const d = quat.rotate(quat.axisAngle([0, 1, 0], turn), dir), [x, y, z] = v3.mad(w.place.pos, d, far);
      const h = this.terrain.below(x, z, y);
      if (h && Math.abs(h.point[1] - y) < 0.7 && w.walkTo(h.point, now, false)) return;
    }
  }
  private steered = -1;

  /** The point in front of the eyes of the avatar that walks. */
  get eye(): Vec3 | null { return this.avatars.find((a) => a.walker === this.walker)?.eye(this.ctx.store, this.ctx.graph) ?? null; }

  /** Sends the avatar to a point on the ground. False when it cannot get there. */
  walkTo(point: Vec3, now: number): boolean { return this.canWalk && this.walker!.walkTo(point, now); }

  /** The place on the ground that a ray points at. `seen` is the nearest visible surface along it. */
  pick(seen: { point: Vec3; distance: number } | null, origin: Vec3, dir: Vec3): Vec3 | null { return pickGround(this.terrain, seen, origin, dir); }

  /** ACTION_SET_AVATAR: the action is kept as state of the avatars that the nodes belong to (Table H.13). A gesture starts at once. */
  act(urn: string, nodes: NodeState[], action: object, now: number): void {
    for (const a of this.avatars) {
      if (!nodes.some((n) => { for (let p: NodeState | null = n; p; p = p.parent) if (p === a.node) return true; return false; })) continue;
      a.state.set(urn, action);
      if (urn.startsWith(GESTURE)) this.play(a, urn.slice(GESTURE.length), now);
    }
  }

  /** Plays the animation of this name, or a built-in gesture: "wave" or "bow". */
  play(a: Avatar, name: string, now: number): void {
    const clip = a.clips.get(name.toLowerCase());
    if (clip !== undefined && a.walker) a.walker.play(clip, now);
    else a.gesture = { name, start: now };
  }

  /** Runs after the animations, on up to date world transforms. */
  update(now: number, dt: number, view: Mat4): void {
    const live = this.avatars.filter((a) => a.node.active);
    if (!live.length) return;
    for (const a of live) { a.walker?.update(now, dt); this.gesture(a, now); }
    this.ctx.graph.update();
    if (live.filter((a) => a.walker?.plant(dt)).length) this.ctx.graph.update();
    for (const a of live) a.lookAt(this.attentive && !(this.worn && a.walker === this.walker) ? m4.pos(view) : null, dt, (a.walker?.speed ?? 0) > 0.15);
    if (this.canWalk) this.walker!.explore(dt);
  }

  private gesture(a: Avatar, now: number): void {
    if (!a.gesture) return;
    const t = now - a.gesture.start;
    const w = Math.min(1, t * 3, Math.max(0, (3 - t) * 3));
    if (a.gesture.name === 'wave') {
      a.bend('arm_right', quat.axisAngle([0, 0, 1], -2.3), w) || a.bend('upper_arm_right', quat.axisAngle([0, 0, 1], -2.3), w);
      a.bend('lower_arm_right', quat.axisAngle([0, 0, 1], 0.35 * Math.sin(t * 9)), w);
    } else if (a.gesture.name === 'bow') a.bend('upper_body', quat.axisAngle([1, 0, 0], 0.7), w);
    if (t > 3) a.gesture = null;
  }
}
