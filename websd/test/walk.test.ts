import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AnimationControl, AnimationState } from '../src/engine/animation.ts';
import { GESTURE, REFERENCE_AVATAR } from '../src/engine/avatar.ts';
import { ClipMixer, gait, strideSpeed } from '../src/engine/clips.ts';
import { findPath, Route, WalkGrid } from '../src/engine/pathfinding.ts';
import type { Vec3 } from '../src/math/math.ts';
import { frustum } from '../src/math/math.ts';
import { clipBehind, facingPlane, flatSurface, isMirror, reflectionMatrix } from '../src/render/planar.ts';
import { Builder, shapes } from '../tools/builder.ts';
import { Stage, lookAt, m4, near, quat, v3 } from './helpers.ts';

const length = (p: Vec3[]): number => new Route(p).length;

test('path finding goes around walls, through gaps and by the shortest way', () => {
  // A wall at x = 2 with a gap at z = 3.
  const wall = new WalkGrid((x, z) => (Math.abs(x) > 6 || Math.abs(z) > 6 || (Math.abs(x - 2) < 0.3 && Math.abs(z - 3) > 0.5) ? null : 0));
  const p = findPath(wall, [0, 0, 0], [4, 0, 0])!;
  assert.deepEqual(p[0], [0, 0, 0]); assert.deepEqual(p.at(-1), [4, 0, 0]);
  const cross = p.findIndex((q) => q[0] > 2), t = (2 - p[cross - 1]![0]) / (p[cross]![0] - p[cross - 1]![0]);
  assert.ok(Math.abs(v3.lerp(p[cross - 1]!, p[cross]!, t)[2] - 3) < 0.55, 'through the gap');
  assert.ok(length(p) < 1.12 * (2 * Math.hypot(2, 2.6)), `not much longer than the string, ${length(p)}`);
  for (let i = 1; i < p.length; i++) assert.ok(wall.clear(p[i - 1]!, p[i]!), 'every part is free');
  assert.equal(findPath(new WalkGrid((x) => (Math.abs(x - 2) < 0.3 || Math.abs(x) > 6 ? null : 0)), [0, 0, 0], [4, 0, 0], 3000), null, 'closed wall');
  assert.equal(findPath(wall, [0, 0, 0], [40, 0, 0]), null, 'no ground');
  assert.ok(Math.abs(length(findPath(new WalkGrid(() => 0), [0, 0, 0], [5, 0, 3])!) - Math.hypot(5, 3)) < 0.01, 'open ground is crossed in a straight line');
});

test('path finding climbs stairs, but no ledges, and tells a bridge from the way below it', () => {
  const stairs = (rise: number) => new WalkGrid((x, z) => (Math.abs(z) > 2 || Math.abs(x) > 8 ? null : Math.max(0, Math.min(6, Math.ceil((x - 1) / 0.3))) * rise));
  near(findPath(stairs(0.17), [0, 0, 0], [4, 1.02, 0])!.at(-1)!, [4, 1.02, 0]);
  assert.equal(findPath(stairs(0.3), [0, 0, 0], [4, 1.8, 0]), null);
  // An arch along x over a path along z. The ray of a body at height y meets the arch only from above.
  const arch = (x: number): number => 2.2 * Math.max(0, 1 - (x / 5) ** 2);
  const bridge = new WalkGrid((x, z, y) => {
    if (Math.abs(x) > 8 || Math.abs(z) > 8) return null;
    const h = Math.abs(z) < 0.8 && Math.abs(x) < 5 ? arch(x) : 0;
    if (h <= y + 0.45) return h;
    return h > 1.7 ? 0 : null;
  });
  const over = findPath(bridge, [-7, 0, 0], [7, 0, 0])!, under = findPath(bridge, [0, 0, -4], [0, 0, 4])!, top = findPath(bridge, [-7, 0, 0], [0, 2.2, 0])!;
  assert.ok(over && under && top);
  assert.ok(Math.abs(under[Math.floor(under.length / 2)]![1]) < 0.1 && length(under) < 9, 'below the arch');
  near([top.at(-1)![1]], [2.2], 0.05);
});

test('speed of a walk on the spot comes from the foot on the ground', () => {
  const dt = 0.02, v = 1.3;
  // Half a cycle on the ground moving back, half in the air moving forwards.
  const foot = (phase: number): Vec3[] => Array.from({ length: 51 }, (_, i) => { const t = (i * dt + phase) % 1; return t < 0.5 ? [0, 0, v * (0.25 - t)] : [0, 0.1 * Math.sin((t - 0.5) * 2 * Math.PI), v * (t - 0.75)]; });
  near([strideSpeed([foot(0), foot(0.5)], dt)], [v], 0.02);
  for (const s of [0.1, 0.4, 1, 1.2]) { const g = gait(s); near([g.share * g.pace], [s]); assert.ok(g.share <= 1); }
  assert.equal(gait(0).share, 0);
});

test('clips blend in and out in a quarter of a second, and looping clips keep their phase', () => {
  const m = new ClipMixer(0.25);
  assert.ok(m.idle);
  const wave = m.play(4, 2);
  m.update(0.125);
  near([m.blend()[0]!.amount], [0.5]);
  m.update(0.125);
  near([m.blend()[0]!.amount], [1]);
  m.mix([{ clip: 1, duration: 3, share: 0.25 }, { clip: 2, duration: 1, share: 0.75, speed: 2 }]);
  for (let i = 0; i < 25; i++) m.update(0.05);
  assert.ok(!m.tracks.includes(wave));
  // The amounts are applied one after the other: 1, then 3/4 of the way to the second.
  near(m.blend().map((x) => x.amount), [1, 0.75]);
  near([m.tracks[1]!.time], [(25 * 0.05 * 2) % 1], 1e-6);
  m.release();
  m.update(0.05);
  assert.ok(!m.idle && m.blend().every((x) => x.amount < 1), 'the authored animation takes over step by step');
  m.update(0.3);
  assert.ok(m.idle);
});

test('an animation that is held goes on where it stopped', () => {
  const s = new AnimationState();
  s.duration = s.end = 10;
  s.control(AnimationControl.play, 0);
  const at = (t: number): number => s.sample(t)!.time;
  near([at(3)], [3]);
  s.hold(3); near([at(8)], [3]);
  // A control that arrives while the clock stands counts at the held time.
  s.control(AnimationControl.update, 9, 2); near([at(9)], [3]);
  s.release(10); near([at(11)], [5]);
});

test('flat, smooth surfaces are mirrors: calm water, thin slabs and moving waves, but no balls and no boxes', () => {
  const water = { pbrMetallicRoughness: { roughnessFactor: 0.03 }, extensions: { KHR_materials_transmission: { transmissionFactor: 1 } } };
  assert.ok(isMirror(water)); assert.ok(isMirror({ pbrMetallicRoughness: { roughnessFactor: 0.05, metallicFactor: 1 } }));
  assert.ok(!isMirror({ pbrMetallicRoughness: { roughnessFactor: 0.4, metallicFactor: 1 } })); assert.ok(!isMirror({ pbrMetallicRoughness: { roughnessFactor: 0.05, metallicFactor: 0 } }));
  const flat = (g: { position: number[]; index: number[] }, m = m4.identity()) => flatSurface(g.position, g.index, m);
  // The planes of the builder face +z.
  const lying = m4.compose([0, 2, 0], quat.axisAngle([1, 0, 0], -Math.PI / 2), [1, 1, 1]);
  const waves = flat(shapes.plane(6, 4, 30, 20, (x, y) => 0.03 * Math.sin(5 * x) * Math.cos(4 * y)), lying)!;
  near(waves.normal, [0, 1, 0], 0.02); near([waves.offset], [2], 0.01);
  assert.equal(waves.back, null);
  assert.equal(facingPlane(waves, [0, 1, 0]), null, 'seen from below');
  const slab = flat(shapes.box(4, 0.1, 3))!;
  near([slab.offset, slab.back!], [0.05, -0.05], 1e-6);
  near(facingPlane(slab, [0, -3, 0])!.normal, [0, -1, 0]);
  assert.equal(flat(shapes.sphere(1)), null); assert.equal(flat(shapes.box(1)), null);
});

test('the mirrored view sees the reflection and cuts off what lies behind the mirror', () => {
  const n: Vec3 = [0, 1, 0], d = 0.5;
  near(m4.point(reflectionMatrix(n, d), [1, 2, 3]), [1, -1, 3]);
  const p = m4.perspective(0.9, 1.5, 0.1), view = m4.invert(lookAt([0, -2, 6], [0, 1, 0]));
  const vp = m4.mul(clipBehind(p, view, n, d)!, view);
  const inside = (q: Vec3): boolean => { const c = m4.clip(vp, q); return c[2] >= -c[3] && c[3] > 0; };
  assert.ok(inside([0, 0.6, 0]) && inside([1, 1.5, -2])); assert.ok(!inside([0, 0.4, 0]) && !inside([0, -1, 1]));
});

test('boxes outside the view are left out', () => {
  const vp = m4.mul(m4.perspective(0.9, 1.5, 0.1), m4.invert(lookAt([0, 0, 5], [0, 0, 0])));
  const planes = frustum.planes(vp);
  const at = (x: number, y: number, z: number) => ({ min: [x - 0.5, y - 0.5, z - 0.5] as Vec3, max: [x + 0.5, y + 0.5, z + 0.5] as Vec3 });
  assert.ok(frustum.sees(planes, at(0, 0, 0))); assert.ok(frustum.sees(planes, { min: [-50, -50, -50], max: [50, 50, 50] }));
  for (const b of [at(0, 0, 8), at(9, 0, 0), at(0, -7, 0)]) assert.ok(!frustum.sees(planes, b));
});

/** A floor, and an avatar of a root, a head with axes of its own, and two feet. The scene moves it 1 m/s along x. */
function walkingScene(extra: (b: Builder) => void = () => undefined, extras?: object): Builder {
  const b = new Builder('t');
  const solid = (n: object, mesh: number, mass = 0): number => b.node({ ...n, mesh, extensions: { MPEG_node_interactivity: { triggers: [{ type: 0, collider: mesh, isStatic: mass === 0, physics: { useGravity: true, mass, restitution: 0, staticFriction: 0.6, dynamicFriction: 0.5, linearDamping: 0.05, angularDamping: 0.2 } }] } } });
  solid({ name: 'floor', translation: [0, -0.5, 0] }, b.mesh(shapes.box(20, 1, 20)));
  const root = b.node({ name: 'avatar' });
  const hips = b.node({ name: 'hips', translation: [0, 1, 0] }, root);
  const head = b.node({ name: 'head', translation: [0, 0.6, 0], rotation: quat.axisAngle([1, 0, 0], Math.PI / 2) }, hips);
  const feet = [0.1, -0.1].map((x, i) => b.node({ name: `foot ${i}`, translation: [x, -1, 0] }, hips));
  b.json.nodes![root]!.extensions = { MPEG_node_avatar: { type: REFERENCE_AVATAR, mappings: [{ path: '/full_body', node: hips }, { path: '/full_body/head', node: head }, { path: '/full_body/foot_left', node: feet[0] }, { path: '/full_body/foot_right', node: feet[1] }] } };
  const body = b.mesh(shapes.box(0.4, 1.6, 0.4));
  b.node({ name: 'body', translation: [0, 0, 0], extensions: { MPEG_node_interactivity: { triggers: [{ type: 0, collider: body, isStatic: true }] } } }, hips);
  b.animation('tour', [{ node: hips, path: 'translation', times: [0, 8], values: [[0, 1, 0], [8, 1, 0]] }, { node: hips, path: 'rotation', times: [0], values: [[0, Math.SQRT1_2, 0, Math.SQRT1_2]] }]);
  const still = [{ node: hips, path: 'translation' as const, times: [0], values: [[0, 1, 0]] }, { node: hips, path: 'rotation' as const, times: [0], values: [[0, 0, 0, 1]] }];
  b.animation('idle', still);
  // Each foot goes back by 0.6 m in half a second.
  const step = (a: number): number[][] => [[0, a ? -0.9 : -1, a ? -0.3 : 0.3], [0, a ? -1 : -0.9, a ? 0.3 : -0.3], [0, a ? -0.9 : -1, a ? -0.3 : 0.3]];
  b.animation('walk', [...still, ...feet.map((node, i) => ({ node, path: 'translation' as const, times: [0, 0.5, 1], values: step(i) }))]);
  b.animation('wave', [...still, { node: head, path: 'translation', times: [0, 1], values: [[0, 0.7, 0], [0, 0.7, 0]] }]);
  solid({ name: 'ball', translation: [0.7, 0.3, 4] }, b.mesh(shapes.sphere(0.3)), 1);
  if (extras) b.json.scenes![0]!.extras = extras;
  extra(b);
  return b;
}

test('an avatar walks to a place, pushes what is in its way, returns and goes on with its animation', async () => {
  const s = await Stage.open(walkingScene());
  const { avatars } = s.rt, w = avatars.walker!;
  near([w.pace], [1.2], 0.02);
  s.run(2);
  assert.ok(avatars.canWalk);
  near(s.pos('hips'), [2, 1, 0], 0.05); near([w.place.yaw], [Math.PI / 2], 1e-3);
  assert.equal(avatars.walkTo([0, 0, 40], s.rt.clock.now), false, 'no ground there');
  assert.ok(avatars.walkTo([0, 0, 6], s.rt.clock.now));
  const seen: Vec3[] = [];
  let fastest = 0;
  for (let i = 0; i < 450; i++) { const before = s.pos('hips'); s.run(0.02); seen.push(s.pos('hips')); fastest = Math.max(fastest, v3.dist(before, s.pos('hips')) / 0.02); }
  assert.ok(fastest < 1.6, `no jumps, ${fastest}`);
  near(s.pos('hips'), [0, 1, 6], 0.02);
  assert.ok(v3.dist(s.pos('ball'), [0.7, 0.3, 4]) > 0.3, 'the ball was pushed');
  near([s.pos('head')[1]], [1.6], 0.01);
  const start = s.time;
  while (w.away && s.time < start + 40) s.run(0.1);
  assert.ok(s.time > start + 10 && s.time < start + 30, 'back after a while');
  const at = s.pos('hips'); s.run(1);
  near(at, [2, 1, 0], 0.3, 'the tour goes on where it stopped');
  near(v3.sub(s.pos('hips'), at), [1, 0, 0], 0.15);
});

test('ACTION_SET_AVATAR plays the clip of that name in place, and the tour waits', async () => {
  const s = await Stage.open(walkingScene((b) => b.sceneExtension('MPEG_scene_interactivity', {
    triggers: [{ type: 2, userInputDescription: '/user/hand/right/input/select/click', nodes: [0] }], actions: [{ type: 8, nodes: [1], avatarAction: `${GESTURE}wave` }],
    behaviors: [{ triggers: [0], actions: [0], triggersCombinationControl: '', triggersActivationControl: 1, actionsControl: 0 }],
  })));
  s.view = lookAt([0, 4, 9], [0, 0, 7]);
  s.run(2);
  s.point([0, 0, 7], false); s.run(0.02); s.point([0, 0, 7], true); s.run(0.5);
  const [x] = s.pos('hips');
  near(s.pos('hips'), [2, 1, 0], 0.06); near([s.pos('head')[1]], [1.7], 0.01);
  s.run(0.2);
  near([s.pos('hips')[0]], [x], 0.01);
  s.run(1.3);
  near([s.pos('head')[1]], [1.6], 0.01);
  assert.ok(s.pos('hips')[0] > x + 0.5 && s.pos('hips')[0] < x + 1.5, `on its way again, ${s.pos('hips')}`);
});

test('the head turns to the user on top of its animation, whatever the axes of the joint', async () => {
  const s = await Stage.open(walkingScene(undefined, { clickToWalk: false }));
  assert.equal(s.rt.avatars.canWalk, false, 'switched off by the scene');
  s.rt.animations.enabled = false;
  // The head joint is turned by 90 degrees about x, so its y axis is the face.
  const face = (): Vec3 => m4.dir(s.node('head').world, [0, 1, 0]);
  s.view = lookAt([0, 1.6, 5], [0, 1.6, 0]); s.run(1.5);
  near(face(), [0, 0, 1], 0.02);
  s.view = lookAt([5, 1.6, 5], [0, 1.6, 0]); s.run(1.5);
  near(face(), [Math.SQRT1_2, 0, Math.SQRT1_2], 0.02);
  s.view = lookAt([5, 1.6, -1], [0, 1.6, 0]); s.run(1.5);
  assert.ok(Math.abs(Math.atan2(face()[0], face()[2]) - 1.1) < 0.02, 'no further than a neck allows');
  s.view = lookAt([0.1, 1.6, -5], [0, 1.6, 0]); s.run(1.5);
  near(face(), [0, 0, 1], 0.02);
});

/** An avatar with legs, and the clips to walk on them. */
function person(b: Builder): void {
  const root = b.node({ name: 'avatar' }), hips = b.node({ name: 'hips', translation: [0, 1, 0] }, root);
  const legs = ([['left', 0.1], ['right', -0.1]] as const).map(([side, x]) => {
    const upper = b.node({ name: `upper ${side}`, translation: [x, -0.1, 0] }, hips), lower = b.node({ name: `lower ${side}`, translation: [0, -0.42, 0] }, upper), foot = b.node({ name: `foot ${side}`, translation: [0, -0.4, 0] }, lower);
    return { side, upper, lower, foot };
  });
  const paths = legs.flatMap(({ side, upper, lower, foot }) => [[`leg_${side}`, upper], [`leg_${side}/lower_leg_${side}`, lower], [`leg_${side}/lower_leg_${side}/foot_${side}`, foot]] as [string, number][]);
  b.json.nodes![root]!.extensions = { MPEG_node_avatar: { type: REFERENCE_AVATAR, mappings: [{ path: '/full_body', node: hips }, ...paths.map(([p, node]) => ({ path: `/full_body/lower_body/${p}`, node }))] } };
  const still = [{ node: hips, path: 'translation' as const, times: [0], values: [[0, 1, 0]] }];
  b.animation('idle', still);
  // The thighs swing by 20 degrees, and the knee of the leg that comes forward bends.
  const x = (a: number): number[] => quat.axisAngle([1, 0, 0], (a * Math.PI) / 180);
  b.animation('walk', [...still, ...legs.flatMap(({ upper, lower }, i) => [
    { node: upper, path: 'rotation' as const, times: [0, 0.5, 1], values: i ? [x(20), x(-20), x(20)] : [x(-20), x(20), x(-20)] },
    { node: lower, path: 'rotation' as const, times: [0, 0.25, 0.5, 0.75, 1], values: i ? [x(0), x(50), x(0), x(0), x(0)] : [x(0), x(0), x(0), x(50), x(0)] },
  ])]);
}

test('on steps each foot stands on its own ground, and no foot cuts into a step', async () => {
  const b = new Builder('t');
  const solid = (n: object, mesh: number): number => b.node({ ...n, mesh, extensions: { MPEG_node_interactivity: { triggers: [{ type: 0, collider: mesh, isStatic: true }] } } });
  solid({ name: 'floor', translation: [0, -0.5, 0] }, b.mesh(shapes.box(8, 1, 12)));
  // Six steps of 0.18 m up along z, then level ground.
  const RISE = 0.18, TREAD = 0.24, Z = 1;
  for (let i = 0; i < 6; i++) solid({ name: `step ${i}`, translation: [0, (RISE * (i + 1)) / 2, Z + TREAD * i + 1.5] }, b.mesh(shapes.box(2, RISE * (i + 1), 3)));
  const ground = (z: number): number => RISE * Math.max(0, Math.min(6, Math.floor((z - Z) / TREAD) + 1));
  person(b);
  const s = await Stage.open(b);
  s.run(2);
  const foot = (side: string): Vec3 => s.pos(`foot ${side}`);
  const deepest = (): number => Math.max(...['left', 'right'].map((k) => { const [, y, z] = foot(k); return ground(z) + 0.08 - y; }));
  for (const goal of [[0, 6 * RISE, 3.2], [0, 0, 0], [0, 3 * RISE, Z + 2.5 * TREAD]] as Vec3[]) {
    assert.ok(s.rt.avatars.walkTo(goal, s.rt.clock.now), `a way to ${goal}`);
    let worst = 0, last = [foot('left'), foot('right')], fastest = 0;
    for (let i = 0; i < 900 && s.rt.avatars.walker!.walking; i++) {
      s.run(0.02);
      worst = Math.max(worst, deepest());
      const now = [foot('left'), foot('right')];
      fastest = Math.max(fastest, ...now.map((p, k) => v3.dist(p, last[k]!) / 0.02));
      last = now;
    }
    s.run(1);
    assert.ok(worst < 0.045, `${goal}: a foot is ${worst.toFixed(3)} m in a step`);
    assert.ok(fastest < 6.5, `no jumps, ${fastest}`);
    for (const k of ['left', 'right']) { const [, y, z] = foot(k); near([y], [ground(z + 0.1) + 0.08], 0.012, `${k} foot stands on the ground at ${goal}`); }
  }
});

test('the way over an arched bridge stays on its deck, in both directions and with a turn in the middle', async () => {
  const b = new Builder('t');
  const solid = (n: object, mesh: number): number => b.node({ ...n, mesh, extensions: { MPEG_node_interactivity: { triggers: [{ type: 0, collider: mesh, isStatic: true }] } } });
  // Two banks, a ditch between them, and planks from bank to bank that rise to 1.1 m.
  for (const z of [-5, 5]) solid({ name: `bank ${z}`, translation: [0, -0.5, z] }, b.mesh(shapes.box(6, 1, 4)));
  solid({ name: 'ditch', translation: [0, -1.5, 0] }, b.mesh(shapes.box(6, 1, 6)));
  const deck = (z: number): number => (Math.abs(z) < 3.2 ? 1.1 * Math.cos((z * Math.PI) / 6.4) : 0), plank = b.mesh(shapes.box(1.6, 0.05, 0.17));
  for (let z = -3.12; z < 3.2; z += 0.16) solid({ translation: [0, deck(z) - 0.025, z], rotation: quat.axisAngle([1, 0, 0], Math.atan((1.1 * Math.PI / 6.4) * Math.sin((z * Math.PI) / 6.4))) }, plank);
  person(b);
  b.json.nodes!.find((n) => n.name === 'avatar')!.translation = [0, 0, -4.5];
  const s = await Stage.open(b);
  s.run(2);
  const w = s.rt.avatars.walker!;
  for (const [goal, stop] of [[[0, 0, 4.5], 20], [[0, 0, -4.5], 3], [[0, 0, 4.5], 20], [[0, 0, -4.5], 20]] as [Vec3, number][]) {
    assert.ok(s.rt.avatars.walkTo(goal, s.rt.clock.now), `a way to ${goal}`);
    let worst = 0;
    for (let t = 0; t < stop * 50 && w.walking; t++) { s.run(0.02); worst = Math.max(worst, Math.abs(w.place.pos[1] - deck(w.place.pos[2]))); }
    assert.ok(worst < 0.12, `${goal}: ${worst.toFixed(2)} m off the deck`);
  }
  near([w.place.pos[2]], [-4.5], 0.15, 'it arrived');
});
