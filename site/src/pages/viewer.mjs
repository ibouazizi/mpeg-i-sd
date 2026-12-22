import { code, grid, img, note } from '../kit.mjs';
import { article, REPO } from '../layout.mjs';
import { EXTENSIONS, LEVEL } from '../extensions.mjs';
const r = String.raw;
const k = (...x) => x.map((t) => `<kbd>${t}</kbd>`).join(' ');

export const SAMPLES = [
  ['garden', 'hero', 'Sakura garden', 'A Japanese garden at dusk. Walk through it as the visitor, throw balls at the dolls, ring the bell, and follow the music from the tea house to the pagoda.', ['interactivity', 'avatar', 'spatial-audio', 'video-textures', 'mesh-linking', 'gaussian-splats', 'lights', 'timed-buffers']],
  ['interaction', 's_interaction', 'Interaction and physics', 'Drag the orange ball into the wall of boxes. Walk up to the gate, drop the ball on the green pad, and put everything back with the red button.', ['interactivity', 'media', 'spatial-audio']],
  ['timed', 's_timed', 'Timed geometry, light and camera', 'The flag, the colours of the lamps, the evening sky and the camera flight all come from metadata tracks.', ['timed-buffers', 'lights', 'recommended-viewport']],
  ['updates', 's_updates', 'Scene updates', 'JSON Patches from a track build a pagoda, light it up and take it down again.', ['scene-updates', 'media']],
  ['cinema', 's_cinema', 'Video textures and stereo', 'The same film as RGBA frames on the left and as YCbCr planes on the right. The picture in the middle has depth.', ['video-textures', 'stereo']],
  ['sound', 's_sound', 'Spatial audio', 'Walk between koto, bell and water. Each fades with another distance function, and wind surrounds you.', ['spatial-audio']],
  ['avatar', 's_avatar', 'Avatar, linked mesh and animation cues', 'The figure looks at you, waves and bows. The carp is a captured mesh that a simple rig makes swim.', ['avatar', 'mesh-linking', 'animation-timing']],
  ['anchors', 's_anchors', 'AR anchors', 'A garden on a table, a scroll on the wall and a lantern in your hand, in a simulated room.', ['anchors']],
  ['splats', 's_splats', 'Gaussian splats and node mapping', 'A cherry tree of 26,000 splats that arrives in two stages, and petals that ride on moving water.', ['gaussian-splats', 'node-mapping']],
  ['materials', 's_materials', 'Physically based materials', 'Metal, plastic, glass, velvet, soap film: the materials of glTF, without any MPEG extension.', []],
];

export default (bySlug) => [
  {
    path: '/samples/', title: 'Samples', description: 'Ten MPEG-I scenes to open in the browser: a Japanese garden, physics, timed meshes, scene updates, video, spatial sound, avatars, AR anchors, splats and materials.',
    body: article({
      title: 'Samples', lead: 'Ten scenes that show what the extensions do. All of them run in the browser, and you can download and change every one.', side: '<div class="side"></div>',
      body: `<ul class="gallery">${SAMPLES.map(([id, pic, t, text, ext]) => `<li><a class="shot" href="/viewer/?scene=${id}"><img src="/img/${pic}.webp" alt="" width="1600" height="951" loading="lazy"><strong>${t}</strong></a><p>${text}</p>${ext.length ? `<p class="tags">${ext.map((s) => `<a class="g-${bySlug[s].group}" href="/extensions/${s}/">${bySlug[s].title}</a>`).join('')}</p>` : ''}</li>`).join('')}</ul>
<h2 id="files">The files</h2><p>The scenes are in the source code, below <a href="${REPO}/tree/main/websd/public/samples"><code>websd/public/samples</code></a>. <a href="${REPO}/blob/main/websd/tools/make-samples.ts">A script</a> writes the small ones, and <a href="${REPO}/tree/main/scenes/japanese_garden">the garden</a> has its own folder with the Blender file.</p>`,
    }),
  },
  {
    path: '/viewer-guide/', title: 'The viewer', description: 'How to use the MPEG-I viewer in the browser: opening scenes, moving around, the panel with behaviors and buffers, supported extensions, embedding and the programming interface.',
    body: article({
      title: 'The viewer', lead: 'It plays MPEG-I scenes in the browser. Nothing has to be installed, and the files that you open stay on your computer.',
      body: r`
<p><a class="button" href="/viewer/">Open the viewer</a></p>
${img('garden-tea', 'The visitor stands in front of the tea house, seen from behind', { caption: 'Third person: the camera follows the avatar.' })}
<h2 id="open">Open a scene</h2>
<ul>
<li>Choose one of the ten samples in the list at the bottom left.</li>
<li>Drop files on the page, or use <b class="path">Open files</b>: an <code>.mp4</code>, a <code>.glb</code>, or a <code>.gltf</code> together with all of its files or its folder.</li>
<li>Add an address to the link: <code>/viewer/?url=https://example.com/scene.mp4</code>. The other server has to allow it (CORS).</li>
</ul>
<h2 id="move">Move around</h2>
${grid(['Do this', 'To'], [
        ['Drag', 'look around'], ['Right-drag', 'shift the view'], ['Mouse wheel, or pinch', 'zoom'], [k('W', 'A', 'S', 'D') + ' or arrow keys', 'move'], [k('Q') + ' ' + k('E'), 'go down or up'],
        ['Double-click', 'look at this point'], [k('F'), 'see the whole scene'], ['Drag an object', 'take it along, if the scene allows it. The wheel moves it closer or away.'],
      ])}
<h3>In scenes with an avatar</h3>
${grid(['Do this', 'To'], [
        ['Click the ground', 'send the avatar there'], [k('W', 'A', 'S', 'D'), 'walk'], [k('V'), 'switch between third and first person'], ['Right-drag', 'leave the avatar and move the camera freely'],
      ])}
<h2 id="sound">Sound</h2>
<p>Browsers keep pages silent until you click or press a key. Until then, a button at the top of the scene says <b class="path">Turn on the sound</b>. The volume is in the bar at the bottom.</p>
<p>Sources have a direction and a distance. Under ${'<b class="path">View</b><span class="sep"> › </span><b class="path">Sound</b>'}, choose between <b class="path">Headphones</b> and <b class="path">Loudspeakers</b>. For headphones, the viewer imitates how the head and the ears change a sound that comes from the side or from behind. Through loudspeakers this is hard to hear, so there the balance of left and right does the work.</p>
<h2 id="panel">The panel</h2>
<p>The button at the right end of the bar opens it. It has three tabs:</p>
<ul>
<li><strong>Scene:</strong> title, messages about problems, and all extensions of the file with their support.</li>
<li><strong>View:</strong> cameras and recommended viewports, material variants, stereo, picture settings, and helpers that draw trigger areas, colliders, trackables, lights and sound sources into the scene.</li>
<li><strong>Live:</strong> what is going on right now. Behaviors with triggers that light up, a button to start each by hand, anchors that you can move or lose, gestures of avatars, media with the frames in their buffers, and the level of each sound source.</li>
</ul>
<h2 id="quality">Quality and memory</h2>
<p>A large scene can need more memory than a phone, a television or a refrigerator gives to a web page. The browser then stops the page, without a message. So the viewer loads the best version that your device can be expected to manage. A computer always starts with everything. You can choose a level yourself under ${'<b class="path">View</b><span class="sep"> › </span><b class="path">Picture</b><span class="sep"> › </span><b class="path">Quality</b>'}, and the viewer remembers your choice. <b class="path">Automatic</b> leaves it to the viewer again.</p>
${grid(['Level', 'Chosen for', 'Textures up to', 'Garden file', 'Picture'], [
    ['Full', 'Computers', 'Original size', '43 MB', 'Twice the screen’s basic resolution, sharp shadows, smooth edges'],
    ['Medium', 'Phones and tablets', '1024 pixels', '33 MB', '1.5 times the basic resolution, softer shadows, smooth edges'],
    ['Light', 'Televisions, refrigerators, and phones with 2 GB of memory or less', '512 pixels', '28 MB', 'Basic resolution, soft shadows, no reflections in water and no glow'],
  ])}
<p>If the graphics memory still runs out, the viewer goes down one level and makes only the picture again. The scene carries on where it was. If the device is too slow, the viewer first lowers the resolution, then the level. It remembers this limit for a month, and on a computer for at most a day.</p>
<p>Large scenes are kept on your device, so a later start doesn’t have to download them again. The viewer reads them from there piece by piece, which needs much less memory than holding the whole file.</p>
<h2 id="support">What it supports</h2>
${grid(['Extension', 'Support', 'Notes'], EXTENSIONS.map((e) => [`<a href="/extensions/${e.slug}/">${e.title}</a>`, `<span class="level ${e.viewer[0]}">${LEVEL[e.viewer[0]]}</span>`, e.viewer[1]]))}
<p>From glTF it supports the core format, and the material extensions for anisotropy, clearcoat, diffuse transmission, dispersion, index of refraction, iridescence, sheen, specular, transmission, volume, emissive strength, unlit and variants. It can't read Draco, meshopt and Basis Universal compression.</p>
<p>It has no connection to a real AR or VR device yet. Anchors use a simulated room.</p>
<h2 id="browsers">Browsers</h2>
<p>It needs WebGL 2, and WebCodecs for video. Current versions of Chrome, Edge, Firefox and Safari have both. We test it with Chrome’s engine.</p>
<h2 id="trouble">If something doesn’t work</h2>
<ul>
<li><strong>A file is missing.</strong> A <code>.gltf</code> refers to other files. Drop them all at once, or the whole folder.</li>
<li><strong>No sound.</strong> Choose <b class="path">Turn on the sound</b> at the top of the scene, and check the volume in the bar and on your device. The Live tab shows which sources are playing.</li>
<li><strong>The video stays dark.</strong> It has to be H.264 or another codec that your browser knows, and the page has to use HTTPS.</li>
<li><strong>It runs slowly.</strong> Choose a lower <a href="#quality">quality</a> under View › Picture, or make the window smaller.</li>
<li><strong>The page starts again by itself, or closes.</strong> The device has too little memory for the scene. Choose <b class="path">Light</b> under View › Picture › Quality.</li>
</ul>
<h2 id="embed">Use it in your own page</h2>
${code('<iframe src="https://mpeg-sd.org/viewer/?scene=garden"\n        style="width: 100%; aspect-ratio: 16 / 9; border: 0"\n        allow="autoplay; fullscreen" title="Sakura garden"></iframe>', '', 'html')}
<h2 id="engine">Use the engine in your own program</h2>
<p>The viewer page is a thin layer over a class called <code>Engine</code>. It is written in TypeScript with its own shaders and has no dependencies at run time.</p>
${code(`import { Engine } from './engine/engine.ts';

const engine = new Engine(document.querySelector('canvas'));
await engine.load({ url: 'garden.mp4' });
engine.start();

engine.setView({ kind: 'follow' });   // behind the avatar
engine.walkTo([2, 0, 1]);             // metres, y is up
engine.settings.exposure = 1.2;`, 'Sound needs a click: call <code>engine.audio.unlock()</code> in its handler.', 'ts')}
<p><a href="${REPO}/tree/main/websd">The source code and its documentation are on GitHub</a>. A list there explains how the engine reads places where the text of the standard leaves room.</p>
${note('External renderers can follow the scene through <a href="/extensions/node-mapping/">node mapping</a>.')}`,
    }),
  },
];
