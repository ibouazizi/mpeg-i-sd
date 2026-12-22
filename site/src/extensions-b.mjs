// Content of the extension pages: sound, touch, interaction, people and connections.
const r = String.raw;

export default [
  {
    slug: 'spatial-audio', title: 'Spatial audio', names: ['MPEG_audio_spatial'], group: 'sound',
    lead: 'Sound with a place. Sources sit on nodes, get quieter with distance, surround the listener or echo in a room.',
    chain: ['document*', 'scene', 'node*'], clause: '5.4.1 and Annex D', since: 'First edition, 2023', needs: ['media', 'timed-buffers'],
    viewer: ['partial', 'Objects, first-order ambisonics and reverb, played with Web Audio. No custom distance functions, no MPEG-H or MPEG-I streams.'],
    blender: 'Object properties › MPEG-I SD › Sound, and Sidebar › Media and sound for surround and reverbs', tutorial: 'video-and-sound', sample: ['sound', 'Koto, bell and water each fade with their own distance function.'],
    body: ({ code, table, note }) => r`
<h2 id="idea">What it is for</h2>
<p>A video texture shows a singer on a stage. Without this extension, the voice would come from everywhere. <code>MPEG_audio_spatial</code> ties sound to nodes, so that it comes from where the thing is, and moves when the thing moves.</p>
<p>It has three parts:</p>
<ul>
<li><strong>Sources</strong> bring sound in. A source of the type <code>Object</code> is one mono signal at a node. A source of the type <code>HOA</code> is a recorded sound field that surrounds the listener. It ignores the position of its node and only turns with the head.</li>
<li><strong>The listener</strong> is the pair of ears, usually below the camera.</li>
<li><strong>Reverbs</strong> describe rooms. A source can send part of its sound into one or more of them.</li>
</ul>
<h2 id="example">Example</h2>
${code(`{
  "name": "bell",
  "extensions": {
    "MPEG_audio_spatial": {
      "sources": [
        {
          "id": 2, "type": "Object", "targetSampleRate": 24000, "accessors": [9],
          "pregain": -3,
          "attenuation": "exponentialDistance",
          "referenceDistance": 1.5,
          "attenuationParameters": [60, 1],
          "reverbFeed": [0], "reverbFeedGain": [-3]
        }
      ]
    }
  }
}`, 'A bell on a node. Part of its sound goes to reverb 0.')}
<h2 id="source">Properties of a source</h2>
${table([
  ['id', 'integer', null, 'A number that is unique among the sources.'],
  ['type', 'string', null, '<code>Object</code> or <code>HOA</code>.'],
  ['accessors', 'array', null, 'Timed accessors with the decoded samples, one per channel.'],
  ['targetSampleRate', 'number', null, 'Samples per second in the buffer. The media access function resamples if needed.'],
  ['pregain', 'number', '0', 'Level in dB.'],
  ['playbackSpeed', 'number', '1', 'Between 0.5 and 2.'],
  ['attenuation', 'string', 'linearDistance', '<code>noAttenuation</code>, <code>inverseDistance</code>, <code>linearDistance</code>, <code>exponentialDistance</code> or <code>custom</code>.'],
  ['referenceDistance', 'number', '1', 'Up to this distance in metres, the sound has its full level. Not for HOA.'],
  ['attenuationParameters', 'array', '', 'Input for the distance function: the largest distance and the rolloff factor.'],
  ['reverbFeed, reverbFeedGain', 'array', '', 'Ids of reverbs, and the level in dB for each.'],
  ['isCluster, clusterProperties', 'boolean, object', 'false', 'Marks a ready mix of several sources, to use instead of them from far away.'],
])}
<h2 id="reverb">Properties of a reverb</h2>
${table([
  ['id', 'integer', null, 'What <code>reverbFeed</code> refers to.'],
  ['properties', 'array', null, 'Points on a curve: <code>frequency</code> in Hz, <code>RT60</code> in seconds (how long the echo takes to fade by 60 dB) and <code>DSR</code> in dB (how loud it is compared with the source).'],
  ['predelay', 'number', '0', 'Seconds before the echo starts.'],
  ['bypass', 'boolean', 'true', 'A player without reverb may simply leave it out.'],
])}
<h2 id="advice">Advice</h2>
<ul>
<li><code>inverseDistance</code> is how sound behaves outdoors, but it never becomes silent. <code>linearDistance</code> does, at the largest distance. That's useful to keep corners of a scene apart.</li>
<li>Record sources dry and let the reverb add the room. An echo in the recording stays, even if the source moves outside.</li>
<li>One quiet ambisonic bed plus three to six local sources sounds richer than many sources at the same level.</li>
<li>Keep loops of different length, so the pattern doesn't repeat.</li>
</ul>
${note('The overview of the standard puts the reverbs at the top of the document and the sources on nodes, while one sentence speaks of cameras and scenes. The viewer reads all of these places.')}`,
  },
  {
    slug: 'interactivity', title: 'Interactivity and physics', names: ['MPEG_scene_interactivity', 'MPEG_node_interactivity'], group: 'interaction',
    lead: 'Behaviors written as data: when this happens, do that. With gravity, collisions and friction where you want them.',
    chain: ['document', 'scene*', 'node*'], clause: '8.2 and Annex I', since: 'Second edition, 2025. More physics with Amendment 1', needs: ['media'],
    viewer: ['full', 'All triggers and actions apart from haptics, and rigid-body physics.'],
    blender: 'Sidebar › MPEG-I SD › Interactivity, and Object properties › Collisions', tutorial: 'interaction', sample: ['interaction', 'Drag the ball, walk to the gate, click the lamp and the red button.'],
    body: ({ code, table, note, flow }) => r`
<h2 id="idea">What it is for</h2>
<p>Interactive scenes normally need a program, and a program only runs in the engine it was written for. Here the reactions are part of the scene. Three lists sit on the scene:</p>
<ul>
<li><strong>Triggers</strong> are conditions that are true or false, such as “the ball touches the pad”.</li>
<li><strong>Actions</strong> are things to do, such as “play the chime”.</li>
<li><strong>Behaviors</strong> connect them: which triggers, how they combine, when it counts, and which actions follow.</li>
</ul>
${flow()}
<h2 id="example">Example</h2>
${code(`{
  "scenes": [
    {
      "extensions": {
        "MPEG_scene_interactivity": {
          "physics": { "gravity": -9.81 },
          "triggers": [
            {
              "type": 1, "nodes": [29, 31],
              "distanceLowerLimit": 0, "distanceUpperLimit": 5
            }
          ],
          "actions": [
            { "type": 3, "animation": 0, "animationControl": 0 }
          ],
          "behaviors": [
            {
              "name": "open the gate",
              "triggers": [0],
              "actions": [0],
              "triggersCombinationControl": "#0",
              "triggersActivationControl": 1,
              "actionsControl": 1
            }
          ]
        }
      }
    }
  ]
}`, 'The gate opens each time the viewer comes within 5 metres.')}
<h2 id="triggers">Triggers</h2>
${table([
  ['0 collision', 'nodes, primitives', '', 'One of the nodes touches something, or enters one of the regions in <code>primitives</code>: box, plane, cylinder, capsule or sphere.'],
  ['1 proximity', 'nodes, limits', '', 'All nodes are between <code>distanceLowerLimit</code> and <code>distanceUpperLimit</code> from <code>referenceNode</code>, or from the viewer if there is none.'],
  ['2 user input', 'userInputDescription, nodes', '', 'A button, key or pose, written as an OpenXR path such as <code>/user/hand/right/input/select/click</code>. With <code>nodes</code>, it only counts while pointing at them.'],
  ['3 visibility', 'cameraNode, nodes', '', 'All nodes can be seen by the camera.'],
], ['Type', 'Properties', '', 'True while'])}
<h2 id="actions">Actions</h2>
${table([
  ['0 activate', 'nodes, activationStatus', '', 'Show (0) or hide (1) nodes.'],
  ['1 transform', 'nodes, transform', '', 'Give nodes a new matrix.'],
  ['2 block', 'nodes', '', 'Fix nodes in their place.'],
  ['3 animation', 'animation, animationControl', '', '0 play, 1 pause, 2 resume, 3 stop.'],
  ['4 media', 'media, mediaControl', '', 'The same for an entry of <code>MPEG_media</code>.'],
  ['5 manipulate', 'nodes, manipulateActionType, userInputDescription, axis', '', 'Let the user move nodes: 0 free, 1 slide, 2 translate, 3 rotate, 4 scale.'],
  ['6 set material', 'nodes, material', '', 'Give nodes another material.'],
  ['7 haptic', 'hapticActionNodes', '', '<a href="../haptics/">Play something you can feel</a>.'],
  ['8 set avatar', 'nodes, avatarAction', '', 'Ask an <a href="../avatar/">avatar</a> to do something, by URN.'],
], ['Type', 'Properties', '', 'What it does'])}
<p>Every action can have a <code>delay</code> in seconds.</p>
<h2 id="behaviors">Behaviors</h2>
${table([
  ['triggers, actions', 'array', null, 'Indices into the two other lists.'],
  ['triggersCombinationControl', 'string', null, 'A formula such as <code>#0 &amp; ~#1 | (#2 &amp; #3)</code>. The numbers are indices in the list of all triggers. Empty means “any of them”, but <a href="../../standard/status/#traps">validators don’t accept that</a>.'],
  ['triggersActivationControl', 'enumeration', null, '0 the first time it becomes true, 1 each time it becomes true, 2 while it is true, 3 the first time it becomes false, 4 each time it becomes false, 5 while it is false.'],
  ['actionsControl', 'enumeration', null, '0 one after the other, 1 all at once.'],
  ['priority', 'integer', '0', 'If two behaviors want the same node, the higher number wins.'],
  ['interruptAction', 'integer', '', 'An action to carry out if a <a href="../scene-updates/">scene update</a> removes the behavior while it runs.'],
])}
<h2 id="node">MPEG_node_interactivity: details for one node</h2>
<p>The extension on a node refines the triggers for it. For physics, it is the important one: it says which mesh is used for collisions and how the thing behaves.</p>
${code(`{
  "name": "ball",
  "mesh": 5,
  "extensions": {
    "MPEG_node_interactivity": {
      "triggers": [
        {
          "type": 0,
          "collider": 5,
          "isStatic": false,
          "physics": {
            "useGravity": true, "mass": 2, "restitution": 0.5,
            "staticFriction": 0.6, "dynamicFriction": 0.4, "angularDamping": 0.15
          }
        }
      ]
    }
  }
}`, 'A ball of two kilograms.')}
${table([
  ['collider', 'integer', null, 'Mesh for the collisions. It can be simpler than the visible one.'],
  ['isStatic', 'boolean', null, 'True for ground and walls: other things stop at it, but it never moves.'],
  ['mass, useGravity', 'number, boolean', null, 'Kilograms, and whether it falls.'],
  ['restitution', 'number', null, '0 stops dead, 1 bounces back with the same speed.'],
  ['staticFriction, dynamicFriction', 'number', null, 'Grip at rest and while sliding.'],
  ['linearDamping, angularDamping', 'number', '0', 'How quickly movement and spinning die away, per second.'],
  ['needPreciseCollisionDetection', 'boolean', 'false', 'For small, fast things that might pass through a wall.'],
])}
<p>For the other triggers, a node can say whether walls hide it from a proximity trigger, how to weight the distance limits, and whether a partly hidden object counts as visible.</p>
<h2 id="advice">Advice</h2>
<ul>
<li>Pair the behaviors. If something opens on “becomes true”, close it on “becomes false” (4) with the same trigger.</li>
<li>“While it is true” starts its actions again and again. For an animation or a sound, you nearly always want “each time”.</li>
<li>Give movable things simple colliders: a box or a rounded shape with a few dozen corners. Leave a millimetre between things that stand on each other.</li>
<li>Always include one way back. A click or a key that puts everything in place saves many a demo.</li>
</ul>
${note('Annex I adds triggers that need several people, for example “two users press together within three seconds”. The viewer here has one user.')}`,
  },
  {
    slug: 'avatar', title: 'Avatars', names: ['MPEG_node_avatar'], group: 'interaction',
    lead: 'Tells the engine that a node is a person, and which of its parts are the head, the hands and the feet.',
    chain: ['document', 'scene', 'node*'], clause: '8.3 and Annex H', since: 'Second edition, 2025', needs: [],
    viewer: ['partial', 'Body parts, tracked poses, walking and gestures. No source for facial expressions.'],
    blender: 'Object properties › MPEG-I SD › Avatar', tutorial: 'avatar', sample: ['avatar', 'The figure turns its head to you, waves and bows.'],
    body: ({ code, table, note, body }) => r`
<h2 id="idea">What it is for</h2>
<p>To an engine, a character is a mesh with a skeleton. It can't know which of the forty joints is the left hand, because every tool names them differently. <code>MPEG_node_avatar</code> solves this with a map: each path, such as <code>/full_body/upper_body/head</code>, belongs to one node.</p>
<p>With the map, the same scene works with any figure. Tracking data can move the right arm, a trigger can ask whether the right hand touches a button, and the head can turn to whoever is speaking.</p>
<h2 id="example">Example</h2>
${code(`{
  "name": "avatar",
  "children": [1],
  "extensions": {
    "MPEG_node_avatar": {
      "type": "urn:mpeg:sd:2023:avatar",
      "mappings": [
        { "path": "/full_body", "node": 1 },
        { "path": "/full_body/upper_body", "node": 2 },
        { "path": "/full_body/upper_body/head", "node": 7 },
        { "path": "/full_body/upper_body/arm_left", "node": 13 },
        { "path": "/full_body/upper_body/arm_left/lower_arm_left", "node": 16 },
        { "path": "/full_body/upper_body/arm_left/lower_arm_left/hand_left", "node": 18 }
      ]
    }
  }
}`, 'Six parts of a figure. The nodes are joints of its skeleton.')}
<h2 id="properties">Properties</h2>
${table([
  ['type', 'string', null, 'How the figure is described. <code>urn:mpeg:sd:2023:avatar</code> is the reference avatar of the standard.'],
  ['mappings', 'array', null, 'Pairs of <code>path</code> and <code>node</code>. The path of a child starts with the path of its parent.'],
])}
<h2 id="paths">Paths</h2>
<p>The names nest like the body does. These are the ones that a walking, waving figure needs:</p>
${body()}
<p>The full list also has the face, ears, neck, chest, pelvis, toes and every finger joint.</p>
<h2 id="gestures">Gestures</h2>
<p>The action “set avatar” of the <a href="../interactivity/#actions">interactivity extension</a> names a gesture or setting by URN. The standard lists a few for the reference avatar, and applications can add their own. The viewer plays the animation whose name is the last word: <code>urn:websd:avatar:wave</code> plays <code>wave</code>.</p>
<h2 id="advice">Advice</h2>
<ul>
<li>Map only what the skeleton really has. A missing toe is no problem, but a wrong parent is.</li>
<li>Give the figure two animations called <code>idle</code> and <code>walk</code>, both on the spot. The viewer then walks it wherever people click, up steps and around obstacles.</li>
<li>Map the legs down to <code>foot_left</code> and <code>foot_right</code>. The viewer measures the stride there and keeps the soles on the ground.</li>
</ul>
${note('A lifelike avatar of a real person is personal data. Anyone who can open the scene can also save the model and its textures, so publish such a scene only if that person agrees.')}`,
  },
  {
    slug: 'anchors', title: 'AR anchors', names: ['MPEG_anchor'], group: 'interaction',
    lead: 'Attaches parts of a scene to the real world: the floor, a table, a wall, a printed picture, a hand or a place on earth.',
    chain: ['document*', 'scene*', 'node*'], clause: '8.1', since: 'Second edition, 2025. Scene understanding with Amendment 1', needs: [],
    viewer: ['partial', 'All types, in a simulated room. The Live tab moves the trackables or loses them.'],
    blender: 'Sidebar › MPEG-I SD › AR anchors', tutorial: 'ar-stereo-splats', sample: ['anchors', 'A small garden on a table, a scroll on a wall, a cup on a marker and a lantern in the hand.'],
    body: ({ code, table, note }) => r`
<h2 id="idea">What it is for</h2>
<p>The author of an AR scene doesn't know the room it will be seen in. What they can say is: “this belongs on a table, and it needs 40 by 30 centimetres”. The device finds the table.</p>
<p>The extension has two lists at the top of the document. <strong>Trackables</strong> are the things to look for. <strong>Anchors</strong> say how to attach something to one of them. A node, or the whole scene, then refers to an anchor.</p>
<h2 id="example">Example</h2>
${code(`{
  "extensions": {
    "MPEG_anchor": {
      "trackables": [
        { "type": 3, "geometricConstraint": 0 },
        { "type": 3, "geometricConstraint": 1 }
      ],
      "anchors": [
        { "trackable": 0, "requiresAnchoring": true, "minimumRequiredSpace": [0.4, 0.2, 0.3], "aligned": 2 },
        { "trackable": 1, "requiresAnchoring": true }
      ]
    }
  },
  "nodes": [
    { "name": "garden", "extensions": { "MPEG_anchor": { "anchor": 0 } } },
    { "name": "scroll", "extensions": { "MPEG_anchor": { "anchor": 1 } } }
  ]
}`, 'A garden for a table and a scroll for a wall.')}
<h2 id="trackables">Trackables</h2>
${table([
  ['0 floor', '', '', 'The middle of the free floor. Y points up.'],
  ['1 viewer', '', '', 'The head of the user. Things stay in view.'],
  ['2 controller', 'path', '', 'A hand or controller, as an OpenXR path such as <code>/user/hand/right/aim/pose</code>.'],
  ['3 plane', 'geometricConstraint', '', 'A flat surface: 0 horizontal, 1 vertical.'],
  ['4 marker 2D', 'markerNode', '', 'A printed picture. The node shows what it looks like.'],
  ['5 marker 3D', 'markerNode', '', 'A real object.'],
  ['6 geographic', 'coordinates', '', 'Longitude, latitude and height above the ellipsoid. <a href="../../standard/status/#traps">The schema spells it differently</a>.'],
  ['7 application', 'trackableId', '', 'Something only the application knows.'],
], ['Type', 'Properties', '', 'What it is'])}
<h2 id="anchor">Properties of an anchor</h2>
${table([
  ['trackable', 'integer', null, 'Index of the trackable.'],
  ['requiresAnchoring', 'boolean', null, 'True hides the nodes until the trackable is found.'],
  ['minimumRequiredSpace', 'array', '[0, 0, 0]', 'Width, height and depth in metres that have to be free.'],
  ['aligned', 'enumeration', '0', '0 ignore the free space, 1 align with it, 2 align and scale to fill it.'],
  ['actions', 'array', '', 'Actions of the <a href="../interactivity/#actions">interactivity extension</a> to run once the place is known.'],
  ['light', 'integer', '', 'An <a href="../lights/">environment light</a> that stands for the light in the room.'],
  ['recommendedSpatialComputingConfig', 'object', '', 'What the device should find out about the room: planes, meshes or colliders, how fine, how often, where, and what kind of light there is.'],
])}
<h2 id="advice">Advice</h2>
<ul>
<li>Build anchored objects around their own origin, standing on it, at true size. The origin lands on the trackable.</li>
<li>For planes and 2D markers, Y points away from the surface. On a wall, that is into the room, so model a picture lying flat, face up.</li>
<li>Set <code>requiresAnchoring</code> to false for things that also make sense without AR. People on a laptop then still see them.</li>
<li>Mind the order of geographic coordinates: longitude first.</li>
</ul>`,
  },
  {
    slug: 'node-mapping', title: 'Node mapping', names: ['MPEG_node_mapping'], group: 'connect',
    lead: 'Keeps an external renderer in step with the scene, for example an MPEG-I immersive audio renderer that has its own scene graph.',
    chain: ['document', 'scene', 'node*'], clause: 'G.4', since: 'Second edition, Amendment 1', needs: ['media'],
    viewer: ['full', 'With a sample renderer that draws labels. Programs can register their own.'],
    blender: 'Object properties › MPEG-I SD › Label', tutorial: null, sample: ['splats', 'The labels on tree and pond are drawn by an external renderer that follows two mapped nodes.'],
    body: ({ code, table, note }) => r`
<h2 id="idea">What it is for</h2>
<p>Some media come with a complete world of their own. An MPEG-I immersive audio stream, for example, knows about rooms, walls and sources, and its renderer computes the sound. But it doesn't know that the user has just moved the radio.</p>
<p><code>MPEG_node_mapping</code> says: this node is element 12 over there. While the scene runs, the presentation engine passes on the position of the node through a small interface, the <em>Generic Render Control API</em>.</p>
<h2 id="example">Example</h2>
${code(`{
  "name": "radio",
  "extensions": {
    "MPEG_node_mapping": {
      "mappings": [
        {
          "component": "urn:mpeg:sd:component:audio-renderer",
          "source": 1,
          "referenceId": 12,
          "updateRecommendation": { "synchronizationOccurrences": [2], "frameNumber": 2 }
        }
      ]
    }
  }
}`, 'The radio is element 12 of media 1. Its place is sent every second frame.')}
<h2 id="properties">Properties of a mapping</h2>
${table([
  ['source', 'integer', null, 'Index of the entry in <code>MPEG_media</code> that contains the element.'],
  ['referenceId', 'integer', null, 'Number of the element in that media.'],
  ['component', 'string', 'urn:mpeg:sd:component:default', 'Which renderer is meant.'],
  ['transform', 'array', 'identity', 'Matrix from the coordinates of the node to those of the renderer.'],
  ['updateRecommendation', 'object', '', '<code>synchronizationOccurrences</code>: 0 once, 1 when one of the triggers in <code>events</code> becomes active, 2 every <code>frameNumber</code> frames.'],
  ['supportsInteractivity', 'boolean', 'false', 'Actions on the node are passed on as well.'],
])}
<h2 id="api">The interface</h2>
<p>A renderer offers nine methods: <code>init</code>, <code>configure</code>, <code>start</code>, <code>pause</code>, <code>resume</code>, <code>stop</code>, <code>update</code> for positions, <code>updateGraph</code> to add or remove elements, and <code>registerCallback</code>, with which the renderer can ask for the state of the engine.</p>
${code(`import { Engine } from './engine/engine.ts';

const engine = new Engine(canvas, {
  mapping: (system) => system.register('urn:example:lamps', () => new LampRenderer()),
});`, 'In the viewer, a program registers its renderer for a component.', 'ts')}
<h2 id="advice">Advice</h2>
<ul>
<li>Map the camera or the listener too. A renderer for sound can't work without knowing where the ears are.</li>
<li>For things that rarely move, synchronise on an event. It saves work on both sides.</li>
<li>Name your own components with a URN of your own, and leave the ones of MPEG alone.</li>
</ul>`,
  },
  {
    slug: 'haptics', title: 'Haptics', names: ['MPEG_haptic', 'MPEG_haptic_material'], group: 'sound',
    lead: 'Things you can feel: vibration, force, temperature and texture, linked to objects and events.',
    chain: ['document*', 'mesh*'], clause: 'G.3', since: 'Second edition, 2025', needs: ['media', 'timed-buffers', 'interactivity'],
    viewer: ['none', 'Left out on purpose. Haptic actions are skipped, the rest of the scene works.'],
    blender: null, tutorial: null, sample: null,
    body: ({ code, table, note }) => r`
<h2 id="idea">What it is for</h2>
<p>The haptics standard ISO/IEC 23090-31 codes signals for devices that press, shake, warm or resist. Two extensions bring these signals into a scene:</p>
<ul>
<li><code>MPEG_haptic</code> lists haptic objects at the top of the document. Each refers to timed accessors with the coded signal, as a video texture refers to its pixels.</li>
<li><code>MPEG_haptic_material</code> gives a surface a feel. Its textures hold stiffness, friction, fine structure, temperature or vibration where a colour texture holds red, green and blue. A mesh refers to one of these materials.</li>
</ul>
<h2 id="play">How a signal starts</h2>
<p>The haptic action of the <a href="../interactivity/">interactivity extension</a> connects both with events. It names the nodes, the haptic media, and the parts of the body that should feel it.</p>
${table([
  ['node', 'integer', null, 'Node that the feeling belongs to.'],
  ['hapticObject', 'integer', '', 'Index in <code>MPEG_haptic</code>.'],
  ['actionLocation', 'integer', 'whole body', 'Bit mask of body parts. There are 23, from the face to the right foot.'],
  ['useCollider', 'boolean', 'false', 'Take the place on the body from the collision that caused the action.'],
  ['washout', 'boolean', 'false', 'Let the device return to its resting position.'],
  ['materialHapticModality', 'array', '', 'Which properties of the haptic material to play.'],
  ['hapticActionMedias', 'array', null, 'Media, the perceptions in them, play, pause, resume or stop, and whether to loop.'],
])}
<h2 id="textures">Haptic textures</h2>
<p>A texture can hold values directly, with 8 or 16 bits, or it can be a map in which each pixel names a signal to play. Low-resolution friction runs from −5 to 5, stiffness from 0 to 10,000, and temperature from −50 to 75 °C.</p>
<h2 id="advice">Advice</h2>
<ul>
<li>Use a haptic signal together with something to see or hear at the same moment. Alone, most people read it as a fault.</li>
<li>Don't make a scene depend on it. List the extensions in <code>extensionsUsed</code> only.</li>
</ul>
${note('The tools on this site don’t support haptics. Scenes that use them still open.')}`,
  },
];
