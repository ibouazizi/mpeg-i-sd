import { architecture, code, container, grid, note, timeline } from '../kit.mjs';
import { article } from '../layout.mjs';
const r = String.raw;

export default [
  {
    path: '/standard/', title: 'The standard', description: 'What ISO/IEC 23090-14 defines: the extensions to glTF 2.0, the media access function, the timing model, and how it all works together in a player.',
    body: article({
      title: 'The standard', lead: 'ISO/IEC 23090-14, MPEG-I Scene Description, turns a glTF 2.0 file into a scene that streams, sounds and reacts. This page explains how its parts fit together.',
      body: r`
<h2 id="why">Why it exists</h2>
<p>glTF 2.0 is a compact format for 3D objects, and nearly every engine reads it. It was made to load once and then stay as it is. Video, live streams, spatial sound and interaction are outside of its reach.</p>
<p>MPEG left glTF as it is and used the door that the format has for additions: extensions. A scene with MPEG extensions is still a glTF scene. A plain viewer shows the static parts, and a player that knows the extensions brings the rest to life.</p>
<p>The standard has four parts:</p>
<ul>
<li><strong>Extensions</strong> to glTF. <a href="/extensions/">Each has its own page here</a>.</li>
<li><strong>An architecture</strong> that separates drawing from fetching and decoding.</li>
<li><strong>Interfaces</strong> between these two halves.</li>
<li><strong>File formats</strong> to store and stream a scene with its media. <a href="files/">They have a page as well</a>.</li>
</ul>
<h2 id="architecture">Two halves of a player</h2>
${architecture()}
<p>The <strong>presentation engine</strong> (PE) reads the scene, keeps its state, and makes picture and sound for the current position of the user. The <strong>media access function</strong> (MAF) knows networks, containers and codecs. It delivers what the engine asks for, in exactly the layout that the scene describes, such as “RGBA, 8 bits, 640 by 360”.</p>
<p>Because of this split, an engine doesn't change when a new codec appears, and the access function can choose between a file, a DASH stream and a real-time connection without the engine noticing.</p>
<h3>The conversation between them</h3>
${grid(['Method', 'What the engine says with it'], [
        ['<code>initialize</code>', 'I will need this entry of <code>MPEG_media</code>, with these buffers.'],
        ['<code>startFetching</code>', 'Fill the buffers now, from this time on.'],
        ['<code>updateView</code>', 'The user is here and looks there. Useful to fetch only what can be seen, or in better quality.'],
        ['<code>stopFetching</code>', 'Pause, but stay ready.'],
        ['<code>destroy</code>', 'I don’t need it any more.'],
      ])}
<p>On its way, a medium passes through the states idle, ready and active, and it can end in an error. A second small interface handles the frames in the buffers: allocate, write, read, release and free.</p>
<h2 id="buffers">Buffers that never stop</h2>
<p>Between the two halves lie <a href="/extensions/timed-buffers/">circular buffers</a>. Each frame in them has a time stamp. The engine takes the frame that fits the current moment, whether it holds pixels, sound samples, vertices or the colour of a lamp. This single idea carries most of the extensions.</p>
<h2 id="time">One clock</h2>
${timeline()}
<p>The scene has a clock that starts at zero when it is first shown. This moment is called T₀. Every media entry says when it starts on this clock: at once, at a given time, or when an interaction starts it. From then on its own time runs along with the scene.</p>
<p><a href="/extensions/scene-updates/">Scene updates</a> don't reset the clock. A film that is already playing goes on while the room around it changes.</p>
<h2 id="interaction">Beyond playback</h2>
<p>The second edition describes what makes a scene respond to people:</p>
<ul>
<li><a href="/extensions/interactivity/">Interactivity</a> with triggers, actions and behaviors, and a description of physical properties.</li>
<li><a href="/extensions/anchors/">Anchors</a> that tie virtual things to a real room.</li>
<li><a href="/extensions/avatar/">Avatars</a> whose body parts have agreed names.</li>
<li><a href="/extensions/lights/">Light</a> that changes over time and tells real from virtual.</li>
</ul>
<h2 id="editions">Editions</h2>
${grid(['Version', 'Year', 'What it brought'], [
        ['First edition', '2023, replaced', 'Architecture and interfaces, media, timed accessors, circular buffers, scene updates, video textures, mesh linking, spatial audio, recommended viewports, animation timing, storage in MP4 files.'],
        ['Second edition', '2025', 'Interactivity, anchors, avatars, lighting, haptics, support for immersive codecs (V3C). It includes the first amendment of 2023.'],
        ['Amendment 1 to the second edition', 'Approved, being published', 'Gaussian splats, stereo materials, node mapping for external renderers, more physics, what an AR device should find out about a room, triggers for several users.'],
      ])}
<p>This site describes the second edition together with its Amendment 1. For the amendment we used the final draft, so the wording of the published version can differ a little. <a href="status/">Status and tools</a> has the dates, the state at Khronos and other software.</p>
<h2 id="read">Read it</h2>
<ul>
<li>The text is sold by <a href="https://www.iso.org/">ISO</a> and by national standards bodies. Search for “ISO/IEC 23090-14”.</li>
<li><a href="https://standards.iso.org/iso-iec/23090/-14/">JSON schemas and examples</a> are free. Read about <a href="status/#traps">the places where they contradict the text</a> first.</li>
<li><a href="https://www.mpeg.org/standards/MPEG-I/14/">MPEG’s own page</a> about this part.</li>
<li><a href="https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html">glTF 2.0</a>, the base of it all, is published by Khronos and also as ISO/IEC 12113.</li>
</ul>`,
    }),
  },
  {
    path: '/standard/files/', title: 'Files and streams', description: 'How an MPEG-I scene is stored: as glTF with media beside it, as GLB, or as one MP4 file with items, tracks and JSON Patch samples.',
    body: article({
      title: 'Files and streams', lead: 'A scene can be a folder, a single binary file, or an MP4 file in which every part has its place on a timeline.', crumbs: '<p class="crumbs"><a href="/standard/">The standard</a></p>',
      body: r`
<h2 id="choose">Three ways to store a scene</h2>
${grid(['Format', 'Good for', 'Keep in mind'], [
        ['<code>.gltf</code> with files beside it', 'Working on a scene, and web servers that cache each file', 'Many requests. All files have to travel together.'],
        ['<code>.glb</code>', 'One file for document, meshes and textures', 'Media stay outside, as separate files.'],
        ['<code>.mp4</code>', 'One file for everything, timed or not', 'Not every glTF tool can open it.'],
      ])}
<p>The MP4 file uses the ISO base media file format (ISOBMFF), like any film. A player that can read films already has most of the code it needs.</p>
<h2 id="mp4">A scene in an MP4 file</h2>
${container()}
<p>Things without a time are <strong>items</strong>. The primary item is the glTF document, as JSON or as GLB. The brand <code>glti</code> marks such a file. Other items have names, and these names are what the document uses as addresses: if a buffer has the <code>uri</code> “buffer.bin”, the player looks for the item with that name.</p>
<p>Things with a time are <strong>tracks</strong>. An entry of <a href="/extensions/media/"><code>MPEG_media</code></a> points to them with a fragment such as <code>#track_ID=3</code>.</p>
<h2 id="tracks">Kinds of tracks</h2>
${grid(['Sample entry', 'Content', 'Used by'], [
        ['as usual', 'Video and sound in any codec', '<a href="/extensions/video-textures/">Video textures</a>, <a href="/extensions/spatial-audio/">spatial audio</a>'],
        ['<code>mett</code>', 'Scene updates, with the type <code>model/gltf+json</code>', '<a href="/extensions/scene-updates/">Scene updates</a>'],
        ['<code>glat</code>', 'Cues for animations', '<a href="/extensions/animation-timing/">Animation timing</a>'],
        ['<code>vcor</code>', 'Which vertex belongs to which face of the shadow mesh', '<a href="/extensions/mesh-linking/">Mesh linking</a>'],
        ['<code>post</code>', 'Poses and weights of the shadow mesh', '<a href="/extensions/mesh-linking/">Mesh linking</a>'],
      ])}
<h2 id="updates">Scene updates in a track</h2>
<p>A sample is either a complete document or a patch. Complete documents are sync samples, the points at which a player can enter. Patches build on what came before, like the frames between two key frames of a video.</p>
${code(`[
  { "op": "replace", "path": "/materials/3/emissiveFactor", "value": [1, 0.8, 0.5] },
  { "op": "add", "path": "/scenes/0/nodes/-", "value": 12 }
]`, 'A patch: a lamp lights up and node 12 appears. The format is JSON Patch, RFC 6902.')}
<h2 id="look">Look inside</h2>
<p>Every sample on this site can be downloaded and taken apart. The garden is a single MP4 file of 43 MB with 198 nodes and 36 entries in its media list.</p>
<p>The Blender add-on stores each sound, video and metadata track as an item that holds a complete small file. That's simple, and fine for scenes that are loaded as a whole. For scenes that are streamed while they play, put them into real tracks.</p>
${note('<a href="https://datatracker.ietf.org/doc/html/rfc6902">RFC 6902</a> describes all operations of JSON Patch.')}`,
    }),
  },
];
