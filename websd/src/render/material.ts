// Maps a glTF material to shader permutations, uniforms and textures. No WebGL here, so that it can be tested in Node.
import type { GltfMaterial, TextureInfo } from '../gltf/types.ts';
import type { UniformValue } from './gl.ts';

export interface MaterialTexture { name: string; info: TextureInfo; index: number; srgb: boolean }
export interface MaterialPlan {
  defines: Record<string, number | true>;
  uniforms: Record<string, UniformValue>;
  textures: MaterialTexture[];
  /** Needs a copy of the scene behind it. */
  transmissive: boolean;
  sheen: boolean;
  /** Textures left out because the device has too few texture units. */
  dropped: string[];
}

export interface MaterialContext {
  /** True when the texture has content. Until then the material is drawn without it. */
  ready(texture: number, srgb: boolean): boolean;
  /** Fragment texture units of the device. WebGL2 guarantees 16. */
  units: number;
  /** Texture that replaces the base colour texture: the stereo layer of the eye (G.6.4). */
  baseTexture?: number;
  hasNormal: boolean;
  hasTangent: boolean;
  /** Points or lines. */
  thin: boolean;
  /** A picture of the scene mirrored in this surface takes the place of the environment. */
  mirror?: boolean;
}

/** Texture units used by the lights: environment, lookup table and shadow map. */
const FIXED_UNITS = 3;

export function planMaterial(m: GltfMaterial, c: MaterialContext): MaterialPlan {
  const x = m.extensions ?? {};
  const pbr = m.pbrMetallicRoughness ?? {};
  const sg = x.KHR_materials_pbrSpecularGlossiness;
  const plan: MaterialPlan = { defines: {}, uniforms: {}, textures: [], transmissive: false, sheen: false, dropped: [] };
  const { defines: d, uniforms: u } = plan;
  const unlit = !!x.KHR_materials_unlit;
  const plain = c.thin && !c.hasNormal;

  const textures: [define: string, name: string, info: TextureInfo | undefined, srgb: boolean][] = [];
  const base = sg ? sg.diffuseTexture : pbr.baseColorTexture;
  textures.push(['BASE_TEX', 'BaseTex', c.baseTexture === undefined ? base : { ...base, index: c.baseTexture }, true]);
  if (!unlit) textures.push(['EMISSIVE_TEX', 'EmissiveTex', m.emissiveTexture, true]);
  u.uBaseColor = (sg ? sg.diffuseFactor : pbr.baseColorFactor) ?? [1, 1, 1, 1];
  u.uAlphaCutoff = m.alphaCutoff ?? 0.5;
  const strength = x.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
  u.uEmissive = (m.emissiveFactor ?? [0, 0, 0]).map((v) => v * strength);
  if (m.alphaMode === 'MASK') d.ALPHA_MASK = true;
  if (m.alphaMode === 'BLEND') d.ALPHA_BLEND = true;

  let units = c.units;
  if (unlit || plain) {
    d.UNLIT = true;
    if (!unlit) d.PLAIN = true;
  } else {
    units -= FIXED_UNITS;
    if (c.mirror) { d.PLANAR = true; units--; }
    if (c.hasNormal) d.HAS_NORMAL = true;
    // Tangents follow the untransformed texture coordinates. If the normal map is rotated or mirrored, or uses another
    // set, the shader derives the frame from the coordinates that it samples with.
    const t = m.normalTexture?.extensions?.KHR_texture_transform;
    const moved = !!t && (!!t.rotation || (t.scale ?? [1, 1]).some((v: number) => v < 0) || (t.texCoord ?? m.normalTexture?.texCoord ?? 0) !== (m.normalTexture?.texCoord ?? 0));
    if (c.hasTangent && !moved) d.HAS_TANGENT = true;
    u.uParams = [sg ? 0 : (pbr.metallicFactor ?? 1), pbr.roughnessFactor ?? 1, m.normalTexture?.scale ?? 1, m.occlusionTexture?.strength ?? 1];
    textures.push(['NORMAL_TEX', 'NormalTex', m.normalTexture, false], ['OCCLUSION_TEX', 'OcclusionTex', m.occlusionTexture, false]);
    if (sg) {
      d.SPEC_GLOSS = true;
      u.uSpecGloss = [...(sg.specularFactor ?? [1, 1, 1]), sg.glossinessFactor ?? 1];
      textures.push(['SPEC_GLOSS_TEX', 'SpecGlossTex', sg.specularGlossinessTexture, true]);
    } else textures.push(['MR_TEX', 'MrTex', pbr.metallicRoughnessTexture, false]);
    // An index of 0 is defined as "infinite", which makes the Fresnel term 1.
    const ior = x.KHR_materials_ior?.ior ?? 1.5;
    u.uIor = ior === 0 ? 1e6 : ior;

    const spec = x.KHR_materials_specular;
    if (spec) {
      d.SPECULAR = true;
      u.uSpecular = [...(spec.specularColorFactor ?? [1, 1, 1]), spec.specularFactor ?? 1];
      textures.push(['SPECULAR_TEX', 'SpecularTex', spec.specularTexture, false], ['SPECULAR_COLOR_TEX', 'SpecularColorTex', spec.specularColorTexture, true]);
    }
    const coat = x.KHR_materials_clearcoat;
    if (coat?.clearcoatFactor > 0) {
      d.CLEARCOAT = true;
      u.uClearcoat = [coat.clearcoatFactor, coat.clearcoatRoughnessFactor ?? 0, coat.clearcoatNormalTexture?.scale ?? 1];
      textures.push(['CLEARCOAT_TEX', 'ClearcoatTex', coat.clearcoatTexture, false], ['CLEARCOAT_ROUGHNESS_TEX', 'ClearcoatRoughnessTex', coat.clearcoatRoughnessTexture, false], ['CLEARCOAT_NORMAL_TEX', 'ClearcoatNormalTex', coat.clearcoatNormalTexture, false]);
    }
    const sheen = x.KHR_materials_sheen;
    if (sheen?.sheenColorFactor?.some((v: number) => v > 0)) {
      d.SHEEN = true;
      plan.sheen = true;
      units--;
      u.uSheen = [...sheen.sheenColorFactor, sheen.sheenRoughnessFactor ?? 0];
      textures.push(['SHEEN_COLOR_TEX', 'SheenColorTex', sheen.sheenColorTexture, true], ['SHEEN_ROUGHNESS_TEX', 'SheenRoughnessTex', sheen.sheenRoughnessTexture, false]);
    }
    const an = x.KHR_materials_anisotropy;
    if (an?.anisotropyStrength > 0) {
      d.ANISOTROPY = true;
      u.uAnisotropy = [Math.cos(an.anisotropyRotation ?? 0), Math.sin(an.anisotropyRotation ?? 0), an.anisotropyStrength];
      textures.push(['ANISOTROPY_TEX', 'AnisotropyTex', an.anisotropyTexture, false]);
    }
    const film = x.KHR_materials_iridescence;
    if (film?.iridescenceFactor > 0) {
      d.IRIDESCENCE = true;
      u.uIridescence = [film.iridescenceFactor, film.iridescenceIor ?? 1.3, film.iridescenceThicknessMinimum ?? 100, film.iridescenceThicknessMaximum ?? 400];
      textures.push(['IRIDESCENCE_TEX', 'IridescenceTex', film.iridescenceTexture, false], ['IRIDESCENCE_THICKNESS_TEX', 'IridescenceThicknessTex', film.iridescenceThicknessTexture, false]);
    }
    const tr = x.KHR_materials_transmission;
    if (tr?.transmissionFactor > 0) {
      d.TRANSMISSION = true;
      plan.transmissive = true;
      units--;
      u.uTransmission = tr.transmissionFactor;
      textures.push(['TRANSMISSION_TEX', 'TransmissionTex', tr.transmissionTexture, false]);
      const dispersion = x.KHR_materials_dispersion?.dispersion ?? 0;
      if (dispersion > 0) { d.DISPERSION = true; u.uDispersion = dispersion; }
    }
    const dt = x.KHR_materials_diffuse_transmission;
    if (dt?.diffuseTransmissionFactor > 0) {
      d.DIFFUSE_TRANSMISSION = true;
      u.uDiffuseTransmission = [...(dt.diffuseTransmissionColorFactor ?? [1, 1, 1]), dt.diffuseTransmissionFactor];
      textures.push(['DIFFUSE_TRANSMISSION_TEX', 'DiffuseTransmissionTex', dt.diffuseTransmissionTexture, false], ['DIFFUSE_TRANSMISSION_COLOR_TEX', 'DiffuseTransmissionColorTex', dt.diffuseTransmissionColorTexture, true]);
    }
    const volume = x.KHR_materials_volume;
    if (volume?.thicknessFactor > 0 && (d.TRANSMISSION || d.DIFFUSE_TRANSMISSION)) {
      d.VOLUME = true;
      u.uVolume = [...(volume.attenuationColor ?? [1, 1, 1]), volume.attenuationDistance ?? 0];
      u.uThickness = volume.thicknessFactor;
      textures.push(['THICKNESS_TEX', 'ThicknessTex', volume.thicknessTexture, false]);
    }
  }
  for (const [define, name, info, srgb] of textures) {
    if (info?.index === undefined || !c.ready(info.index, srgb)) continue;
    if (units <= 0) { plan.dropped.push(name); continue; }
    units--;
    d[define] = true;
    plan.textures.push({ name, info, index: info.index, srgb });
  }
  return plan;
}

/** Transmission draws after the opaque scene. The factor alone decides, so that the order does not change while textures load. */
export const isTransmissive = (m: GltfMaterial): boolean => !m.extensions?.KHR_materials_unlit && m.extensions?.KHR_materials_transmission?.transmissionFactor > 0;
export const usesSheen = (m: GltfMaterial): boolean => !!m.extensions?.KHR_materials_sheen?.sheenColorFactor?.some((v: number) => v > 0);
