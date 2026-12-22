// The extension pages in reading order, the groups they belong to, and the tree of the overview.
import a from './extensions-a.mjs';
import b from './extensions-b.mjs';
import { esc } from './kit.mjs';

export const GROUPS = { time: 'Time and media', picture: 'Picture', sound: 'Sound and touch', interaction: 'People and interaction', connect: 'Connections' };
const ORDER = ['media', 'timed-buffers', 'scene-updates', 'animation-timing', 'recommended-viewport', 'video-textures', 'lights', 'stereo', 'gaussian-splats', 'mesh-linking', 'v3c', 'spatial-audio', 'haptics', 'interactivity', 'avatar', 'anchors', 'node-mapping'];
const all = [...a, ...b];
export const EXTENSIONS = ORDER.map((s) => all.find((e) => e.slug === s) ?? (() => { throw new Error(`no page ${s}`); })());
if (all.length !== ORDER.length) throw new Error('an extension page is missing in ORDER');
export const bySlug = Object.fromEntries(EXTENSIONS.map((e) => [e.slug, e]));
export const LEVEL = { full: 'Supported', partial: 'In part', none: 'Not supported' };

/** Everything that an extension stands on, directly or through others. */
export const needs = (slug, seen = new Set()) => { for (const n of bySlug[slug].needs) if (!seen.has(n)) { seen.add(n); needs(n, seen); } return seen; };

// [id, name in glTF, explanation, chips as [slug, extension name], area of the grid]
const NODES = [
  ['document', 'glTF document', 'The file itself. Extensions at this level hold lists that the whole scene shares, such as its media.', [['media', 'MPEG_media'], ['anchors', 'MPEG_anchor'], ['lights', 'MPEG_lights_texture_based'], ['lights', 'MPEG_lights_punctual'], ['spatial-audio', 'MPEG_audio_spatial', 'reverbs'], ['haptics', 'MPEG_haptic'], ['haptics', 'MPEG_haptic_material']]],
  ['scene', 'scene', 'The set of objects that is shown. Extensions here concern the scene as a whole.', [['scene-updates', 'MPEG_scene_dynamic'], ['interactivity', 'MPEG_scene_interactivity'], ['animation-timing', 'MPEG_animation_timing'], ['recommended-viewport', 'MPEG_viewport_recommended'], ['anchors', 'MPEG_anchor'], ['lights', 'MPEG_lights_texture_based']]],
  ['camera', 'camera', 'A lens. A node gives it a place.', []],
  ['node', 'node', 'A place in the scene. A node can carry a mesh, a camera or a light, and it moves its children along.', [['interactivity', 'MPEG_node_interactivity'], ['avatar', 'MPEG_node_avatar'], ['spatial-audio', 'MPEG_audio_spatial', 'sources, listener'], ['anchors', 'MPEG_anchor'], ['node-mapping', 'MPEG_node_mapping']]],
  ['light', 'light', 'A lamp, from the extension KHR_lights_punctual of Khronos.', []],
  ['animation', 'animation', 'Key frames that move nodes over time.', []],
  ['skin', 'skin', 'Joints that bend a mesh.', []],
  ['mesh', 'mesh', 'The shape of an object, made of one or more primitives.', [['mesh-linking', 'MPEG_mesh_linking'], ['haptics', 'MPEG_haptic_material']]],
  ['primitive', 'primitive', 'A set of triangles, lines or points with one material.', [['gaussian-splats', 'KHR_gaussian_splatting', '+ MPEG_…_transport'], ['v3c', 'MPEG_primitive_V3C']]],
  ['material', 'material', 'How a surface reflects light.', [['stereo', 'MPEG_material_stereo']]],
  ['texture', 'texture', 'An image together with the way it is sampled.', [['video-textures', 'MPEG_texture_video']]],
  ['sampler', 'sampler', 'How pixels are filtered and repeated.', [['video-textures', 'MPEG_sampler_YCbCr']]],
  ['image', 'image', 'A picture file.', []],
  ['accessor', 'accessor', 'Says how to read numbers from a buffer: their type, how many, and what they mean.', [['timed-buffers', 'MPEG_accessor_timed']]],
  ['bufferView', 'bufferView', 'A slice of a buffer.', []],
  ['buffer', 'buffer', 'A block of bytes.', [['timed-buffers', 'MPEG_buffer_circular']]],
];
// Which object refers to which, for the lines.
export const EDGES = ['document-scene', 'scene-node', 'node-mesh', 'node-camera', 'node-light', 'node-skin', 'animation-node', 'animation-accessor', 'skin-accessor', 'mesh-primitive', 'primitive-material', 'primitive-accessor', 'material-texture', 'texture-image', 'texture-sampler', 'accessor-bufferView', 'image-bufferView', 'bufferView-buffer'];

export function tree() {
  const chip = ([slug, name, extra]) => {
    const e = bySlug[slug];
    return `<li><a class="chip g-${e.group}" href="/extensions/${slug}/" data-slug="${slug}" data-group="${e.group}"><strong>${esc(e.title)}</strong><code>${name}</code>${extra ? `<span>${extra}</span>` : ''}</a></li>`;
  };
  return `<div class="tree-wrap">
<div class="filters" role="group" aria-label="Highlight a group"><button type="button" data-group="" aria-pressed="true">All</button>${Object.entries(GROUPS).map(([k, v]) => `<button type="button" class="g-${k}" data-group="${k}" aria-pressed="false">${v}</button>`).join('')}</div>
<div class="tree-row"><div class="tree" id="tree" data-edges="${EDGES.join(' ')}"><svg class="wires" aria-hidden="true"></svg>${NODES.map(([id, name, info, chips]) => `<section class="obj${chips.length ? '' : ' bare'}" id="at-${id}" style="grid-area:${id}" data-id="${id}"><h3><button type="button" data-info="${esc(info)}">${name}</button></h3>${chips.length ? `<ul>${chips.map(chip).join('')}</ul>` : ''}</section>`).join('')}</div>
<aside class="tree-info" id="tree-info" aria-live="polite"><h3>How to read this</h3><p>The boxes are the building blocks of glTF 2.0. Lines lead from each one to those it refers to. The coloured fields are extensions, attached where the file has them.</p><p>Point at a field to see what it does and what it builds on. Click it to open its page.</p></aside></div>
<script type="application/json" id="tree-data">${JSON.stringify(Object.fromEntries(EXTENSIONS.map((e) => [e.slug, { title: e.title, names: [...e.names, ...(e.extra ?? [])], lead: e.lead, needs: [...needs(e.slug)], since: e.since, group: GROUPS[e.group], viewer: LEVEL[e.viewer[0]] }]))).replace(/</g, '\\u003c')}</script></div>`;
}

/** The path from the document to the object that has the extension. A star marks where it attaches. */
export const chain = (e) => `<ol class="chain" aria-label="Place in the file">${e.chain.map((c) => { const on = c.endsWith('*'), id = c.replace('*', ''); return `<li${on ? ' class="on"' : ''}><a href="/extensions/#at-${id}">${id === 'document' ? 'glTF document' : id}</a></li>`; }).join('')}</ol>`;
