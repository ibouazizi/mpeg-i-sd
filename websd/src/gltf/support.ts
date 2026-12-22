// What this engine does with each extension. The viewer shows this table, and loading fails for unsupported required ones.
export type Level = 'full' | 'partial' | 'none';
export interface Support { level: Level; note: string }

const full = (note = ''): Support => ({ level: 'full', note });
const partial = (note: string): Support => ({ level: 'partial', note });
const none = (note: string): Support => ({ level: 'none', note });

export const EXTENSIONS: Record<string, Support> = {
  MPEG_media: partial('ISOBMFF, browser-playable files and rtmedia URLs. DASH manifests are not supported.'),
  MPEG_accessor_timed: full(),
  MPEG_buffer_circular: full(),
  MPEG_scene_dynamic: full(),
  MPEG_texture_video: full('Decoded with WebCodecs, or with a video element for other containers.'),
  MPEG_mesh_linking: full(),
  MPEG_audio_spatial: partial('HOA sources are decoded at first order. Custom attenuation functions have no effect.'),
  MPEG_viewport_recommended: full(),
  MPEG_animation_timing: full(),
  MPEG_anchor: partial('Trackables come from a simulated XR runtime.'),
  MPEG_scene_interactivity: partial('Haptic actions are ignored.'),
  MPEG_node_interactivity: full(),
  MPEG_node_avatar: partial('Path mapping and full-body, hand and controller poses. No facial blend shape source.'),
  MPEG_lights_texture_based: full(),
  MPEG_lights_punctual: full(),
  MPEG_primitive_V3C: none('Left out on purpose. The ordinary attributes of the primitive are shown instead.'),
  MPEG_sampler_YCbCr: full(),
  MPEG_haptic: none('Left out on purpose. Ignored.'),
  MPEG_haptic_material: none('Left out on purpose. Ignored.'),
  MPEG_node_mapping: full(),
  MPEG_gaussian_splatting_transport: full(),
  MPEG_material_stereo: full(),
  KHR_gaussian_splatting: partial('Ellipse kernel, perspective projection. Sorted by distance to the camera within each primitive.'),
  KHR_lights_punctual: full(),
  KHR_materials_unlit: full(),
  KHR_materials_emissive_strength: full(),
  KHR_texture_transform: full(),
  KHR_mesh_quantization: full(),
  KHR_materials_anisotropy: full(),
  KHR_materials_clearcoat: full(),
  KHR_materials_diffuse_transmission: full(),
  KHR_materials_dispersion: full(),
  KHR_materials_ior: full(),
  KHR_materials_iridescence: full(),
  KHR_materials_sheen: full(),
  KHR_materials_specular: full(),
  KHR_materials_transmission: full('Transmissive objects do not show other transmissive or blended objects behind them.'),
  KHR_materials_variants: full(),
  KHR_materials_volume: full(),
  KHR_materials_pbrSpecularGlossiness: full('Archived extension, read for old files.'),
  EXT_texture_webp: full(),
  EXT_texture_avif: full(),
  KHR_materials_scatter: none('Draft extension. The material is shown without subsurface scattering.'),
  KHR_texture_basisu: none('No transcoder for Basis Universal textures.'),
  KHR_draco_mesh_compression: none('No Draco decoder.'),
  EXT_meshopt_compression: none('No meshopt decoder.'),
  KHR_animation_pointer: none('Only node properties are animated.'),
  EXT_lights_image_based: full(),
};
/** Spelling used in clause G.6 for the same extension. */
EXTENSIONS.MPEG_Material_stereo = EXTENSIONS.MPEG_material_stereo!;

export const supportOf = (name: string): Support => EXTENSIONS[name] ?? none('Unknown extension, ignored.');

/** Left out on purpose, but a scene stays usable without them, so they do not stop it from loading even when it requires them. */
const IGNORED = new Set(['MPEG_primitive_V3C', 'MPEG_haptic', 'MPEG_haptic_material']);

export function checkRequired(required: string[] | undefined): void {
  const missing = (required ?? []).filter((e) => supportOf(e).level === 'none' && !IGNORED.has(e));
  if (missing.length) throw new Error(`the scene requires extensions that are not supported: ${missing.join(', ')}`);
}
