import assert from 'node:assert/strict';
import { test } from 'node:test';
import { distanceGain, hoaMatrix, impulseResponse } from '../src/engine/acoustics.ts';
import { SimulatedRuntime } from '../src/engine/anchors.ts';
import { REFERENCE_AVATAR } from '../src/engine/avatar.ts';
import { ActivationState, MultiUserState } from '../src/engine/interactivity.ts';
import { RecordingRenderer } from '../src/engine/node-mapping.ts';
import { recommendedView, recommendedViewports } from '../src/engine/viewport.ts';
import { entries, samples, writeIsobmff } from '../src/mpeg/isobmff-writer.ts';
import { Builder, shapes } from '../tools/builder.ts';
import { Stage, lookAt, m4, near, quat, v3 } from './helpers.ts';

const cube = shapes.box(1);
const RIGHT = '/user/hand/right/input/select/click';

/** Two cubes, a trigger on the first and whatever actions and behaviors a test needs. */
function interactive(o: { triggers: any[]; actions: any[]; behaviors: any[]; physics?: any; nodes?: Record<string, any>[] }): Builder {
  const b = new Builder('t');
  const mesh = b.mesh(cube);
  const base = [{ name: 'a', mesh, translation: [0, 0, 0] }, { name: 'b', mesh, translation: [3, 0, 0] }];
  for (const [i, n] of base.entries()) b.node({ ...n, ...o.nodes?.[i] });
  for (const n of o.nodes?.slice(2) ?? []) b.node({ mesh, ...n });
  b.material('red', [1, 0, 0]);
  b.sceneExtension('MPEG_scene_interactivity', { triggers: o.triggers, actions: o.actions, behaviors: o.behaviors, ...(o.physics ? { physics: o.physics } : {}) });
  return b;
}
const click = { type: 2, userInputDescription: RIGHT, nodes: [0] };
const behavior = (x: object): object => ({ triggers: [0], actions: [0], triggersCombinationControl: '', triggersActivationControl: 1, actionsControl: 0, ...x });
const move = (x: number, nodes = [1]): object => ({ type: 1, nodes, transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1] });

test('activation controls of Table 43', () => {
  const input = [false, true, true, false, false, true, false];
  const run = (c: number): string => { const s = new ActivationState(); return input.map((v) => ({ edge: 'E', level: 'l' })[s.step(c, v)!] ?? '.').join(''); };
  assert.equal(run(0), '.E.....', 'first enter');
  assert.equal(run(1), '.E...E.', 'each enter');
  assert.equal(run(2), '.El..E.', 'on');
  assert.equal(run(3), '...E...', 'first exit');
  assert.equal(run(4), '...E..E', 'each exit');
  assert.equal(run(5), 'E..El.E', 'off');
});

test('multi-user conditions of Annex I', () => {
  const go = (o: object, steps: [string[], number][]): boolean[] => { const s = new MultiUserState(); return steps.map(([u, t]) => s.step(o, u, 3, t)); };
  assert.deepEqual(go({ multiCondition: 0, duration: 2 }, [[['a'], 0], [['b'], 1], [['c'], 1.9]]), [false, false, true]);
  assert.deepEqual(go({ multiCondition: 0, duration: 1 }, [[['a'], 0], [['b'], 0.5], [['c'], 1.9]]), [false, false, false], 'too late');
  assert.deepEqual(go({ multiCondition: 2, number: 2, duration: 2 }, [[['a'], 0], [['a', 'b'], 1]]), [false, true]);
  assert.deepEqual(go({ multiCondition: 1, number: 1, duration: 1 }, [[['a'], 0], [['a'], 1.1]]), [false, true]);
  assert.deepEqual(go({ multiCondition: 1, number: 1, duration: 1 }, [[['a'], 0], [['a', 'b'], 0.5], [['a'], 1.1]]), [false, false, false]);
});

test('user input counts when the controller points at one of the nodes', async () => {
  const s = await Stage.open(interactive({ triggers: [click], actions: [move(7)], behaviors: [behavior({})] }));
  s.point([3, 0, 0], true); s.run(0.1);
  near(s.pos('b'), [3, 0, 0], 1e-5, 'pointing at b, which is no trigger node');
  s.point([0, 0, 0], false); s.run(0.1);
  s.point([0, 0, 0], true); s.run(0.1);
  near(s.pos('b'), [7, 0, 0]);
  assert.equal(s.rt.interactivity.runs[0], 1, 'one activation while the button stays down');
  assert.deepEqual(s.messages, []);
});

test('sequential actions add up their delays, parallel ones do not', async () => {
  const make = (actionsControl: number) => interactive({
    triggers: [click], actions: [{ ...move(5), delay: 1 }, { type: 0, nodes: [0], activationStatus: 1, delay: 1 }], behaviors: [behavior({ actions: [0, 1], actionsControl })],
  });
  for (const [control, hidden] of [[0, false], [1, true]] as const) {
    const s = await Stage.open(make(control));
    s.point([0, 0, 0], true); s.run(0.9);
    near(s.pos('b'), [3, 0, 0]);
    s.run(0.3);
    near(s.pos('b'), [5, 0, 0]);
    assert.equal(!s.node('a').active, hidden);
    s.run(1);
    assert.equal(s.node('a').active, false);
  }
});

test('the behavior with the higher priority wins for a node', async () => {
  const s = await Stage.open(interactive({ triggers: [click], actions: [move(5), move(9)], behaviors: [behavior({ priority: 1 }), behavior({ actions: [1], priority: 4 })] }));
  s.point([0, 0, 0], true); s.run(0.1);
  near(s.pos('b'), [9, 0, 0]);
  assert.deepEqual(s.rt.interactivity.runs, [0, 1]);
});

test('proximity uses the user when no reference node is given, and weights of the node', async () => {
  const s = await Stage.open(interactive({
    triggers: [{ type: 1, nodes: [0], distanceLowerLimit: 1, distanceUpperLimit: 4 }], actions: [{ type: 6, nodes: [1], material: 0 }, { type: 0, nodes: [1], activationStatus: 1 }],
    behaviors: [behavior({}), behavior({ actions: [1], triggersActivationControl: 4 })],
    nodes: [{ extensions: { MPEG_node_interactivity: { triggers: [{ type: 1, upperDistanceWeight: 0.5 }] } } }],
  }));
  s.view = lookAt([0, 0, 3], [0, 0, 0]); s.run(0.1);
  assert.equal(s.node('b').material, null, '3 m is outside 4 m x 0.5');
  s.view = lookAt([0, 0, 1.5], [0, 0, 0]); s.run(0.1);
  assert.equal(s.node('b').material, 0);
  assert.equal(s.node('b').active, true);
  s.view = lookAt([0, 0, 0.5], [0, 0, 0]); s.run(0.1);
  assert.equal(s.node('b').active, false, 'leaving through the lower limit');
});

test('visibility needs the active camera and an unblocked view', async () => {
  const b = interactive({ triggers: [{ type: 3, nodes: [0], cameraNode: 2 }], actions: [{ type: 0, nodes: [1], activationStatus: 1 }], behaviors: [behavior({})], nodes: [{}, {}] });
  const cam = b.camera([0, 0, 8], [0, 0, 0]);
  b.node({ name: 'wall', mesh: b.mesh(shapes.box(4, 4, 0.2)), translation: [0, 0, 3] });
  assert.equal(cam, 2);
  const s = await Stage.open(b);
  s.view = lookAt([0, 0, 8], [0, 0, 0]);
  s.run(0.1);
  assert.equal(s.node('b').active, true, 'no active camera');
  s.rt.cameraNode = 2; s.run(0.1);
  assert.equal(s.node('b').active, true, 'the wall hides the node');
  s.node('wall').enabled = false; s.run(0.1);
  assert.equal(s.node('b').active, false);
});

test('a falling box triggers a collision and comes to rest', async () => {
  const physics = { useGravity: true, mass: 1, restitution: 0.1, staticFriction: 0.6, dynamicFriction: 0.5 };
  const s = await Stage.open(interactive({
    triggers: [{ type: 0, nodes: [0, 2] }], actions: [{ type: 6, nodes: [0], material: 0 }], behaviors: [behavior({ triggersActivationControl: 0 })],
    nodes: [{ translation: [0, 3, 0], extensions: { MPEG_node_interactivity: { triggers: [{ type: 0, collider: 0, physics }] } } }, {},
      { name: 'floor', scale: [10, 1, 10], translation: [0, -0.5, 0], extensions: { MPEG_node_interactivity: { triggers: [{ type: 0, collider: 0, isStatic: true }] } } }],
  }));
  s.run(0.4);
  assert.equal(s.node('a').material, null);
  assert.ok(s.pos('a')[1] < 2.6);
  s.run(3);
  assert.equal(s.node('a').material, 0);
  near(s.pos('a'), [0, 0.5, 0], 0.02);
  near(s.pos('floor'), [0, -0.5, 0]);
  assert.deepEqual(s.messages, []);
});

test('manipulation: the node follows the hand and is blocked afterwards', async () => {
  const s = await Stage.open(interactive({
    triggers: [click, { type: 1, nodes: [0], referenceNode: 1, distanceUpperLimit: 1 }], actions: [{ type: 5, nodes: [0], manipulateActionType: 2, userInputDescription: '/user/hand/right/aim/pose' }, { type: 2, nodes: [0] }],
    behaviors: [behavior({}), behavior({ triggers: [1], actions: [1] })],
  }));
  s.point([0, 0, 0], true); s.step();
  s.point([1.5, 0, 0], true); s.step();
  const x = s.pos('a')[0];
  assert.ok(x > 1.2 && x < 1.8, `x = ${x}`);
  s.point([3, 0, 0], true); s.step(); s.step();
  const end = s.pos('a')[0];
  assert.ok(Math.abs(end - 3) < 0.4, `x = ${end}`);
  s.point([0, 0, 0], true); s.step(); s.step();
  near([s.pos('a')[0]], [end], 0.02, 'blocked');
});

test('interactivity definitions can use expressions over triggers', async () => {
  const s = await Stage.open(interactive({ triggers: [{ type: 1, nodes: [0], distanceUpperLimit: 5 }, { type: 1, nodes: [1], distanceUpperLimit: 5 }], actions: [move(9)], behaviors: [behavior({ triggers: [0, 1], triggersCombinationControl: '#0&~#1' })] }));
  s.view = lookAt([1.5, 0, 3], [0, 0, 0]); s.run(0.1);
  near(s.pos('b'), [3, 0, 0], 1e-5, 'both near');
  s.view = lookAt([-3, 0, 1], [0, 0, 0]); s.run(0.1);
  near(s.pos('b'), [9, 0, 0]);
});

test('anchors: pose, required anchoring, free space, alignment and actions', async () => {
  const b = new Builder('t');
  const mesh = b.mesh(cube);
  const at = (name: string, anchor: number, x = 0): number => b.node({ name, mesh, translation: [x, 0, 0], extensions: { MPEG_anchor: { anchor } } });
  at('table', 0); at('needed', 1); at('big', 2); at('fitted', 3); at('hand', 4);
  b.node({ name: 'free', mesh, translation: [5, 0, 0] });
  b.extension('MPEG_anchor', {
    trackables: [{ type: 3, geometricConstraint: 0 }, { type: 4, markerNode: 5 }, { type: 2, path: '/user/hand/right/aim/pose' }],
    anchors: [
      { trackable: 0, requiresAnchoring: false, actions: [0] }, { trackable: 1, requiresAnchoring: true }, { trackable: 0, requiresAnchoring: false, minimumRequiredSpace: [9, 9, 9] },
      { trackable: 0, requiresAnchoring: false, aligned: 2 }, { trackable: 2, requiresAnchoring: false },
    ],
  });
  b.sceneExtension('MPEG_scene_interactivity', { triggers: [], actions: [{ type: 0, nodes: [5], activationStatus: 1 }], behaviors: [] });
  const xr = new SimulatedRuntime();
  xr.lost.add(1);
  const s = await Stage.open(b, { xr });
  xr.poses.set(0, m4.compose([1, 2, 3], [0, 0, 0, 1], [1, 1, 1]));
  xr.spaces.set(0, [2, 3, 4]);
  s.run(0.1);
  near(s.pos('table'), [1, 2, 3]);
  assert.equal(s.node('needed').active, false);
  assert.equal(s.node('big').active, false, 'the asset needs more space');
  assert.equal(s.node('free').active, false, 'the action of the anchor ran');
  const box = s.rt.spatial.bounds(s.node('fitted'));
  near(v3.sub(box.max, box.min), [2, 3, 4], 1e-3); near(box.min, [0, 2, 1], 1e-3);
  near(s.pos('hand'), [0, 0, 0], 1e-5, 'not tracked, so it stays where the document puts it');
  s.rt.user.input.setPose('/user/hand/right', 'aim', m4.compose([0, 1, 0], [0, 0, 0, 1], [1, 1, 1]));
  xr.lost.delete(1); s.run(0.1);
  near(s.pos('hand'), [0, 1, 0]);
  assert.equal(s.node('needed').active, true);
  s.rt.anchors.enabled = false; s.run(0.1);
  near(s.pos('table'), [0, 0, 0]);
  assert.deepEqual(s.messages, []);
});

test('avatar parts are addressed by path', async () => {
  const b = new Builder('t');
  const root = b.node({ name: 'avatar', extensions: { MPEG_node_avatar: { type: REFERENCE_AVATAR, mappings: [{ path: '/full_body/upper_body', node: 1 }, { path: '/full_body/upper_body/head', node: 2 }, { path: '/full_body/upper_body/head/Litttle', node: 3 }, { path: '/wrong', node: 4 }] } } });
  const body = b.node({ name: 'body', translation: [0, 1, 0] }, root);
  const head = b.node({ name: 'head', translation: [0, 0.5, 0] }, body);
  b.node({ name: 'x' }, head); b.node({ name: 'y', translation: [0, 0, 1] }, head);
  const s = await Stage.open(b);
  s.view = lookAt([5, 1.5, 0], [0, 1.5, 0]); s.run(1.5);
  const [a] = s.rt.avatars.avatars;
  assert.equal(a!.part('head'), s.node('head')); assert.equal(a!.part('/full_body/upper_body/head/little'), s.node('x'));
  assert.equal(a!.problems.length, 1); assert.match(a!.problems[0]!, /not a prefix/);
  const dir = m4.dir(s.node('head').world, [0, 0, 1]);
  assert.ok(dir[0] > 0.8, `the head turns to the user, ${dir}`);
});

const mett = (json: object[], step = 1000, mode = 0, sync = (i: number): boolean => Array.isArray(json[i]) === false): Uint8Array => writeIsobmff({
  brands: ['isom'], tracks: [{ handler: 'meta', timescale: 1000, entry: entries.mett('model/gltf+json', mode), samples: json.map((j, i) => ({ data: samples.json(j), duration: step, sync: sync(i) })) }],
});

test('scene updates: patches apply in time, keep the state of other nodes and can run in a loop', async () => {
  const b = interactive({ triggers: [click], actions: [move(7)], behaviors: [behavior({})] });
  b.files.set('u.mp4', mett([[], [{ op: 'add', path: '/nodes/2', value: { name: 'new', mesh: 0, translation: [0, 5, 0] } }, { op: 'add', path: '/scenes/0/nodes/-', value: 2 }], [{ op: 'replace', path: '/nodes/2/translation', value: [0, 6, 0] }, { op: 'remove', path: '/nodes/77' }]]));
  b.media({ name: 'updates', loop: true, alternatives: [{ uri: 'u.mp4', mimeType: 'application/mp4' }] });
  b.sceneExtension('MPEG_scene_dynamic', { media: 0 });
  const s = await Stage.open(b);
  await s.settle();
  s.point([0, 0, 0], true); s.run(0.2);
  near(s.pos('b'), [7, 0, 0]);
  assert.equal(s.rt.graph.nodes.length, 2);
  s.run(1);
  near(s.pos('new'), [0, 5, 0]);
  near(s.pos('b'), [7, 0, 0], 1e-5, 'the moved node keeps its place');
  s.run(1);
  const last = s.rt.updater!.reports.at(-1)!;
  if (last.error || last.discarded) near(s.pos('new'), [0, last.applied ? 6 : 5, 0]);
  s.run(1);
  assert.equal(s.rt.graph.nodes.length, 2, 'the loop starts from the original document');
});

test('timed vertices reach the scene through a circular buffer', async () => {
  const b = new Builder('t');
  const frames = [0, 1, 2, 3].map((k) => { const f = new Float32Array(9); f.set([0, k, 0, 1, k, 0, 0, k + 1, 0]); return new Uint8Array(f.buffer); });
  b.files.set('v.mp4', writeIsobmff({ brands: ['isom'], tracks: [{ handler: 'meta', timescale: 10, entry: entries.mett('application/octet-stream'), samples: frames.map((data) => ({ data, duration: 5 })) }] }));
  b.media({ alternatives: [{ uri: 'v.mp4', mimeType: 'application/mp4' }], loop: false });
  const [pos] = b.timed(0, [{ type: 'VEC3', count: 3 }]);
  b.json.meshes!.push({ primitives: [{ attributes: { POSITION: pos! } }] });
  b.node({ name: 'tri', mesh: 0 });
  const s = await Stage.open(b);
  await s.settle();
  const y = (): number => s.rt.store.floats(pos)![1]!;
  assert.deepEqual(s.messages, []);
  assert.equal(y(), 0); s.run(0.6); assert.equal(y(), 1); s.run(0.5); assert.equal(y(), 2); s.run(2); assert.equal(y(), 3);
  assert.equal(s.rt.media.get(0)!.timeline.state, 'ended');
});

test('a buffer may number tracks that the alternative does not describe', async () => {
  const b = new Builder('t');
  const f = new Float32Array([0, 1, 0, 1, 1, 0, 0, 2, 0]);
  b.files.set('v.mp4', writeIsobmff({ brands: ['isom'], tracks: [{ handler: 'meta', timescale: 10, entry: entries.mett('application/octet-stream'), samples: [{ data: new Uint8Array(f.buffer), duration: 5 }] }] }));
  b.media({ alternatives: [{ uri: 'v.mp4', mimeType: 'application/mp4' }] });
  const [pos] = b.timed(0, [{ type: 'VEC3', count: 3 }], { tracks: [0] });
  b.json.meshes!.push({ primitives: [{ attributes: { POSITION: pos! } }] });
  b.node({ name: 'tri', mesh: 0 });
  const s = await Stage.open(b);
  await s.settle();
  assert.deepEqual(s.messages, []);
  assert.equal(s.rt.store.floats(pos)![1], 1);
});

test('animation timing samples (glat) drive the animations', async () => {
  const b = new Builder('t');
  b.node({ name: 'n', mesh: b.mesh(cube) });
  b.animation('slide', [{ node: 0, path: 'translation', times: [0, 2], values: [[0, 0, 0], [2, 0, 0]] }]);
  const ev = (state: number, speed = 1) => samples.glat([{ index: 0, speed, state }]);
  b.files.set('a.mp4', writeIsobmff({ brands: ['isom'], tracks: [{ handler: 'meta', timescale: 1000, entry: entries.glat(), samples: [{ data: ev(0), duration: 1000 }, { data: ev(3), duration: 1000 }, { data: ev(0, 0.5), duration: 5000 }] }] }));
  b.media({ alternatives: [{ uri: 'a.mp4', mimeType: 'application/mp4' }], loop: false });
  const size = Math.max(ev(0).length, ev(3).length);
  const [acc] = b.timed(0, [{ type: 'SCALAR', componentType: 5121, count: size }]);
  b.sceneExtension('MPEG_animation_timing', { accessor: acc });
  const s = await Stage.open(b);
  await s.settle();
  s.run(0.5); near([s.pos('n')[0]], [0.5], 0.05);
  s.run(1); const held = s.pos('n')[0]; s.run(0.4); near([s.pos('n')[0]], [held], 1e-6, 'paused');
  s.run(1.1); assert.ok(s.pos('n')[0] !== held, 'plays again');
  assert.deepEqual(s.messages, []);
});

test('mesh linking (vcor and post): the dependent mesh follows the shadow mesh', async () => {
  const b = new Builder('t');
  // The shadow mesh is a flat grid with one joint. The captured mesh floats 0.1 above it.
  const grid = shapes.plane(2, 2, 2, 2);
  const shadow = b.mesh(grid);
  const n = grid.position.length / 3;
  Object.assign(b.json.meshes![shadow]!.primitives[0]!.attributes, { JOINTS_0: b.accessor(new Array(n * 4).fill(0), 'VEC4', 5121), WEIGHTS_0: b.accessor(Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : 1)), 'VEC4') });
  const captured = b.mesh(shapes.plane(1, 1, 1, 1, () => 0.1));
  const joint = b.node({ name: 'joint' });
  b.json.skins = [{ joints: [joint] }];
  b.json.nodes!.push({ name: 'shadow', mesh: shadow, skin: 0 });
  b.node({ name: 'captured', mesh: captured });
  const p = b.json.accessors![b.json.meshes![captured]!.primitives[0]!.attributes.POSITION!]!;
  const verts = shapes.plane(1, 1, 1, 1, () => 0.1).position;
  const faces = Array.from({ length: p.count }, (_, i) => {
    const [x, y] = [verts[i * 3]!, verts[i * 3 + 1]!];
    for (let f = 0; f < grid.index.length / 3; f++) {
      const [A, B, C] = [0, 1, 2].map((k) => grid.index[f * 3 + k]!).map((v) => [grid.position[v * 3]!, grid.position[v * 3 + 1]!]) as [number, number][];
      const w = (P: number[], Q: number[]): number => (Q[0]! - P[0]!) * (y - P[1]!) - (Q[1]! - P[1]!) * (x - P[0]!);
      if (w(A!, B!) >= -1e-9 && w(B!, C!) >= -1e-9 && w(C!, A!) >= -1e-9) return f;
    }
    return 0;
  });
  b.files.set('l.mp4', writeIsobmff({ brands: ['isom'], tracks: [
    { handler: 'meta', timescale: 10, entry: entries.vcor(2), samples: [{ data: samples.vcor(faces, 2), duration: 100 }] },
    { handler: 'meta', timescale: 10, entry: entries.post([joint], 0), samples: [{ data: samples.post([m4.identity()], []), duration: 100 }] },
  ] }));
  b.media({ alternatives: [{ uri: 'l.mp4', mimeType: 'application/mp4', tracks: [{ track: '#track_ID=1' }, { track: '#track_ID=2' }] }] });
  const [corr] = b.timed(0, [{ type: 'SCALAR', componentType: 5123, count: p.count }], { tracks: [0] });
  const [pose] = b.timed(0, [{ type: 'MAT4', count: 1 }], { tracks: [1] });
  b.use('MPEG_mesh_linking');
  b.json.meshes![captured]!.extensions = { MPEG_mesh_linking: { correspondence: corr, mesh: shadow, pose } };
  const h = Math.SQRT1_2;
  b.animation('tilt', [{ node: joint, path: 'rotation', times: [0, 1], values: [[0, 0, 0, 1], [h, 0, 0, h]] }]);
  const s = await Stage.open(b);
  await s.settle();
  assert.deepEqual(s.messages, []);
  s.rt.animations.state(0)!.loop = 'none' as never;
  s.run(0.999, 1000);
  const prim = b.json.meshes![captured]!.primitives[0]!;
  const moved = s.rt.linker.resolve(s.rt.json, s.rt.store, s.rt.graph, s.node('captured'), s.rt.json.meshes![captured]!.primitives[0]!);
  assert.equal(s.rt.linker.error, null);
  assert.ok(moved, 'linked');
  assert.ok(prim);
  const at = moved.POSITION!.data;
  // Rotated by 90 degrees about x: (x, y, 0.1) becomes (x, -0.1, y).
  for (let i = 0; i < p.count; i++) near([at[i * 3]!, at[i * 3 + 1]!, at[i * 3 + 2]!], [verts[i * 3]!, -0.1, verts[i * 3 + 1]!], 0.02, `vertex ${i}`);
});

test('node mapping calls an external renderer at the recommended times', async () => {
  const b = interactive({ triggers: [click], actions: [move(7)], behaviors: [behavior({})] });
  b.media({ name: 'cloud', autoplay: true, alternatives: [{ uri: 'none.bin', mimeType: 'application/x-none' }] });
  b.use('MPEG_node_mapping');
  b.json.nodes![1]!.extensions = { MPEG_node_mapping: { mappings: [{ component: 'urn:test', source: 0, referenceId: 42, transform: [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1], updateRecommendation: { synchronizationOccurrences: [1], events: [0] } }, { component: 'urn:other', source: 0, referenceId: 1 }] } };
  const r = new RecordingRenderer();
  const s = await Stage.open(b, { mapping: (m) => m.register('urn:test', () => r) });
  s.run(0.2);
  assert.deepEqual(r.calls.map((c) => c.method).slice(0, 3), ['init', 'registerCallback', 'configure']);
  near(m4.pos(r.poses.get(42)!), [6, 0, 0]);
  s.point([0, 0, 0], true); s.run(0.1);
  near(m4.pos(r.poses.get(42)!), [14, 0, 0]);
  near(r.callback!('userPose') as number[], s.view);
  // The renderer may ask at any time and gets the present pose, not that of the first frame.
  s.view = m4.compose([1, 2, 3], [0, 0, 0, 1], [1, 1, 1]);
  s.run(0.1);
  near(m4.pos(r.callback!('userPose') as typeof s.view), [1, 2, 3]);
  assert.deepEqual([...s.rt.mapping.missing], ['urn:other']);
});

test('recommended viewport: pose and projection come from accessors', async () => {
  const b = new Builder('t');
  b.node({ name: 'n', mesh: b.mesh(cube) });
  const t = b.accessor([1, 2, 3], 'VEC3'), r = b.accessor([0, 0, 0, 1], 'VEC4'), p = b.accessor([1.5, 0.9, 100, 0.1], 'VEC4');
  b.sceneExtension('MPEG_viewport_recommended', { viewports: [{ name: 'v', type: 'perspective', translation: t, rotation: r, parameters: p }] });
  const s = await Stage.open(b);
  const [v] = recommendedViewports(s.rt.json, 0);
  const out = recommendedView(v!, s.rt.store, 1);
  near(m4.pos(out.world!), [1, 2, 3]);
  assert.ok(out.projection);
});

test('distance models of Table D.1 and reverberation', () => {
  near([distanceGain('noAttenuation', 50, 1, [])], [1]);
  near([distanceGain('inverseDistance', 4, 2, [100, 1])], [0.5]);
  near([distanceGain('linearDistance', 6, 1, [11, 1])], [0.5]);
  near([distanceGain('exponentialDistance', 4, 1, [100, 2])], [1 / 16]);
  near([distanceGain('inverseDistance', 0.1, 2, [100, 1])], [1], 1e-6, 'no gain inside the reference distance');
  let seed = 1;
  const ir = impulseResponse({ id: 0, predelay: 0.1, properties: [{ frequency: 500, RT60: 0.5, DSR: 0 }, { frequency: 4000, RT60: 0.3, DSR: -3 }] } as never, 8000, 1, () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; });
  const h = (ir as unknown as Float32Array[])[0]!;
  const power = (a: number, z: number): number => { let e = 0; for (let i = Math.round(a * 8000); i < Math.round(z * 8000); i++) e += h[i]! ** 2; return e / (z - a); };
  const drop = 10 * Math.log10(power(0.25, 0.3) / power(0, 0.05));
  assert.ok(drop < -22 && drop > -40, `30 dB in half of RT60, got ${drop}`);
  assert.ok(hoaMatrix().length >= 4);
});

test('quaternion helper sanity', () => near(quat.rotate(quat.axisAngle([0, 1, 0], Math.PI / 2), [0, 0, 1]), [1, 0, 0]));

test('the materials of one movable object share a collider, balls are spheres, and fixed meshes stay as they are', async () => {
  const b = new Builder('t');
  const two = (gap: number): number => { const [m, o] = [b.mesh(shapes.box(1)), b.mesh(shapes.box(1))]; const p = b.json.meshes![m]!.primitives; p.push({ ...b.json.meshes![o]!.primitives[0]! }); const at = b.json.accessors![p[1]!.attributes.POSITION!]!; p[1]!.attributes = { POSITION: b.accessor(shapes.box(1).position.map((x, i) => x + (i % 3 ? 0 : gap)), 'VEC3', 5126, { min: at.min, max: at.max }) }; return m; };
  let z = 0;
  const add = (name: string, mesh: number, mass: number): number => b.node({ name, mesh, translation: [0, 0, 5 * z++], extensions: { MPEG_node_interactivity: { triggers: [{ type: 0, collider: mesh, isStatic: mass === 0, physics: { mass, useGravity: false, restitution: 0, staticFriction: 0.5, dynamicFriction: 0.5 } }] } } });
  add('joined', two(0.5), 1); add('apart', two(3), 1); add('fixed', two(0.5), 0); add('ball', b.mesh(shapes.sphere(0.5)), 1);
  const s = await Stage.open(b);
  s.run(0.1);
  const kinds = (n: string): string[] => s.rt.colliders.worldShapes(s.node(n)).map((x) => x.kind);
  assert.deepEqual(kinds('joined'), ['hull']); assert.deepEqual(kinds('apart'), ['hull', 'hull']); assert.deepEqual(kinds('fixed'), ['mesh', 'mesh']); assert.deepEqual(kinds('ball'), ['sphere']);
  const [x] = s.rt.colliders.worldShapes(s.node('joined'));
  assert.ok(x!.kind === 'hull' && x!.hull.faces.length === 6 && Math.max(...x!.hull.verts.map((v) => v[0])) === 1, 'a longer box');
});
