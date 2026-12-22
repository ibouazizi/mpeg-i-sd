import type { GltfMaterial } from '../../src/gltf/types.ts';
import { Builder, png, shapes } from '../builder.ts';
import type { Sample } from './index.ts';

const noise = (x: number, y: number): number => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };

export const materials: Sample = {
  id: 'materials', title: 'Physically based materials', main: 'materials.gltf',
  text: 'Metallic-roughness grid, texture maps and the KHR_materials extensions. Pick a finish for the torus under Material variant.',
  extensions: ['KHR_materials_*', 'KHR_lights_punctual', 'KHR_texture_transform'],
  make() {
    const b = new Builder('materials');
    const ball = shapes.sphere(0.42);
    const put = (material: number, x: number, y: number, z: number, name: string): number => b.node({ name, mesh: b.mesh(ball, material, name), translation: [x, y, z] });
    for (let i = 0; i < 6; i++) {
      put(b.material(`dielectric ${i}`, [0.7, 0.08, 0.06], 0, i / 5), i - 2.5, 3.5, 0, `dielectric, roughness ${i / 5}`);
      put(b.material(`metal ${i}`, [1, 0.77, 0.34], 1, i / 5), i - 2.5, 2.5, 0, `metal, roughness ${i / 5}`);
    }
    const layer = (name: string, color: number[], metal: number, rough: number, ext: Record<string, unknown>, rest: Partial<GltfMaterial> = {}): number => b.material(name, color, metal, rough, { ...rest, extensions: ext });
    const row1 = [
      layer('clearcoat', [0.02, 0.05, 0.35], 0.6, 0.55, { KHR_materials_clearcoat: { clearcoatFactor: 1, clearcoatRoughnessFactor: 0.03 } }),
      layer('sheen', [0.25, 0.02, 0.06], 0, 0.9, { KHR_materials_sheen: { sheenColorFactor: [1, 0.35, 0.45], sheenRoughnessFactor: 0.35 } }),
      layer('transmission', [1, 1, 1], 0, 0.02, { KHR_materials_transmission: { transmissionFactor: 1 }, KHR_materials_volume: { thicknessFactor: 0.8, attenuationDistance: 0.8, attenuationColor: [0.55, 0.9, 0.75] }, KHR_materials_ior: { ior: 1.45 } }),
      layer('dispersion', [1, 1, 1], 0, 0, { KHR_materials_transmission: { transmissionFactor: 1 }, KHR_materials_volume: { thicknessFactor: 0.8 }, KHR_materials_ior: { ior: 1.8 }, KHR_materials_dispersion: { dispersion: 6 } }),
      layer('iridescence', [0.05, 0.05, 0.06], 1, 0.12, { KHR_materials_iridescence: { iridescenceFactor: 1, iridescenceIor: 1.4, iridescenceThicknessMinimum: 250, iridescenceThicknessMaximum: 420 } }),
      layer('anisotropy', [0.9, 0.9, 0.92], 1, 0.35, { KHR_materials_anisotropy: { anisotropyStrength: 0.85, anisotropyRotation: 0 } }),
    ];
    row1.forEach((m, i) => put(m, i - 2.5, 1.5, 0, b.json.materials![m]!.name!));

    const size = 256;
    // Tiles with raised centres: normal, occlusion, roughness and metallic maps that belong together.
    const height = (x: number, y: number): number => { const u = ((x / size) * 4) % 1, v = ((y / size) * 4) % 1; const e = Math.min(u, 1 - u, v, 1 - v); return Math.min(1, e * 9) * 0.5 + noise(Math.floor(x), Math.floor(y)) * 0.02; };
    const normal = b.image('tiles-normal.png', png(size, size, (x, y) => { const k = 3; const dx = (height(x + 1, y) - height(x - 1 + size, y)) * k, dy = (height(x, y + 1) - height(x, y - 1 + size)) * k, l = Math.hypot(dx, dy, 1); return [(-dx / l + 1) / 2, (dy / l + 1) / 2, (1 / l + 1) / 2, 1]; }));
    const orm = b.image('tiles-orm.png', png(size, size, (x, y) => { const h = height(x, y) * 2; const gold = (Math.floor(x / 64) + Math.floor(y / 64)) % 2; return [0.35 + 0.65 * Math.min(1, h), h < 0.6 ? 0.9 : gold ? 0.25 : 0.45, h < 0.6 ? 0 : gold, 1]; }));
    const base = b.image('tiles-color.png', png(size, size, (x, y) => { const h = height(x, y) * 2; const gold = (Math.floor(x / 64) + Math.floor(y / 64)) % 2; return h < 0.6 ? [0.25, 0.23, 0.2, 1] : gold ? [0.96, 0.83, 0.55, 1] : [0.12, 0.27, 0.42, 1]; }));
    const mask = b.image('dots.png', png(128, 128, (x, y) => { const d = Math.hypot((x % 32) - 15.5, (y % 32) - 15.5); return [0.95, 0.45, 0.1, d < 11 ? 1 : 0]; }));
    const t = (index: number, scale = 1): any => ({ index, extensions: { KHR_texture_transform: { scale: [2 * scale, scale] } } });
    b.use('KHR_texture_transform');
    const row2 = [
      b.material('tiles', [1, 1, 1], 1, 1, { pbrMetallicRoughness: { baseColorTexture: t(base), metallicRoughnessTexture: t(orm), metallicFactor: 1, roughnessFactor: 1 }, normalTexture: t(normal), occlusionTexture: { ...t(orm), strength: 1 } }),
      layer('specular tint', [0.02, 0.02, 0.02], 0, 0.2, { KHR_materials_specular: { specularFactor: 1, specularColorFactor: [0.4, 1.6, 1.2] } }),
      layer('emissive', [0.02, 0.02, 0.02], 0, 0.5, { KHR_materials_emissive_strength: { emissiveStrength: 4 } }, { emissiveFactor: [0.1, 0.5, 1] }),
      layer('unlit', [0.95, 0.6, 0.1], 0, 1, { KHR_materials_unlit: {} }),
      b.material('alpha mask', [1, 1, 1], 0, 0.5, { alphaMode: 'MASK', doubleSided: true, pbrMetallicRoughness: { baseColorTexture: t(mask, 2), metallicFactor: 0, roughnessFactor: 0.5 } }),
      b.material('alpha blend', [0.2, 0.6, 0.9, 0.4], 0, 0.1, { alphaMode: 'BLEND' }),
    ];
    row2.forEach((m, i) => put(m, i - 2.5, 0.5, 0, b.json.materials![m]!.name!));

    b.use('KHR_materials_diffuse_transmission');
    const finish = [b.material('Copper', [0.95, 0.5, 0.35], 1, 0.25), b.material('Jade', [0.15, 0.5, 0.3], 0, 0.25, { extensions: { KHR_materials_diffuse_transmission: { diffuseTransmissionFactor: 0.6, diffuseTransmissionColorFactor: [0.3, 0.9, 0.5] } } }), b.material('Rubber', [0.03, 0.03, 0.035], 0, 0.85)];
    const ring = b.mesh(shapes.torus(0.55, 0.2), finish[0], 'torus');
    b.json.meshes![ring]!.primitives[0]!.extensions = { KHR_materials_variants: { mappings: finish.map((material, i) => ({ material, variants: [i] })) } };
    b.extension('KHR_materials_variants', { variants: ['Copper', 'Jade', 'Rubber'].map((name) => ({ name })) });
    b.node({ name: 'torus', mesh: ring, translation: [0, 0.2, 1.4] });

    const checker = b.image('floor.png', png(256, 256, (x, y) => { const c = (Math.floor(x / 128) + Math.floor(y / 128)) % 2 ? 0.62 : 0.5; const n = noise(x, y) * 0.02; return [c + n, c + n, c * 1.02 + n, 1]; }));
    b.node({ name: 'floor', mesh: b.mesh(shapes.plane(14, 10), b.material('floor', [1, 1, 1], 0, 0.55, { pbrMetallicRoughness: { baseColorTexture: { index: checker, extensions: { KHR_texture_transform: { scale: [7, 5] } } }, metallicFactor: 0, roughnessFactor: 0.55 } }), 'floor'), rotation: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2] });
    b.light('directional', [1, 0.95, 0.88], 2.2, { name: 'sun', rotation: [-0.42, 0.3, 0.15, 0.84] });
    b.camera([0, 2.6, 9], [0, 1.9, 0], 0.62);
    return b.finish();
  },
};
