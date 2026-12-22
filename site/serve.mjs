// Shows dist/ at http://localhost:5190, the way the web server does.
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('./dist', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.mp4': 'video/mp4', '.gltf': 'model/gltf+json', '.glb': 'model/gltf-binary', '.zip': 'application/zip', '.wav': 'audio/wav', '.xml': 'application/xml', '.txt': 'text/plain', '.wasm': 'application/wasm' };
createServer((q, r) => {
  const path = normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname)).replace(/\\/g, '/');
  let file = join(root, path);
  if (existsSync(file) && statSync(file).isDirectory()) {
    if (!path.endsWith('/')) { r.writeHead(301, { location: `${path}/` }).end(); return; }
    file = join(file, 'index.html');
  }
  if (!existsSync(file)) { r.writeHead(404, { 'content-type': TYPES['.html'] }).end(readFileSync(join(root, '404.html'))); return; }
  r.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-length': statSync(file).size, 'cache-control': 'no-cache' });
  createReadStream(file).pipe(r);
}).listen(5190, '127.0.0.1', () => console.log('http://localhost:5190'));
