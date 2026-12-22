import { grid, note } from '../kit.mjs';
import { article, REPO } from '../layout.mjs';
import { CHECKED, REGISTER, SCHEMAS } from '../register.mjs';

const a = (url, text) => `<a href="${url}">${text}</a>`;

export default [{
  path: '/standard/status/', title: 'Status and tools', description: 'Which edition of ISO/IEC 23090-14 is current, where the MPEG extensions stand at Khronos, which players, exporters and validators exist, and where the text and the published schemas disagree.',
  body: article({
    title: 'Status and tools', lead: 'What is current, what is on its way, which other software exists, and where the standard and its schema files don’t say the same.', crumbs: '<p class="crumbs"><a href="/standard/">The standard</a></p>',
    body: `
<p>Checked on ${CHECKED}. For the state of today, look at the ${a(REGISTER, 'register of the MPEG group')}, which is kept by the people who write the standard.</p>
<h2 id="editions">Editions</h2>
${grid(['Document', 'State', 'What it is'], [
  [a('https://www.iso.org/standard/80900.html', 'ISO/IEC 23090-14:2023'), 'Withdrawn on 7 November 2025', 'The first edition. The second one replaces it.'],
  [a('https://www.iso.org/standard/90191.html', 'ISO/IEC 23090-14:2025'), 'Current since 7 November 2025', 'The second edition. It adds interactivity, anchors, avatars, light, haptics and V3C.'],
  [a('https://www.iso.org/standard/90213.html', 'Amendment 1 to the second edition'), 'Approved, being published since 18 November 2026', 'Gaussian splats, stereo materials, node mapping, more physics, triggers for several users.'],
  ['Amendment 2', 'Working draft, for MPEG members', 'Work in progress. This site doesn’t describe it.'],
  [a('https://www.iso.org/standard/83696.html', 'ISO/IEC 23090-24:2024'), 'Current, with an Amendment 1', 'Conformance and reference software for this standard.'],
])}
<h2 id="files">Free files from ISO</h2>
<p>The text costs money, but the files that belong to it are free:</p>
<ul>
<li>${a(SCHEMAS.ED2, 'JSON schemas and examples of the second edition')}, and ${a(SCHEMAS.AMD1, 'those of Amendment 1')}.</li>
<li>${a('https://standards.iso.org/iso-iec/23090/-24/ed-1/en/amd/1/', 'Reference software, a validator for glTF files with MPEG extensions, and test scenes')} from Part 24.</li>
</ul>
<h2 id="khronos">At Khronos</h2>
<p>Khronos keeps the list of glTF extensions. The prefix <code>MPEG_</code> has been registered there ${a('https://github.com/KhronosGroup/glTF-Community/pull/11', 'since 11 December 2026')}. The nine extensions of the first edition are ${a('https://github.com/KhronosGroup/glTF-Community/pull/14', 'proposed together and in review')}. The others follow later. Each <a href="/extensions/">extension page</a> tells you where its extension stands.</p>
<h2 id="tools">Players, exporters and validators</h2>
${grid(['Tool', 'Made by', 'What it does'], [
  ['<a href="/viewer-guide/">Our viewer</a>', a(REPO, 'This project'), 'Plays scenes in the browser. TypeScript and WebGL 2, without an engine.'],
  ['<a href="/tutorials/install/">Our Blender add-on</a>', a(REPO, 'This project'), 'Edits and saves the extensions in Blender 4.5.'],
  [a('https://github.com/5G-MAG/rt-xr-unity-player', 'XR player for Unity'), '5G-MAG', 'Plays scenes on Android phones and Meta Quest 3.'],
  [a('https://github.com/5G-MAG/rt-xr-blender-exporter', 'Blender exporter'), '5G-MAG', 'Extends the glTF exporter of Blender with media, video textures, sound and anchors.'],
  [a('https://github.com/5G-MAG/rt-xr-maf-native', 'Media access function'), '5G-MAG', 'The half of a player that fetches and decodes, as a native library.'],
  [a('https://github.com/5G-MAG/rt-xr-content', 'Test scenes'), '5G-MAG', 'More than thirty scenes, from a television set to a room with physics.'],
  [a('https://github.com/MPEGGroup/glTF-Validator/pull/1', 'glTF validator'), 'MPEG', 'Checks the MPEG extensions of a file. Under review, for the validator of Khronos.'],
])}
<p>5G-MAG explains its tools in ${a('https://www.5g-mag.com/reference-tools/xr/tutorials/', 'tutorials of its own')}. We opened 33 of its scenes in our viewer, and all of them load. Only their haptics stay silent, which our viewer leaves out. To try one, download the folder and drop it into <a href="/viewer/">the viewer</a>.</p>
<h2 id="traps">Where text and schemas disagree</h2>
<p>We checked all scenes of this site against the published schemas. Our own mistakes are repaired. What remained are places where the standard contradicts its schema files. The text is what counts, but a validator only knows the schemas. This is how we handle them:</p>
${grid(['Property', 'The text says', 'The schema says', 'Our advice'], [
  ['<code>nature</code>, <code>projection</code> of <a href="/extensions/lights/">lights</a>', 'A value with a number, such as <code>VIRTUAL = 1</code>', 'The name: <code>"VIRTUAL"</code>', 'Write the name, read both.'],
  ['<code>coordinates</code> of a <a href="/extensions/anchors/">geographic marker</a>', '<code>coordinates</code>', '<code>coordinate</code>, but it requires <code>geoCoordinate</code>', 'Write <code>coordinates</code>, read all three.'],
  ['<code>triggersCombinationControl</code> of a <a href="/extensions/interactivity/">behavior</a>', 'Empty means “any trigger”', 'Not empty', 'Write it out: <code>#0|#1</code>.'],
  ['<code>triggers</code>, <code>actions</code>, <code>behaviors</code>', 'An empty list is the default', 'At least one entry', 'Read empty lists. An anchor can use actions without any behavior.'],
  ['<code>pregain</code> of a <a href="/extensions/spatial-audio/">sound source</a>', 'A level in dB', 'Not below 0', 'Read negative values. Turning a sound down is the usual case.'],
  ['<code>occurrence</code> of a <a href="/extensions/anchors/">room scan</a>', '<code>occurrence</code>', '<code>occurences</code>', 'Write it as in the text, read both.'],
])}
<p>And three files that can waste an afternoon:</p>
<ul>
<li>The schema of <code>MPEG_lights_texture_based</code> in the second edition is an empty file. Amendment 1 has the complete one.</li>
<li>The schema of <code>MPEG_material_stereo</code> in Amendment 1 isn’t valid JSON. A quotation mark is missing at the end of the second line.</li>
<li>Version 1.1.1 of the validator from Part 24 spells one name wrong, <code>MPEG_sampler_YCbrCr</code>. A file with the right name, <code>MPEG_sampler_YCbCr</code>, isn’t checked there.</li>
</ul>
${note(`The MPEG group collects such points in its own ${a(`${REGISTER}docs/known-discrepancies.html`, 'list of discrepancies')}. The empty file, the validator’s spelling and the anchor coordinates are described there as well.`)}
<h2 id="feedback">Found something?</h2>
<ul>
<li>An error or a gap in the standard: ${a('https://github.com/MPEGGroup/Scene-Description/issues/new/choose', 'tell the MPEG group')}. You don’t have to be a member.</li>
<li>A problem with this site, the viewer or the add-on: ${a(`${REPO}/issues`, 'open an issue in our repository')}.</li>
</ul>`,
  }),
}];
