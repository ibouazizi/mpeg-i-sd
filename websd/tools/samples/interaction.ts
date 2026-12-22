import { Builder, shapes, wav } from '../builder.ts';
import type { Sample } from './index.ts';
import { hsv, yaw } from './tracks.ts';

const SELECT = '/user/hand/right/input/select/click', AIM = '/user/hand/right/aim/pose';
const at = (x: number, y: number, z: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];

export const interaction: Sample = {
  id: 'interaction', title: 'Interaction and physics', main: 'interaction.gltf',
  text: 'Drag the orange ball into the wall of boxes. Click the lamp, walk up to the gate, drop the ball on the green pad, and click the red button to put everything back.',
  extensions: ['MPEG_scene_interactivity', 'MPEG_node_interactivity', 'MPEG_media', 'MPEG_audio_spatial'],
  make() {
    const b = new Builder('interaction');
    const triggers: any[] = [], actions: any[] = [], behaviors: any[] = [];
    const T = (x: any): number => triggers.push(x) - 1;
    const A = (x: any): number => actions.push(x) - 1;
    const B = (name: string, t: number[], a: number[], activation: number, x: object = {}): void => { behaviors.push({ name, triggers: t, actions: a, triggersCombinationControl: t.map((i) => `#${i}`).join('|'), triggersActivationControl: activation, actionsControl: 1, ...x }); };
    const body = (collider: number, mass: number, x: object = {}): object => ({ MPEG_node_interactivity: { triggers: [{ type: 0, collider, isStatic: false, physics: { useGravity: true, mass, restitution: 0.25, staticFriction: 0.6, dynamicFriction: 0.45, linearDamping: 0.05, angularDamping: 0.15, ...x } }] } });
    const solid = (collider: number, x: object = {}): object => ({ MPEG_node_interactivity: { triggers: [{ type: 0, collider, isStatic: true, physics: { useGravity: false, mass: 0, restitution: 0.3, staticFriction: 0.8, dynamicFriction: 0.6 }, ...x }] } });

    const ground = b.mesh(shapes.box(14, 0.2, 12), b.material('ground', [0.32, 0.36, 0.38], 0, 0.85), 'ground');
    b.node({ name: 'ground', mesh: ground, translation: [0, -0.1, 0], extensions: solid(ground) });

    const curb = b.material('curb', [0.22, 0.25, 0.27], 0, 0.8);
    for (const [x, z, w, l] of [[0, -5.9, 14, 0.2], [0, 5.9, 14, 0.2], [-6.9, 0, 0.2, 11.6], [6.9, 0, 0.2, 11.6]] as const) { const m = b.mesh(shapes.box(w, 0.5, l), curb, 'curb'); b.node({ name: 'curb', mesh: m, translation: [x, 0.25, z], extensions: solid(m) }); }

    // Wall of boxes.
    const box = shapes.box(0.5);
    const start: [number, number[]][] = [];
    const meshes = [0, 1, 2, 3].map((i) => b.mesh(box, b.material(`box ${i}`, hsv(0.52 + i * 0.05, 0.55, 0.75), 0, 0.45), `box ${i}`));
    for (let r = 0; r < 5; r++) for (let c = 0; c < 5 - r; c++) {
      const p = [-1.04 + c * 0.52 + r * 0.26, 0.25 + r * 0.5, -2];
      start.push([b.node({ name: `box ${r}.${c}`, mesh: meshes[(r + c) % 4]!, translation: p, extensions: body(meshes[(r + c) % 4]!, 0.6) }), p]);
    }
    const ballMesh = b.mesh(shapes.sphere(0.35, 32, 16), b.material('ball', [0.95, 0.36, 0.05], 0, 0.3, { extensions: { KHR_materials_clearcoat: { clearcoatFactor: 1, clearcoatRoughnessFactor: 0.05 } } }), 'ball');
    const ball = b.node({ name: 'ball', mesh: ballMesh, translation: [0, 0.35, 1.6], extensions: body(ballMesh, 4, { restitution: 0.5 }) });
    start.push([ball, [0, 0.35, 1.6]]);
    B('drag the ball', [T({ type: 2, userInputDescription: SELECT, nodes: [ball] })], [A({ type: 5, nodes: [ball], manipulateActionType: 2, userInputDescription: AIM })], 1, { priority: 5 });

    // The pad lights up while the ball is on it. The region is a cylinder in scene space.
    const off = b.material('pad', [0.1, 0.35, 0.2], 0, 0.5), on = b.material('pad on', [0.2, 0.9, 0.4], 0, 0.5, { emissiveFactor: [0.1, 0.8, 0.3], extensions: { KHR_materials_emissive_strength: { emissiveStrength: 1.6 } } });
    const pad = b.node({ name: 'pad', mesh: b.mesh(shapes.cylinder(0.7, 0.06), off, 'pad'), translation: [3, 0.03, 0.5] });
    const enter = T({ type: 0, nodes: [ball], primitives: [{ type: 2, radius: 0.7, length: 0.6, centroid: [0, 0, 0], transformationMatrix: at(3, 0.3, 0.5) }] });

    // Sounds: played by actions, placed in space.
    const rate = 24000;
    const tone = (f: number[], len: number, decay: number): Buffer => wav(rate, [Float32Array.from({ length: Math.round(rate * len) }, (_, i) => f.reduce((s, x, k) => s + Math.sin((2 * Math.PI * x * i) / rate) / (k + 1.5), 0) * 0.35 * Math.exp((-i / rate) * decay) * Math.min(1, i / 60))]);
    b.files.set('chime.wav', tone([880, 1320, 1761], 1.6, 3)); b.files.set('tick.wav', tone([440, 990], 0.3, 14));
    const sound = (name: string, uri: string, node: number, id: number): number => {
      const m = b.media({ name, autoplay: false, loop: false, alternatives: [{ uri, mimeType: 'audio/wav' }] });
      const [acc] = b.timed(m, [{ type: 'SCALAR', count: 1024 }]);
      b.use('MPEG_audio_spatial');
      (b.json.nodes![node]!.extensions ??= {}).MPEG_audio_spatial = { sources: [{ id, type: 'Object', targetSampleRate: rate, accessors: [acc], attenuation: 'inverseDistance', referenceDistance: 2, attenuationParameters: [100, 1] }] };
      return m;
    };
    B('ball on the pad', [enter], [A({ type: 6, nodes: [pad], material: on }), A({ type: 4, media: sound('chime', 'chime.wav', pad, 0), mediaControl: 0 })], 1);
    B('ball leaves the pad', [enter], [A({ type: 6, nodes: [pad], material: off })], 4);

    // Lamp: two nodes that exchange their activation.
    const stand = b.node({ name: 'lamp', translation: [-3.4, 0, 0.6] });
    const pole = b.mesh(shapes.cylinder(0.05, 1.6), b.material('pole', [0.2, 0.2, 0.22], 1, 0.35), 'pole');
    b.node({ name: 'pole', mesh: pole, translation: [0, 0.8, 0] }, stand);
    const shade = shapes.sphere(0.28, 32, 16);
    const dark = b.node({ name: 'shade off', mesh: b.mesh(shade, b.material('shade', [0.5, 0.47, 0.4], 0, 0.6), 'shade'), translation: [0, 1.75, 0] }, stand);
    const lit = b.node({ name: 'shade on', mesh: b.mesh(shade, b.material('shade on', [1, 0.8, 0.5], 0, 0.6, { emissiveFactor: [1, 0.72, 0.35], extensions: { KHR_materials_emissive_strength: { emissiveStrength: 3 } } }), 'shade on'), translation: [0, 1.75, 0] }, stand);
    b.light('point', [1, 0.75, 0.42], 40, { name: 'bulb' }, { range: 12 }, lit);
    const click = sound('tick', 'tick.wav', stand, 1);
    const [show, hide] = [(n: number) => A({ type: 0, nodes: [n], activationStatus: 0 }), (n: number) => A({ type: 0, nodes: [n], activationStatus: 1 })];
    const playClick = A({ type: 4, media: click, mediaControl: 0 });
    // Nodes are active when a scene starts. A condition that always holds runs the action that hides one of them.
    B('start', [T({ type: 1, nodes: [stand], distanceLowerLimit: 0, distanceUpperLimit: 1e6 })], [hide(dark)], 0);
    B('switch the lamp off', [T({ type: 2, userInputDescription: SELECT, nodes: [lit] })], [hide(lit), show(dark), playClick], 1);
    B('switch the lamp on', [T({ type: 2, userInputDescription: SELECT, nodes: [dark] })], [show(lit), hide(dark), playClick], 1);

    // Gate that opens when the user comes near.
    const wood = b.material('wood', [0.42, 0.2, 0.09], 0, 0.6);
    const post = b.mesh(shapes.box(0.2, 2.2, 0.2), wood, 'post');
    for (const x of [-1.2, 1.2]) b.node({ name: 'post', mesh: post, translation: [x - 3, 1.1, -3.4], extensions: solid(post) });
    const leaf = b.mesh(shapes.box(1.05, 1.8, 0.08), b.material('leaf', [0.6, 0.12, 0.08], 0, 0.5), 'leaf');
    const doors = [-1, 1].map((s) => { const h = b.node({ name: 'hinge', translation: [s * 1.08 - 3, 1, -3.4] }); b.node({ name: 'door', mesh: leaf, translation: [-s * 0.535, 0, 0], extensions: { MPEG_node_interactivity: { triggers: [{ type: 0, collider: leaf, isStatic: true }] } } }, h); return h; });
    const swing = (name: string, from: number, to: number): number => b.animation(name, doors.map((node, i) => ({ node, path: 'rotation' as const, times: [0, 0.6, 1.2], values: [0, 0.5, 1].map((t) => yaw((i ? 1 : -1) * (from + (to - from) * t))) })));
    const open = swing('open the gate', 0, 1.7), close = swing('close the gate', 1.7, 0);
    const nearGate = T({ type: 1, nodes: doors, distanceLowerLimit: 0, distanceUpperLimit: 5 });
    B('open the gate', [nearGate], [A({ type: 3, animation: open, animationControl: 0 })], 1);
    B('close the gate', [nearGate], [A({ type: 3, animation: close, animationControl: 0 })], 4);

    // Reset button.
    const button = b.node({ name: 'button', mesh: b.mesh(shapes.cylinder(0.22, 0.12, 40, 0.18), b.material('button', [0.85, 0.05, 0.05], 0, 0.25), 'button'), translation: [3.6, 0.86, -1.4] });
    const plinth = b.mesh(shapes.cylinder(0.3, 0.8), b.material('plinth', [0.75, 0.75, 0.78], 0, 0.5), 'plinth');
    b.node({ name: 'plinth', mesh: plinth, translation: [3.6, 0.4, -1.4], extensions: solid(plinth) });
    const press = b.animation('press', [{ node: button, path: 'translation', times: [0, 0.1, 0.3], values: [[3.6, 0.86, -1.4], [3.6, 0.81, -1.4], [3.6, 0.86, -1.4]] }]);
    B('put everything back', [T({ type: 2, userInputDescription: SELECT, nodes: [button] }), T({ type: 2, userInputDescription: '/user/keyboard/input/space/click' })], [A({ type: 3, animation: press, animationControl: 0 }), ...start.map(([n, p]) => A({ type: 1, nodes: [n], transform: at(p[0]!, p[1]!, p[2]!) }))], 1, { priority: 3 });

    b.sceneExtension('MPEG_scene_interactivity', { physics: { gravity: -9.81, recommendedPhysicsFrameRate: 100 }, triggers, actions, behaviors });
    b.light('directional', [1, 0.96, 0.9], 2.6, { name: 'sun', rotation: [-0.45, 0.25, 0.13, 0.85] });
    b.camera([1, 3, 7.6], [0, 0.7, -0.6], 0.85);
    return b.finish();
  },
};
