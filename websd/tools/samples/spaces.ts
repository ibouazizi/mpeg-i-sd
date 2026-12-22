import { Builder, shapes } from '../builder.ts';
import { quat, v3 } from '../../src/math/math.ts';
import type { Quat, Vec3 } from '../../src/math/math.ts';
import type { Sample } from './index.ts';
import { FLOOR, floats, raw } from './tracks.ts';

export const anchors: Sample = {
  id: 'anchors', title: 'AR anchors', main: 'anchors.gltf',
  text: 'A simulated XR runtime reports a floor, a table, a wall and a marker (the grey objects stand for the real room). The garden is scaled to the free space on the table, the scroll hangs on the wall, and the lantern follows your pointer. Move or lose a trackable in the panel.',
  extensions: ['MPEG_anchor', 'MPEG_scene_interactivity', 'KHR_lights_punctual'],
  make() {
    const b = new Builder('anchors');
    const real = b.material('real room', [0.45, 0.46, 0.48], 0, 0.85);
    b.node({ name: 'real floor', mesh: b.mesh(shapes.plane(6, 5), real, 'floor'), rotation: FLOOR, translation: [0, -0.002, 0] });
    b.node({ name: 'real wall', mesh: b.mesh(shapes.plane(6, 3), b.material('real wall', [0.6, 0.6, 0.6], 0, 0.9), 'wall'), translation: [0, 1.5, -2.52] });
    b.node({ name: 'real table', mesh: b.mesh(shapes.box(1.7, 0.05, 1), real, 'table'), translation: [0, 0.72, -1] });
    const leg = b.mesh(shapes.box(0.06, 0.7, 0.06), real, 'leg');
    for (const x of [-0.78, 0.78]) for (const z of [-1.44, -0.56]) b.node({ name: 'leg', mesh: leg, translation: [x, 0.35, z] });
    const anchor = (a: number): object => ({ MPEG_anchor: { anchor: a } });

    // A dry garden, authored far from its place and at another scale.
    const garden = b.node({ name: 'garden', translation: [0, 0, 0], extensions: anchor(0) });
    b.node({ name: 'tray', mesh: b.mesh(shapes.box(8, 0.5, 5), b.material('tray', [0.16, 0.07, 0.035], 0, 0.4), 'tray'), translation: [0, 0.25, 0] }, garden);
    b.node({ name: 'sand', mesh: b.mesh(shapes.plane(7.6, 4.6, 200, 120, (x, y) => { const d = Math.min(Math.hypot(x - 1.6, y - 0.5), Math.hypot(x + 2, (y + 0.6) * 1.3)); return d < 1.7 ? 0.035 * Math.sin(d * 26) : 0.035 * Math.sin(y * 26); }), b.material('sand', [0.83, 0.8, 0.72], 0, 0.95), 'sand'), rotation: FLOOR, translation: [0, 0.54, 0] }, garden);
    const stone = b.material('stone', [0.2, 0.21, 0.2], 0, 0.75), moss = b.material('moss', [0.16, 0.27, 0.08], 0, 0.95);
    const rock = b.mesh(shapes.sphere(1, 9, 6), stone, 'rock'), pad = b.mesh(shapes.sphere(1, 24, 12), moss, 'moss');
    for (const [x, z, s, h] of [[1.6, -0.5, 0.75, 1], [2.25, -0.2, 0.5, 0.5], [-2, 0.6, 0.65, 0.55], [-1.45, 0.3, 0.4, 0.3]] as const) b.node({ name: 'rock', mesh: rock, translation: [x, 0.28 + h * 0.6, z], scale: [s, 0.22 + h * 0.6, s * 0.8], rotation: [0.05, 0.3 * x, 0.08, 0.95].map((v, _, l) => v / Math.hypot(...l)) }, garden);
    for (const [x, z, s] of [[1.8, -0.4, 0.95], [-1.85, 0.5, 0.85]] as const) b.node({ name: 'moss', mesh: pad, translation: [x, 0.5, z], scale: [s, 0.14, s * 0.75] }, garden);

    // Scroll for a vertical plane. The y axis of the trackable points away from the wall.
    const scroll = b.node({ name: 'scroll', extensions: anchor(1) });
    b.node({ name: 'paper', mesh: b.mesh(shapes.box(0.7, 0.012, 1.2), b.material('paper', [0.93, 0.89, 0.78], 0, 0.9), 'paper'), translation: [0, 0.01, 0] }, scroll);
    b.node({ name: 'sun', mesh: b.mesh(shapes.cylinder(0.2, 0.01, 64), b.material('sun', [0.75, 0.05, 0.06], 0, 0.8), 'sun'), translation: [0, 0.02, -0.15] }, scroll);
    const rod = b.mesh(shapes.cylinder(0.025, 0.86), b.material('rod', [0.1, 0.04, 0.02], 0, 0.35), 'rod');
    for (const z of [-0.61, 0.61]) b.node({ name: 'rod', mesh: rod, translation: [0, 0.02, z], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] }, scroll);

    // Marker: a cup that needs its marker, and a sign that an action shows when the marker is found.
    const cup = b.node({ name: 'cup', extensions: anchor(2) });
    b.node({ name: 'bowl', mesh: b.mesh(shapes.cylinder(0.035, 0.08, 40, 0.05), b.material('glaze', [0.05, 0.2, 0.2], 0, 0.12), 'bowl'), translation: [0, 0.04, 0] }, cup);
    const lantern = b.node({ name: 'lantern', extensions: anchor(3) });
    const paper = b.node({ name: 'lantern paper', mesh: b.mesh(shapes.sphere(0.07, 24, 12), b.material('lantern', [1, 0.8, 0.6], 0, 0.7, { emissiveFactor: [1, 0.5, 0.2], extensions: { KHR_materials_emissive_strength: { emissiveStrength: 2 } } }), 'lantern'), translation: [0, -0.06, -1.1], scale: [1, 1.25, 1] }, lantern);
    b.light('point', [1, 0.65, 0.35], 1.6, { name: 'flame' }, { range: 4 }, paper);
    b.extension('MPEG_anchor', {
      trackables: [{ type: 3, geometricConstraint: 0 }, { type: 3, geometricConstraint: 1 }, { type: 4, markerNode: cup }, { type: 2, path: '/user/hand/right/aim/pose' }],
      anchors: [{ trackable: 0, requiresAnchoring: true, minimumRequiredSpace: [0.4, 0.2, 0.3], aligned: 2 }, { trackable: 1, requiresAnchoring: true }, { trackable: 2, requiresAnchoring: true, actions: [0] }, { trackable: 3, requiresAnchoring: true }],
    });
    const lamp = b.light('point', [0.6, 0.8, 1], 6, { name: 'lamp that the marker switches off', translation: [1.8, 2, 0.4] }, { range: 6 });
    b.sceneExtension('MPEG_scene_interactivity', { triggers: [], actions: [{ type: 0, nodes: [lamp.node], activationStatus: 1, delay: 4 }], behaviors: [] });
    b.light('directional', [1, 0.96, 0.92], 1.8, { name: 'sun', rotation: [-0.42, 0.33, 0.17, 0.83] });
    b.camera([0.5, 1.6, 1.6], [0, 0.95, -1.4], 0.8);
    return b.finish();
  },
};

export const splats: Sample = {
  id: 'splats', title: 'Gaussian splats and node mapping', main: 'splats.gltf',
  text: 'A cherry tree of 26,000 Gaussian splats that arrives in two stages, and splats stitched to a moving water mesh. The labels come from an external renderer, which follows the mapped nodes through the Generic Render Control API.',
  extensions: ['KHR_gaussian_splatting', 'MPEG_gaussian_splatting_transport', 'MPEG_node_mapping', 'MPEG_accessor_timed'],
  make() {
    const b = new Builder('splats');
    let seed = 11;
    const rnd = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const gauss = (): number => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());
    interface S { p: Vec3; q: Quat; s: Vec3; c: Vec3; o: number; n: Vec3 }
    const align = (d: Vec3): Quat => { const x = v3.cross([0, 1, 0], d), w = 1 + d[1]; return w < 1e-6 ? [1, 0, 0, 0] : quat.norm([x[0], x[1], x[2], w]); };
    const list: S[] = [];
    const tips: Vec3[] = [];
    const branch = (p: Vec3, d: Vec3, r: number, len: number, depth: number): void => {
      const n = Math.ceil(len / 0.05);
      for (let i = 0; i < n; i++) {
        d = v3.norm(v3.add(d, [gauss() * 0.06, gauss() * 0.05 + (depth ? 0.01 : 0.02), gauss() * 0.06]));
        p = v3.mad(p, d, len / n);
        const k = r * (1 - (i / n) * 0.45);
        for (let j = 0; j < (depth < 2 ? 9 : 3); j++) {
          const a = rnd() * 2 * Math.PI, side = v3.norm(v3.cross(d, [Math.cos(a), 0.3, Math.sin(a)])), bark = 0.10 + rnd() * 0.12;
          list.push({ p: v3.mad(p, side, k * 0.8), q: align(d), s: [k * 0.35, 0.05, k * 0.35], c: [bark * 1.25, bark * 0.85, bark * 0.7], o: 0.95, n: side });
        }
      }
      if (depth >= 4) { tips.push(p); return; }
      const kids = depth === 0 ? 4 : 2 + Math.round(rnd());
      for (let i = 0; i < kids; i++) { const a = (i / kids) * 2 * Math.PI + rnd(); branch(p, v3.norm(v3.add(v3.scale(d, 0.8), [Math.cos(a) * 0.8, 0.12 + rnd() * 0.3, Math.sin(a) * 0.8])), r * 0.58, len * (0.68 + rnd() * 0.15), depth + 1); }
    };
    branch([0, 0, 0], [0.12, 1, 0.05], 0.13, 0.85, 0);
    const wood = list.length, COUNT = 26000;
    for (let i = 0; list.length < COUNT; i++) {
      const t = tips[i % tips.length]!, off: Vec3 = [gauss() * 0.16, gauss() * 0.11, gauss() * 0.16];
      const p = v3.add(t, off), n = v3.norm(v3.add(off, [0, 0.05, 0])), w = rnd();
      list.push({ p, q: quat.norm([gauss(), gauss(), gauss(), gauss()]), s: [0.02 + rnd() * 0.012, 0.006, 0.016 + rnd() * 0.01], c: [0.98, 0.7 + w * 0.22, 0.8 + w * 0.15], o: 0.85, n });
    }
    // Wood and every fourth blossom come first, so that the first stage already shows the whole tree.
    const flowers = list.slice(wood);
    const order = [...list.slice(0, wood), ...flowers.filter((_, i) => i % 4 === 0), ...flowers.filter((_, i) => i % 4)];
    const C0 = 0.28209479177387814, C1 = 0.4886025119029199;
    b.use('KHR_gaussian_splatting', 'MPEG_gaussian_splatting_transport');
    // First-order light: brighter towards the sun.
    const sun = v3.norm([0.55, 0.75, 0.35]);
    const first = order.flatMap((s) => { const k = Math.max(-0.4, v3.dot(s.n, sun)) * 0.28 / C1; return [[-sun[1]], [sun[2]], [-sun[0]]].flatMap(([d]) => s.c.map((c) => c * k * d! * 0.6)); });
    const parts = (xs: S[]): Record<string, number> => ({
      POSITION: b.accessor(xs.flatMap((s) => s.p), 'VEC3'), 'KHR_gaussian_splatting:ROTATION': b.accessor(xs.flatMap((s) => s.q), 'VEC4'), 'KHR_gaussian_splatting:SCALE': b.accessor(xs.flatMap((s) => s.s.map(Math.log)), 'VEC3'), 'KHR_gaussian_splatting:OPACITY': b.accessor(xs.map((s) => s.o), 'SCALAR'),
    });
    const base = parts(order);
    base['KHR_gaussian_splatting:SH_DEGREE_0_COEF_0'] = b.accessor(order.flatMap((s) => s.c.map((c) => (c - 0.5) / C0)), 'VEC3');
    const sh1 = b.accessor(first, 'SCALAR');
    const splat = (attributes: Record<string, number>, transport: object): number => (b.json.meshes ??= []).push({ primitives: [{ mode: 0, attributes, extensions: { KHR_gaussian_splatting: { kernel: 'ellipse', colorSpace: 'srgb_rec709_display', sortingMethod: 'cameraDistance', projection: 'perspective', extensions: { MPEG_gaussian_splatting_transport: transport } } } }] }) - 1;
    const tree = b.node({ name: 'tree', mesh: splat(base, { shEncoding: { layout: 'mpegProgressive', maxDegree: 1, dcFromColor0: false, mpegProgressive: { first: sh1 }, progressive: { stages: [{ accessors: Object.values(base) }, { accessors: [sh1] }] } } }) });

    // Water: a timed mesh, and petals stitched to its faces.
    const N = 24, F = 40, SIZE = 3.4;
    const wave = (t: number) => (x: number, y: number): number => 0.05 * Math.sin(x * 3 + t) + 0.04 * Math.sin(y * 4 - t) + 0.02 * Math.sin((x + y) * 6 + 2 * t);
    const frames = Array.from({ length: F }, (_, i) => shapes.plane(SIZE, SIZE, N, N, wave((i / F) * 2 * Math.PI)));
    b.files.set('water.mp4', raw(frames.map((g) => floats(g.position, g.normal)), 20));
    const m = b.media({ name: 'water', alternatives: [{ uri: 'water.mp4', mimeType: 'application/mp4' }] });
    const count = frames[0]!.position.length / 3;
    const [pos, nrm] = b.timed(m, [{ type: 'VEC3', count }, { type: 'VEC3', count }]);
    const water = b.mesh(frames[0]!, b.material('water', [0.05, 0.2, 0.25], 0, 0.06), 'water');
    Object.assign(b.json.meshes![water]!.primitives[0]!.attributes, { POSITION: pos, NORMAL: nrm });
    const pond = b.node({ name: 'pond', translation: [2.6, 0, 0.6], rotation: FLOOR });
    b.node({ name: 'water', mesh: water }, pond);
    const P = 700, faces: number[] = [], weights: number[] = [], petals: S[] = [];
    const g0 = frames[0]!;
    for (let i = 0; i < P; i++) {
      const f = Math.floor(rnd() * (g0.index.length / 3)); let u = rnd(), v = rnd(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
      faces.push(f); weights.push(1 - u - v, u, v);
      const at = [0, 1, 2].map((k) => [1 - u - v, u, v].reduce((s, w, j) => s + w * g0.position[g0.index[f * 3 + j]! * 3 + k]!, 0)) as Vec3;
      petals.push({ p: at, q: quat.axisAngle([0, 0, 1], rnd() * 7), s: [0.03, 0.018, 0.004], c: [1, 0.72 + rnd() * 0.2, 0.84], o: 0.95, n: [0, 0, 1] });
    }
    const pa = parts(petals);
    pa.COLOR_0 = b.accessor(petals.flatMap((s) => [...s.c, 1]), 'VEC4');
    b.node({ name: 'petals', mesh: splat(pa, { shEncoding: { layout: 'khrPacked', maxDegree: 0, dcFromColor0: true }, stitching: { mesh: water, primitive: 0, faces: b.accessor(faces, 'SCALAR', 5125), weights: b.accessor(weights, 'VEC3'), distances: b.accessor(petals.map(() => 0.006), 'SCALAR') } }) }, pond);

    b.node({ name: 'grass', mesh: b.mesh(shapes.cylinder(4.6, 0.1, 96), b.material('grass', [0.18, 0.3, 0.1], 0, 0.95), 'grass'), translation: [0.8, -0.18, 0] });
    // External renderer.
    const labels = b.media({ name: 'labels', alternatives: [{ uri: 'labels.json', mimeType: 'application/vnd.websd.labels+json' }] });
    b.files.set('labels.json', Buffer.from(JSON.stringify({ 1: 'Cherry tree', 2: 'Pond' })));
    b.use('MPEG_node_mapping');
    for (const [n, referenceId, up] of [[tree, 1, 2.9], [pond, 2, 0.5]] as const) b.json.nodes![n]!.extensions = { MPEG_node_mapping: { mappings: [{ component: 'urn:websd:labels', source: labels, referenceId, transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, up, 0, 1], updateRecommendation: { synchronizationOccurrences: [2], numberOfFrames: 2 } }] } };
    b.light('directional', [1, 0.95, 0.88], 2.2, { name: 'sun', rotation: [-0.42, 0.33, 0.17, 0.83] });
    b.camera([1.6, 2, 6.2], [0.8, 1.2, 0], 0.75);
    return b.finish();
  },
};
