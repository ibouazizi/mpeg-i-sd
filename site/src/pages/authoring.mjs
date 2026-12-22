import { code, grid, note } from '../kit.mjs';
import { article } from '../layout.mjs';
const r = String.raw;
const CHECK = [
  ['Opens', ['The scene opens in a plain glTF viewer and shows something sensible.', '<code>extensionsRequired</code> lists only what the scene makes no sense without.', 'No file name contains a folder of your own computer.']],
  ['Looks', ['One unit is one metre. A door is about two units high.', 'It looks right from the height of a standing person, 1.6 m.', 'Lights and glowing things don’t wash out at an exposure of 1.']],
  ['Sounds', ['With eyes closed, you can tell where each source is.', 'Nothing important is told by sound alone.', 'Loops have no audible seam.']],
  ['Reacts', ['Everything that looks clickable is.', 'Every “on” has an “off”, and there is one way to reset the scene.', 'Nothing falls over by itself in the first ten seconds.']],
  ['Runs', ['It starts within a few seconds on the network your audience has.', 'It runs smoothly on the weakest device you want to support.', 'After ten minutes it still runs as at the start.']],
  ['Is fair', ['People who appear in the scene have agreed to it.', 'You have the rights to all music, pictures and models.', 'Nothing flashes more than three times per second.']],
];

export default [{
  path: '/authoring/', title: 'Authoring guidelines', description: 'How to build MPEG-I scenes that load fast, fall back well, sound right and react the way people expect. With a checklist.',
  body: article({
    title: 'Authoring guidelines', lead: 'What we learned while building the scenes on this site. The rules of the standard are in the extension pages. This is about the choices it leaves to you.',
    body: r`
<h2 id="start">Start with the static scene</h2>
<p>Make the scene work as a plain glTF file first. Check scale, light and materials. Then add one timed or interactive thing at a time, and open the result after each. When something breaks, you know what did it.</p>
<p>Decide early what the scene is about. A garden that also is a cinema and a bowling alley needs three times the care, and people remember one thing of it.</p>
<h2 id="fallback">Plan for players that know less</h2>
<p>Hardly any player supports everything. glTF has two lists for this. <code>extensionsUsed</code> names all extensions in the file. <code>extensionsRequired</code> names those without which the file shouldn't be opened at all. Keep the second list as short as you can.</p>
${grid(['If a player doesn’t know …', 'it shows …', 'so give it …'], [
      ['<a href="/extensions/video-textures/">Video textures</a>', 'the <code>source</code> of the texture', 'a poster picture'],
      ['<a href="/extensions/stereo/">Stereo materials</a>', 'the ordinary base colour', 'the picture for the left eye'],
      ['<a href="/extensions/gaussian-splats/">Gaussian splats</a>', 'points', '<code>COLOR_0</code> with useful colours'],
      ['<a href="/extensions/lights/">Timed light</a>', 'the fixed lamps', 'values from the middle of the track'],
      ['<a href="/extensions/interactivity/">Interactivity</a>', 'things at rest', 'a first state that looks complete'],
      ['<a href="/extensions/anchors/">Anchors</a>', 'the node where it is in the scene', 'a place that makes sense without AR'],
    ])}
<h2 id="structure">Keep the structure readable</h2>
<ul>
<li><strong>Name everything.</strong> Triggers, actions, behaviors and media have a <code>name</code>. “Gate opens” helps you, and everybody who opens the file after you.</li>
<li><strong>Use metres, kilograms and seconds.</strong> Physics, sound distances and AR only work at true scale.</li>
<li><strong>Put the origin of an object where it matters:</strong> at the base of things that stand, at the hinge of doors, in the middle of balls. Sounds come from the origin too. In our garden, the waterfall could first be heard in the wrong place, because its origin was in the middle of the garden.</li>
<li><strong>Append, don't insert,</strong> when <a href="/extensions/scene-updates/">scene updates</a> change arrays. glTF refers to things by position.</li>
</ul>
<h2 id="media">Media</h2>
<ul>
<li>Offer H.264 for video, and AAC, Opus or WAV for sound, before anything newer. State the codec in <code>mimeType</code>.</li>
<li>Pick the size of a video by the size it has on screen. A TV at the back of a room doesn't need 4K.</li>
<li>Count the memory of textures, not their file size. In memory, a picture takes about 5 bytes per pixel, so one of 4096 × 4096 pixels takes 89 MB, even if its JPEG file has only 1 MB.</li>
<li>Test on a phone. Browsers there stop a page that takes too much memory.</li>
<li>For loops, cut sound at a zero crossing and give loops different lengths.</li>
<li>Only autoplay what is part of the background. Start the rest with a trigger.</li>
<li>Things that must stay together share an <code>autoplayGroup</code>.</li>
</ul>
<h2 id="sound">Sound</h2>
<ul>
<li>Begin with one quiet surround recording, then add local sources one by one. If the surround sound is louder than the brook two steps away, nobody notices that the brook has a place.</li>
<li>Choose the reference distance by size: 1 m for a voice or a kettle, 3 m for an instrument, 5 m for a large bell.</li>
<li>Walk through the scene and listen at three places: near, halfway, and at the far end. The balance has to be right in the middle too.</li>
<li>Test with headphones and with loudspeakers.</li>
</ul>
<h2 id="interaction">Interaction and physics</h2>
<ul>
<li>Show what can be touched: with light, with movement, or with a label that fades out.</li>
<li>Answer at once. If the real effect takes a second, play a small sound immediately.</li>
<li>Use boxes, spheres and rounded shapes with a few dozen corners for collisions. Give the detailed mesh to the eyes only.</li>
<li>Give things believable weights. A paper lamp that pushes a stone away looks broken.</li>
<li>Leave about a millimetre between stacked things. Overlapping ones jump apart at the start.</li>
<li>Close the scene off. Without a floor or a wall at the edge, balls fall forever.</li>
</ul>
<h2 id="movement">Movement and comfort</h2>
<ul>
<li>In a headset, never move the camera without the user's wish. A <a href="/extensions/recommended-viewport/">recommended viewport</a> is an offer, and one touch must end it.</li>
<li>Steps up to 20 cm and slopes up to 30° suit a walking <a href="/extensions/avatar/">avatar</a>.</li>
<li>Avoid flicker, and leave no important thing in a corner of the view.</li>
</ul>
<h2 id="ar">Scenes for real rooms</h2>
<ul>
<li>Ask for little space. A table that is 40 cm deep is easier to find than one of 80 cm.</li>
<li>Use shadows below the object. They do more for its place in the room than any texture.</li>
<li>Think of the moment when the marker is out of sight. Hide the object, or let it stay where it was last.</li>
</ul>
<h2 id="size">Size and speed</h2>
<p>Loading time decides whether anybody sees your work. Look at the largest files first. It's nearly always textures, then long sounds, then timed meshes.</p>
${grid(['Lever', 'Typical effect'], [
      ['Textures as JPEG or WebP, and at half the size', 'Often half of the whole scene'],
      ['Long sounds as AAC or MP3 in mono', 'A tenth of WAV. Point sources are mono anyway.'],
      ['Timed meshes with fewer frames', 'Water and cloth look fine with 12 to 15 frames per second'],
      ['Normals with 8 bits (<code>KHR_mesh_quantization</code>)', 'A quarter of the bytes for normals'],
      ['Baked light', 'Costs textures, but saves shadow and light calculations for each frame'],
    ])}
<p>As a reference: the garden on this site has 43 MB. Pictures take 17 of them, meshes and animations 14, sound 9, and video and timed data 4. The other samples have 3 MB or less.</p>
<h2 id="people">People and privacy</h2>
<p>Anyone who can open a scene can save its parts: the face of an avatar, a recorded voice, the plan of a room. Publish only what the people concerned have agreed to, and remember that a recording of a room may contain more than you see at first.</p>
<h2 id="access">Accessibility</h2>
<ul>
<li>Offer a key for everything that can be clicked, and a click for everything that has a key.</li>
<li>Pair each sound that carries meaning with something visible, and the other way around.</li>
<li>Write a title and a description into the <code>extras</code> of the scene. The viewer here shows them, and screen readers read them.</li>
</ul>
${code(`{
  "scenes": [
    {
      "name": "Garden",
      "extras": {
        "title": "Sakura garden",
        "description": "Click the ground to send the visitor there. The space bar tidies up."
      }
    }
  ]
}`, 'Title and description for the viewer. The names inside <code>extras</code> are ours, not part of the standard.')}
<h2 id="checklist">Checklist before you publish</h2>
<div class="checklist" id="checks">${CHECK.map(([t, items]) => `<fieldset><legend>${t}</legend>${items.map((x) => `<label><input type="checkbox"><span>${x}</span></label>`).join('')}</fieldset>`).join('')}</div>
<p class="quiet">The ticks are kept in this browser only.</p>
${note('Next: <a href="/tutorials/">build a scene in Blender</a>, step by step.')}`,
  }),
}];
