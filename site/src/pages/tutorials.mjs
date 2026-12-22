import { code, esc, grid, img, note } from '../kit.mjs';
import { article, REPO } from '../layout.mjs';
const r = String.raw;
const P = (...x) => x.map((p) => `<b class="path">${p}</b>`).join('<span class="sep" aria-label="then"> › </span>');
const ui = (name, alt, w, h) => `<img class="ui" src="/img/ui-${name}.webp" alt="${esc(alt)}" width="${w}" height="${h}" loading="lazy">`;
const step = (title, html, picture = '') => `<li${picture ? ' class="with"' : ''}><div><h3>${title}</h3>${html}</div>${picture}</li>`;
const steps = (...x) => `<ol class="steps">${x.join('')}</ol>`;
const open = (n, text = 'Open the finished scene') => `<a class="button" href="/viewer/?url=/tutorials/files/scene-${n}.mp4">${text}</a>`;
const result = (n, alt, text) => `<div class="result">${img(`tut${n}`, alt)}<div><p>${text}</p><p>${open(n)} <a href="/tutorials/files/scene-${n}.mp4" download>Download the file</a></p></div></div>`;
const file = (path) => `<a href="/viewer/samples/${path}" download>${path.split('/').pop()}</a>`;

const LIST = [
  {
    slug: 'install', title: 'Install the add-on', lead: 'You need Blender 4.5 or later and a current browser. Both are free.', use: 'Blender, the add-on, and a first look around',
    body: r`
<h2 id="get">Get it</h2>
${steps(
      step('Install Blender', '<p>Download it from <a href="https://www.blender.org/download/">blender.org</a>. The add-on needs version 4.5 or later.</p>'),
      step('Download the add-on', `<p><a class="button" href="/downloads/mpeg_sd-1.0.0.zip" download>Download mpeg_sd-1.0.0.zip</a></p><p>Leave the file zipped.</p>`),
      step('Add it to Blender', `<p>Open ${P('Edit', 'Preferences', 'Add-ons')}. The small menu at the top right has the entry ${P('Install from Disk')}. Choose the zip file.</p>`),
    )}
<h2 id="where">Where everything is</h2>
${img('ui-window', 'Blender with the MPEG-I SD tab open in the sidebar on the right side of the 3D view', { w: 1900, h: 1330, caption: 'The sidebar of the 3D view, opened with the N key, has a tab called MPEG-I SD.' })}
${grid(['Place', 'What you set there'], [
      [P('Sidebar (N)', 'MPEG-I SD'), 'The scene as a whole: title, media, behaviors, anchors, changes over time, saving'],
      [P('Object properties', 'MPEG-I SD'), 'One object: collisions, sound, avatar, anchor, timed mesh'],
      [P('Bone properties', 'MPEG-I SD'), 'Which part of the body a bone is'],
      [P('Material properties', 'MPEG-I SD'), 'Video textures and stereo pictures'],
      [P('World properties', 'MPEG-I SD'), 'Light from the surroundings'],
      [P('Add', 'MPEG-I SD'), 'Trigger regions and Gaussian splats'],
    ])}
<h2 id="preview">Preview with one click</h2>
<p>The button <b class="path">Save and preview</b> saves the scene and shows it in your browser. For that, the add-on needs a copy of the viewer on your computer. <a href="${REPO}#readme">Build it from the source code</a>, then set its <code>dist</code> folder in the preferences of the add-on. The button works after you have saved the scene for the first time.</p>
<p>It also works without: save the scene, <a href="/viewer/">open the viewer</a>, and drop the file on the page. It isn't uploaded anywhere.</p>`,
  },
  {
    slug: 'first-scene', title: 'Your first scene', lead: 'A cube that you can pick up, throw and drop. It takes no nodes and no code.', use: 'Collisions, dragging and saving', ext: ['interactivity'],
    body: r`
${result(1, 'A grey cube on a floor in the viewer', 'Drag the cube with the mouse. While you hold it, the mouse wheel moves it away from you or closer.')}
<h2 id="steps">Steps</h2>
${steps(
      step('Set the stage', `<p>Start Blender with its default cube. Move the cube up by 1 m, so that it stands on the ground: press <kbd>G</kbd> <kbd>Z</kbd> <kbd>1</kbd> <kbd>Enter</kbd>.</p><p>Add a floor with ${P('Add', 'Mesh', 'Plane')} and set its size to 10 m in the small panel at the bottom left.</p>`),
      step('Make the floor solid', `<p>Select the plane. In the ${P('Object properties', 'MPEG-I SD')}, tick <b class="path">Collisions</b>. Things will now stop at it.</p>`),
      step('Let the cube fall', `<p>Select the cube and tick <b class="path">Collisions</b> and <b class="path">Movable</b>. More fields appear. Mass is in kilograms. Bounce goes from 0 to 1, and friction decides how far the cube slides.</p>`, ui('physics', 'The object properties with Collisions and Movable switched on, and fields for mass, bounce, friction and damping', 434, 600)),
      step('Let people drag it', `<p>Keep the cube selected. Press <kbd>N</kbd> in the 3D view and open the tab ${P('MPEG-I SD', 'Interactivity')}. Choose ${P('Quick interaction for the selection', 'Drag')}.</p><p>This creates a trigger, an action and a behavior that connects them. The <a href="../interaction/">next tutorial</a> looks inside.</p>`, ui('behaviors', 'The Interactivity panel with a behavior in the list', 340, 645)),
      step('Give it a name and save', `<p>Write a title and a description in the panel <b class="path">MPEG-I scene</b>. The viewer shows both.</p><p>Click <b class="path">Save as</b> and choose a format. <code>.mp4</code> puts everything into one file, <code>.glb</code> does so for scenes without media, and <code>.gltf</code> writes the parts side by side.</p>`, ui('scene', 'The panel MPEG-I scene with title, description, file name and the buttons Save, Save as, and Save and preview', 340, 400)),
      step('Look at it', '<p><a href="/viewer/">Open the viewer</a> and drop your file on the page.</p>'),
    )}
<h2 id="trouble">If something is odd</h2>
<ul>
<li><strong>The cube falls through the floor.</strong> The floor has no <b class="path">Collisions</b>, or both overlap at the start.</li>
<li><strong>The cube jumps at the start.</strong> It's a little too low. Raise it by a millimetre.</li>
<li><strong>Nothing can be dragged.</strong> Look into the Live tab of the viewer. The behavior should be listed there.</li>
</ul>`,
  },
  {
    slug: 'interaction', title: 'Click, collide, reset', lead: 'Three behaviors: a click plays a sound, a collision changes a colour, and a key puts everything back.', use: 'Triggers, regions, actions and behaviors', ext: ['interactivity', 'media'],
    body: r`
${result(2, 'A cube, a ball and a green mark on a floor', 'Click the ball. Then drag the cube onto the green mark, and press the space bar.')}
<p>Go on with the scene from <a href="../first-scene/">the first tutorial</a>. You also need a short sound, for example ${file('interaction/chime.wav')}.</p>
<h2 id="click">A click plays a sound</h2>
${steps(
      step('Add the sound', `<p>In ${P('MPEG-I SD', 'Media and sound')}, add the file with the folder button next to the list. Switch <b class="path">Autoplay</b> and <b class="path">Loop</b> off, so that it waits for the click and plays once.</p>`),
      step('Add a ball', `<p>${P('Add', 'Mesh', 'UV Sphere')} at X 2.5 m, Z 0.5 m, with a radius of 0.5 m.</p>`),
      step('Connect them', `<p>Select the ball and choose ${P('Quick interaction for the selection', 'Click to play a media item')}. A small window asks which one: “chime”.</p>`),
    )}
<h2 id="collide">A collision changes a colour</h2>
${steps(
      step('Mark a place', `<p>${P('Add', 'MPEG-I SD', 'Trigger region', 'Box')} at X −2.5 m, Z 0.5 m. A region is an empty: you see it in Blender, but not in the finished scene. Put a small green plane below it, so that people know where to go.</p>`),
      step('Describe the condition', `<p>In ${P('Interactivity', 'Triggers')}, add a trigger with the type <b class="path">Collision</b>. Call it “cube is on the mark”. Add the cube under <b class="path">Objects</b> and the empty under <b class="path">Regions</b>.</p>`, ui('triggers', 'The Triggers panel: type Collision, with the cube as object and an empty as region', 340, 898)),
      step('Describe the reaction', `<p>Create a green material. In <b class="path">Actions</b>, add one with the type <b class="path">Set material</b>, choose the material, and add the cube under Objects.</p>`),
      step('Tie them together', `<p>In <b class="path">Behaviors</b>, add “Paint the cube”. Under <b class="path">When</b> add the trigger, under <b class="path">Do</b> the action. Leave <b class="path">Run</b> at “Each time it becomes true”.</p>`),
    )}
<h2 id="reset">A key puts everything back</h2>
${steps(
      step('The trigger', `<p>Add a trigger with the type <b class="path">User input</b> and the input <b class="path">Space key</b>.</p>`),
      step('The action', `<p>Add an action with the type <b class="path">Place</b> and the cube as object. Leave <b class="path">To</b> empty. This means “back to where it is in Blender”.</p>`),
      step('The behavior', '<p>Add “Tidy up” with this trigger and this action, then save.</p>'),
    )}
<h2 id="next">Try more</h2>
<ul>
<li>The field <b class="path">Condition</b> of a behavior combines its triggers: <code>#0 &amp; ~#1</code> means “the first, but not the second”.</li>
<li>Add a second collision behavior that runs “Each time it becomes false”, and gives the cube its old colour when it leaves the mark.</li>
<li>In the Live tab of the viewer, each behavior shows its triggers. They light up while they are true, and the Run button starts the actions without them.</li>
</ul>`,
  },
  {
    slug: 'video-and-sound', title: 'A screen and spatial sound', lead: 'A film on a wall, a koto that stands in one place, and wind all around.', use: 'Media, video textures, sources and reverb', ext: ['media', 'video-textures', 'spatial-audio'],
    body: r`
${result(3, 'A dark stage with a large screen that shows blue waves, and a ball in front', 'Walk around with W A S D and listen: the koto stays at the ball.')}
<p>Media to try it with: ${file('cinema/waves.mp4')}, ${file('sound/koto.wav')} and ${file('sound/wind.wav')}.</p>
<h2 id="screen">The screen</h2>
${steps(
      step('Add the media', `<p>Add the three files in ${P('MPEG-I SD', 'Media and sound')}. Leave <b class="path">Autoplay</b> and <b class="path">Loop</b> on.</p>`, ui('media', 'The panel Media and sound with four files. The koto is selected, with Autoplay and Loop switched on', 340, 910)),
      step('Build the screen', '<p>Add a plane, scale it to 6.4 by 3.6 m and stand it up. Give it a new material with black base colour.</p>'),
      step('Put the film on it', `<p>In the ${P('Material properties', 'MPEG-I SD')}, choose “waves” as <b class="path">Video</b> and set <b class="path">Use as</b> to <b class="path">Emission</b>. The screen now shines by itself, as a real one does.</p><p><b class="path">Keep YCbCr</b> stores the picture as the decoder delivers it. It saves memory, and looks the same.</p>`, ui('video', 'The material properties with the video waves, used as emission', 434, 432)),
    )}
${note('Videos have to be MP4 files with H.264. Nearly every program can export them.')}
<h2 id="koto">The koto</h2>
${steps(
      step('Add a room', `<p>At the end of the panel <b class="path">Media and sound</b>, add a reverb called “hall”. <b class="path">Decay</b> has three values, for low, middle and high notes.</p>`),
      step('Give the sound a place', `<p>Select the ball. In the ${P('Object properties', 'MPEG-I SD')}, choose “koto” as <b class="path">Sound</b>. Set <b class="path">Full volume within</b> to 2 m, <b class="path">Maximum distance</b> to 30 m, and <b class="path">Reverb</b> to “hall”.</p><p>The sound comes from the <em>origin</em> of the object. If you hear it in the wrong place, look where the small orange dot is.</p>`, ui('sound', 'The object properties with the sound koto, its decay, distances and reverb', 434, 604)),
    )}
<h2 id="wind">The wind</h2>
<p>In <b class="path">Media and sound</b>, choose “wind” as <b class="path">Surround</b> and set the gain to −12 dB. This needs a recording in first-order ambisonics with four channels. It surrounds the listener wherever they go, and turns against the head like the real world.</p>
<h2 id="listen">Listen</h2>
<p>The sound starts with your first click in the viewer. Under ${P('View', 'Sound')}, tell the viewer whether you use headphones or loudspeakers. The Live tab shows the distance and the level of each source.</p>`,
  },
  {
    slug: 'time', title: 'Changes over time', lead: 'Four ways to make a scene change by itself: animations, lights, a camera flight, and new objects.', use: 'Animation timing, timed light, camera paths, scene updates', ext: ['animation-timing', 'lights', 'recommended-viewport', 'scene-updates'],
    body: r`
${result(4, 'A ring that turns above a floor, lit by a coloured lamp, with a cone beside it', 'After three seconds a cone appears. Choose View › Recommended: Flight for the camera path.')}
<h2 id="ring">A ring that turns on cue</h2>
${steps(
      step('Animate as usual', `<p>Add a torus called “Ring”, and set two rotation keys. Rename the action to “turn” in the Dope Sheet.</p>`),
      step('Say when it plays', `<p>In ${P('MPEG-I SD', 'Timed changes', 'Animation timing')}, add an entry: time 0 s, animation “turn”, state <b class="path">Loop</b>.</p>`, ui('timed', 'The panel Timed changes with an animation cue and a scene update', 340, 680)),
    )}
${note('As soon as there is one entry, only animations that are listed here or started by an action will play. An empty list means that all of them play from the start.')}
<h2 id="lamp">A lamp that changes its colour</h2>
${steps(
      step('Set colour keys', '<p>Add a point light. Point at its colour in the light properties and press <kbd>I</kbd> at the frames 1, 60 and 120, each time with another colour. Use the first colour again at the end, so that the loop closes.</p>'),
      step('Save it as a track', `<p>In the ${P('Object properties', 'MPEG-I SD')}, tick <b class="path">Timed light</b> and set <b class="path">End</b> to 120.</p>`, ui('light', 'The object properties of a lamp with Timed light switched on', 434, 318)),
    )}
<h2 id="flight">A camera flight</h2>
<p>Animate a camera with keys at the frames 1, 120 and 240. In its object properties, tick <b class="path">Recommended view</b> and set <b class="path">End</b> to 240. In the viewer, the flight appears in the list of views under the name of the camera. Any movement of the mouse ends it.</p>
<h2 id="surprise">Something new</h2>
${steps(
      step('Prepare the object', '<p>Add a cone called “Surprise”, and put it where it should appear.</p>'),
      step('Add it later', `<p>Under ${P('Timed changes', 'Scene updates')}, add an entry with the time 3 s, the change <b class="path">Add object</b>, and the cone. The add-on leaves it out of the scene at first and writes the update into a track.</p>`),
      step('Repeat', `<p>If you like, take it away again with a second entry, and set <b class="path">Repeat after</b>.</p>`),
    )}
<h2 id="mesh">Moving surfaces</h2>
<p>Cloth, water or a sculpted movement can't be stored as bones. For these, tick <b class="path">Timed mesh</b> in the object properties. The add-on then saves the vertices of each second frame as a track. Keep the mesh small: the positions of 2,000 vertices take about 1.4 MB for 60 frames.</p>`,
  },
  {
    slug: 'avatar', title: 'A walking avatar', lead: 'Turn any rigged figure into an avatar that walks to where you click.', use: 'Body parts, idle and walk', ext: ['avatar', 'interactivity'],
    body: r`
${result(5, 'A simple figure made of rounded shapes stands on a floor in the viewer', 'Click the ground, and the figure walks there. V switches between third and first person.')}
<h2 id="figure">The figure</h2>
<p>You need a mesh with an armature, and two actions:</p>
<ul>
<li><code>idle</code>: standing and breathing, as a loop.</li>
<li><code>walk</code>: one full step with the left and one with the right foot, on the spot, as a loop.</li>
</ul>
${steps(
      step('Check the scale and the direction', '<p>The figure should be as tall as a person, and face −Y in Blender, towards the front view. Apply the scale of the armature with <kbd>Ctrl</kbd> <kbd>A</kbd>.</p>'),
      step('Name the actions', '<p>Rename the two actions exactly to <code>idle</code> and <code>walk</code>. In the Action Editor, stash each one, so that both are kept with the figure.</p>'),
      step('Make it an avatar', `<p>Select the armature. In the ${P('Object properties', 'MPEG-I SD')}, tick <b class="path">Avatar</b> and click <b class="path">Map bones by name</b>. The add-on understands common names such as “upper_arm.L” or “LeftForeArm”.</p>`, ui('avatar', 'The object properties of an armature with Avatar switched on and the button Map bones by name', 434, 585)),
      step('Correct single bones', `<p>Select a bone and look at the ${P('Bone properties', 'MPEG-I SD')}. The field shows its part of the body. Clear it if the guess is wrong.</p>`, ui('bone', 'The bone properties with the body part left hand', 434, 178)),
      step('Give it ground', '<p>Tick <b class="path">Collisions</b> for the floor, for stairs and for walls. The avatar climbs steps up to 25 cm and walks around everything that is higher.</p>'),
    )}
<h2 id="gestures">A greeting</h2>
<p>Add a third action called <code>wave</code>. Then add a trigger with the input <b class="path">Select, right hand</b> for the figure, and an action with the type <b class="path">Avatar gesture</b> and the URN <code>urn:websd:avatar:wave</code>. Connect both with a behavior. A click on the figure now makes it wave.</p>
<h2 id="feet">If the feet slide</h2>
<p>The viewer measures the length of a step at the bones that are mapped to <code>foot_left</code> and <code>foot_right</code>. Sliding feet nearly always mean that these are missing, or that the walk moves forward by itself.</p>`,
  },
  {
    slug: 'ar-stereo-splats', title: 'AR, stereo and splats', lead: 'A tree of Gaussian splats on a real table, and a picture with depth on a real wall.', use: 'Anchors, stereo materials and splats', ext: ['anchors', 'stereo', 'gaussian-splats'],
    body: r`
${result(6, 'A small tree made of soft splats stands on a table, and a picture hangs on the wall behind it', 'The grey table and wall stand for a real room. Move them, or lose them, in the Live tab.')}
<h2 id="tree">A tree of splats</h2>
${steps(
      step('Import the file', `<p>Choose ${P('Add', 'MPEG-I SD', 'Gaussian splats (.ply)')}. The add-on reads the binary <code>.ply</code> files that most training programs write. You can use <a href="/tutorials/files/tree.ply" download>tree.ply</a> with 6,700 splats.</p>`, ui('splats', 'The object properties of an imported splat object', 434, 400)),
      step('Set it upright', '<p>Many files have another direction as up. Rotate the object until it stands, and move its origin to its foot. Blender shows the splats as points. The viewer draws them properly.</p>'),
    )}
<h2 id="table">On a table</h2>
${steps(
      step('Describe what to look for', `<p>In ${P('MPEG-I SD', 'AR anchors')}, add a trackable called “table” with the type <b class="path">Plane</b> and the direction <b class="path">Horizontal</b>.</p>`, ui('anchors', 'The panel AR anchors with a trackable for a table and an anchor', 340, 628)),
      step('Describe how to attach to it', `<p>Add an anchor “on the table”, attached to “table”. Under <b class="path">Space needed</b>, enter 0.4, 0.4 and 0.6 m. With <b class="path">Hide until found</b>, the tree waits until the device knows the table.</p>`),
      step('Attach the tree', `<p>Select the tree. In its object properties, choose “on the table” as <b class="path">Anchor</b>. Its origin will lie on the table top.</p>`),
    )}
<h2 id="picture">A picture with depth</h2>
${steps(
      step('Hang it up', '<p>Add a plane, lying flat, in the proportions of the picture. Add a trackable “wall” with the direction <b class="path">Vertical</b> and an anchor for it, and choose that anchor for the plane. On walls, the upper side of an object faces into the room.</p>'),
      step('Give each eye its picture', `<p>In the ${P('Material properties', 'MPEG-I SD')}, open one picture for the left eye and one for the right. Try ${file('cinema/left.png')} and ${file('cinema/right.png')}.</p>`, ui('stereo', 'The material properties with one picture for the left and one for the right eye', 434, 380)),
      step('Look at it', `<p>In the viewer, choose ${P('View', 'Stereo')}. <b class="path">Side by side</b> works with a simple cardboard viewer, <b class="path">Red and cyan glasses</b> with paper glasses.</p>`),
    )}`,
  },
  {
    slug: 'python', title: 'Python and publishing', lead: 'Build scenes from a script, and put them on your own website.', use: 'Scripts, embedding, your own server',
    body: r`
<h2 id="script">Set everything from Python</h2>
<p>All settings of the add-on are ordinary properties called <code>mpeg_sd</code> on scenes, objects, bones, materials and worlds. Point at a field in Blender to see its name.</p>
${code(`import bpy

scene = bpy.context.scene.mpeg_sd
cube = bpy.data.objects['Cube']

# The cube falls and can be pushed.
cube.mpeg_sd.collider = True
cube.mpeg_sd.dynamic = True
cube.mpeg_sd.mass = 2

# A sound that plays from the cube.
chime = scene.media.add()
chime.name, chime.filepath, chime.autoplay = 'chime', '//chime.wav', False
cube.mpeg_sd.sound = 'chime'

# A click on the cube plays it.
trigger = scene.triggers.add()
trigger.name, trigger.type = 'cube is clicked', 'USER_INPUT'
trigger.targets.add().object = cube

action = scene.actions.add()
action.name, action.type, action.media = 'play chime', 'MEDIA', 'chime'

behavior = scene.behaviors.add()
behavior.name = 'Ring'
behavior.triggers.add().name = 'cube is clicked'
behavior.actions.add().name = 'play chime'

bpy.ops.export_scene.mpeg_sd(filepath='C:/scenes/ring.mp4', container='ISOBMFF')`, 'The containers are GLTF, GLB and ISOBMFF.', 'py')}
<p>Run a script without opening the window:</p>
${code('blender -b scene.blend --python ring.py', '', 'sh')}
<p>Two longer examples are in the source code: <a href="${REPO}/blob/main/blender/test/every_extension.py">a small scene with every extension</a>, and <a href="${REPO}/tree/main/scenes/japanese_garden/build">the scripts that build the whole garden</a>.</p>
<h2 id="publish">Publish a scene</h2>
${steps(
      step('Make it small', `<p>Tick <b class="path">Compact</b> in the panel <b class="path">MPEG-I scene</b> before you save. Then look at your textures. They are usually the largest part.</p>`),
      step('Upload it', '<p>Put the file on your web server. If the viewer is on another address, your server has to allow it with the header <code>Access-Control-Allow-Origin</code>.</p>'),
      step('Link to it', `<p>Add the address of the scene to the address of the viewer:</p>${code('https://mpeg-sd.org/viewer/?url=https://example.com/ring.mp4', '', 'sh')}`),
      step('Or put it into your page', `${code('<iframe src="https://mpeg-sd.org/viewer/?url=https://example.com/ring.mp4"\n        style="width: 100%; aspect-ratio: 16 / 9; border: 0"\n        allow="autoplay; fullscreen" title="A cube that rings"></iframe>', '', 'html')}`),
    )}
<h2 id="own">Host the viewer yourself</h2>
<p>The viewer is a set of static files. <a href="${REPO}">Get the source</a>, run <code>npm install</code> and <code>npm run build</code> in the folder <code>websd</code>, and copy <code>dist</code> to any folder of your server. Use HTTPS: browsers only decode video for the viewer on secure pages.</p>`,
  },
];

const related = (t, i) => `<nav class="turn" aria-label="Other tutorials">${i ? `<a class="prev" href="/tutorials/${LIST[i - 1].slug}/"><span>Before</span>${LIST[i - 1].title}</a>` : '<span></span>'}${LIST[i + 1] ? `<a class="next" href="/tutorials/${LIST[i + 1].slug}/"><span>Next</span>${LIST[i + 1].title}</a>` : ''}</nav>`;

export default (bySlug) => [
  {
    path: '/tutorials/', title: 'Tutorials', description: 'Build MPEG-I scenes in Blender step by step: dragging, triggers, video, spatial sound, avatars, AR anchors and Gaussian splats.',
    body: article({
      title: 'Tutorials', lead: 'Build scenes in Blender with our free add-on. Each tutorial ends with a scene that you can open in the browser and download.', side: '<div class="side"></div>',
      body: `<ol class="tut-list">${LIST.map((t, i) => `<li><a href="/tutorials/${t.slug}/">${/^(install|python)$/.test(t.slug) ? `<img src="/img/${t.slug === 'install' ? 'ui-window' : 'garden-east'}.webp" alt="" width="1600" height="951" loading="lazy">` : `<img src="/img/tut${i}.webp" alt="" width="1600" height="951" loading="lazy">`}<span><strong>${t.title}</strong><span>${t.lead}</span><em>${t.use}</em></span></a></li>`).join('')}</ol>`,
    }),
  },
  ...LIST.map((t, i) => ({
    path: `/tutorials/${t.slug}/`, title: t.title, description: `${t.lead} A tutorial for the MPEG-I add-on for Blender.`,
    body: article({ title: t.title, lead: t.lead, crumbs: `<p class="crumbs"><a href="/tutorials/">Tutorials</a> · ${i + 1} of ${LIST.length}</p>`, body: t.body + (t.ext ? `<h2 id="background">Background</h2><p>What this tutorial uses: ${t.ext.map((s) => `<a href="/extensions/${s}/">${bySlug[s].title}</a>`).join(', ')}.</p>` : '') + related(t, i) }),
  })),
];
