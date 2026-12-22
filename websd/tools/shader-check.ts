// Compiles every shader with every material layer, alone and in pairs, with and without its textures.
// Runs in the browser during development: (await import('/tools/shader-check.ts')).check()
import { Program } from '../src/render/gl.ts';
import { planMaterial } from '../src/render/material.ts';
import type { GltfMaterial } from '../src/gltf/types.ts';

const raw = import.meta.glob('../src/render/shaders/*', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const src = (n: string): string => raw[`../src/render/shaders/${n}`]!;
const t = { index: 0 };

export const LAYERS: Record<string, [Record<string, unknown>, Record<string, unknown>]> = {
  KHR_materials_clearcoat: [{ clearcoatFactor: 1 }, { clearcoatFactor: 1, clearcoatTexture: t, clearcoatRoughnessTexture: t, clearcoatNormalTexture: t }],
  KHR_materials_sheen: [{ sheenColorFactor: [1, 1, 1] }, { sheenColorFactor: [1, 1, 1], sheenColorTexture: t, sheenRoughnessTexture: t }],
  KHR_materials_specular: [{ specularFactor: 0.5 }, { specularTexture: t, specularColorTexture: t }],
  KHR_materials_anisotropy: [{ anisotropyStrength: 1 }, { anisotropyStrength: 1, anisotropyTexture: t }],
  KHR_materials_iridescence: [{ iridescenceFactor: 1 }, { iridescenceFactor: 1, iridescenceTexture: t, iridescenceThicknessTexture: t }],
  KHR_materials_transmission: [{ transmissionFactor: 1 }, { transmissionFactor: 1, transmissionTexture: t }],
  KHR_materials_diffuse_transmission: [{ diffuseTransmissionFactor: 1 }, { diffuseTransmissionFactor: 1, diffuseTransmissionTexture: t, diffuseTransmissionColorTexture: t }],
  KHR_materials_volume: [{ thicknessFactor: 1, attenuationDistance: 1 }, { thicknessFactor: 1, thicknessTexture: t }],
  KHR_materials_dispersion: [{ dispersion: 1 }, { dispersion: 1 }],
  KHR_materials_pbrSpecularGlossiness: [{}, { diffuseTexture: t, specularGlossinessTexture: t }],
  KHR_materials_unlit: [{}, {}],
};

export function check(): { compiled: number; failed: string[] } {
  const gl = document.createElement('canvas').getContext('webgl2')!;
  gl.getExtension('EXT_color_buffer_float');
  // The renderer keeps some units for the environment, shadows and the scene behind transmissive objects.
  const UNITS = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) as number;
  const failed: string[] = [];
  const seen = new Set<string>();
  const make = (name: string, v: string, f: string, d: Record<string, string | number | true | undefined>): void => {
    const key = name + JSON.stringify(d);
    if (seen.has(key)) return;
    seen.add(key);
    try { const p = new Program(gl, name, src(v), src(f), d as Record<string, string | number | true>); gl.deleteProgram(p.handle); } catch (e) { failed.push((e as Error).message.slice(0, 600)); }
  };
  const names = Object.keys(LAYERS);
  const sets: string[][] = [[], ...names.map((n) => [n]), ...names.flatMap((a, i) => names.slice(i + 1).map((b) => [a, b])), names.filter((n) => !/unlit|Glossiness/.test(n)), ['KHR_materials_transmission', 'KHR_materials_volume', 'KHR_materials_dispersion']];
  for (const s of sets) for (const maps of [0, 1] as const) for (const alphaMode of s.length < 2 ? (['OPAQUE', 'MASK', 'BLEND'] as const) : (['OPAQUE'] as const)) for (const tangent of s.length < 2 ? [false, true] : [true]) {
    const m: GltfMaterial = { alphaMode, extensions: Object.fromEntries(s.map((n) => [n, LAYERS[n]![maps]])), ...(maps ? { normalTexture: t, occlusionTexture: t, emissiveTexture: t, pbrMetallicRoughness: { baseColorTexture: t, metallicRoughnessTexture: t } } : {}) };
    const plan = planMaterial(m, { ready: () => true, units: UNITS, baseTexture: undefined, hasNormal: true, hasTangent: tangent, thin: false });
    for (const g of s.length ? [{}] : [{}, { SKIN: true }, { SKIN: true, SKIN8: true }, { MORPH: 3 }, { SKIN: true, MORPH: 2 }]) make('mesh', 'mesh.vert', 'mesh.frag', { ...plan.defines, ...g } as Record<string, string | number | true | undefined>);
  }
  for (const d of [{}, { ALPHA_MASK: true }, { ALPHA_MASK: true, BASE_TEX: true }, { SKIN: true }, { MORPH: 2 }]) make('depth', 'mesh.vert', 'depth.frag', { DEPTH_ONLY: true, ...d } as Record<string, true | number | undefined>);
  for (const d of ['PROCEDURAL', 'FROM_EQUIRECT', 'FROM_FACE', 'CHARLIE', '']) make('environment', 'fullscreen.vert', 'environment.frag', d ? { [d]: true } : {});
  make('environment', 'fullscreen.vert', 'environment.frag', { FROM_FACE: true, RGBD: true });
  make('ycbcr', 'fullscreen.vert', 'ycbcr.frag', {});
  make('ycbcr', 'fullscreen.vert', 'ycbcr.frag', { LINEAR_TARGET: true });
  for (const f of ['brdf', 'sky', 'tonemap', 'composite']) make(f, 'fullscreen.vert', `${f}.frag`, {});
  make('line', 'line.vert', 'line.frag', {});
  for (const deg of [0, 1, 2, 3]) for (const lin of [false, true]) make('splat', 'splat.vert', 'splat.frag', { SH_DEGREE: deg, LINEAR: lin || undefined } as Record<string, true | number | undefined>);
  return { compiled: seen.size - failed.length, failed };
}
