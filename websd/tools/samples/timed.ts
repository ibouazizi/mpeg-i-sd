import { Builder, png, shapes } from '../builder.ts';
import { samples } from '../../src/mpeg/isobmff-writer.ts';
import type { Sample } from './index.ts';
import { entries, file, floats, hsv, look, raw, track, yaw } from './tracks.ts';

export const timed: Sample = {
  id: 'timed', title: 'Timed geometry, lights and camera', main: 'timed.gltf',
  text: 'The flag, the colours of the lamps and the recommended viewport all come from metadata tracks through circular buffers. Drag to leave the recommended viewport.',
  extensions: ['MPEG_media', 'MPEG_buffer_circular', 'MPEG_accessor_timed', 'MPEG_lights_punctual', 'MPEG_viewport_recommended', 'MPEG_lights_texture_based'],
  make() {
    const b = new Builder('timed');
    const N = 28, FPS = 25, LEN = 100;
    const wave = (t: number) => (x: number, y: number): number => { const k = (x + 1.2) / 2.4; return k * (0.22 * Math.sin(x * 3.2 - t) + 0.07 * Math.sin(x * 6 + y * 3 - 2 * t)); };
    const frames = Array.from({ length: LEN }, (_, i) => shapes.plane(2.4, 1.5, N, Math.round(N * 0.6), wave((i / LEN) * 2 * Math.PI * 4)));
    b.files.set('flag.mp4', raw(frames.map((g) => floats(g.position, g.normal)), FPS));
    const m = b.media({ name: 'flag', alternatives: [{ uri: 'flag.mp4', mimeType: 'application/mp4' }] });
    const g = frames[0]!, count = g.position.length / 3;
    const [pos, nrm] = b.timed(m, [{ type: 'VEC3', count }, { type: 'VEC3', count }]);
    const cloth = b.image('flag.png', png(240, 150, (x, y) => (Math.hypot(x - 120, y - 75) < 45 ? [0.72, 0.02, 0.1, 1] : [0.96, 0.96, 0.95, 1])));
    const flag = b.mesh(g, b.material('cloth', [1, 1, 1], 0, 0.8, { doubleSided: true, pbrMetallicRoughness: { baseColorTexture: { index: cloth } }, extensions: { KHR_materials_sheen: { sheenColorFactor: [0.2, 0.2, 0.2], sheenRoughnessFactor: 0.5 } } }), 'flag');
    Object.assign(b.json.meshes![flag]!.primitives[0]!.attributes, { POSITION: pos, NORMAL: nrm });
    b.node({ name: 'flag', mesh: flag, translation: [1.25, 2.9, 0] });
    b.node({ name: 'pole', mesh: b.mesh(shapes.cylinder(0.04, 3.9), b.material('pole', [0.8, 0.8, 0.82], 1, 0.3), 'pole'), translation: [0, 1.95, 0] });

    // Lamps with colour and intensity from a track.
    const lights = [0, 1, 2].map((i) => { const a = (i / 3) * 2 * Math.PI + 0.5; const p = [Math.cos(a) * 2.6, 0.7, Math.sin(a) * 2.6]; const l = b.light('point', [1, 1, 1], 0, { name: `lamp ${i}`, translation: p }, { range: 9 }); b.node({ name: 'bulb', mesh: b.json.meshes!.findIndex((x) => x.name === 'bulb') + 1 ? b.json.meshes!.findIndex((x) => x.name === 'bulb') : b.mesh(shapes.sphere(0.12, 24, 12), b.material('bulb', [1, 1, 1], 0, 0.3, { emissiveFactor: [0.8, 0.8, 0.8] }), 'bulb') }, l.node); return l.light; });
    b.files.set('lights.mp4', raw(Array.from({ length: 80 }, (_, i) => floats(...lights.map((_, k) => [...hsv((i / 80 + k / 3) % 1, 0.85, 1), 22 + 20 * Math.sin((i / 80) * 2 * Math.PI * 2 + k * 2)]))), 20));
    const lm = b.media({ name: 'lights', alternatives: [{ uri: 'lights.mp4', mimeType: 'application/mp4' }] });
    const values = b.timed(lm, lights.flatMap(() => [{ type: 'VEC3' as const, count: 1 }, { type: 'SCALAR' as const, count: 1 }]));
    b.extension('MPEG_lights_punctual', { lights: lights.map((light, i) => ({ light, nature: 'VIRTUAL', color_accessor: values[i * 2], intensity_accessor: values[i * 2 + 1] })) });

    // Environment that turns: six faces packed in one picture, with timed rotation and constant irradiance.
    const W = 512, H = 256;
    const sky = (d: number[]): number[] => { const up = d[1]!; const s = Math.max(0, d[0]! * 0.6 + d[1]! * 0.35 + d[2]! * 0.72); const sun = Math.min(1, Math.pow(s, 60) * 1.5); const h = Math.max(0, 1 - Math.abs(up) * 2.2); return up > 0 ? [0.1 + 0.55 * h + sun, 0.13 + 0.28 * h + sun * 0.9, 0.3 + 0.12 * h + sun * 0.7] : [0.05 + 0.12 * h, 0.05 + 0.08 * h, 0.07 + 0.05 * h]; };
    const dir = (x: number, y: number): number[] => { const a = ((x + 0.5) / W - 0.5) * 2 * Math.PI, p = ((y + 0.5) / H) * Math.PI; return [Math.sin(a) * Math.sin(p), Math.cos(p), -Math.cos(a) * Math.sin(p)]; };
    const enc = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
    const env = b.image('dusk.png', png(W, H, (x, y) => [...sky(dir(x, y)).map((v) => enc(Math.min(1, v))), 1]));
    const sh = new Float64Array(27);
    const basis = (n: number[]): number[] => { const [x, y, z] = n as [number, number, number]; return [0.282095, 0.488603 * y, 0.488603 * z, 0.488603 * x, 1.092548 * x * y, 1.092548 * y * z, 0.315392 * (3 * z * z - 1), 1.092548 * x * z, 0.546274 * (x * x - y * y)]; };
    for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) { const d = dir(x, y), c = sky(d), w = Math.sin(((y + 0.5) / H) * Math.PI) * ((2 * Math.PI) / (W / 2)) * (Math.PI / (H / 2)); basis(d).forEach((q, k) => { for (let j = 0; j < 3; j++) sh[k * 3 + j]! += c[j]! * q * w * [Math.PI, 2.094395, 2.094395, 2.094395, 0.785398, 0.785398, 0.785398, 0.785398, 0.785398][k]!; }); }
    b.files.set('sky.mp4', raw(Array.from({ length: 120 }, (_, i) => floats(sh, yaw((i / 120) * 2 * Math.PI), [1])), 10));
    const sm = b.media({ name: 'sky', alternatives: [{ uri: 'sky.mp4', mimeType: 'application/mp4' }] });
    const [irr, rot, int] = b.timed(sm, [{ type: 'VEC3', count: 9 }, { type: 'VEC4', count: 1 }, { type: 'SCALAR', count: 1 }]);
    b.extension('MPEG_lights_texture_based', { lights: [{ name: 'dusk', nature: 'VIRTUAL', projection: 'EQUIRECTANGULAR', irradianceAccessor: irr, rotationAccessor: rot, intensityAccessor: int, specularImages: [env] }] });
    b.sceneExtension('MPEG_lights_texture_based', { light: 0 });

    b.node({ name: 'mirror', mesh: b.mesh(shapes.sphere(0.6), b.material('mirror', [0.95, 0.95, 0.95], 1, 0.04), 'mirror'), translation: [-1.6, 0.6, 0.9] });
    b.node({ name: 'clay', mesh: b.mesh(shapes.sphere(0.45), b.material('clay', [0.8, 0.75, 0.7], 0, 0.9), 'clay'), translation: [1.5, 0.45, 1.2] });
    b.node({ name: 'floor', mesh: b.mesh(shapes.cylinder(4.5, 0.1, 96), b.material('floor', [0.42, 0.42, 0.45], 0, 0.42), 'floor'), translation: [0, -0.05, 0] });

    // Recommended viewport: a slow flight around the pole.
    const V = 240;
    b.files.set('view.mp4', raw(Array.from({ length: V }, (_, i) => { const a = (i / V) * 2 * Math.PI; const eye = [Math.sin(a) * 6.5, 2.4 + Math.sin(a * 2) * 0.8, Math.cos(a) * 6.5]; return floats(eye, look(eye, [0.4, 1.7, 0]), [1.6, 0.75 + 0.12 * Math.sin(a), 100, 0.05]); }), 20));
    const vm = b.media({ name: 'viewport', alternatives: [{ uri: 'view.mp4', mimeType: 'application/mp4' }] });
    const [t, r, p] = b.timed(vm, [{ type: 'VEC3', count: 1 }, { type: 'VEC4', count: 1 }, { type: 'VEC4', count: 1 }]);
    b.sceneExtension('MPEG_viewport_recommended', { viewports: [{ name: 'flight', type: 'perspective', translation: t, rotation: r, parameters: p }] });
    return b.finish();
  },
};

export const updates: Sample = {
  id: 'updates', title: 'Scene updates', main: 'updates.gltf',
  text: 'A glTF JSON track sends JSON Patch samples that build a pagoda, light it up and take it down again.',
  extensions: ['MPEG_scene_dynamic', 'MPEG_media'],
  make() {
    const b = new Builder('updates');
    const wall = b.mesh(shapes.box(1, 1, 1), b.material('wall', [0.93, 0.9, 0.82], 0, 0.7), 'wall');
    const roof = b.mesh(shapes.cylinder(1.25, 0.45, 4, 0.55), b.material('roof', [0.13, 0.16, 0.22], 0.2, 0.45), 'roof');
    const tip = b.mesh(shapes.cylinder(0.05, 1.1, 24, 0.01), b.material('tip', [0.95, 0.75, 0.3], 1, 0.25), 'tip');
    const glow = b.material('glow', [1, 0.85, 0.6], 0, 0.6, { emissiveFactor: [1, 0.55, 0.2], extensions: { KHR_materials_emissive_strength: { emissiveStrength: 2 } } });
    b.node({ name: 'ground', mesh: b.mesh(shapes.cylinder(4, 0.2, 80), b.material('ground', [0.35, 0.42, 0.3], 0, 0.95), 'ground'), translation: [0, -0.1, 0] });
    b.light('directional', [1, 0.93, 0.85], 2.6, { name: 'sun', rotation: [-0.42, 0.33, 0.17, 0.83] });
    b.camera([4.2, 3.4, 6.4], [0, 2, 0], 0.75);
    const first = b.json.nodes!.length;
    const steps: object[][] = [[]];
    const add = (n: object, i: number): object[] => [{ op: 'add', path: `/nodes/${i}`, value: n }, { op: 'add', path: '/scenes/0/nodes/-', value: i }];
    for (let f = 0; f < 5; f++) {
      const s = 1.5 - f * 0.17;
      steps.push(add({ name: `floor ${f}`, mesh: wall, translation: [0, 0.35 + f * 0.8, 0], scale: [s, 0.7, s] }, first + f * 2));
      steps.push(add({ name: `roof ${f}`, mesh: roof, translation: [0, 0.85 + f * 0.8, 0], rotation: yaw(Math.PI / 4), scale: [s, 0.7, s] }, first + f * 2 + 1));
    }
    steps.push(add({ name: 'finial', mesh: tip, translation: [0, 5, 0] }, first + 10));
    steps.push([{ op: 'replace', path: `/meshes/${wall}/primitives/0/material`, value: glow }]);
    steps.push([{ op: 'replace', path: `/materials/${glow}/emissiveFactor`, value: [0.3, 0.6, 1] }]);
    steps.push([]);
    b.files.set('updates.mp4', file(track(entries.mett('model/gltf+json', 0), steps.map((s) => samples.json(s)), 1.6, () => false)));
    const m = b.media({ name: 'updates', alternatives: [{ uri: 'updates.mp4', mimeType: 'application/mp4', tracks: [{ track: '#track_ID=1', codecs: 'mett' }] }] });
    b.sceneExtension('MPEG_scene_dynamic', { media: m });
    return b.finish();
  },
};

