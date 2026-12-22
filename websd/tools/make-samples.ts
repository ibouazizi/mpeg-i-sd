// Writes the sample scenes to public/samples. Run: npm run samples [name...]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SAMPLES } from './samples/index.ts';

const root = join(import.meta.dirname, '../public/samples');
const only = process.argv.slice(2);
for (const s of SAMPLES) {
  if (only.length && !only.includes(s.id)) continue;
  const files = s.make();
  for (const [name, data] of files) { const f = join(root, s.id, name); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, data); }
  console.log(`${s.id}: ${files.size} files, ${Math.round([...files.values()].reduce((n, f) => n + f.length, 0) / 1024)} KiB`);
}
// Scenes that come from elsewhere, such as the garden made in Blender, keep their place in the list.
const list = join(root, 'index.json');
const others = existsSync(list) ? (JSON.parse(readFileSync(list, 'utf8')) as { id: string }[]).filter((e) => !SAMPLES.some((s) => s.id === e.id)) : [];
writeFileSync(list, JSON.stringify([...others, ...SAMPLES.map(({ id, title, text, extensions, main }) => ({ id, title, text, extensions, url: `${id}/${main}` }))], null, 1));
