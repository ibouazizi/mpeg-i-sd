// Finds out why a device stops the viewer. Each step is written to the log of the web server, as a request for log.txt, so that it is
// known how far the page came. A page that was stopped goes on with the next step when it is opened again.
export {};
const KEY = 'websd.check', T = performance.now();
const root = new URL('.', location.href).href;
type State = { run: string; step: number; running: boolean };
const read = (): State => { try { return JSON.parse(localStorage.getItem(KEY) ?? '') as State; } catch { return { run: Math.random().toString(36).slice(2, 6), step: 0, running: false }; } };
const state = read(), write = (): void => localStorage.setItem(KEY, JSON.stringify(state));
const bar = document.getElementById('check')!;

// Requests leave from a worker, so that they also arrive while the page is busy, and once per second it says that it is alive.
const worker = new Worker(URL.createObjectURL(new Blob([`
  let base = '', last = '', n = 0;
  const send = (t) => fetch(base + '&n=' + n++ + '&' + t, { cache: 'no-store' }).then(() => 0, () => 0);
  onmessage = async (e) => { if (e.data.base) { base = e.data.base; return; } last = e.data.text; await send(e.data.text); postMessage(e.data.id); };
  let quiet = ''; setInterval(() => { if (base && quiet !== last) quiet = last; else if (base) send('alive=after-' + last.slice(0, 80)); }, 1000);
`], { type: 'text/javascript' })));
worker.postMessage({ base: `${root}log.txt?run=${state.run}&step=${state.step}` });
let id = 0;
const waiting = new Map<number, () => void>();
worker.onmessage = (e) => { waiting.get(e.data as number)?.(); waiting.delete(e.data as number); };
/** Resolves when the server has the line. */
const log = (what: string, value: unknown = ''): Promise<void> => new Promise((ok) => { waiting.set(++id, ok); worker.postMessage({ id, text: `t=${Math.round(performance.now() - T)}&${what}=${encodeURIComponent(typeof value === 'string' ? value : JSON.stringify(value))}` }); });
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const heap = (): number => Math.round(((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1e6);
window.addEventListener('error', (e) => void log('error', e.message));
window.addEventListener('unhandledrejection', (e) => void log('rejected', String(e.reason)));

async function info(): Promise<void> {
  const gl = document.createElement('canvas').getContext('webgl2'), d = gl?.getExtension('WEBGL_debug_renderer_info');
  const n = navigator as unknown as { deviceMemory?: number; hardwareConcurrency: number };
  await log('device', { memory: n.deviceMemory, cores: n.hardwareConcurrency, heapLimit: Math.round(((performance as any).memory?.jsHeapSizeLimit ?? 0) / 1e6), size: [innerWidth, innerHeight, devicePixelRatio], kept: localStorage.getItem('websd.quality') });
  await log('gpu', gl ? { name: d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER), texture: gl.getParameter(gl.MAX_TEXTURE_SIZE), units: gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS), uniforms: gl.getParameter(gl.MAX_VERTEX_UNIFORM_VECTORS) } : 'no WebGL 2');
  await log('extensions', gl?.getSupportedExtensions()?.map((x) => x.replace(/^(WEBGL|EXT|OES|KHR)_/, '')).join(' ') ?? '');
  await log('video', 'VideoDecoder' in window ? await VideoDecoder.isConfigSupported({ codec: 'avc1.640015' }).then((r) => r.supported, String) : 'no WebCodecs');
  const e = await navigator.storage?.estimate?.().catch(() => null);
  await log('storage', { caches: 'caches' in window, quota: Math.round((e?.quota ?? 0) / 1e6), used: Math.round((e?.usage ?? 0) / 1e6), files: 'caches' in window ? await caches.open('websd-files').then((c) => c.keys()).then((k) => k.length, String) : 0 });
}

/** Runs the viewer itself and tells what it does. */
function viewer(query: string, seconds: number) {
  return async (): Promise<void> => {
    sessionStorage.removeItem('websd.running');
    history.replaceState(null, '', root + query);
    const around = <O extends object>(o: O, k: keyof O, name: (a: any[]) => string | null): void => {
      const f = o[k] as any;
      (o as any)[k] = function (this: unknown, ...a: any[]) {
        const what = name(a), t = performance.now();
        if (what) void log('begin', what);
        const r = f.apply(this, a);
        if (what && r instanceof Promise) r.then((v) => log('end', `${what} ${Math.round(performance.now() - t)}ms ${v instanceof ImageBitmap ? `${v.width}x${v.height}` : ''} heap ${heap()}`), (x: Error) => log('failed', `${what} ${x.message}`));
        return r;
      };
    };
    let pictures = 0, sounds = 0, shaders = 0, frames = 0, longest = 0, last = 0;
    around(window, 'fetch', ([u, o]) => `fetch ${o?.method ?? ''} ${String(u).split('/').pop()}`);
    around(window as any, 'createImageBitmap', ([s]) => `picture ${++pictures} ${s instanceof Blob ? `${Math.round(s.size / 1e3)}k` : 'resize'}`);
    around(BaseAudioContext.prototype, 'decodeAudioData', ([b]) => `sound ${++sounds} ${Math.round(b.byteLength / 1e3)}k`);
    let parts = 0;
    around(Blob.prototype, 'arrayBuffer', () => `read ${++parts}`);
    around(Blob.prototype, 'stream', () => `unpack ${++parts}`);
    const G = WebGL2RenderingContext.prototype, link = G.linkProgram;
    G.linkProgram = function (p) { shaders++; link.call(this, p); };
    if ('VideoDecoder' in window) around(VideoDecoder.prototype, 'configure', ([c]) => `video ${c.codec} ${c.codedWidth}x${c.codedHeight}`);
    document.addEventListener('webglcontextlost', () => void log('lost', 'graphics memory'), true);
    const raf = window.requestAnimationFrame;
    window.requestAnimationFrame = (f) => raf.call(window, (t) => { f(t); const n = performance.now(); if (last) longest = Math.max(longest, n - last); last = n; frames++; });
    let shown = '';
    setInterval(() => { const t = document.getElementById('notice')?.textContent ?? ''; if (t !== shown) void log('notice', (shown = t)); }, 250);
    await log('viewer', query);
    await import('../src/app/main.ts');
    const { engine } = window as unknown as { engine: import('../src/engine/engine.ts').Engine };
    await log('loaded', document.getElementById('notice')?.textContent ?? '');
    for (let i = 0; i < seconds; i++) {
      await pause(1000);
      void log('second', { i, frames, longest: Math.round(longest), draws: engine.stats?.draws, size: [engine.canvas.width, engine.canvas.height], shaders, heap: heap(), level: engine.level });
      frames = longest = 0;
    }
  };
}

const noise = (bytes: number): Uint8Array => { const a = new Uint32Array(bytes / 4); let x = 88172645 + (Math.random() * 1e9 | 0); for (let i = 0; i < a.length; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; a[i] = x; } return new Uint8Array(a.buffer); };

/** How much a page may allocate. Ends when the browser stops it. */
async function memory(): Promise<void> {
  const all: Uint8Array[] = [];
  for (let mb = 16; mb <= 960; mb += 16) { all.push(noise(16 << 20)); await log('memory', `${mb} MB`); }
}

async function graphics(): Promise<void> {
  const gl = document.createElement('canvas').getContext('webgl2')!, data = noise(16 << 20), out = new Uint8Array(4), fb = gl.createFramebuffer();
  gl.canvas.addEventListener('webglcontextlost', () => void log('lost', 'graphics memory'));
  for (let mb = 16; mb <= 960 && !gl.isContextLost(); mb += 16) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 2048, 2048);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 2048, 2048, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
    await log('textures', `${mb} MB error ${gl.getError()}`);
  }
}

const STEPS: [string, () => Promise<void>][] = [
  ['device', info],
  ['small scene', viewer('?scene=materials&quality=light', 8)],
  ['garden', viewer('?scene=garden&quality=light', 40)],
  ['memory of the page', memory],
  ['memory for graphics', graphics],
];

if (state.running) { await log('stopped', STEPS[state.step]?.[0] ?? ''); state.step++; state.running = false; write(); }
const step = STEPS[state.step];
if (!step) {
  bar.textContent = 'Finished. Thank you!';
  await log('finished');
  worker.terminate();
  bar.append(Object.assign(document.createElement('button'), { textContent: 'Start again', onclick: () => { localStorage.removeItem(KEY); location.assign(root); } }));
} else {
  bar.textContent = `Check ${state.step + 1} of ${STEPS.length}: ${step[0]}. If this page closes or shows an error, please open it again.`;
  state.running = true;
  write();
  worker.postMessage({ base: `${root}log.txt?run=${state.run}&step=${state.step}` });
  await log('start', step[0]);
  await step[1]().catch((e: Error) => log('failed', e.message));
  await log('done', step[0]);
  Object.assign(state, { step: state.step + 1, running: false });
  write();
  location.replace(root);
}
