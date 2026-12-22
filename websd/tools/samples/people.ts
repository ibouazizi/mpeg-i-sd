import { Builder, shapes } from '../builder.ts';
import type { Geometry } from '../builder.ts';
import { samples } from '../../src/mpeg/isobmff-writer.ts';
import { v3 } from '../../src/math/math.ts';
import type { Vec3 } from '../../src/math/math.ts';
import type { Sample } from './index.ts';
import { FLOOR, entries, file, floats, track, yaw } from './tracks.ts';

/** Fish body along x, from the nose at +1 to the tail at -1, with the fins as part of the section. */
function fish(seg: number, sides: number, puff: number): Geometry {
  const g: Geometry = { position: [], normal: [], uv: [], index: [] };
  for (let i = 0; i <= seg; i++) for (let j = 0; j <= sides; j++) {
    const s = i / seg, x = 1 - 2 * s, a = (j / sides) * 2 * Math.PI;
    const body = Math.sin(Math.PI * Math.min(1, s * 1.12) ** 0.62) * 0.26 + 0.004;
    const tail = Math.max(0, s - 0.84) / 0.16;
    const back = Math.exp(-(((s - 0.42) / 0.13) ** 2)) * 0.12 * Math.max(0, Math.cos(a)) ** 6;
    const h = body * 1.15 * (1 + puff * Math.exp(-(((s - 0.35) / 0.2) ** 2))) + tail * 0.3 * Math.abs(Math.cos(a)) + back, w = body * 0.72 * (1 + puff * Math.exp(-(((s - 0.35) / 0.2) ** 2))) + 0.012;
    g.position.push(x, h * Math.cos(a), w * Math.sin(a)); g.uv.push(s, j / sides);
    if (i < seg && j < sides) { const o = i * (sides + 1) + j, p = o + sides + 1; g.index.push(o, o + 1, p, p, o + 1, p + 1); }
  }
  const n = g.position.map(() => 0);
  const at = (i: number): Vec3 => [g.position[i * 3]!, g.position[i * 3 + 1]!, g.position[i * 3 + 2]!];
  for (let t = 0; t < g.index.length; t += 3) { const [a, b, c] = [g.index[t]!, g.index[t + 1]!, g.index[t + 2]!]; const k = v3.cross(v3.sub(at(b), at(a)), v3.sub(at(c), at(a))); for (const v of [a, b, c]) for (let q = 0; q < 3; q++) n[v * 3 + q]! += k[q]!; }
  for (let i = 0; i <= seg; i++) { const a = i * (sides + 1), b = a + sides; for (let q = 0; q < 3; q++) { const s = n[a * 3 + q]! + n[b * 3 + q]!; n[a * 3 + q] = s; n[b * 3 + q] = s; } }
  for (let i = 0; i < n.length; i += 3) g.normal.push(...v3.norm([n[i]!, n[i + 1]!, n[i + 2]!]));
  return g;
}

/** Shadow face below each vertex: the closest of those that contain its projection. */
function correspond(dep: number[], shadow: Geometry): number[] {
  const at = (i: number): Vec3 => [shadow.position[i * 3]!, shadow.position[i * 3 + 1]!, shadow.position[i * 3 + 2]!];
  const faces = Array.from({ length: shadow.index.length / 3 }, (_, f) => { const [a, b, c] = [0, 1, 2].map((k) => at(shadow.index[f * 3 + k]!)) as [Vec3, Vec3, Vec3]; const n = v3.cross(v3.sub(b, a), v3.sub(c, a)); return { a, b, c, n, l: v3.dot(n, n), m: v3.scale(v3.add(v3.add(a, b), c), 1 / 3) }; });
  return Array.from({ length: dep.length / 3 }, (_, i) => {
    const p: Vec3 = [dep[i * 3]!, dep[i * 3 + 1]!, dep[i * 3 + 2]!];
    let best = 0, cost = Infinity;
    for (const [f, t] of faces.entries()) {
      if (t.l < 1e-16) continue;
      const u = v3.dot(v3.cross(v3.sub(t.b, t.a), v3.sub(p, t.a)), t.n) / t.l, v = v3.dot(v3.cross(v3.sub(p, t.a), v3.sub(t.c, t.a)), t.n) / t.l;
      const out = Math.max(0, -u, -v, u + v - 1);
      const d = Math.abs(v3.dot(v3.sub(p, t.a), t.n)) / Math.sqrt(t.l) + out * 0.6;
      if (d < cost) { cost = d; best = f; }
    }
    return best;
  });
}

export const people: Sample = {
  id: 'avatar', title: 'Avatar, linked mesh, animation timing', main: 'avatar.gltf',
  text: 'The avatar turns its head to you and can wave or bow. The carp is a captured mesh that breathes on its own track, while its shadow mesh makes it swim. A timing track starts, speeds up and pauses that animation.',
  extensions: ['MPEG_node_avatar', 'MPEG_mesh_linking', 'MPEG_animation_timing', 'MPEG_media', 'MPEG_buffer_circular'],
  make() {
    const b = new Builder('avatar');
    // Avatar from rigid parts.
    const skin = b.material('skin', [0.87, 0.62, 0.48], 0, 0.55), robe = b.material('robe', [0.12, 0.2, 0.42], 0, 0.8, { extensions: { KHR_materials_sheen: { sheenColorFactor: [0.15, 0.2, 0.35], sheenRoughnessFactor: 0.5 } } }), sash = b.material('sash', [0.75, 0.12, 0.12], 0, 0.7), hair = b.material('hair', [0.02, 0.018, 0.02], 0, 0.4), eye = b.material('eye', [0.02, 0.02, 0.03], 0, 0.1);
    const ball = (r: number, m: number): number => b.mesh(shapes.sphere(r, 32, 16), m), tube = (r: number, h: number, m: number, top = r): number => b.mesh(shapes.cylinder(r, h, 32, top), m);
    const map: { path: string; node: number }[] = [];
    const part = (path: string, name: string, translation: number[], parent: number): number => { const node = b.node({ name, translation }, parent); map.push({ path, node }); return node; };
    const root = b.node({ name: 'avatar', translation: [-1.3, 0, 0], rotation: yaw(0.25) });
    const body = part('/full_body', 'full_body', [0, 0, 0], root);
    const upper = part('/full_body/upper_body', 'upper_body', [0, 0.92, 0], body), lower = part('/full_body/lower_body', 'lower_body', [0, 0.92, 0], body);
    b.node({ name: 'skirt', mesh: tube(0.27, 0.86, robe, 0.17), translation: [0, -0.43, 0] }, lower);
    b.node({ name: 'chest', mesh: tube(0.17, 0.5, robe, 0.2), translation: [0, 0.27, 0] }, upper);
    b.node({ name: 'sash', mesh: tube(0.183, 0.13, sash, 0.188), translation: [0, 0.1, 0] }, upper);
    const head = part('/full_body/upper_body/head', 'head', [0, 0.66, 0], upper);
    b.node({ name: 'neck', mesh: tube(0.055, 0.14, skin), translation: [0, 0.56, 0] }, upper);
    b.node({ name: 'face', mesh: ball(0.15, skin), translation: [0, 0.1, 0] }, head);
    b.node({ name: 'hair', mesh: ball(0.158, hair), translation: [0, 0.13, -0.025], scale: [1, 0.95, 1] }, head);
    b.node({ name: 'bun', mesh: ball(0.06, hair), translation: [0, 0.29, -0.05] }, head);
    const pupil = ball(0.018, eye);
    for (const [side, s] of [['left', 1], ['right', -1]] as const) {
      b.node({ name: 'eye', mesh: pupil, translation: [s * 0.052, 0.1, 0.143] }, head);
      const arm = part(`/full_body/upper_body/arm_${side}`, `arm_${side}`, [s * 0.22, 0.46, 0], upper);
      b.node({ name: 'shoulder', mesh: ball(0.08, robe) }, arm);
      b.node({ name: 'sleeve', mesh: tube(0.1, 0.3, robe, 0.07), translation: [s * 0.03, -0.15, 0], rotation: [0, 0, s * 0.1, 0.995] }, arm);
      const low = part(`/full_body/upper_body/arm_${side}/lower_arm_${side}`, `lower_arm_${side}`, [s * 0.06, -0.3, 0], arm);
      b.node({ name: 'wide sleeve', mesh: tube(0.13, 0.22, robe, 0.09), translation: [0, -0.09, 0] }, low);
      const hand = part(`/full_body/upper_body/arm_${side}/lower_arm_${side}/hand_${side}`, `hand_${side}`, [0, -0.26, 0], low);
      b.node({ name: 'palm', mesh: ball(0.055, skin), scale: [0.7, 1.2, 1] }, hand);
    }
    b.use('MPEG_node_avatar');
    b.json.nodes![root]!.extensions = { MPEG_node_avatar: { isAvatar: true, type: 'urn:mpeg:sd:2023:avatar', mappings: map } };

    // Carp: a coarse shadow mesh with four joints, and a finer captured mesh.
    const shadow = fish(12, 10, 0);
    const sm = b.mesh(shadow, undefined, 'carp shadow');
    const xs = [0.4, -0.05, -0.45, -0.8];
    const weights: number[] = [], joints: number[] = [];
    for (let i = 0; i < shadow.position.length; i += 3) {
      const x = shadow.position[i]!;
      let k = 0;
      while (k < 2 && x < xs[k + 1]!) k++;
      const t = Math.max(0, Math.min(1, (xs[k]! - x) / (xs[k]! - xs[k + 1]!)));
      joints.push(k, k + 1, 0, 0); weights.push(1 - t, t, 0, 0);
    }
    Object.assign(b.json.meshes![sm]!.primitives[0]!.attributes, { JOINTS_0: b.accessor(joints, 'VEC4', 5123), WEIGHTS_0: b.accessor(weights, 'VEC4') });
    const carp = b.node({ name: 'carp', translation: [1.1, 1.1, 0], rotation: yaw(-0.5) });
    const bones: number[] = [];
    for (const [i, x] of xs.entries()) bones.push(b.node({ name: `bone ${i}`, translation: [x - (i ? xs[i - 1]! : 0), 0, 0] }, i ? bones[i - 1]! : carp));
    const ident = (x: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1];
    b.json.skins = [{ joints: bones, inverseBindMatrices: b.accessor(xs.flatMap((x) => ident(-x)), 'MAT4') }];
    // The shadow mesh is in no scene (Annex E): it only drives the dependent mesh.
    b.json.nodes!.push({ name: 'carp shadow', mesh: sm, skin: 0 });

    const F = 30, FPS = 15;
    const frames = Array.from({ length: F }, (_, i) => fish(56, 36, 0.09 * Math.sin((i / F) * 2 * Math.PI)));
    const fine = frames[0]!, count = fine.position.length / 3;
    const color = fine.position.flatMap((_, i) => { if (i % 3) return []; const [x, y, z] = [fine.position[i]!, fine.position[i + 1]!, fine.position[i + 2]!]; const n = Math.sin(x * 5 + 1.3) + Math.sin(z * 9 + x * 3) * 0.6 + y * 5; const spot = x < 0.86 ? Math.max(0, Math.min(1, (n - 0.4) * 3)) : 0; const eyes = Math.hypot(x - 0.83, y - 0.05, Math.abs(z) - 0.075) < 0.04; return eyes ? [0.01, 0.01, 0.01, 1] : [0.95 - 0.1 * spot, 0.93 - 0.81 * spot, 0.9 - 0.87 * spot, 1]; });
    const scales = b.material('scales', [1, 1, 1], 0.05, 0.28, { doubleSided: true, extensions: { KHR_materials_clearcoat: { clearcoatFactor: 0.8, clearcoatRoughnessFactor: 0.1 } } });
    const cm = b.mesh(fine, scales, 'captured carp');
    const faces = correspond(fine.position, shadow);
    const rest = xs.map((x) => ident(x));
    b.files.set('carp.mp4', file(
      track(entries.mett('application/octet-stream'), frames.map((g) => floats(g.position, g.normal)), FPS),
      track(entries.vcor(2), frames.map(() => samples.vcor(faces, 2)), FPS),
      track(entries.post(bones, 0), frames.map(() => samples.post(rest, [])), FPS),
    ));
    const m = b.media({ name: 'carp', alternatives: [{ uri: 'carp.mp4', mimeType: 'application/mp4', tracks: ['mett', 'vcor', 'post'].map((codecs, i) => ({ track: `#track_ID=${i + 1}`, codecs })) }] });
    const [pos, nrm] = b.timed(m, [{ type: 'VEC3', count }, { type: 'VEC3', count }], { tracks: [0] });
    const [corr] = b.timed(m, [{ type: 'SCALAR', componentType: 5123, count }], { tracks: [1] });
    const [pose] = b.timed(m, [{ type: 'MAT4', count: xs.length }], { tracks: [2] });
    const prim = b.json.meshes![cm]!.primitives[0]!;
    Object.assign(prim.attributes, { POSITION: pos, NORMAL: nrm, COLOR_0: b.accessor(color, 'VEC4') });
    b.use('MPEG_mesh_linking');
    b.json.meshes![cm]!.extensions = { MPEG_mesh_linking: { correspondence: corr, mesh: sm, pose } };
    b.node({ name: 'captured carp', mesh: cm }, carp);
    const T = Array.from({ length: 25 }, (_, i) => (i / 24) * 1.6);
    const swim = b.animation('swim', bones.map((node, i) => ({ node, path: 'rotation' as const, times: T, values: T.map((t) => yaw((0.1 + i * 0.13) * Math.sin((t / 1.6) * 2 * Math.PI - i * 0.9))) })));
    // Loop over all key frames, faster, slower, pause, and again.
    const ev = (state: number, speed: number): Uint8Array => samples.glat([{ index: swim, speed, state, ...(state === 6 ? { startFrame: 0, endFrame: T.length - 1 } : {}) }]);
    const timing = [ev(6, 1), ev(5, 2.2), ev(5, 0.6), ev(3, 0.6)];
    b.files.set('timing.mp4', file(track(entries.glat(), timing, 0.25)));
    const tm = b.media({ name: 'timing', alternatives: [{ uri: 'timing.mp4', mimeType: 'application/mp4' }] });
    const [ta] = b.timed(tm, [{ type: 'SCALAR', componentType: 5120, count: Math.max(...timing.map((x) => x.length)) }]);
    b.sceneExtension('MPEG_animation_timing', { accessor: ta });

    b.node({ name: 'floor', mesh: b.mesh(shapes.plane(12, 10), b.material('floor', [0.5, 0.42, 0.32], 0, 0.6), 'floor'), rotation: FLOOR });
    b.light('directional', [1, 0.95, 0.9], 2.4, { name: 'sun', rotation: [-0.42, 0.33, 0.17, 0.83] });
    b.camera([0.1, 1.5, 5], [0.1, 0.95, 0], 0.75);
    return b.finish();
  },
};
