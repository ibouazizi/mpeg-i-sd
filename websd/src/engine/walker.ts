// Lets an avatar walk to a place that the user picks. It leaves the animation that the scene plays, finds a way over the fixed
// colliders, and later returns to where it left and goes on. An avatar can do this when it has the clips "walk" and "idle".
import { m4, quat, v3 } from '../math/math.ts';
import type { Mat4, Trs, Vec3 } from '../math/math.ts';
import { TriangleBvh } from '../math/bvh.ts';
import { flatSurface, isMirror } from '../render/planar.ts';
import type { AnimationSystem, Pose } from './animation.ts';
import type { Avatar } from './avatar.ts';
import { ClipMixer, gait, strideSpeed } from './clips.ts';
import type { Track } from './clips.ts';
import { Colliders } from './colliders.ts';
import { triangles } from './deform.ts';
import { Feet } from './feet.ts';
import type { NodeState, SceneGraph } from './graph.ts';
import { findPath, MAX_STEP, Route, WalkGrid } from './pathfinding.ts';
import type { AccessorStore } from './store.ts';

/** Size of a body in metres, and the steepest ground as the height of its normal. */
const RADIUS = 0.25, HEADROOM = 1.7, STEEP = 0.72;
/** Heights above the ground at which the body must fit through. */
const BODY = [0.4, 0.9, 1.45];
/** Metres per second squared, and radians per second. */
const ACCELERATION = 2.2, BRAKING = 1.6, TURN = 3.4;
const LEG = 1.2;

export interface Place { pos: Vec3; yaw: number }
/** Goal of a walk. It stays for a moment after the avatar arrived, or when there is no way to it. */
export interface Marker { point: Vec3; reached: boolean; blocked: boolean; age: number }

const wrap = (a: number): number => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));
const placed = ({ pos, yaw }: Place): Mat4 => m4.compose(pos, quat.axisAngle([0, 1, 0], yaw), [1, 1, 1]);
const heading = (d: Vec3): number => Math.atan2(d[0], d[2]);

type Fixed = ReturnType<Colliders['fixed']>;

/** The fixed colliders as ground to walk on. */
export class Terrain {
  grid: WalkGrid;
  private version = -1;
  private since = 0;
  private done = false;
  private solids: Fixed = [];
  private water: Fixed = [];
  private readonly colliders: Colliders;
  private readonly graph: SceneGraph;
  readonly store: AccessorStore;

  constructor(colliders: Colliders, graph: SceneGraph, store: AccessorStore) { this.colliders = colliders; this.graph = graph; this.store = store; this.grid = new WalkGrid(this.stand); }

  /** Takes over what changed since the last call. */
  refresh(): this {
    if (this.version !== this.colliders.version) {
      this.version = this.colliders.version;
      this.solids = this.colliders.fixed();
      this.water = this.surfaces();
      this.grid = new WalkGrid(this.stand);
      this.done = false;
      this.since = 0;
    }
    return this;
  }

  get empty(): boolean { return !this.refresh().solids.length; }

  raycast(origin: Vec3, dir: Vec3, max = Infinity): ReturnType<typeof Colliders.raycast> { return Colliders.raycast(this.refresh().solids, { origin, dir }, max); }

  /** Height of the ground below a point, without a test whether a body fits there. */
  height(x: number, z: number, y: number): number | null { return this.below(x, z, y)?.point[1] ?? null; }
  below(x: number, z: number, y: number): ReturnType<typeof Colliders.raycast> { return this.raycast([x, y + 0.6, z], [0, -1, 0], 1.6); }

  /** Looks at the surroundings ahead of the first click, when nothing moves any more. */
  explore(from: Vec3, dt: number): void {
    this.refresh();
    this.since += dt;
    if (!this.done && this.since > 1) this.done = this.grid.explore(from, 2);
  }

  /** Still water. It is no collider, but nobody should walk on the ground below it. */
  private surfaces(): Fixed {
    const { json } = this.store, out: Fixed = [];
    for (const node of this.graph.nodes) for (const p of node.active && node.json.mesh !== undefined ? json.meshes?.[node.json.mesh]?.primitives ?? [] : []) {
      const m = json.materials?.[p.material ?? -1];
      if (!m || !isMirror(m)) continue;
      const f = this.store.floats(p.attributes.POSITION), tris = f && triangles(this.store, p, f.length / 3);
      // Timed water has no shape before its first frame.
      if (!f || !tris) { this.version = -1; continue; }
      if (Math.abs(flatSurface(f, tris, node.world)?.normal[1] ?? 0) < 0.9) continue;
      const bvh = new TriangleBvh(Array.from({ length: f.length / 3 }, (_, i) => m4.point(node.world, [f[i * 3]!, f[i * 3 + 1]!, f[i * 3 + 2]!])).flat(), tris);
      out.push({ node, shape: { kind: 'mesh', bvh }, box: bvh.box });
    }
    return out;
  }

  private readonly stand = (x: number, z: number, y: number): number | null => {
    const near = (l: Fixed): Fixed => l.filter(({ box: b }) => b.min[0] < x + RADIUS && b.max[0] > x - RADIUS && b.min[2] < z + RADIUS && b.max[2] > z - RADIUS);
    const solids = near(this.solids);
    // The edge of a step is steep, but the foot next to it stands flat, on the higher side.
    let down: ReturnType<typeof Colliders.raycast> = null;
    for (const [dx, dz] of [[0, 0], [0.07, 0], [-0.07, 0], [0, 0.07], [0, -0.07]] as const) {
      const hit = Colliders.raycast(solids, { origin: [x + dx, y + BODY[0]! + 0.05, z + dz], dir: [0, -1, 0] }, BODY[0]! + 0.05 + MAX_STEP + 0.05);
      if (!hit && !dx && !dz) return null;
      if (!hit || hit.normal[1] < STEEP) continue;
      if (!down || hit.point[1] > down.point[1]) down = hit;
      if (!dx && !dz) break;
    }
    if (!down) return null;
    const h = down.point[1];
    if (Math.abs(h - y) > MAX_STEP + 0.05) return h;
    if (Colliders.raycast([...solids, ...near(this.water)], { origin: [x, h + 0.08, z], dir: [0, 1, 0] }, HEADROOM - 0.08)) return null;
    for (const up of BODY) for (const [dx, dz] of [[1, 0], [0, 1], [0.707, 0.707], [0.707, -0.707]] as const) {
      if (Colliders.raycast(solids, { origin: [x - dx * RADIUS, h + up, z - dz * RADIUS], dir: [dx, 0, dz] }, 2 * RADIUS)) return null;
    }
    return h;
  };
}

/** What moves an avatar: the clips that play, and the place where they play. */
export class Walker {
  readonly avatar: Avatar;
  /** Where the avatar stands, on the ground, and where it faces: 0 is +z, and it grows towards +x. */
  place: Place = { pos: [0, 0, 0], yaw: 0 };
  /** Speed over ground in m/s, whatever moves the avatar. */
  speed = 0;
  marker: Marker | null = null;
  /** Seconds without a new goal after which the avatar returns to its animation. */
  patience = 15;
  /** Speed at which the feet of the walk clip do not slide. */
  readonly pace: number;
  private readonly animations: AnimationSystem;
  private readonly terrain: Terrain;
  private readonly graph: SceneGraph;
  private readonly mixer = new ClipMixer();
  private readonly root: NodeState;
  private readonly feet: Feet;
  /** Longest step where the avatar walks now, as a part of the step of the walk clip. Steps up and down are short. */
  private longest = 1;
  /** Where the avatar is without any animation: its frame, the ground below the first pose of the idle clip, and the way to turn its rotation into a heading. */
  private rest = { base: m4.identity(), ground: m4.identity(), forward: [0, 0, 1] as Vec3, height: 0 };
  private once: Track | null = null;
  private route: Route | null = null;
  private way = 0;
  private home: Place | null = null;
  private returning = false;
  private waited = 0;
  private known = false;

  constructor(avatar: Avatar, graph: SceneGraph, animations: AnimationSystem, terrain: Terrain) {
    this.avatar = avatar;
    this.graph = graph;
    this.animations = animations;
    this.terrain = terrain;
    this.root = avatar.part('/full_body') ?? avatar.node;
    this.feet = new Feet(avatar, this.root, terrain, graph);
    this.measure();
    this.pace = this.stride();
  }

  /** The avatar has what it takes to walk. */
  get able(): boolean { return this.avatar.clips.has('walk') && this.avatar.clips.has('idle'); }
  /** The avatar has left the animation of the scene. */
  get away(): boolean { return this.home !== null; }
  get walking(): boolean { return this.route !== null; }

  private duration(clip: number): number { return this.animations.state(clip)?.duration ?? 0; }

  private get base(): Mat4 { const n = this.root === this.avatar.node ? this.root.parent : this.avatar.node; return n?.world ?? m4.identity(); }

  private measure(): void {
    const { root, avatar, base } = this;
    const up = root.parent?.world ?? m4.identity();
    const idle = avatar.clips.get('idle');
    const pose = idle === undefined ? undefined : this.animations.pose(this.graph, idle, 0, new Set([root])).get(root);
    const first = m4.mul(up, m4.compose(pose?.t ?? root.local.t, pose?.r ?? root.local.r, pose?.s ?? root.local.s));
    const own = root === avatar.node ? first : avatar.node.world;
    const forward = v3.norm(m4.dir(own, [0, 0, 1])), p = m4.pos(first);
    const ground: Place = { pos: [p[0], m4.pos(own)[1], p[2]], yaw: heading(forward) };
    this.rest = { base: m4.from(base), ground: placed(ground), forward: quat.rotate(quat.conj(m4.decompose(first).r), forward), height: p[1] - ground.pos[1] };
  }

  /** Follows the feet through the walk clip. */
  private stride(): number {
    const clip = this.avatar.clips.get('walk');
    const feet = ['foot_left', 'foot_right'].map((n) => this.avatar.part(n)).filter((n) => n !== undefined);
    if (clip === undefined || feet.length < 2) return LEG;
    const chain = (n: NodeState): NodeState[] => { const l: NodeState[] = []; for (let p: NodeState | null = n; p && p !== this.root.parent; p = p.parent) l.unshift(p); return l; };
    const chains = feet.map(chain), nodes = new Set(chains.flat()), n = 48, dt = this.duration(clip) / n;
    if (dt <= 0) return LEG;
    const base = m4.mul(m4.invert(this.rest.ground), this.root.parent?.world ?? m4.identity());
    const poses = Array.from({ length: n + 1 }, (_, i) => this.animations.pose(this.graph, clip, i * dt, nodes));
    const paths = chains.map((c) => poses.map((pose) => m4.pos(c.reduce((m, x) => { const p = pose.get(x); return m4.mul(m, m4.compose(p?.t ?? x.local.t, p?.r ?? x.local.r, p?.s ?? x.local.s)); }, base))));
    this.feet.ankle = Math.min(...paths.flat().map((p) => p[1]));
    const v = strideSpeed(paths, dt);
    return v > 0.2 && v < 4 ? v : LEG;
  }

  /** Reads the place from the pose that the animation of the scene gives. */
  private read(): Place {
    const { t, r } = m4.decompose(this.root.world);
    return { pos: [t[0], t[1] - this.rest.height, t[2]], yaw: heading(quat.rotate(r, this.rest.forward)) };
  }

  /** The animations of the scene wait while the avatar does something else. */
  private hold(now: number): void { for (const i of this.avatar.drivers) this.animations.state(i)?.hold(now); }
  private resume(now: number): void { for (const i of this.avatar.drivers) this.animations.state(i)?.release(now); this.mixer.release(); this.home = null; this.returning = false; }

  /** Plays a clip once, then goes on with what the avatar did before. */
  play(clip: number, now: number): void {
    this.hold(now);
    this.stop();
    if (this.returning) { this.returning = false; this.waited = this.patience; }
    this.once = this.mixer.play(clip, this.duration(clip));
  }

  private stop(): void { this.route = null; this.arrive(); }
  private arrive(): void { if (this.marker && !this.marker.reached) { this.marker.reached = true; this.marker.age = 0; } }

  /** Walks to a point on the ground. False when there is no way. */
  walkTo(goal: Vec3, now: number, marked = true): boolean {
    if (!this.able) return false;
    const path = this.path(goal);
    this.marker = marked ? { point: goal, reached: !path, blocked: !path, age: 0 } : null;
    if (!path) return false;
    this.hold(now);
    this.home ??= { pos: this.place.pos, yaw: this.place.yaw };
    this.returning = false;
    this.once = null;
    this.follow(path);
    if (this.marker) this.marker.point = path.at(-1)!;
    return true;
  }

  private path(goal: Vec3): Vec3[] | null { return findPath(this.terrain.refresh().grid, this.place.pos, goal); }
  private follow(path: Vec3[]): void { this.route = new Route(path); this.way = 0; this.waited = 0; }

  update(now: number, dt: number): void {
    if (this.marker) { this.marker.age += dt; if (this.marker.reached && this.marker.age > 0.8) this.marker = null; }
    if (this.mixer.idle && !this.home) {
      if (this.base.some((x, i) => Math.abs(x - this.rest.base[i]!) > 1e-5)) this.measure();
      const p = this.read();
      if (dt > 0) { const v = this.known ? Math.hypot(p.pos[0] - this.place.pos[0], p.pos[2] - this.place.pos[2]) / dt : 0; this.speed += (Math.min(v, 3) - this.speed) * Math.min(1, dt * 8); }
      this.place = p;
      this.known = true;
      return;
    }
    const { avatar } = this;
    if (this.once) {
      this.speed = 0;
      if (this.once.time >= this.once.duration - this.mixer.fade) { this.once = null; if (!this.home) this.resume(now); }
    }
    if (!this.once && this.home) this.move(now, dt);
    this.mixer.update(dt);
    if (this.home && avatar.node.blocked) this.resume(now);
    for (const { track, amount } of this.mixer.blend()) this.apply(this.animations.pose(this.graph, track.clip, track.time), amount);
    this.known = false;
  }

  /** Puts the feet on the ground below them, once the pose of the body is known. True when that changed the pose. */
  plant(dt: number): boolean { return this.feet.place(this.place, this.mixer.own, dt); }

  /** One step along the route, or a turn on the spot. */
  private move(now: number, dt: number): void {
    const { place, route } = this;
    const left = route ? route.length - this.way : 0;
    const ahead = route?.point(Math.min(route.length, this.way + 0.35));
    const goal = route && left > 0.05 ? heading(v3.sub(ahead!, place.pos)) : this.returning && this.home ? this.home.yaw : place.yaw;
    const error = wrap(goal - place.yaw);
    const turn = clamp(error * 7, -TURN, TURN) * dt;
    const yaw = place.yaw + (Math.abs(turn) > Math.abs(error) ? error : turn);
    const wanted = route ? Math.min(this.longest * this.pace * Math.max(0, Math.cos(error) * 1.3 - 0.3), Math.sqrt(2 * BRAKING * left) + 0.02) : 0;
    this.speed = Math.max(0, wanted > this.speed ? Math.min(wanted, this.speed + ACCELERATION * dt) : Math.max(wanted, this.speed - 3 * ACCELERATION * dt));
    let pos = place.pos;
    if (route) {
      this.way = Math.min(route.length, this.way + this.speed * dt);
      const p = route.point(this.way);
      // Steps become a slope: the mean of the ground around the body, followed with a short delay.
      // The route is straight between its corners, also over a bridge, so the height to look at is that of the body.
      const y = [-0.24, -0.12, 0, 0.12, 0.24].map((d) => { const q = route.point(clamp(this.way + d, 0, route.length)); return this.terrain.height(q[0], q[2], place.pos[1]); }).filter((h) => h !== null);
      const grade = y.length > 1 ? Math.abs(y.at(-1)! - y[0]!) / 0.48 : 0;
      this.longest += (1 / (1 + 1.9 * Math.min(grade, 1)) - this.longest) * (1 - Math.exp(-dt * 8));
      const h = y.length ? y.reduce((a, b) => a + b, 0) / y.length : p[1];
      pos = [p[0], place.pos[1] + (h - place.pos[1]) * (1 - Math.exp(-dt * 14)), p[2]];
      if (route.length - this.way < 0.01) { this.route = null; this.speed = 0; this.arrive(); }
    } else {
      const h = this.terrain.height(pos[0], pos[2], pos[1]);
      if (h !== null && !this.returning) pos = [pos[0], pos[1] + (h - pos[1]) * (1 - Math.exp(-dt * 14)), pos[2]];
      this.waited += dt;
    }
    this.place = { pos, yaw };
    const idle = avatar(this, 'idle'), walk = avatar(this, 'walk');
    // Feet step while the body turns, as if they walked on a small circle.
    const { share, pace } = gait(Math.min(1.2, (this.speed + (Math.abs(turn) / Math.max(dt, 1e-3)) * 0.1) / this.pace), this.longest);
    this.mixer.mix([{ clip: idle, duration: this.duration(idle), share: 1 - share }, { clip: walk, duration: this.duration(walk), share, speed: pace }]);
    if (this.route) return;
    if (this.returning) { if (Math.abs(error) < 0.03 && this.waited > 0.25) this.resume(now); return; }
    if (this.waited < this.patience) return;
    const back = this.path(this.home!.pos);
    this.returning = true;
    // The last cell is only close to the place where the walk began, so the way ends at that place itself.
    this.follow(back ? [...back, this.home!.pos] : [place.pos, this.home!.pos]);
  }

  /** Blends a pose into the nodes, with the root at the place of the avatar. */
  private apply(pose: Pose, amount: number): void {
    const { root, rest } = this;
    const own = pose.get(root) ?? {};
    const up = root.parent?.world ?? m4.identity();
    const local = m4.compose(own.t ?? root.local.t, own.r ?? root.local.r, own.s ?? root.local.s);
    pose.set(root, { ...own, ...m4.decompose([m4.invert(up), placed(this.place), m4.invert(rest.ground), up, local].reduce((a, b) => m4.mul(a, b))) });
    for (const [n, p] of pose) {
      const a: Partial<Trs> = n.animated, { local: l } = n;
      if (p.t) a.t = v3.lerp(a.t ?? l.t, p.t, amount);
      if (p.r) a.r = quat.slerp(a.r ?? l.r, p.r, amount);
      if (p.s) a.s = v3.lerp(a.s ?? l.s, p.s, amount);
      if (p.weights) { const b = n.animatedWeights ?? n.weights; n.animatedWeights = p.weights.map((x, k) => (b?.[k] ?? 0) + (x - (b?.[k] ?? 0)) * amount); }
    }
  }

  /** Prepares the grid around the avatar, so that the first click is answered at once. */
  explore(dt: number): void { if (this.able && this.known) this.terrain.explore(this.place.pos, dt); }
}

const avatar = (w: Walker, clip: string): number => w.avatar.clips.get(clip)!;

/** A place on the ground that the user points at, or null when something else is in front of it. */
export function pickGround(terrain: Terrain, seen: { point: Vec3; distance: number } | null, origin: Vec3, dir: Vec3): Vec3 | null {
  const hit = seen && terrain.raycast(origin, dir);
  if (!hit || hit.normal[1] < STEEP) return null;
  // What is seen may lie a little over its collider, such as grass or gravel.
  return Math.abs(v3.dot(v3.sub(seen.point, hit.point), hit.normal)) < 0.3 ? hit.point : null;
}

