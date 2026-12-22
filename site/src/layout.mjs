import { esc } from './kit.mjs';
export const SITE = 'https://mpeg-sd.org', REPO = 'https://github.com/ibouazizi/mpeg-i-sd';
const NAV = [['/standard/', 'The standard'], ['/extensions/', 'Extensions'], ['/authoring/', 'Authoring'], ['/tutorials/', 'Tutorials'], ['/samples/', 'Samples'], ['/viewer-guide/', 'Viewer']];
const petals = [0, 72, 144, 216, 288].map((a) => `<ellipse cx="16" cy="8.4" rx="4.7" ry="6.6" transform="rotate(${a} 16 16)"/>`).join('');
export const LOGO = `<svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true">${petals}<circle cx="16" cy="16" r="2.6"/></svg>`;

export function layout({ path, title, description, body, image = '/img/social.jpg', wide = false, cls = '' }, version) {
  const full = path === '/' ? title : `${title} · MPEG-I Scene Description`;
  const here = NAV.find(([p]) => path.startsWith(p))?.[0];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(full)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${SITE}${path}">
<meta property="og:type" content="website"><meta property="og:site_name" content="MPEG-I Scene Description"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${SITE}${path}"><meta property="og:image" content="${SITE}${image}"><meta name="twitter:card" content="summary_large_image">
<meta name="color-scheme" content="light dark"><meta name="theme-color" content="#f4f3f7" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#141222" media="(prefers-color-scheme: dark)">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/style.css?v=${version}">
<script src="/site.js?v=${version}" defer></script>
</head>
<body class="${cls}">
<a class="skip" href="#main">Skip to the content</a>
<header class="top"><div class="bar"><a class="brand" href="/"${path === '/' ? ' aria-current="page"' : ''}>${LOGO}<span>MPEG-I Scene Description</span></a><button type="button" class="menu" aria-expanded="false" aria-controls="nav">Menu</button><nav id="nav" aria-label="Main">${NAV.map(([p, n]) => `<a href="${p}"${p === here ? ` aria-current="${p === path ? 'page' : 'true'}"` : ''}>${n}</a>`).join('')}<a href="${REPO}">GitHub</a></nav></div></header>
<main id="main"${wide ? ' class="full"' : ''}>${body}</main>
<footer class="end"><div class="bar"><p>An independent guide to ISO/IEC 23090-14. The standard itself is published by <a href="https://www.iso.org/">ISO</a> and <a href="https://www.iec.ch/">IEC</a>, and only its text is binding.</p><p><a href="/standard/status/">Status and tools</a><br><a href="${REPO}">Source code of this site, the viewer and the add-on</a></p></div></footer>
</body>
</html>
`;
}

/** Text page with a list of its headings. */
export function article({ title, lead, body, crumbs = '', side = '' }) {
  const heads = [...body.matchAll(/<h2 id="([^"]+)">(.*?)<\/h2>/g)].map(([, id, t]) => [id, t.replace(/<[^>]+>/g, '')]);
  return `<div class="doc">${side || (heads.length > 1 ? `<nav class="side" aria-label="On this page"><p>On this page</p><ul>${heads.map(([id, t]) => `<li><a href="#${id}">${t}</a></li>`).join('')}</ul></nav>` : '<div class="side"></div>')}<article>${crumbs}<h1>${title}</h1><p class="lead">${lead}</p>${body}</article></div>`;
}
