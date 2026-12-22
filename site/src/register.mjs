// Where each extension stands outside of this site. Checked on the date below; the MPEG group's register is the place for the current state.
export const CHECKED = '22 December 2026';
export const REGISTER = 'https://mpeggroup.github.io/Scene-Description/';
const ED2 = 'https://standards.iso.org/iso-iec/23090/-14/ed-2/en/', AMD1 = `${ED2}amd/1/schemas/`;
export const SCHEMAS = { ED2, AMD1 };

const first = { state: 'review', pr: 'https://github.com/KhronosGroup/glTF-Community/pull/14' };
const older = (n) => ({ state: 'open', pr: `https://github.com/KhronosGroup/glTF/pull/${n}` });
const DATA = {
  MPEG_media: first, MPEG_accessor_timed: first, MPEG_buffer_circular: first, MPEG_scene_dynamic: first, MPEG_animation_timing: first, MPEG_texture_video: first, MPEG_mesh_linking: first, MPEG_audio_spatial: first, MPEG_viewport_recommended: first,
  MPEG_sampler_YCbCr: older(2536), MPEG_primitive_V3C: older(2535), MPEG_anchor: older(2575), MPEG_node_avatar: older(2574), MPEG_haptic: older(2502), MPEG_haptic_material: older(2502),
  MPEG_scene_interactivity: { ...older(2503), folder: 'MPEG_interactivity/' }, MPEG_node_interactivity: { ...older(2503), folder: 'MPEG_interactivity/' },
  MPEG_lights_texture_based: { ...older(2576), schema: AMD1 }, MPEG_lights_punctual: { ...older(2576), schema: AMD1 },
  MPEG_gaussian_splatting_transport: { ...older(2573), schema: AMD1 }, MPEG_material_stereo: { ...older(2554), schema: AMD1 }, MPEG_node_mapping: { state: 'none', schema: AMD1 },
};
const TEXT = { review: 'proposed for the registry, in review', open: 'proposed earlier, not in the registry yet', none: 'not proposed yet' };

/** Rows for the facts of an extension page: published schemas, entry in the register, state at Khronos. */
export function official(names) {
  const at = names.map((n) => { const d = DATA[n]; if (!d) throw new Error(`no register data for ${n}`); return { n, ...d, schema: d.schema ?? `${ED2}${d.folder ?? `${n}/`}` }; });
  const each = (key, text) => { const groups = new Map(); for (const a of at) groups.set(key(a), [...(groups.get(key(a)) ?? []), a]); return [...groups.values()].map((g) => (groups.size > 1 ? `${g.map((a) => `<code>${a.n}</code>`).join(', ')}: ` : '') + text(g)).join('<br>'); };
  return [
    ['Schemas', each((a) => a.schema, ([a]) => `<a href="${a.schema}">Published by ISO</a>`)],
    ['At Khronos', each((a) => a.state + (a.pr ?? ''), ([a]) => (a.pr ? `<a href="${a.pr}">${TEXT[a.state][0].toUpperCase()}${TEXT[a.state].slice(1)}</a>` : 'Not proposed yet'))],
    ['Register', at.map((a) => `<a href="${REGISTER}docs/extensions/${a.n}.html">${at.length > 1 ? a.n : 'Entry in MPEG’s register'}</a>`).join(', ')],
  ];
}
