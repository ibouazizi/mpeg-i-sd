import { LOGO, REPO } from '../layout.mjs';
const SPOTS = [
  [39.9, 52.6, 'avatar', 'The visitor', 'is an avatar. Click the ground, and they walk there.'],
  [71.4, 41.6, 'video-textures', 'The paper screens', 'show a film of shadows moving inside the house.'],
  [55, 46.5, 'gaussian-splats', 'The blossoms', 'are thousands of soft splats without a single triangle.'],
  [96.3, 60, 'spatial-audio', 'The bell', 'rings from where it hangs. Walk away, and it fades.'],
  [86.6, 71, 'interactivity', 'The dolls', 'fall if you throw a ball at them. The space bar sets them up again.'],
  [44.5, 77.5, 'timed-buffers', 'The water', 'gets its waves from a track, frame by frame, as a video does.'],
  [24.2, 96, 'mesh-linking', 'The carp', 'swim as sequences of meshes. One of them also follows a simple rig that steers it.'],
  [34.4, 72.3, 'lights', 'The lamp on the boat', 'flickers. Its colour and strength are a track, too.'],
  [64.6, 63.5, 'anchors', 'The bonsai', 'has an anchor. An AR device could place it on the floor of your own room.'],
];

export default [{
  path: '/', title: 'MPEG-I Scene Description: 3D scenes that play, sound and react', wide: true, cls: 'home',
  description: 'A guide to ISO/IEC 23090-14, the MPEG standard that adds video, spatial sound, interaction, avatars and AR to glTF 2.0. With a viewer, a Blender add-on, tutorials and samples.',
  body: `
<section class="intro"><div class="bar"><h1>3D scenes that play, sound and react</h1><p class="lead">glTF describes objects. MPEG-I Scene Description, the standard ISO/IEC 23090-14, adds what brings them to life: video and streams, sound with a place, behaviors, avatars and anchors in the real world.</p></div></section>
<section class="stage" aria-label="The Sakura garden"><img src="/img/hero.webp" alt="A Japanese garden at dusk: a red gate and a pagoda on the left, an arched bridge over a pond, a cherry tree and a lit tea house on the right, a snow-covered mountain behind" width="1600" height="951" fetchpriority="high">
${SPOTS.map(([x, y, s, t], i) => `<a class="spot${x > 80 ? ' left' : ''}${y > 85 ? ' up' : ''}" href="/extensions/${s}/" style="left:${x}%;top:${y}%" aria-describedby="spot-${i + 1}"><b>${i + 1}</b><span>${t}</span></a>`).join('')}
<p class="enter"><a class="button big" href="/viewer/?scene=garden">Walk into the garden</a></p></section>
<section class="bar spots"><h2>One garden, nine parts of the standard</h2><p>This is no film. It runs in your browser from a single MP4 file of 43 MB, and every number in the picture is an extension at work. Turn on the sound when you walk in: everything you hear comes from its own place.</p><ol>${SPOTS.map(([, , s, t, text], i) => `<li id="spot-${i + 1}"><a href="/extensions/${s}/">${t}</a> ${text}</li>`).join('')}</ol></section>
<section class="bar ways"><h2>Where to start</h2><div>
<div><h3><a href="/extensions/">Understand it</a></h3><p>A clickable map shows all extensions and where they sit in a glTF file. Each has its own page with an example, its properties and advice.</p><p><a href="/standard/">How a player works</a><br><a href="/standard/files/">How scenes are stored and streamed</a></p></div>
<div><h3><a href="/tutorials/">Make a scene</a></h3><p>Build your first scene in Blender with the free add-on: a cube to throw, then sound, video, an avatar and AR.</p><p><a href="/downloads/mpeg_sd-1.0.0.zip" download>Download the add-on</a><br><a href="/authoring/">Authoring guidelines with a checklist</a></p></div>
<div><h3><a href="/viewer-guide/">Play and build on it</a></h3><p>The viewer opens your own files too. Its engine is written in TypeScript with its own shaders and no dependencies.</p><p><a href="/samples/">Ten sample scenes</a><br><a href="${REPO}">Source code on GitHub</a></p></div>
</div></section>
<section class="bar short"><h2>The idea in four sentences</h2><p>A scene is a normal glTF 2.0 file, so every glTF tool can read its static parts. MPEG extensions add timed data to it through buffers that refill themselves while the scene plays. A media access function fetches and decodes, and a presentation engine draws, mixes sound and reacts to the user. Everything shares one clock, from the video on the wall to the flicker of a lamp.</p><p><a href="/standard/">Read more about the standard</a></p></section>`,
}, {
  path: '/404.html', title: 'Page not found', description: 'This page does not exist.', wide: true,
  body: `<section class="bar lost">${LOGO}<h1>This page doesn’t exist</h1><p class="lead">The website was rewritten, so an old link may lead here.</p><p><a href="/">Start page</a><br><a href="/extensions/">All extensions</a><br><a href="/tutorials/">Tutorials</a></p></section>`,
}];
