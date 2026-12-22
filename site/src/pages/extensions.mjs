import { chain, EXTENSIONS, GROUPS, LEVEL, bySlug, tree } from '../extensions.mjs';
import { body, code, flow, img, note, ring, table } from '../kit.mjs';
import { article } from '../layout.mjs';
import { official } from '../register.mjs';

const TUTORIALS = { 'video-and-sound': 'A screen and spatial sound', time: 'Changes over time', interaction: 'Click, collide, reset', avatar: 'A walking avatar', 'ar-stereo-splats': 'AR, stereo and splats' };
const pathOf = (s) => s.split(/(, and |, )/).map((x, i) => (i % 2 ? x : x.split(' › ').map((p) => `<b class="path">${p}</b>`).join('<span class="sep"> › </span>'))).join('');
const list = (entry) => Object.entries(GROUPS).map(([g, name]) => entry(g, name, EXTENSIONS.filter((e) => e.group === g))).join('');

const side = (slug) => `<nav class="side" aria-label="All extensions"><p><a href="/extensions/">All extensions</a></p>${list((g, name, es) => `<p>${name}</p><ul>${es.map((e) => `<li><a href="/extensions/${e.slug}/"${e.slug === slug ? ' aria-current="page"' : ''}>${e.title}</a></li>`).join('')}</ul>`)}</nav>`;

function page(e, i) {
  const [level, text] = e.viewer, before = EXTENSIONS[i - 1], after = EXTENSIONS[i + 1];
  const facts = [
    ['Text', `Clause ${e.clause}`.replace('Clause G', 'Annex G, clause G')],
    ['In since', e.since],
    ['Builds on', e.needs.length ? e.needs.map((s) => `<a href="/extensions/${s}/">${bySlug[s].title}</a>`).join(', ') : 'Nothing but glTF'],
    ['Our viewer', `<span class="level ${level}">${LEVEL[level]}.</span> ${text}`],
    ['In Blender', e.blender ? `${pathOf(e.blender)}${e.tutorial ? `<br><a href="/tutorials/${e.tutorial}/">Tutorial: ${TUTORIALS[e.tutorial]}</a>` : ''}` : 'Not in the add-on'],
    ...official(e.names),
  ];
  const picture = e.sample ? img(`s_${e.sample[0]}`, e.sample[1], { caption: `${e.sample[1]} <a href="/viewer/?scene=${e.sample[0]}">Open this scene</a>` }) : '';
  return {
    path: `/extensions/${e.slug}/`, title: e.title, description: `${e.names.join(', ')}: ${e.lead}`,
    body: article({
      title: e.title, lead: e.lead, side: side(e.slug), crumbs: `<p class="crumbs"><a href="/extensions/">Extensions</a> · ${GROUPS[e.group]}</p>`,
      body: `<div class="g-${e.group}"><p class="names">${[...e.names, ...(e.extra ?? [])].map((n) => `<code>${n}</code>`).join('')}</p></div><div class="g-${e.group}">${chain(e)}</div>
<dl class="facts">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>${picture}${e.body({ body, code, flow, note, ring, table }).replaceAll('href="../../', 'href="/').replaceAll('href="../', 'href="/extensions/')}
<nav class="turn" aria-label="Other extensions">${before ? `<a class="prev" href="/extensions/${before.slug}/"><span>Before</span>${before.title}</a>` : '<span></span>'}${after ? `<a class="next" href="/extensions/${after.slug}/"><span>Next</span>${after.title}</a>` : ''}</nav>`,
    }),
  };
}

export default [
  {
    path: '/extensions/', title: 'Extensions', wide: true, description: 'A clickable map of all MPEG extensions to glTF 2.0 and the places in the file where they attach, from MPEG_media to MPEG_node_mapping.',
    body: `<div class="wide-doc"><h1>Extensions</h1><p class="lead">All MPEG extensions, at the places in a glTF file where they attach. Click one to read how it works.</p>${tree()}
<h2 id="list" style="margin-top:4rem">All pages</h2><div class="ext-list">${list((g, name, es) => `<section class="g-${g}"><h3>${name}</h3><ul>${es.map((e) => `<li><a href="/extensions/${e.slug}/">${e.title}</a><p>${e.lead}</p></li>`).join('')}</ul></section>`)}</div></div>`,
  },
  ...EXTENSIONS.map(page),
];
