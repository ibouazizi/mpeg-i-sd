// Content of the extension pages: time, media and pictures. `p` rows are [property, type, default, meaning]; a default of null means required.
const r = String.raw;

export default [
  {
    slug: 'media', title: 'Media', names: ['MPEG_media'], group: 'time',
    lead: 'The list of everything that plays: video, sound, and tracks of metadata. Other extensions point into this list.',
    chain: ['document*'], clause: '5.2.1', since: 'First edition, 2023', needs: [],
    viewer: ['partial', 'MP4 (ISOBMFF), files the browser can play, and rtmedia addresses. No DASH manifests.'],
    blender: 'Sidebar › MPEG-I SD › Media and sound', tutorial: 'video-and-sound', sample: ['cinema', 'Two screens play the same MP4 file, and a stereo picture hangs between them.'],
    body: ({ code, table, note }) => r`
<h2 id="idea">What it is for</h2>
<p>glTF can point to pictures and binary buffers, but it has no word for something that plays. <code>MPEG_media</code> adds one array at the top of the document. Each entry names a piece of media, says when it starts, and lists one or more places to get it from.</p>
<p>An entry does nothing on its own. A <a href="../timed-buffers/">circular buffer</a> or a <a href="../scene-updates/">dynamic scene</a> refers to it by its index, and that is what makes the player fetch it.</p>
<h2 id="example">Example</h2>
${code(`{
  "extensionsUsed": ["MPEG_media"],
  "extensions": {
    "MPEG_media": {
      "media": [
        {
          "name": "waves",
          "autoplay": true,
          "loop": true,
          "alternatives": [
            {
              "uri": "waves.mp4",
              "mimeType": "video/mp4;codecs=\\"avc1.42E01E\\"",
              "tracks": [{ "track": "#track_ID=1", "codecs": "avc1.42E01E" }]
            }
          ]
        }
      ]
    }
  }
}`, 'The video of the cinema sample.')}
<h2 id="properties">Properties of an entry</h2>
${table([
  ['alternatives', 'array', null, 'Versions of the same content, for example in different codecs. The player picks one it can decode.'],
  ['name', 'string', '', 'A label for people and tools.'],
  ['autoplay', 'boolean', 'false', 'Start as soon as the media is ready. <code>startTime</code> is ignored then. Without it, an interaction starts the media.'],
  ['autoplayGroup', 'integer', '', 'Entries with the same number wait for each other and start together. Only with <code>autoplay</code>.'],
  ['startTime', 'number', '', 'Seconds after the scene starts.'],
  ['startTimeOffset', 'number', '0', 'Where to begin inside the source, in seconds.'],
  ['endTimeOffset', 'number', 'end of the source', 'Where to stop inside the source.'],
  ['loop', 'boolean', 'false', 'Start again at the end. The time stamps in the buffers keep rising.'],
  ['controls', 'boolean', 'false', 'Ask the player to show play and pause buttons.'],
])}
<h3>Properties of an alternative</h3>
${table([
  ['uri', 'string', null, 'Address of the file or stream, relative to the glTF file.'],
  ['mimeType', 'string', null, 'Type of the container, with the codecs as a parameter if you know them.'],
  ['tracks', 'array', 'all tracks', 'The parts to use. <code>track</code> is a URL fragment such as <code>#track_ID=1</code> for MP4, an MPD anchor for DASH, or the stream identifier for real-time media. <code>codecs</code> names the codec.'],
  ['extraParams', 'object', '', 'Anything else the media needs.'],
])}
<h2 id="advice">Advice</h2>
<ul>
<li>Say what the codec is. A player can then skip an alternative it can't decode without downloading it.</li>
<li>Put media that must run together, such as a talking head and its voice, into one <code>autoplayGroup</code>.</li>
<li>Don't autoplay sounds that belong to an event. Leave <code>autoplay</code> off and start them with a <a href="../interactivity/">media action</a>.</li>
</ul>
${note('Browsers only allow sound after the first click or key. The viewer waits for it and says so.')}`,
  },
  {
    slug: 'timed-buffers', title: 'Timed accessors and circular buffers', names: ['MPEG_accessor_timed', 'MPEG_buffer_circular'], group: 'time',
    lead: 'The bridge between a decoder that writes frames and a renderer that reads them. Every other timed feature stands on these two.',
    chain: ['buffer*', 'bufferView', 'accessor*'], clause: '5.2.2 and 5.2.3', since: 'First edition, 2023', needs: ['media'],
    viewer: ['full', 'Headers, changing sizes and changing layouts are read.'],
    blender: 'Object properties › MPEG-I SD › Timed mesh', tutorial: 'time', sample: ['timed', 'The flag is a mesh whose vertices arrive as a track, through a ring of five frames.'],
    body: ({ code, table, note, ring }) => r`
<h2 id="idea">What they are for</h2>
<p>In plain glTF a buffer is loaded once and never changes. <code>MPEG_buffer_circular</code> turns a buffer into a ring of frames. The media access function writes the newest frame, the presentation engine reads the one whose time has come, and old frames are written over.</p>
<p><code>MPEG_accessor_timed</code> marks the accessors that look into such a ring. Whatever uses the accessor, such as vertex positions, pixels, sound samples or a camera path, changes from frame to frame without knowing about files or codecs.</p>
${ring()}
<h2 id="example">Example</h2>
${code(`{
  "buffers": [
    {
      "byteLength": 50616,
      "extensions": {
        "MPEG_buffer_circular": { "count": 5, "media": 0, "tracks": [0] }
      }
    }
  ],
  "bufferViews": [{ "buffer": 0, "byteLength": 50616 }],
  "accessors": [
    {
      "bufferView": 0,
      "componentType": 5126,
      "type": "VEC3",
      "count": 2109,
      "extensions": { "MPEG_accessor_timed": { "immutable": true } }
    }
  ]
}`, 'Vertex positions of a mesh that arrive with track 0 of media 0.')}
<h2 id="circular">MPEG_buffer_circular, on a buffer</h2>
${table([
  ['media', 'integer', null, 'Index of the entry in <code>MPEG_media</code> that fills the ring.'],
  ['tracks', 'array', 'all tracks', 'Indices into the <code>tracks</code> of that entry.'],
  ['count', 'integer', '2', 'Recommended number of frames in the ring.'],
])}
<p>Such a buffer has no <code>uri</code>. Its <code>byteLength</code> is the largest size a frame can have.</p>
<h2 id="timed">MPEG_accessor_timed, on an accessor</h2>
${table([
  ['immutable', 'boolean', 'true', 'The component type, the type and the normalisation stay the same for all frames.'],
  ['bufferView', 'integer', '', 'Points to a small header at the start of each frame. The header can change the count, the offsets, the range and the time stamp of the data that follows.'],
  ['suggestedUpdateRate', 'number', '25', 'How often the engine should look for a new frame, in frames per second.'],
])}
<h2 id="advice">Advice</h2>
<ul>
<li>If every frame has the same number of values, leave the header out and set <code>immutable</code> to true. It's the simplest case, and the fastest to read.</li>
<li>If the number of vertices changes, use the header and set the static <code>count</code> to the largest number.</li>
<li>Don't put accessors with a header and accessors without one into the same buffer. The standard forbids it.</li>
<li>More frames in the ring hide a slow network, but each one costs memory. Three to five are plenty for local files.</li>
</ul>
${note('In the viewer, the Live tab shows each ring as a row of cells. The bright ones are written and not read yet.')}`,
  },
  {
    slug: 'scene-updates', title: 'Scene updates', names: ['MPEG_scene_dynamic'], group: 'time',
    lead: 'A track that changes the scene description itself while it plays: add objects, move them, swap materials, or replace the whole scene.',
    chain: ['document', 'scene*'], clause: '5.2.4', since: 'First edition, 2023', needs: ['media'],
    viewer: ['full', 'JSON Patch and complete documents, from a track.'],
    blender: 'Sidebar › MPEG-I SD › Timed changes › Scene updates', tutorial: 'time', sample: ['updates', 'JSON Patches build a pagoda, light it up and take it down again.'],
    body: ({ code, table, note }) => r`
<h2 id="idea">What it is for</h2>
<p>Animations move things that are already there. A scene update changes the document: a new node, another material, a light that wasn't in the file when the viewer opened it. Live events and long stories need this, because nobody knows the last scene when the first one starts.</p>
<p>The extension sits on the scene and points to a media entry. Each sample of its track holds either a JSON Patch (RFC 6902) or a complete glTF document, and the time of the sample is the moment the change becomes visible.</p>
<h2 id="example">Example</h2>
${code(`{
  "scenes": [
    {
      "nodes": [0, 1, 2],
      "extensions": { "MPEG_scene_dynamic": { "media": 0 } }
    }
  ]
}`, 'The scene listens to media 0.')}
${code(`[
  { "op": "add", "path": "/nodes/-", "value": { "name": "roof", "mesh": 4, "translation": [0, 1.2, 0] } },
  { "op": "add", "path": "/scenes/0/nodes/-", "value": 3 }
]`, 'One sample of the track: a patch that adds a node and puts it into the scene.')}
<h2 id="properties">Properties</h2>
${table([
  ['media', 'integer', null, 'Index of the entry in <code>MPEG_media</code> that carries the updates.'],
  ['track', 'integer', 'all tracks', 'Index of one track of that entry.'],
])}
<h2 id="rules">Rules</h2>
<ul>
<li>All operations of one patch take effect together, or not at all.</li>
<li>The document has to be valid after every update, with every index pointing to the right element.</li>
<li>Media keep their place in time. An update doesn't restart what is already playing.</li>
<li>If a behavior disappears while it runs, its <code>interruptAction</code> is carried out.</li>
</ul>
<h2 id="advice">Advice</h2>
<ul>
<li>glTF refers to things by their position in an array. Add at the end with <code>/-</code>, and avoid removing elements from the middle, because every later index would shift. To take an object away, remove it from <code>scenes[0].nodes</code> and leave the node where it is.</li>
<li>Ship meshes and textures that an update needs with the first file, or send the update early enough for them to load.</li>
<li>Put a complete document at regular distances into long tracks. People who join late start from there.</li>
</ul>
${note('Tracks with updates use the sample entry <code>mett</code> with the type <code>model/gltf+json</code>. <a href="../../standard/files/#updates">More about the file format</a>.')}`,
  },
  {
    slug: 'animation-timing', title: 'Animation timing', names: ['MPEG_animation_timing'], group: 'time',
    lead: 'A track that tells glTF animations when to play, pause, loop or change their speed, on the same clock as video and sound.',
    chain: ['document', 'scene*'], clause: '5.5.2 and 7.6', since: 'First edition, 2023', needs: ['media', 'timed-buffers'],
    viewer: ['full', 'All states, speeds, key ranges and weights.'],
    blender: 'Sidebar › MPEG-I SD › Timed changes › Animation timing', tutorial: 'time', sample: ['avatar', 'A track starts the carp’s swimming, speeds it up, slows it down and pauses it.'],
    body: ({ code, table, note }) => r`
<h2 id="idea">What it is for</h2>
<p>glTF stores animations, but doesn't say when they run. Most viewers simply play all of them at once. With <code>MPEG_animation_timing</code>, a metadata track carries the cues: at second 12 play the bow, at second 15 loop the walk at double speed.</p>
<p>Because the cues share the timeline of the media, a gesture stays in step with the voice that belongs to it.</p>
<h2 id="example">Example</h2>
${code(`{
  "scenes": [
    { "nodes": [0], "extensions": { "MPEG_animation_timing": { "accessor": 88 } } }
  ],
  "accessors": [
    {
      "bufferView": 88, "componentType": 5120, "type": "SCALAR", "count": 25,
      "extensions": { "MPEG_accessor_timed": { "immutable": true } }
    }
  ]
}`, 'The accessor hands the bytes of each cue to the engine.')}
<h2 id="cues">What a cue holds</h2>
${table([
  ['index', 'integer', null, 'Which animation of the document.'],
  ['speed', 'fixed point', '1', 'A factor. Negative values play backwards.'],
  ['state', 'integer', null, '0 play, 1 stop at the start, 2 stop at the end, 3 pause, 4 restart, 5 change the speed, 6 loop, 7 loop and go on from where the last round ended.'],
  ['start_frame, end_frame', 'integer', '', 'First and last key of the part to loop, for state 6.'],
  ['order_id', 'integer', '', 'If several animations move the same node, lower numbers are applied first.'],
  ['channel_index, weight', 'integers', '', 'Weights for single channels, to blend animations.'],
])}
<p>A flag at the beginning, <code>apply_to_all</code>, sends one cue to every animation.</p>
<h2 id="advice">Advice</h2>
<ul>
<li>As soon as a scene has this track, only the animations that a cue or an <a href="../interactivity/">animation action</a> starts will run. List your background loops as well, with a cue at time 0.</li>
<li>For a walk that covers ground, state 7 keeps the figure moving forward, where a plain loop would jump back.</li>
</ul>
${note('Use this for a story with a fixed script. For reactions to the user, use <a href="../interactivity/">interactivity</a>.')}`,
  },
  {
    slug: 'video-textures', title: 'Video textures', names: ['MPEG_texture_video', 'MPEG_sampler_YCbCr'], group: 'picture',
    lead: 'A texture that plays. Any material slot that takes a picture can take a video, in RGB or in the planes the decoder delivers.',
    chain: ['document', 'material', 'texture*', 'sampler*'], clause: '5.3.1 and G.2', since: 'First edition, 2023. The YCbCr sampler came with the second', needs: ['media', 'timed-buffers'],
    viewer: ['full', 'Decoded with WebCodecs, or with a video element for other containers.'],
    blender: 'Material properties › MPEG-I SD › Video', tutorial: 'video-and-sound', sample: ['cinema', 'The left screen uses RGBA frames, the right one samples the YCbCr planes directly.'],
    body: ({ code, table, note }) => r`
<h2 id="idea">What it is for</h2>
<p><code>MPEG_texture_video</code> sits on an entry of <code>textures</code> and names the timed accessor in which the decoded frames appear. The material that uses the texture doesn't change at all. A video can therefore be the base colour of a screen, the glow of a neon sign, or the roughness of a wet street.</p>
<p>Players without the extension fall back to the <code>source</code> of the texture, so a poster picture is a good idea.</p>
<h2 id="example">Example</h2>
${code(`{
  "textures": [
    {
      "source": 0,
      "extensions": {
        "MPEG_texture_video": { "accessor": 0, "width": 640, "height": 360, "format": "RGBA" }
      }
    }
  ],
  "accessors": [
    {
      "bufferView": 0, "componentType": 5121, "type": "VEC4", "count": 230400, "normalized": true,
      "extensions": { "MPEG_accessor_timed": { "immutable": true } }
    }
  ]
}`, 'A video of 640 by 360 pixels. The accessor has one VEC4 per pixel.')}
<h2 id="properties">MPEG_texture_video</h2>
${table([
  ['accessor', 'integer', null, 'A timed accessor. Its type and count follow from the format and the size.'],
  ['width, height', 'integer', null, 'Largest size of the picture in pixels.'],
  ['format', 'string', 'RGB', 'Layout of a pixel: <code>RED</code>, <code>RG</code>, <code>RGB</code>, <code>RGBA</code>, <code>BGR</code>, <code>BGRA</code>, <code>DEPTH_COMPONENT</code>, or a YCbCr format of Vulkan such as <code>VK_FORMAT_G8_B8R8_2PLANE_420_UNORM</code>.'],
])}
<h2 id="ycbcr">MPEG_sampler_YCbCr</h2>
<p>Video decoders produce brightness and colour in separate planes, with the colour at a lower resolution. Converting every frame to RGB costs time and memory. With a YCbCr format the planes go straight to the graphics card, and this extension on the texture's sampler tells the shader how to turn them into colours.</p>
${code(`{
  "samplers": [
    { "extensions": { "MPEG_sampler_YCbCr": { "ycbcrModel": 2, "ycbcrRange": 1, "chromaFilter": 1 } } }
  ]
}`, 'BT.709 video in limited range, with smooth colour planes.')}
${table([
  ['ycbcrModel', 'integer', '1', 'The colour matrix, numbered as in Vulkan: 0 RGB, 1 YCbCr without conversion, 2 BT.709, 3 BT.601, 4 BT.2020.'],
  ['ycbcrRange', 'integer', '0', '0 for full range, 1 for the limited range that most video uses.'],
  ['chromaFilter', 'integer', '0', '0 nearest, 1 linear.'],
  ['components', 'array', '[0, 0, 0, 0]', 'Swaps channels before the conversion.'],
  ['xChromaOffset, yChromaOffset', 'integer', '0', 'Where the colour samples lie: 0 on the brightness sample, 1 halfway.'],
])}
<h2 id="advice">Advice</h2>
<ul>
<li>H.264 in an MP4 file plays nearly everywhere. Offer newer codecs as a second alternative, not as the only one.</li>
<li>For a screen, use the video as emission and set the base colour to black. The picture then stays bright in a dark room and isn't lit twice.</li>
<li>State the model and the range. The defaults mean “no conversion, full range”, which is rarely what a video file contains.</li>
</ul>
${note('The texture coordinates of glTF start at the top left, as video does. Nothing has to be flipped.')}`,
  },
  {
    slug: 'mesh-linking', title: 'Mesh linking', names: ['MPEG_mesh_linking'], group: 'picture',
    lead: 'Makes a captured mesh sequence movable. A simple rigged mesh follows the capture, and the capture follows the rig.',
    chain: ['node', 'mesh*'], clause: '5.3.2 and Annex E', since: 'First edition, 2023', needs: ['media', 'timed-buffers'],
    viewer: ['full', 'With pose and morph target weights.'],
    blender: 'Object properties › MPEG-I SD › Timed mesh › Moves with', tutorial: 'time', sample: ['avatar', 'The carp stands for a capture: its vertices change in every frame. Its shadow mesh makes it swim.'],
    body: ({ code, table, note }) => r`
<h2 id="idea">What it is for</h2>
<p>A volumetric capture is a film made of meshes. Every frame has its own vertices, so there is nothing an animation could hold on to. Mesh linking pairs it with a second mesh, the <em>shadow mesh</em>, which has fixed vertices, a skin and maybe morph targets.</p>
<p>For every frame, the track says how the shadow mesh was posed and which of its faces each captured vertex belongs to. The engine poses the shadow mesh like the capture, notes where each vertex lies relative to its face, and then moves the shadow mesh as it likes. The captured surface goes along. A recorded person can turn their head towards you.</p>
<h2 id="example">Example</h2>
${code(`{
  "meshes": [
    {
      "name": "captured carp",
      "primitives": [{ "attributes": { "POSITION": 75, "NORMAL": 76, "TEXCOORD_0": 74 }, "indices": 71 }],
      "extensions": {
        "MPEG_mesh_linking": { "mesh": 16, "correspondence": 77, "pose": 78 }
      }
    }
  ]
}`, 'Mesh 16 is the shadow mesh. It is not placed in the scene, so nobody sees it.')}
<h2 id="properties">Properties</h2>
${table([
  ['mesh', 'integer', null, 'The shadow mesh.'],
  ['correspondence', 'integer', null, 'Timed accessor, SCALAR: for each vertex, the index of a face of the shadow mesh.'],
  ['pose', 'integer', null, 'Timed accessor, MAT4 in floats: the transforms of the joints while the frame was captured.'],
  ['weights', 'integer', '', 'Timed accessor, SCALAR in floats: weights of the morph targets of the shadow mesh.'],
])}
<h2 id="tracks">In the file</h2>
<p>The correspondence travels in a track of the type <code>vcor</code>, pose and weights in a track of the type <code>post</code>. Vertices, texture coordinates and indices use ordinary timed accessors.</p>
<h2 id="advice">Advice</h2>
<ul>
<li>A few hundred faces are enough for a shadow mesh. It has to bend in the right places, not look good.</li>
<li>Keep it out of the scene's nodes. Only the linked mesh should be drawn.</li>
<li>Players that ignore the extension still show the captured film, so it's safe to leave it out of <code>extensionsRequired</code>.</li>
</ul>`,
  },
  {
    slug: 'lights', title: 'Timed light', names: ['MPEG_lights_texture_based', 'MPEG_lights_punctual'], group: 'picture',
    lead: 'Light that changes over time: lamps with a track for their colour, and surroundings whose light comes from a video.',
    chain: ['document*', 'scene*', 'node'], clause: '8.4', since: 'Second edition, 2025', needs: ['media', 'timed-buffers'],
    viewer: ['full', 'Both kinds. The nearest environment light is used, without blending between several.'],
    blender: 'Object properties › Timed light, and World properties › MPEG-I SD', tutorial: 'time', sample: ['timed', 'Three lamps and the evening sky change on their own tracks.'],
    body: ({ code, table, note }) => r`
<h2 id="idea">What they are for</h2>
<p><code>MPEG_lights_punctual</code> adds tracks to lamps of <code>KHR_lights_punctual</code>. Colour, intensity and range can each follow a timed accessor. A fire flickers, stage lights follow the music.</p>
<p><code>MPEG_lights_texture_based</code> is light from all around, as in <code>EXT_lights_image_based</code>, but alive. A video gives the reflections, and a metadata track gives 27 numbers per frame for the soft light. Both also state whether a light is real or virtual, which matters in AR: a virtual lamp should light the virtual cup only, and the real window should light it too.</p>
<h2 id="punctual">Example: lamps</h2>
${code(`{
  "extensions": {
    "KHR_lights_punctual": {
      "lights": [{ "type": "point", "color": [1, 1, 1], "intensity": 10, "range": 9 }]
    },
    "MPEG_lights_punctual": {
      "lights": [{ "light": 0, "nature": "VIRTUAL", "color_accessor": 14, "intensity_accessor": 15 }]
    }
  }
}`, 'Lamp 0 takes its colour and its intensity from two timed accessors.')}
${table([
  ['light', 'integer', null, 'Index of the lamp in <code>KHR_lights_punctual</code>.'],
  ['nature', 'enumeration', null, '<code>PHYSICAL</code>, <code>VIRTUAL</code>, <code>PHYSICAL_VIRTUAL</code> or <code>UNSPECIFIED</code>. The text numbers them from 0 to 3, but <a href="../../standard/status/#traps">the schema wants the names</a>.'],
  ['color_accessor', 'integer', '', 'Timed accessor, VEC3. Without it, the fixed colour stays.'],
  ['intensity_accessor', 'integer', '', 'Timed accessor, SCALAR.'],
  ['range_accessor', 'integer', '', 'Timed accessor, SCALAR.'],
])}
<h2 id="texture">Example: surroundings</h2>
${code(`{
  "extensions": {
    "MPEG_lights_texture_based": {
      "lights": [
        {
          "name": "dusk", "nature": "VIRTUAL", "projection": "EQUIRECTANGULAR",
          "irradianceAccessor": 20, "rotationAccessor": 21, "intensityAccessor": 22,
          "specularImages": [1]
        }
      ]
    }
  },
  "scenes": [{ "extensions": { "MPEG_lights_texture_based": { "light": 0 } } }]
}`, 'Defined once at the top, and switched on by the scene.')}
${table([
  ['irradianceAccessor', 'integer', null, 'Nine spherical harmonics with three colours each, as 27 floats per frame.'],
  ['specularImages', 'array', null, 'One texture with the whole surroundings, or six for the faces of a cube. Video textures are allowed.'],
  ['projection', 'enumeration', 'EQUIRECTANGULAR', '<code>EQUIRECTANGULAR</code> or <code>CUBEMAP</code>.'],
  ['rotationAccessor', 'integer', '', 'Turns the surroundings, as quaternions.'],
  ['intensityAccessor', 'integer', '', 'Brightness over time. 1.0 without it.'],
  ['position', 'array', '[0, 0, 0]', 'Centre of the light, if it belongs to one place and not to the whole scene.'],
  ['nature', 'enumeration', 'PHYSICAL', 'As above.'],
])}
<h2 id="advice">Advice</h2>
<ul>
<li>The default nature of environment light is <em>physical</em>. Write <code>VIRTUAL</code> for a purely virtual scene.</li>
<li>Most scenes need no video for the sky. A still picture with a track for intensity and rotation already gives a convincing evening.</li>
<li>Give each lamp sensible fixed values as well. Players that only know <code>KHR_lights_punctual</code> use those.</li>
</ul>`,
  },
  {
    slug: 'stereo', title: 'Stereo materials', names: ['MPEG_material_stereo'], group: 'picture',
    lead: 'One material with a picture for each eye, so a flat surface becomes a window with depth.',
    chain: ['node', 'mesh', 'material*'], clause: 'G.6', since: 'Second edition, Amendment 1', needs: [],
    viewer: ['full', 'Side by side, or red and cyan glasses.'],
    blender: 'Material properties › MPEG-I SD › Stereo pictures', tutorial: 'ar-stereo-splats', sample: ['cinema', 'The picture in the middle has depth. Choose View › Stereo to see it.'],
    body: ({ code, table, note }) => r`
<h2 id="idea">What it is for</h2>
<p>Stereo photos and films already exist, and headsets are made to show them. <code>MPEG_material_stereo</code> says which texture belongs to which eye. The geometry stays a simple rectangle. When the engine draws the left eye, it takes the left picture.</p>
<h2 id="example">Example</h2>
${code(`{
  "materials": [
    {
      "name": "stereo picture",
      "pbrMetallicRoughness": { "baseColorTexture": { "index": 2 } },
      "extensions": {
        "KHR_materials_unlit": {},
        "MPEG_material_stereo": {
          "layers": [
            { "primaryReference": true, "texture": 2, "eyeChannel": 0 },
            { "primaryReference": false, "texture": 3, "eyeChannel": 1 }
          ]
        }
      }
    }
  ]
}`, 'Texture 2 is for the left eye and for screens without stereo.')}
<h2 id="properties">Properties of a layer</h2>
${table([
  ['texture', 'integer', null, 'Index of a texture. It can be a <a href="../video-textures/">video texture</a>.'],
  ['eyeChannel', 'integer', null, '0 left, 1 right.'],
  ['primaryReference', 'boolean', null, 'True for exactly one layer. It is shown on ordinary screens, and to an eye that has no layer of its own.'],
])}
<h2 id="advice">Advice</h2>
<ul>
<li>Repeat the primary picture as the ordinary base colour texture. Players without the extension then still show it.</li>
<li>Combine it with <code>KHR_materials_unlit</code>, so the light of the room doesn't fall on a photo that already contains light.</li>
<li>For stereo video, let both textures refer to media in the same <code>autoplayGroup</code>. Eyes notice a single frame of difference.</li>
</ul>
${note('The text of the amendment spells the name once with a capital M, as <code>MPEG_Material_stereo</code>. The viewer reads both, and the add-on writes the lower-case form.')}`,
  },
  {
    slug: 'gaussian-splats', title: 'Gaussian splats', names: ['MPEG_gaussian_splatting_transport'], extra: ['KHR_gaussian_splatting'], group: 'picture',
    lead: 'Adds streaming to the Khronos splat format: send the shape first and the fine colours later, play splats as a sequence, or attach them to a mesh.',
    chain: ['mesh', 'primitive*'], clause: 'G.5', since: 'Second edition, Amendment 1', needs: [],
    viewer: ['full', 'Colours up to degree 3, stages and stitching. Splats are sorted by distance within each primitive.'],
    blender: 'Add › MPEG-I SD › Gaussian splats (.ply)', tutorial: 'ar-stereo-splats', sample: ['splats', 'The tree is made of splats. The petals are stitched to the moving water.'],
    body: ({ code, table, note }) => r`
<h2 id="idea">What it is for</h2>
<p>A Gaussian splat is a small soft ellipsoid. Hundreds of thousands of them make a photo-like object without any triangles. Khronos defines how glTF stores them, in <code>KHR_gaussian_splatting</code>. The MPEG extension sits <em>inside</em> that one and adds what is needed to deliver them:</p>
<ul>
<li><strong>Layouts for the colour coefficients</strong> that keep each degree, or each colour channel, together.</li>
<li><strong>Stages</strong>, so that a player can draw a first version early and refine it.</li>
<li><strong>Stitching</strong>, which ties each splat to a vertex or a face of a mesh. If the mesh moves, the splats go with it.</li>
</ul>
<p>Moving splats need nothing new. Their attributes can be <a href="../timed-buffers/">timed accessors</a>.</p>
<h2 id="example">Example</h2>
${code(`{
  "mode": 0,
  "attributes": {
    "POSITION": 0,
    "KHR_gaussian_splatting:ROTATION": 1,
    "KHR_gaussian_splatting:SCALE": 2,
    "KHR_gaussian_splatting:OPACITY": 3,
    "KHR_gaussian_splatting:SH_DEGREE_0_COEF_0": 4
  },
  "extensions": {
    "KHR_gaussian_splatting": {
      "kernel": "ellipse",
      "colorSpace": "srgb_rec709_display",
      "extensions": {
        "MPEG_gaussian_splatting_transport": {
          "shEncoding": {
            "layout": "mpegProgressive",
            "maxDegree": 1,
            "dcFromColor0": false,
            "mpegProgressive": { "first": 5 }
          },
          "progressive": { "stages": [{ "accessors": [0, 1, 2, 3, 4] }, { "accessors": [5] }] }
        }
      }
    }
  }
}`, 'A mesh primitive in two stages: shape and base colour, then the colours that depend on the view.')}
<h2 id="properties">shEncoding</h2>
${table([
  ['layout', 'string', null, '<code>khrPacked</code> uses the attributes of Khronos, <code>mpegProgressive</code> one accessor per degree, <code>mpegPerChannel</code> one per colour channel.'],
  ['maxDegree', 'integer', null, 'Highest degree of the coefficients, 0 to 3.'],
  ['dcFromColor0', 'boolean', null, 'Take the base colour from <code>COLOR_0</code>.'],
  ['mpegProgressive', 'object', '', '<code>first</code>, <code>second</code>, <code>third</code>: accessors with 9, 15 and 21 values per splat.'],
  ['mpegPerChannel', 'object', '', '<code>r</code>, <code>g</code>, <code>b</code>: accessors with 15 values per splat.'],
])}
<h2 id="progressive">progressive</h2>
${table([
  ['stages', 'array', null, 'Lists of accessors that should be fetched together, the most important first.'],
])}
<h2 id="stitching">stitching</h2>
${table([
  ['mesh, primitive', 'integer', '', 'The mesh that carries the splats. Use one of the two, or both.'],
  ['vertices', 'integer', '', 'Accessor with a vertex for each splat. Not together with <code>faces</code>.'],
  ['faces, weights', 'integer', '', 'Accessors with a face for each splat and the place on it, as barycentric weights.'],
  ['distances', 'integer', '', 'Distance from the surface, along its normal.'],
  ['displacement', 'integer', '', 'Offset from the surface as a vector.'],
])}
<h2 id="advice">Advice</h2>
<ul>
<li>Give every splat primitive a <code>COLOR_0</code>. A player without splats then draws coloured points instead of nothing.</li>
<li>Let a stage hold complete attributes. Half a degree of coefficients shows wrong colours.</li>
<li>Splats have no collisions, cast no shadows, and aren't lit by the scene. Put a simple invisible mesh inside if people should be able to touch the object.</li>
</ul>`,
  },
  {
    slug: 'recommended-viewport', title: 'Recommended viewport', names: ['MPEG_viewport_recommended'], group: 'time',
    lead: 'A camera path from the author, delivered as a track. Viewers can follow it like a film and leave it whenever they like.',
    chain: ['document', 'scene*'], clause: '5.5.1', since: 'First edition, 2023', needs: ['media', 'timed-buffers'],
    viewer: ['full', 'Several paths, position, rotation and lens. Moving the camera leaves the path.'],
    blender: 'Object properties of a camera › MPEG-I SD › Recommended view', tutorial: 'time', sample: ['timed', 'Choose View › Recommended: flight.'],
    body: ({ code, table, note }) => r`
<h2 id="idea">What it is for</h2>
<p>In a free 3D scene, people miss things. A recommended viewport shows them where to look, without taking the camera away for good. The path is a timed track, so a director can also make it live, while the event is running.</p>
<p>An animated camera node can do something similar. What it can't do is change the lens, and it has to be finished before the file is written.</p>
<h2 id="example">Example</h2>
${code(`{
  "scenes": [
    {
      "extensions": {
        "MPEG_viewport_recommended": {
          "viewports": [
            { "name": "flight", "type": "perspective", "translation": 35, "rotation": 36, "parameters": 37 }
          ]
        }
      }
    }
  ]
}`, 'Three timed accessors describe one path.')}
<h2 id="properties">Properties of a viewport</h2>
${table([
  ['name', 'string', '', 'Shown to the user, if there is a choice.'],
  ['translation', 'integer', '', 'Timed accessor, VEC3 in floats: the position.'],
  ['rotation', 'integer', '', 'Timed accessor, VEC4 in floats: a unit quaternion.'],
  ['type', 'string', 'perspective', '<code>perspective</code> or <code>orthographic</code>.'],
  ['parameters', 'integer', '', 'Timed accessor, VEC4: aspect ratio, vertical field of view, far and near plane. For orthographic: half width, half height, far, near.'],
])}
<h2 id="advice">Advice</h2>
<ul>
<li>Move slowly and avoid rolling the camera. What looks lively on a monitor makes people sick in a headset.</li>
<li>Note the order in <code>parameters</code>: far comes before near.</li>
<li>End where the free exploration should begin. In the garden, the flight hands over to the visitor.</li>
</ul>`,
  },
  {
    slug: 'v3c', title: 'Volumetric video (V3C)', names: ['MPEG_primitive_V3C'], group: 'picture',
    lead: 'Point clouds and immersive video compressed with V3C, decoded by ordinary video hardware and rebuilt on the graphics card.',
    chain: ['mesh', 'primitive*'], clause: 'G.1', since: 'Second edition, 2025', needs: ['media', 'timed-buffers', 'video-textures'],
    viewer: ['none', 'Left out on purpose. The ordinary attributes of the primitive are shown.'],
    blender: null, tutorial: null, sample: null,
    body: ({ code, table, note }) => r`
<h2 id="idea">What it is for</h2>
<p>Raw point clouds are far too big to stream. The MPEG standards V-PCC and MIV, which share the V3C format (ISO/IEC 23090-5), cut a moving 3D object into patches, pack these into normal video pictures, and add a small atlas that remembers where each patch belongs. Any video decoder can do the heavy part.</p>
<p>A player can rebuild the points before it hands them over. Then plain <a href="../timed-buffers/">timed accessors</a> are enough. <code>MPEG_primitive_V3C</code> is for the other way: the decoded pictures and the atlas go to the graphics card as they are, and a shader rebuilds the points.</p>
<h2 id="properties">Properties</h2>
${table([
  ['_MPEG_V3C_CONFIG', 'integer', null, 'Timed accessor with settings that hold for a sequence of frames.'],
  ['_MPEG_V3C_AD', 'object', null, 'The atlas: <code>buffer_format</code> (baseline, extended or miv) and the <code>accessor</code> with the patch data.'],
  ['_MPEG_V3C_GVD_MAPS', 'array', null, 'Video textures with the geometry.'],
  ['_MPEG_V3C_OVD_MAP', 'integer', '', 'Video texture that says which pixels are used.'],
  ['_MPEG_V3C_AVD', 'array', '', 'Attributes such as colour. Each has a <code>type</code> and video textures in <code>maps</code>.'],
  ['_MPEG_V3C_CAD', 'object', '', 'Data common to all atlases, needed for immersive video.'],
])}
<h2 id="advice">Advice</h2>
<ul>
<li>Describe the rebuilt points in the normal attributes of the primitive too. Engines that don't know the extension ask for those.</li>
<li>In MP4 files, point to the V3C bitstream track if there is only one track, and to the atlas track if there are several.</li>
<li>If your player runs in a browser, look at <a href="../gaussian-splats/">Gaussian splats</a> or a <a href="../timed-buffers/">timed mesh</a> first.</li>
</ul>
${note('The tools on this site don’t support V3C. Scenes that use it still open and show what the plain attributes describe.')}`,
  },
];
