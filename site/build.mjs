// Writes the website to dist/: node build.mjs. Needs the built viewer (websd/dist) and the packed add-on (blender/mpeg_sd-*.zip).
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bySlug } from './src/extensions.mjs';
import { layout, SITE } from './src/layout.mjs';
import authoring from './src/pages/authoring.mjs';
import extensions from './src/pages/extensions.mjs';
import home from './src/pages/home.mjs';
import standard from './src/pages/standard.mjs';
import status from './src/pages/status.mjs';
import tutorials from './src/pages/tutorials.mjs';
import viewer from './src/pages/viewer.mjs';

const here = dirname(fileURLToPath(import.meta.url)), out = join(here, 'dist'), root = join(here, '..');
rmSync(out, { recursive: true, force: true });
cpSync(join(here, 'public'), out, { recursive: true });
const version = createHash('sha256').update(readFileSync(join(out, 'style.css'))).update(readFileSync(join(out, 'site.js'))).digest('hex').slice(0, 8);

const pages = [...home, ...standard, ...status, ...extensions, ...authoring, ...tutorials(bySlug), ...viewer(bySlug)];
for (const p of pages) {
  const file = join(out, p.path.endsWith('/') ? `${p.path}index.html` : p.path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, layout(p, version));
}
writeFileSync(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.filter((p) => p.path.endsWith('/')).map((p) => `<url><loc>${SITE}${p.path}</loc></url>`).join('\n')}\n</urlset>\n`);
writeFileSync(join(out, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap.xml\n`);

const app = join(root, 'websd', 'dist'), zips = readdirSync(join(root, 'blender')).filter((f) => f.endsWith('.zip'));
if (existsSync(app)) cpSync(app, join(out, 'viewer'), { recursive: true }); else console.warn('websd/dist is missing: npm run build in websd');
mkdirSync(join(out, 'downloads'));
if (!zips.length) console.warn('the add-on is not packed: blender --command extension build --source-dir blender/mpeg_sd --output-dir blender');
for (const z of zips) cpSync(join(root, 'blender', z), join(out, 'downloads', z));

// Every internal link and picture has to exist, and every anchor too.
const bad = new Set(), text = new Map(pages.map((p) => [p.path, layout(p, version)]));
for (const [path, html] of text) {
  if (/\bundefined\b|\[object|NaN/.test(html.replace(/<pre[\s\S]*?<\/pre>|<svg[\s\S]*?<\/svg>/g, ''))) bad.add(`${path}: undefined value`);
  for (const [m] of html.replace(/<script[\s\S]*?<\/script>/g, '').matchAll(/&(?!(?:amp|lt|gt|quot|nbsp);).{0,12}/g)) bad.add(`${path}: bare & in ${m}`);
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  for (const id of ids) if (ids.indexOf(id) !== ids.lastIndexOf(id)) bad.add(`${path}: id ${id} twice`);
  for (const [, url] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
    if (/^(https?:|mailto:|data:)/.test(url)) continue;
    const u = new URL(url, SITE + path), target = decodeURIComponent(u.pathname);
    const file = join(out, target.endsWith('/') ? `${target}index.html` : target);
    if (!existsSync(file)) bad.add(`${path} → ${url}`);
    if (u.hash && text.has(target) && !text.get(target).includes(` id="${u.hash.slice(1)}"`)) bad.add(`${path} → ${url}: no such place`);
    const scene = u.searchParams.get('url');
    if (scene && !existsSync(join(out, scene))) bad.add(`${path} → ${url}: no such scene`);
  }
}
console.log(`${pages.length} pages${bad.size ? `\nBROKEN\n${[...bad].join('\n')}` : ', all links lead somewhere'}`);
if (bad.size) process.exitCode = 1;
