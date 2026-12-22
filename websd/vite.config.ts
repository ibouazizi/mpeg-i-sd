import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';

/** Development only: lets tools/encode.html save the video files that the browser encoded for the samples. */
const saveSamples = (): Plugin => ({
  name: 'save-samples',
  apply: 'serve',
  configureServer(server) {
    const root = resolve(import.meta.dirname, 'public/samples');
    server.middlewares.use('/__save/', (req, res) => {
      const name = decodeURIComponent((req.url ?? '').replace(/^\//, ''));
      const file = resolve(root, name);
      const origin = req.headers.origin;
      if (req.method !== 'POST' || !file.startsWith(root + sep) || !/^[\w./-]+\.mp4$/.test(name) || !origin || new URL(origin).host !== req.headers.host) { res.statusCode = 403; res.end(); return; }
      const parts: Buffer[] = [];
      req.on('data', (d: Buffer) => parts.push(d));
      req.on('end', () => { mkdir(dirname(file), { recursive: true }).then(() => writeFile(file, Buffer.concat(parts))).then(() => res.end('ok'), (e: Error) => { res.statusCode = 500; res.end(e.message); }); });
    });
  },
});

export default defineConfig({
  // Relative paths, so that the site works below any directory of a server.
  base: './',
  build: { target: 'es2023', chunkSizeWarningLimit: 700 },
  worker: { format: 'es' },
  server: { host: '127.0.0.1', port: 5183, strictPort: true },
  plugins: [saveSamples()],
});
