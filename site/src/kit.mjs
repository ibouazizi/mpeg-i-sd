// Building blocks for the pages: code, tables, notes and drawings.
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function colour(text, lang) {
  if (lang === 'json') return esc(text).replace(/(&quot;(?:[^&\\]|\\.|&(?!quot;))*?&quot;)(\s*:)?|\b(true|false|null)\b|(-?\b\d+(?:\.\d+)?)\b/g, (m, s, colon, word, num) => {
    if (s) return colon ? `<b class="k">${s}</b>${colon}` : `<b class="s">${s}</b>`;
    return word ? `<b class="w">${word}</b>` : `<b class="n">${num}</b>`;
  });
  if (lang === 'ts' || lang === 'py') return esc(text).replace(/(#[^\n]*|\/\/[^\n]*)|('(?:[^'\\\n]|\\.)*')|\b(import|from|const|await|new|return|for|in|def|async)\b/g, (m, c, s, w) => (c ? `<b class="c">${c}</b>` : s ? `<b class="s">${s}</b>` : `<b class="w">${w}</b>`));
  return esc(text);
}

export const code = (text, caption = '', lang = 'json') => `<figure class="code"><pre tabindex="0"><code>${colour(text.trim(), lang)}</code></pre>${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`;

export const note = (text) => `<p class="note">${text}</p>`;

/** Rows are [property, type, default, meaning]. A default of null means that the property is required. */
export function table(rows, heads = ['Property', 'Type', 'Default', 'Meaning']) {
  const cols = [0, 1, 2, 3].filter((i) => heads[i]);
  const cell = (r, i) => {
    if (i === 0) return `<th scope="row"${heads[1] === 'Properties' ? ' class="nw"' : ''}>${/^\d|^[A-Z]/.test(r[0]) && !r[0].startsWith('_') ? esc(r[0]) : r[0].split(', ').map((x) => `<code>${esc(x)}</code>`).join(', ')}</th>`;
    if (i === 1 && heads[1] === 'Properties') return `<td>${r[1] ? r[1].split(', ').map((x) => (/^[a-z]+[A-Z]|^(nodes|primitives|path|media|animation|transform|coordinates|axis|material)$/.test(x) ? `<code>${x}</code>` : x)).join(', ') : ''}</td>`;
    if (i === 2) return `<td>${r[2] === null ? '<em>required</em>' : esc(r[2])}</td>`;
    return `<td>${r[i]}</td>`;
  };
  return `<div class="wide"><table><thead><tr>${cols.map((i) => `<th scope="col">${heads[i]}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${cols.map((i) => cell(r, i)).join('')}</tr>`).join('')}</tbody></table></div>`;
}

export const grid = (heads, rows) => `<div class="wide"><table><thead><tr>${heads.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => (i ? `<td>${c}</td>` : `<th scope="row">${c}</th>`)).join('')}</tr>`).join('')}</tbody></table></div>`;

export const img = (name, alt, { w = 1600, h = 951, caption = '', cls = '', lazy = true } = {}) => `<figure class="${cls}"><img src="/img/${name}.webp" alt="${esc(alt)}" width="${w}" height="${h}"${lazy ? ' loading="lazy"' : ''}>${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`;

const T = (x, y, s, o = '') => `<text x="${x}" y="${y}" ${o}>${s}</text>`;
const box = (x, y, w, h, title, sub = '', cls = '') => `<g class="${cls}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="7"/>${T(x + w / 2, y + h / 2 + (sub ? -4 : 5), title, 'text-anchor="middle" class="t"')}${sub ? T(x + w / 2, y + h / 2 + 15, sub, 'text-anchor="middle" class="q"') : ''}</g>`;
let drawings = 0;
const drawing = (w, h, label, inner, caption) => { const id = `arrow-${++drawings}`; return `<figure class="drawing"><div class="scroll" tabindex="0" role="group" aria-label="Drawing"><svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}" style="min-width:${Math.min(w, 620)}px"><defs><marker id="${id}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 8 4 0 8z"/></marker></defs>${inner.replaceAll('url(#arrow)', `url(#${id})`)}</svg></div>${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`; };
const arrow = (d, cls = '') => `<path class="line ${cls}" d="${d}" marker-end="url(#arrow)"/>`;

/** The ring of frames of a circular buffer. */
export function ring() {
  const n = 5, cx = 330, cy = 128, R = 92, r = 52;
  const p = (rad, a) => `${(cx + rad * Math.cos(a)).toFixed(1)} ${(cy + rad * Math.sin(a)).toFixed(1)}`;
  let cells = '';
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n + 0.04, b = a + (2 * Math.PI) / n - 0.08, m = (a + b) / 2;
    cells += `<path class="cell${i < 3 ? ' on' : ''}" d="M${p(R, a)}A${R} ${R} 0 0 1 ${p(R, b)}L${p(r, b)}A${r} ${r} 0 0 0 ${p(r, a)}Z"/>${T((cx + 72 * Math.cos(m)).toFixed(1), (cy + 72 * Math.sin(m) + 5).toFixed(1), `<tspan>${['7', '8', '9', '5', '6'][i]}</tspan>`, 'text-anchor="middle" class="t"')}`;
  }
  return drawing(660, 256, 'A ring of five frames. The media access function writes frame 10 over the oldest one, while the presentation engine reads frame 7.', `${box(10, 98, 150, 60, 'Media access', 'writes frame 10', 'media')}${arrow('M160 128C190 128 205 170 247 165')}${cells}${T(cx, cy - 2, 'count: 5', 'text-anchor="middle" class="q"')}${T(cx, cy + 15, 'frames', 'text-anchor="middle" class="q"')}${box(500, 58, 150, 60, 'Presentation', 'reads frame 7', 'engine')}${arrow('M414 62C445 52 465 86 498 88')}${T(470, 182, 'Green: written, not read yet', 'class="q"')}${T(470, 202, 'Grey: may be written over', 'class="q"')}`, 'The two sides never wait for each other, as long as the ring is large enough.');
}

/** Triggers, behaviors, actions. */
export const flow = () => drawing(760, 236, 'Three triggers lead to a behavior, which starts three actions', `
${T(100, 20, 'Triggers', 'text-anchor="middle" class="h"')}${T(380, 20, 'Behavior', 'text-anchor="middle" class="h"')}${T(660, 20, 'Actions', 'text-anchor="middle" class="h"')}
${box(10, 36, 180, 52, '#0 Ball touches pad', 'collision', 'media')}${box(10, 104, 180, 52, '#1 Viewer is near', 'proximity', 'media')}${box(10, 172, 180, 52, '#2 Space bar', 'user input', 'media')}
${arrow('M190 62C230 62 230 112 268 118')}${arrow('M190 130H268')}${arrow('M190 198C230 198 230 148 268 142')}
<g><rect x="270" y="70" width="220" height="120" rx="7"/>${T(380, 98, 'Light the lamp', 'text-anchor="middle" class="t"')}${T(380, 124, '(#0 &amp; #1) | #2', 'text-anchor="middle" class="m"')}${T(380, 148, 'each time it becomes true', 'text-anchor="middle" class="q"')}${T(380, 170, 'all actions at once', 'text-anchor="middle" class="q"')}</g>
${arrow('M490 118C530 112 530 62 568 62')}${arrow('M490 130H568')}${arrow('M490 142C530 148 530 198 568 198')}
${box(570, 36, 180, 52, 'Show the light', 'activate', 'engine')}${box(570, 104, 180, 52, 'Glowing paper', 'set material', 'engine')}${box(570, 172, 180, 52, 'Play the chime', 'media, after 0.2 s', 'engine')}`, 'The formula refers to the triggers by their number in the scene.');

/** Paths of the body in an avatar. */
export function body() {
  const rows = [['/full_body', 0], ['/upper_body', 1], ['/head', 2], ['/arm_left', 2], ['/lower_arm_left', 3], ['/hand_left', 4], ['/arm_right', 2, '… as on the left'], ['/lower_body', 1], ['/leg_left', 2], ['/lower_leg_left', 3], ['/foot_left', 4], ['/leg_right', 2, '… as on the left']];
  return `<div class="paths" role="group" aria-label="Paths of the body">${rows.map(([n, d, t]) => `<div style="--d:${d}"><code>${n}</code>${t ? ` <span>${t}</span>` : ''}</div>`).join('')}</div>`;
}

/** The two halves of a player and the buffers between them. */
export const architecture = () => drawing(900, 372, 'Architecture of a player: a scene file feeds the presentation engine, which asks the media access function for media. Decoded frames travel through buffers from one to the other.', `
${box(20, 20, 200, 66, 'Scene file', 'glTF with MPEG extensions')}${box(20, 220, 200, 66, 'Network or disk', 'video, sound, metadata')}
<g class="engine"><rect x="600" y="20" width="280" height="330" rx="9"/>${T(740, 50, 'Presentation engine', 'text-anchor="middle" class="h"')}${T(740, 98, 'reads the scene', 'text-anchor="middle" class="q"')}${T(740, 140, 'keeps the scene clock', 'text-anchor="middle" class="q"')}${T(740, 198, 'runs behaviors and physics', 'text-anchor="middle" class="q"')}${T(740, 256, 'draws the picture', 'text-anchor="middle" class="q"')}${T(740, 298, 'mixes the sound', 'text-anchor="middle" class="q"')}</g>
<g class="media"><rect x="270" y="130" width="210" height="220" rx="9"/>${T(375, 160, 'Media access function', 'text-anchor="middle" class="h"')}${T(375, 192, 'fetches', 'text-anchor="middle" class="q"')}${T(375, 216, 'unpacks', 'text-anchor="middle" class="q"')}${T(375, 240, 'decrypts', 'text-anchor="middle" class="q"')}${T(375, 264, 'decodes', 'text-anchor="middle" class="q"')}${T(375, 288, 'converts to the layout', 'text-anchor="middle" class="q"')}${T(375, 308, 'the scene asked for', 'text-anchor="middle" class="q"')}</g>
${arrow('M220 53H598')}${arrow('M220 253H268')}
${arrow('M600 156H482')}${T(541, 148, 'MAF API', 'text-anchor="middle" class="m"')}
<g>${[0, 1, 2, 3, 4].map((i) => `<rect class="cell${i < 3 ? ' on' : ''}" x="${494 + i * 19}" y="238" width="17" height="30" rx="2"/>`).join('')}</g>${T(541, 290, 'buffers', 'text-anchor="middle" class="q"')}
${arrow('M482 222H598')}${T(541, 214, 'frames', 'text-anchor="middle" class="q"')}`, 'The presentation engine never sees a codec. It says when it needs which data, and finds them in a buffer.');

/** When media starts after the scene has started. */
export const timeline = () => drawing(860, 268, 'The scene starts at T0. A looped sound with autoplay starts right away, a video starts after two seconds, and a chime starts when somebody clicks.', `
<path class="line" d="M150 226H836" marker-end="url(#arrow)"/>${[0, 1, 2, 3, 4, 5, 6].map((i) => `<path class="line" d="M${160 + i * 100} 221v10"/>${T(160 + i * 100, 250, i ? `${i} s` : 'T₀', 'text-anchor="middle" class="q"')}`).join('')}
<path class="line dash" d="M160 16V221M360 88V221M610 156V221"/>
${T(140, 49, 'wind', 'text-anchor="end" class="t"')}<rect class="cell on" x="160" y="26" width="300" height="36" rx="4"/><rect class="cell on" x="463" y="26" width="300" height="36" rx="4"/><rect class="cell on" x="766" y="26" width="56" height="36" rx="4"/>${T(310, 49, 'autoplay, loop', 'text-anchor="middle" class="q"')}${T(613, 49, 'second round', 'text-anchor="middle" class="q"')}
${T(140, 115, 'film', 'text-anchor="end" class="t"')}<rect class="cell on" x="360" y="92" width="430" height="36" rx="4"/>${T(575, 115, 'startTime: 2', 'text-anchor="middle" class="q"')}
${T(140, 181, 'chime', 'text-anchor="end" class="t"')}<rect class="cell on" x="610" y="158" width="110" height="36" rx="4"/>${T(596, 181, 'somebody clicks the ball', 'text-anchor="end" class="q"')}`, 'Three media items on the clock of the scene.');

/** Where things live in an MP4 file. */
export const container = () => drawing(860, 300, 'An MP4 file with a primary item that holds the glTF document, items for meshes and pictures, and tracks for video, sound, metadata and scene updates.', `
<rect x="10" y="10" width="840" height="280" rx="10"/>${T(30, 38, 'garden.mp4', 'class="h"')}
${T(30, 70, 'Items: data without a time', 'class="q"')}
${box(30, 82, 250, 70, 'glTF document', 'primary item, model/gltf+json', 'engine')}${box(296, 82, 170, 70, 'buffer.bin', 'meshes, animations')}${box(482, 82, 170, 70, 'textures', 'PNG, JPEG')}${box(668, 82, 162, 70, 'more', 'environment, …')}
${T(30, 184, 'Tracks: data with a time', 'class="q"')}
${box(30, 196, 150, 70, 'Video', 'avc1', 'media')}${box(194, 196, 150, 70, 'Sound', 'mp4a, …', 'media')}${box(358, 196, 150, 70, 'Metadata', 'colours, poses, …', 'media')}${box(522, 196, 150, 70, 'Animation cues', 'glat', 'media')}${box(686, 196, 144, 70, 'Scene updates', 'mett', 'media')}`, 'One file for the whole scene. The document refers to items by name and to tracks by number.');
