import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TriangleBvh } from '../src/math/bvh.ts';
import { quat, v3 } from '../src/math/math.ts';
import type { Quat, Vec3 } from '../src/math/math.ts';
import { bodyShape, boxHull, collide, contains, convexHull, cylinderHull } from '../src/physics/shapes.ts';
import type { Shape } from '../src/physics/shapes.ts';
import { Body, PhysicsWorld, hullMass } from '../src/physics/world.ts';
import type { BodyParams } from '../src/physics/world.ts';

const params = (p: Partial<BodyParams> = {}): BodyParams => ({ mass: 1, useGravity: true, restitution: 0, staticFriction: 0.5, dynamicFriction: 0.4, linearDamping: 0, angularDamping: 0, precise: false, ...p });
const box = (h: Vec3): Shape => ({ kind: 'hull', hull: boxHull([0, 0, 0], h) });
const ball = (r: number): Shape => ({ kind: 'sphere', center: [0, 0, 0], radius: r });
const I: Quat = [0, 0, 0, 1];
const floor = (rot: Quat = I, p: BodyParams | null = null): Body => new Body(0, [box([20, 0.5, 20])], quat.rotate(rot, [0, -0.5, 0]), rot, p);
const run = (w: PhysicsWorld, s: number): void => { for (let i = 0; i < s * w.params.frameRate; i++) w.step(1 / w.params.frameRate); };
const near = (a: number, b: number, e: number, m = ''): void => assert.ok(Math.abs(a - b) <= e, `${m} ${a} is not ${b} ± ${e}`);

test('hull of a triangulated box has 8 corners and 6 quads, with the mass properties of a box', () => {
  const pts: Vec3[] = [];
  for (const v of boxHull([1, 2, 3], [0.5, 1, 1.5]).verts) pts.push(v, [...v] as Vec3, [...v] as Vec3);
  pts.push([1, 3, 3], [1, 2, 3]);
  const h = convexHull(pts)!;
  assert.equal(h.verts.length, 8);
  assert.deepEqual(h.faces.map((f) => f.length), [4, 4, 4, 4, 4, 4]);
  assert.equal(h.edges.length, 12);
  const m = hullMass(h);
  near(m.volume, 6, 1e-6);
  m.center.forEach((c, i) => near(c, [1, 2, 3][i]!, 1e-6));
  near(m.inertia[0], (6 / 12) * (4 + 9), 1e-5);
  near(m.inertia[4], (6 / 12) * (1 + 9), 1e-5);
  near(m.inertia[1], 0, 1e-6);
  assert.equal(convexHull([[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]]), null);
});

test('contact tests give normals from the first to the second shape', () => {
  const b: Shape = { kind: 'hull', hull: boxHull([0, 0, 0], [1, 1, 1]) };
  const s = collide({ kind: 'sphere', center: [0, 1.4, 0], radius: 0.5 }, b);
  near(s[0]!.depth, 0.1, 1e-9);
  assert.deepEqual(s[0]!.normal.map((x) => Math.round(x) + 0), [0, -1, 0]);
  const c = collide(b, { kind: 'hull', hull: boxHull([0.5, 1.9, 0], [1, 1, 1]) });
  assert.equal(c.length, 4);
  for (const x of c) { near(x.normal[1], 1, 1e-9); near(x.depth, 0.1, 1e-9); }
  assert.equal(collide(b, { kind: 'hull', hull: boxHull([0, 2.01, 0], [1, 1, 1]) }).length, 0);
  const corner = collide({ kind: 'sphere', center: [1.2, 1.2, 1.2], radius: 0.4 }, b);
  near(corner[0]!.depth, 0.4 - Math.sqrt(0.12), 1e-6);
  const cap = collide({ kind: 'capsule', a: [-3, 1.3, 0], b: [3, 1.3, 0], radius: 0.4 }, b);
  assert.ok(cap.length >= 1);
  near(cap[0]!.depth, 0.1, 1e-6);
  assert.ok(contains({ kind: 'hull', hull: cylinderHull([0, 0, 0], 1, 2) }, [0.5, 0.5, 0.9]));
  assert.ok(!contains({ kind: 'hull', hull: cylinderHull([0, 0, 0], 1, 2) }, [0, 0, 1.1]));
});

test('free fall follows the gravity of the scene', () => {
  const w = new PhysicsWorld({ gravity: -2 });
  const b = new Body(1, [ball(0.5)], [0, 100, 0], I, params());
  w.add(b);
  run(w, 2);
  near(b.velocity[1], -4, 1e-6);
  near(b.pos[1], 96, 0.05);
});

test('damping follows V(t+dt) = V(t)(1 - d dt)', () => {
  const w = new PhysicsWorld({ gravity: 0 });
  const b = new Body(1, [ball(0.5)], [0, 0, 0], I, params({ linearDamping: 0.5, angularDamping: 2 }));
  b.velocity = [1, 0, 0]; b.angular = [0, 1, 0];
  w.add(b);
  run(w, 1);
  near(b.velocity[0], 0.99 ** 50, 1e-9);
  near(b.angular[1], 0.96 ** 50, 1e-9);
});

test('restitution and bounce threshold', () => {
  const drop = (e: number, h: number, threshold: number): number => {
    const w = new PhysicsWorld({ frameRate: 200, bounceThreshold: threshold });
    w.add(floor(I, params({ mass: 0, restitution: e })));
    const b = new Body(1, [ball(0.5)], [0, 0.5 + h, 0], I, params({ restitution: e }));
    w.add(b);
    let top = 0, hit = false;
    for (let i = 0; i < 800; i++) { w.step(1 / 200); if (b.velocity[1] > 0) hit = true; if (hit) top = Math.max(top, b.pos[1] - 0.5); }
    return top;
  };
  near(drop(0.8, 2, 1), 2 * 0.64, 0.08, 'height after a bounce');
  assert.ok(drop(0.8, 0.02, 1) < 0.01, 'a slow contact does not bounce');
});

test('friction holds a box on a slope below the static angle and lets it slide above', () => {
  const slide = (deg: number): number => {
    const q = quat.axisAngle([0, 0, 1], (deg * Math.PI) / 180);
    const w = new PhysicsWorld({ frameRate: 100 });
    w.add(floor(q, params({ mass: 0 })));
    const start = quat.rotate(q, [0, 0.25, 0]);
    const b = new Body(1, [box([0.25, 0.25, 0.25])], start, q, params());
    w.add(b);
    run(w, 2);
    return v3.dist(b.pos, start);
  };
  assert.ok(slide(20) < 0.03, 'tan 20° = 0.36 is below the static coefficient 0.5');
  const a = 9.81 * (Math.sin((35 * Math.PI) / 180) - 0.4 * Math.cos((35 * Math.PI) / 180));
  near(slide(35), 0.5 * a * 4, 0.35, 'sliding distance with the dynamic coefficient');
});

test('a stack of boxes comes to rest and falls asleep', () => {
  const w = new PhysicsWorld();
  w.add(floor());
  const s = [0, 1, 2, 3].map((i) => new Body(i + 1, [box([0.5, 0.5, 0.5])], [i * 0.05, 0.52 + i * 1.02, 0], I, params()));
  s.forEach((b) => w.add(b));
  run(w, 5);
  s.forEach((b, i) => { near(b.pos[1], 0.5 + i, 0.04, `box ${i}`); assert.ok(b.asleep, `box ${i} sleeps`); });
  w.takeContacts();
});

test('a ball rolls without slipping down a slope', () => {
  const q = quat.axisAngle([0, 0, 1], -0.2);
  const w = new PhysicsWorld({ frameRate: 200 });
  w.add(floor(q, params({ mass: 0, staticFriction: 1, dynamicFriction: 1 })));
  const b = new Body(1, [ball(0.5)], quat.rotate(q, [0, 0.5, 0]), I, params({ staticFriction: 1, dynamicFriction: 1 }));
  w.add(b);
  run(w, 1);
  near(v3.len(b.velocity), (9.81 * Math.sin(0.2)) / 1.4, 0.06);
  near(-b.angular[2] * 0.5, v3.len(b.velocity), 0.05);
});

test('static triangle meshes stop falling bodies, whatever the shape', () => {
  const pos = new Float32Array([-5, 0, -5, 5, 0, -5, 5, 0, 5, -5, 0, 5]);
  const bvh = new TriangleBvh(pos, new Uint32Array([0, 2, 1, 0, 3, 2]));
  const w = new PhysicsWorld();
  w.add(new Body(0, [{ kind: 'mesh', bvh }], [0, 0, 0], I, null));
  const a = new Body(1, [box([0.5, 0.5, 0.5])], [-2, 1, 0.3], I, params());
  const b = new Body(2, [ball(0.4)], [0.2, 1, 0], I, params());
  const c = new Body(3, [{ kind: 'capsule', a: [-0.5, 0, 0], b: [0.5, 0, 0], radius: 0.3 }], [2.5, 1, 0], I, params());
  const d = new Body(4, [{ kind: 'hull', hull: cylinderHull([0, 0, 0], 0.4, 1) }], [0, 1, 3], I, params());
  [a, b, c, d].forEach((x) => w.add(x));
  run(w, 4);
  near(a.pos[1], 0.5, 0.03); near(b.pos[1], 0.4, 0.03); near(c.pos[1], 0.3, 0.03); near(d.pos[1], 0.4, 0.04);
});

test('fixed steps: the result does not depend on the frame time', () => {
  const sim = (frame: number): Vec3 => {
    const w = new PhysicsWorld();
    w.add(floor());
    const b = new Body(1, [box([0.3, 0.2, 0.4])], [0, 2, 0], quat.axisAngle([1, 1, 0], 0.7), params({ restitution: 0.3 }));
    w.add(b);
    for (let i = 0; i < 2 / frame; i++) w.advance(frame);
    return b.pos;
  };
  const [a, b] = [sim(1 / 60), sim(1 / 144)];
  assert.ok(v3.dist(a, b) < 0.01, `${a} ${b}`);
});

test('bvh raycast agrees with testing every triangle', () => {
  const n = 400;
  let seed = 7;
  const rnd = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const pos = Float32Array.from({ length: n * 9 }, (_, i) => rnd() * 2 + (i % 9 < 9 ? Math.floor(i / 9) % 7 : 0));
  const idx = Uint32Array.from({ length: n * 3 }, (_, i) => i);
  const bvh = new TriangleBvh(pos, idx);
  const one = Array.from({ length: n }, (_, i) => new TriangleBvh(pos, idx.subarray(i * 3, i * 3 + 3)));
  for (let k = 0; k < 40; k++) {
    const ray = { origin: [-3, rnd() * 8, rnd() * 8] as Vec3, dir: v3.norm([1, rnd() - 0.5, rnd() - 0.5]) };
    const want = Math.min(...one.map((o) => o.raycast(ray)?.t ?? Infinity));
    const got = bvh.raycast(ray)?.t ?? Infinity;
    assert.ok(want === got || Math.abs(want - got) < 1e-6);
  }
});

/** A disc with 64 sides and rounded edges, standing on y = 0. */
const disc = (r: number, h: number): Vec3[] => [[r - 0.01, 0], [r, 0.01], [r, h - 0.01], [r - 0.01, h]].flatMap(([a, y]) => Array.from({ length: 64 }, (_, i): Vec3 => [a! * Math.cos((i * Math.PI) / 32), y!, a! * Math.sin((i * Math.PI) / 32)]));

test('hulls with many corners are reduced and keep their size and their flat sides', () => {
  const s = bodyShape(disc(0.2, 0.1))!;
  assert.ok(s.kind === 'hull' && s.hull.verts.length <= 64, `${s.kind === 'hull' && s.hull.verts.length} corners`);
  near(hullMass(s.hull).volume, Math.PI * 0.04 * 0.1, 0.12 * Math.PI * 0.04 * 0.1);
  for (const y of [1, -1]) assert.ok(s.hull.faces.some((f, i) => s.hull.normals[i]![1] * y > 0.9999 && f.length >= 8), 'a side to stand on');
  const b = bodyShape(boxHull([1, 0, 0], [1, 2, 3]).verts)!;
  assert.ok(b.kind === 'hull' && b.hull.verts.length === 8 && b.hull.faces.length === 6, 'a box is left alone, though its corners are all as far from the centre');
  assert.equal(bodyShape([[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]]), null);
});

test('a body that is round to a few percent is a ball', () => {
  const globe = (r: Vec3, n: number): Vec3[] => Array.from({ length: n }, (_, i): Vec3 => { const y = 1 - (2 * i) / (n - 1), a = i * 2.39996, s = Math.sqrt(1 - y * y); return [5 + r[0] * s * Math.cos(a), r[1] * y, r[2] * s * Math.sin(a)]; });
  const b = bodyShape(globe([0.3, 0.3, 0.3], 600))!;
  assert.ok(b.kind === 'sphere');
  near(b.radius, 0.3, 0.003); near(b.center[0], 5, 0.003);
  assert.equal(bodyShape(globe([0.3, 0.27, 0.3], 600))!.kind, 'hull', 'an egg');
  assert.equal(bodyShape(boxHull([0, 0, 0], [1, 1, 1]).verts)!.kind, 'hull', 'a cube');
});

test('a tower of turned discs stands and falls asleep', () => {
  const w = new PhysicsWorld({ frameRate: 100 });
  w.add(floor(I, null));
  const shape = bodyShape(disc(0.18, 0.1))!;
  const tower = Array.from({ length: 5 }, (_, i) => new Body(i + 1, [shape], [0, 0.101 * i, 0], quat.axisAngle([0, 1, 0], i * 0.26), params({ staticFriction: 0.45, dynamicFriction: 0.35, restitution: 0.05 })));
  for (const b of tower) w.add(b);
  run(w, 4);
  for (const [i, b] of tower.entries()) { near(b.pos[1], 0.1 * i, 0.03); near(Math.hypot(b.pos[0], b.pos[2]), 0, 0.01); assert.ok(b.asleep, `disc ${i} sleeps`); }
});

test('a turned shape whose ends are tiny rings gets a closed hull and stands on the ground', () => {
  // A round doll as modelling tools write it: the profile starts and ends right beside the axis.
  const profile = [[0.0001, 0], [0.33, 0], [0.45, 0.16], [0.5, 0.38], [0.44, 0.64], [0.26, 0.85], [0.0001, 0.92]] as const;
  for (const scale of [0.18, 0.24, 0.4, 3]) for (const turn of [0, 0.31]) {
    const points = profile.flatMap(([r, y]) => Array.from({ length: 10 }, (_, i): Vec3 => [r * scale * Math.cos((i * Math.PI) / 5 + turn), y * scale, r * scale * Math.sin((i * Math.PI) / 5 + turn)]));
    const h = convexHull(points)!, what = `scale ${scale}, turn ${turn}`;
    assert.ok(h.sides.every(([p, q]) => p !== q), `${what}: every edge has two faces`);
    for (const [i, f] of h.faces.entries()) for (const p of h.verts) assert.ok(v3.dot(h.normals[i]!, v3.sub(p, h.verts[f[0]!]!)) < 2e-3 * scale, `${what}: convex`);
    const w = new PhysicsWorld();
    w.add(new Body(1, [{ kind: 'mesh', bvh: new TriangleBvh(new Float32Array([-9, 0, -9, -9, 0, 9, 9, 0, 9, 9, 0, -9]), new Uint32Array([0, 1, 2, 0, 2, 3])) }], [0, 0, 0], I, null));
    const doll = new Body(2, [bodyShape(points)!], [0.7, 0.004, -0.3], I, params({ mass: 0.4 }));
    w.add(doll);
    run(w, 3);
    for (const k of [0, 1, 2]) near(doll.pos[k]!, [0.7, 0, -0.3][k]!, 0.01 * Math.max(1, scale), what);
  }
});

test('contacts between hulls do not depend on which one comes first', () => {
  let seed = 3;
  const random = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  let touching = 0;
  for (let k = 0; k < 300; k++) {
    const at = (o: Vec3): Shape => ({ kind: 'hull', hull: convexHull(Array.from({ length: 12 }, (): Vec3 => [o[0] + random(), o[1] + random(), o[2] + random()]))! });
    const a = at([0, 0, 0]), b = at([random() * 1.6, random() * 1.6, random() * 1.6]);
    const x = collide(a, b), y = collide(b, a);
    assert.equal(x.length > 0, y.length > 0);
    if (!x.length) continue;
    touching++;
    const deep = (c: typeof x): number => Math.max(...c.map((p) => p.depth));
    // A manifold may leave out its deepest point when the others are nearly as deep.
    near(deep(x), deep(y), 0.2 * Math.max(deep(x), deep(y)) + 1e-3);
  }
  assert.ok(touching > 50);
});
