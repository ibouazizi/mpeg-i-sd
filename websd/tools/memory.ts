// Counts what the viewer allocates outside of the JavaScript heap: textures, render targets, buffers, decoded pictures, sound
// and video frames. Call `memory()` in the console, or `memory(kind)` for details. Development only, see memory.html.
export {};
type Entry = { kind: string; bytes: number; what: string };
const live = new Map<object, Entry>();
const peak = { bytes: 0, at: 0 };
let total = 0;

const set = (o: object | null, e: Entry | null): void => {
  if (!o) return;
  total += (e?.bytes ?? 0) - (live.get(o)?.bytes ?? 0);
  if (e) live.set(o, e); else live.delete(o);
  if (total > peak.bytes) { peak.bytes = total; peak.at = Math.round(performance.now()); }
};

const query = new URLSearchParams(location.search);
if (query.get('dpr')) Object.defineProperty(window, 'devicePixelRatio', { value: Number(query.get('dpr')) });

const G = WebGL2RenderingContext.prototype;
const BYTES: Record<number, number> = {
  [G.RGBA8]: 4, [G.SRGB8_ALPHA8]: 4, [G.RGBA16F]: 8, [G.RGBA32F]: 16, [G.R8]: 1, [G.RG8]: 2, [G.R11F_G11F_B10F]: 4, [G.DEPTH_COMPONENT32F]: 4, [G.DEPTH_COMPONENT24]: 4, [G.DEPTH_COMPONENT16]: 2,
  [G.R32UI]: 4, [G.RGBA32UI]: 16, [G.RGB565]: 2, [G.RGBA4]: 2,
};
const size = (format: number): number => BYTES[format] ?? 4;
const name = (format: number): string => Object.keys(Object.getOwnPropertyDescriptors(G)).find((k) => /^[RSD][A-Z]/.test(k) && (G as any)[k] === format) ?? String(format);

/** The textures and buffers that are bound, as the browser sees them. */
const bound = (gl: WebGL2RenderingContext, target: number): WebGLTexture | null => gl.getParameter(target === gl.TEXTURE_2D ? gl.TEXTURE_BINDING_2D : target === gl.TEXTURE_2D_ARRAY ? gl.TEXTURE_BINDING_2D_ARRAY : gl.TEXTURE_BINDING_CUBE_MAP);

function wrap<K extends keyof WebGL2RenderingContext>(k: K, after: (gl: WebGL2RenderingContext, a: any[]) => void): void {
  const f = G[k] as any;
  (G as any)[k] = function (this: WebGL2RenderingContext, ...a: any[]) { const r = f.apply(this, a); after(this, a); return r; };
}
wrap('texStorage2D', (gl, [t, levels, f, w, h]) => {
  let n = 0;
  for (let l = 0; l < levels; l++) n += Math.max(1, w >> l) * Math.max(1, h >> l);
  set(bound(gl, t), { kind: 'texture', bytes: n * size(f) * (t === gl.TEXTURE_CUBE_MAP ? 6 : 1), what: `${name(f)} ${w}x${h} levels ${levels}` });
});
wrap('texStorage3D', (gl, [t, , f, w, h, d]) => set(bound(gl, t), { kind: 'texture', bytes: w * h * d * size(f), what: `${name(f)} ${w}x${h}x${d}` }));
wrap('texImage2D', (gl, a) => {
  if (a[1] !== 0) return;
  const [t, , f] = a, s = a.length === 6 ? a[5] : null;
  const w = s ? (s.displayWidth ?? s.videoWidth ?? s.width) : a[3], h = s ? (s.displayHeight ?? s.videoHeight ?? s.height) : a[4];
  set(bound(gl, t), { kind: s && !(s instanceof ImageBitmap) ? 'video texture' : 'image texture', bytes: w * h * size(f), what: `${name(f)} ${w}x${h}` });
});
wrap('generateMipmap', (gl, [t]) => { const o = bound(gl, t), e = o && live.get(o); if (e && !e.what.includes('levels') && !e.what.includes('mips')) set(o, { ...e, bytes: Math.round(e.bytes * 4 / 3), what: `${e.what} mips` }); });
wrap('deleteTexture', (_, [t]) => set(t, null));
wrap('renderbufferStorageMultisample', (gl, [t, n, f, w, h]) => set(gl.getParameter(gl.RENDERBUFFER_BINDING), t === gl.RENDERBUFFER ? { kind: 'renderbuffer', bytes: w * h * size(f) * Math.max(1, n), what: `${name(f)} ${w}x${h} samples ${n}` } : null));
wrap('deleteRenderbuffer', (_, [r]) => set(r, null));
wrap('bufferData', (gl, [t, d]) => set(gl.getParameter(t === gl.ELEMENT_ARRAY_BUFFER ? gl.ELEMENT_ARRAY_BUFFER_BINDING : gl.ARRAY_BUFFER_BINDING), { kind: 'buffer', bytes: typeof d === 'number' ? d : (d?.byteLength ?? 0), what: 'vertices' }));
wrap('deleteBuffer', (_, [b]) => set(b, null));

const image = window.createImageBitmap;
window.createImageBitmap = (async (...a: any[]) => { const b = await (image as any)(...a); set(b, { kind: 'decoded picture', bytes: b.width * b.height * 4, what: `${b.width}x${b.height}` }); return b; }) as typeof image;
const close = ImageBitmap.prototype.close;
ImageBitmap.prototype.close = function () { set(this, null); close.call(this); };

const decode = BaseAudioContext.prototype.decodeAudioData;
BaseAudioContext.prototype.decodeAudioData = async function (...a: any) { const b = await (decode as any).apply(this, a); set(b, { kind: 'decoded sound', bytes: b.length * b.numberOfChannels * 4, what: `${b.duration.toFixed(1)} s, ${b.numberOfChannels} ch, ${b.sampleRate} Hz` }); return b; };

if ('VideoDecoder' in window) {
  const Own = window.VideoDecoder;
  window.VideoDecoder = class extends Own { constructor(o: VideoDecoderInit) { super({ ...o, output: (f) => { set(f, { kind: 'video frame', bytes: f.codedWidth * f.codedHeight * 1.5, what: `${f.codedWidth}x${f.codedHeight}` }); o.output(f); } }); } };
  const end = VideoFrame.prototype.close;
  VideoFrame.prototype.close = function () { set(this, null); end.call(this); };
}

Object.assign(window, {
  memory(detail?: string) {
    const mb = (n: number): number => Math.round(n / 1e5) / 10;
    if (detail) {
      const m = new Map<string, { n: number; bytes: number }>();
      for (const e of live.values()) if (e.kind === detail) { const x = m.get(e.what) ?? { n: 0, bytes: 0 }; x.n++; x.bytes += e.bytes; m.set(e.what, x); }
      return [...m].sort((a, b) => b[1].bytes - a[1].bytes).map(([k, x]) => `${x.n} x ${k}: ${mb(x.bytes)} MB`);
    }
    const kinds: Record<string, number> = {};
    for (const e of live.values()) kinds[e.kind] = (kinds[e.kind] ?? 0) + e.bytes;
    // Arrays that belong to the scene, counted once per buffer.
    const seen = new Set<ArrayBufferLike>();
    const e = (window as any).engine;
    const walk = (v: any, depth: number): number => {
      if (!v || typeof v !== 'object' || depth > 7) return 0;
      const b = ArrayBuffer.isView(v) ? v.buffer : v instanceof ArrayBuffer ? v : null;
      if (b) { if (seen.has(b)) return 0; seen.add(b); return b.byteLength; }
      if (done.has(v)) return 0;
      done.add(v);
      if (v instanceof Node || v instanceof WebGL2RenderingContext || v instanceof BaseAudioContext) return 0;
      const list = v instanceof Map ? [...v.keys(), ...v.values()] : v instanceof Set ? [...v] : Object.values(v);
      return list.reduce((n: number, x: any) => n + walk(x, depth + 1), 0);
    };
    const done = new WeakSet();
    const arrays: Record<string, number> = {};
    for (const [k, v] of Object.entries(e?.runtime ?? {})) { const n = walk(v, 0); if (n > 5e5) arrays[k] = mb(n); }
    return { total: mb(total), peak: mb(peak.bytes), kinds: Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, mb(v)])), arrays, heap: mb((performance as any).memory?.usedJSHeapSize ?? 0), canvas: [e.canvas.width, e.canvas.height], fps: Math.round(e.fps) };
  },
});
await import('../src/app/main.ts');
