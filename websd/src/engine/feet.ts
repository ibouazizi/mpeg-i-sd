// Puts the feet of a walking avatar on the ground below each of them. The clip walks on a level plane at the height of the body.
// On steps and slopes each foot moves up or down to its own ground, stays clear of the riser in front of or behind it, and the knees
// bend to match. The hips go down when a leg would be too short.
import { m4, quat, v3 } from '../math/math.ts';
import type { Quat, Vec3 } from '../math/math.ts';
import type { Avatar } from './avatar.ts';
import { bound, extent, within } from './extent.ts';
import type { NodeState, SceneGraph } from './graph.ts';
import type { AccessorStore } from './store.ts';
import type { Place, Terrain } from './walker.ts';

/** Distances from the ankle to the toes and the heel, as parts of the length of the leg, when the mesh does not tell. */
const TOE = 0.24, HEEL = 0.08;
/** Where the ball of the foot is on the way from the ankle to the toes. */
const BALL = 0.55;
/** Ground further away than this from the ground of the body is not for its feet. */
const REACH = 0.5;
const UP: Vec3 = [0, 1, 0];

interface Leg { upper: NodeState; lower: NodeState; foot: NodeState; toe: number; heel: number; ankle: Vec3 | null; height: number; shift: number; normal: Vec3; stand: { at: Vec3; on: Ground | null } | null }
interface Ground { point: Vec3; normal: Vec3 }

export class Feet {
  private readonly root: NodeState;
  private readonly terrain: Terrain;
  private readonly legs: Leg[];
  private sink = 0;
  /** Height of the ankle above the ground when the foot rests on it. */
  ankle = 0;

  constructor(avatar: Avatar, root: NodeState, terrain: Terrain, graph: SceneGraph) {
    this.root = root;
    this.terrain = terrain;
    this.legs = ['left', 'right'].flatMap((side) => {
      const [upper, lower, foot] = [`leg_${side}`, `lower_leg_${side}`, `foot_${side}`].map((p) => avatar.part(p));
      return upper && lower && foot && within(foot, lower) && within(lower, upper) ? [{ upper, lower, foot, ...size(terrain.store, graph, upper, lower, foot), ankle: null, height: 0, shift: 0, normal: UP, stand: null }] : [];
    });
  }

  /** Changes the pose of this frame, on up to date world transforms. `share` is 0 when the animation of the scene moves the avatar. */
  place(body: Place, share: number, dt: number): boolean {
    if (share <= 0 || !this.legs.length) { for (const l of this.legs) l.ankle = l.stand = null; this.sink = 0; return false; }
    const ahead: Vec3 = [Math.sin(body.yaw), 0, Math.cos(body.yaw)];
    const plans = this.legs.map((l) => this.plan(l, body, ahead, share, dt));
    const want = Math.min(0, ...plans.map((p) => p.reach));
    this.sink += (want - this.sink) * (1 - Math.exp(-dt * 18));
    const { root } = this;
    if (!root.blocked) {
      const up = root.parent ? m4.dir(m4.invert(root.parent.world), [0, this.sink, 0]) : [0, this.sink, 0] as Vec3;
      root.animated.t = v3.add(root.animated.t ?? root.local.t, up);
    }
    for (const p of plans) bend(p, this.sink);
    return true;
  }

  private plan(l: Leg, body: Place, ahead: Vec3, share: number, dt: number): Plan {
    const hip = m4.pos(l.upper.world), knee = m4.pos(l.lower.world), ankle = m4.pos(l.foot.world);
    const size = v3.dist(hip, knee) + v3.dist(knee, ankle), y = body.pos[1];
    const find = (p: Vec3): Ground | null => { const h = this.terrain.below(p[0], p[2], y); return h && Math.abs(h.point[1] - y) < REACH ? h : null; };
    const toe = l.toe * size, heel = l.heel * size, middle = BALL * toe, ball = v3.mad(ankle, ahead, middle);
    const move = l.ankle && dt > 0 ? v3.scale(v3.sub(ankle, l.ankle), 1 / dt) : [0, 0, 0] as Vec3;
    const speed = Math.hypot(move[0], move[2]);
    // A foot in the air looks ahead, so that it is up before it gets to a step, and stays up until it is past the edge.
    // A foot on the ground keeps the step it has landed on, also when it is right at the edge.
    const swings = v3.dot(move, ahead) > 0.3 || speed > 0.8;
    if (swings) l.stand = null;
    else if (!l.stand || v3.dist(ball, l.stand.at) > 0.3 * size) l.stand = { at: ball, on: find(ball) };
    const here = l.stand ? l.stand.on : find(ball), way: Vec3 = [move[0] / speed, 0, move[2] / speed];
    const next = swings ? find(v3.mad(ball, way, Math.min(0.22 * size, speed * 0.1))) : null;
    // The foot makes room for its toes in front of the riser of the next step, or for its heel behind the last one, on the step where it lands.
    const level = (next ?? here)?.point[1] ?? y;
    const spot = l.stand?.at ?? ball, slid = Math.max(-0.15 * size, Math.min(0.15 * size, v3.dot(v3.sub(spot, ball), ahead)));
    const wall = (from: number, dir: Vec3, length: number): number => {
      const h = this.terrain.raycast([spot[0], level + 0.05, spot[2]], dir, length - from);
      return h && Math.abs(h.normal[1]) < 0.5 ? length - from - h.distance : 0;
    };
    const front = wall(middle, ahead, toe + 0.01);
    const shift = slid + (front ? -front : wall(-middle, v3.scale(ahead, -1), heel + 0.01));
    const near = (rate: number): number => 1 - Math.exp(-dt * rate);
    l.shift = l.ankle ? l.shift + (shift - l.shift) * near(l.stand ? 40 : 20) : shift;
    // It is as high as the highest ground below it and right ahead, and only goes down when the heel is past the edge.
    const best = [here, next, find(v3.mad(ankle, ahead, l.shift - heel))].reduce((a, b) => (a && b ? (b.point[1] > a.point[1] ? b : a) : a ?? b), null);
    const height = best?.point[1] ?? y, normal = best && best.normal[1] > 0.8 ? best.normal : UP;
    if (!l.ankle) { l.height = height; l.normal = normal; }
    l.height += (height - l.height) * near(height > l.height ? 24 : 14);
    // What the clip lifts the foot is room to move, more than that would cut into the ground.
    if (swings) l.height = Math.max(l.height, (here?.point[1] ?? y) - Math.max(0, ankle[1] - y - this.ankle));
    l.normal = v3.norm(v3.lerp(l.normal, normal, near(14)));
    l.ankle = ankle;
    const n = l.normal, rise = ((n[0] * ahead[0] + n[2] * ahead[2]) / n[1]) * middle;
    const goal = v3.add(ankle, v3.scale(v3.add(v3.scale(ahead, l.shift), [0, l.height + rise - y, 0]), share));
    const length = Math.max(size * 0.998, Math.min(size, v3.dist(hip, ankle)));
    const reach = goal[1] + Math.sqrt(Math.max(0, length ** 2 - (goal[0] - hip[0]) ** 2 - (goal[2] - hip[2]) ** 2)) - hip[1];
    return { leg: l, hip, knee, ankle, goal, reach, ahead, tilt: quat.slerp(quat.identity(), quat.between(UP, n), share) };
  }
}

interface Plan { leg: Leg; hip: Vec3; knee: Vec3; ankle: Vec3; goal: Vec3; reach: number; ahead: Vec3; tilt: Quat }

/** How far a foot reaches to the front and the back of its ankle, as parts of the length of the leg. */
function size(store: AccessorStore, graph: SceneGraph, upper: NodeState, lower: NodeState, foot: NodeState): { toe: number; heel: number } {
  const [a, b, c] = [upper, lower, foot].map((n) => bound(store, graph, n)), e = extent(store, graph, foot);
  if (a && b && c && e) {
    // Feet are longer than wide, and longer in front of the ankle than behind it.
    const [x, z] = ([0, 2] as const).map((k) => [e.hi[k], -e.lo[k]].sort((p, q) => q - p)) as [number[], number[]];
    const [toe, heel] = (x[0]! > z[0]! ? x : z).map((d) => d / (v3.dist(a, b) + v3.dist(b, c))) as [number, number];
    if (toe > 0.1 && toe < 0.5) return { toe, heel };
  }
  return { toe: TOE, heel: HEEL };
}

/** Gives a node a rotation in the world. `parent` is how its parent has turned since the last update of the graph. */
function turn(n: NodeState, world: Quat, parent: Quat): void {
  if (n.blocked) return;
  const up = n.parent ? quat.mul(parent, m4.decompose(n.parent.world).r) : quat.identity();
  n.animated.r = quat.norm(quat.mul(quat.conj(up), world));
}

/** Moves the ankle to its goal. The knee stays on the side where it is, and a straight leg bends forwards. */
function bend({ leg, hip, knee, ankle, goal, ahead, tilt }: Plan, sink: number): void {
  const h = v3.add(hip, [0, sink, 0]);
  const a = v3.dist(hip, knee), b = v3.dist(knee, ankle);
  const d = v3.sub(goal, h), far = Math.min(v3.len(d), (a + b) * 0.9995), z = v3.norm(d);
  const old = v3.norm(v3.sub(ankle, hip)), thigh = v3.sub(knee, hip);
  const side = v3.mad(v3.mad(thigh, old, -v3.dot(thigh, old)), ahead, 0.05 * a);
  const pole = v3.norm(v3.mad(side, z, -v3.dot(side, z)));
  const c = Math.max(-1, Math.min(1, (a * a + far * far - b * b) / (2 * a * far)));
  const bent = v3.add(v3.scale(z, a * c), v3.scale(pole, a * Math.sqrt(1 - c * c)));
  const first = quat.between(v3.norm(thigh), v3.norm(bent));
  const shin = quat.rotate(first, v3.sub(ankle, knee));
  const second = quat.mul(quat.between(v3.norm(shin), v3.norm(v3.sub(v3.scale(z, far), bent))), first);
  const spin = (n: NodeState): Quat => m4.decompose(n.world).r;
  turn(leg.upper, quat.mul(first, spin(leg.upper)), quat.identity());
  turn(leg.lower, quat.mul(second, spin(leg.lower)), first);
  turn(leg.foot, quat.mul(tilt, spin(leg.foot)), second);
}
