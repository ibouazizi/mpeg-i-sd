// glTF textures: images, video textures (MPEG_texture_video) and YCbCr video textures (MPEG_sampler_YCbCr).
import type { Resources } from '../gltf/document.ts';
import type { Gltf, GltfImage, GltfTexture } from '../gltf/types.ts';
import type { Quality } from '../engine/quality.ts';
import type { AccessorStore } from '../engine/store.ts';
import { planarLayout } from '../mpeg/feeders/video.ts';
import type { ProgramCache } from './gl.ts';
import { imageSize } from './image-size.ts';
import fullscreen from './shaders/fullscreen.vert?raw';
import ycbcr from './shaders/ycbcr.frag?raw';

/** A picture of the document on the GPU. All textures that use it share it. */
interface Picture { signature: string; srgb?: GpuTexture; linear?: GpuTexture }
interface GpuTexture { tex: WebGLTexture; width: number; height: number; ready: boolean; version: number; planes?: WebGLTexture[]; fbo?: WebGLFramebuffer }
export interface BoundTexture { tex: WebGLTexture; sampler: WebGLSampler; version: number; width: number; height: number }

/** The picture is not needed any more, which is no problem to tell anybody. */
class Dropped extends Error {}
const signature = (i: GltfImage): string => JSON.stringify([i.uri, i.bufferView]);
const closed = (i: unknown): boolean => typeof VideoFrame !== 'undefined' && i instanceof VideoFrame && i.codedWidth === 0;

export class TextureManager {
  private readonly gl: WebGL2RenderingContext;
  private readonly programs: ProgramCache;
  private readonly pictures = new Map<GltfImage, Picture>();
  private readonly jobs = new Set<Promise<void>>();
  /** Pictures that wait for being decoded, which takes much memory for a moment, and the pixels of those that are being decoded. */
  private queue: { pixels: number; go: () => void; stop: (e: Error) => void }[] = [];
  private decoding = 0;
  /** Pictures of videos, for each colour space. */
  private readonly textures = new Map<GltfTexture, Map<string, GpuTexture>>();
  private readonly samplers = new Map<string, WebGLSampler>();
  private json: Gltf = { asset: { version: '2.0' } };
  private store!: AccessorStore;
  private resources!: Resources;
  private quality: Quality;
  onerror: ((m: string) => void) | null = null;

  constructor(gl: WebGL2RenderingContext, programs: ProgramCache, quality: Quality) { this.gl = gl; this.programs = programs; this.quality = quality; }

  /** Pictures are loaded again in the size that the new level allows. */
  setQuality(q: Quality): void { this.quality = q; this.forget(); }

  setScene(json: Gltf, store: AccessorStore, resources: Resources): void {
    this.json = json;
    this.store = store;
    this.resources = resources;
    const live = new Set(json.textures);
    for (const [t, m] of this.textures) if (!live.has(t)) { for (const g of m.values()) this.free(g); this.textures.delete(t); }
    const images = new Set(json.images);
    for (const [i, p] of this.pictures) if (!images.has(i) || p.signature !== signature(i)) { this.drop(p); this.pictures.delete(i); }
  }

  private drop(p: Picture): void { for (const g of [p.srgb, p.linear]) if (g) this.free(g); }

  private forget(): void {
    for (const p of this.pictures.values()) this.drop(p);
    this.pictures.clear();
    for (const w of this.queue.splice(0)) w.stop(new Dropped('not needed any more'));
  }

  private free(g: GpuTexture): void {
    this.gl.deleteTexture(g.tex);
    for (const p of g.planes ?? []) this.gl.deleteTexture(p);
    if (g.fbo) this.gl.deleteFramebuffer(g.fbo);
  }

  dispose(): void {
    for (const m of this.textures.values()) for (const g of m.values()) this.free(g);
    this.textures.clear();
    this.forget();
  }

  /** Decodes a picture of the document. Close it after use: it takes four bytes per pixel. */
  async bitmap(json: Gltf, index: number): Promise<ImageBitmap> {
    const img = json.images![index]!;
    let pixels = 0;
    try {
      if (img.bufferView !== undefined) await this.store.load();
      const found = img.bufferView !== undefined ? new Blob([this.store.bufferViewBytes(img.bufferView) as BlobPart]) : await this.resources.blob(img.uri ?? '');
      // The size is near the start of the file, after the colour profile.
      const size = imageSize(new Uint8Array(await found.slice(0, 65536).arrayBuffer())), [w, h] = size ?? [2048, 2048];
      await this.room(w * h);
      pixels = w * h;
      const file = img.mimeType ? found.slice(0, found.size, img.mimeType) : found;
      // Memory can be short for a moment, so a picture has three chances.
      for (let wait = 1000; ; wait *= 3) {
        try { return await this.decode(file, size); } catch (x) { if (wait > 3000) throw x; await new Promise((ok) => setTimeout(ok, wait)); }
      }
    } catch (x) { if (!(x instanceof Dropped)) this.onerror?.(`image ${index}: ${(x as Error).message}`); throw x; } finally { this.leave(pixels); }
  }

  private async decode(file: Blob, size: [number, number] | null): Promise<ImageBitmap> {
    const options: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
    const most = Math.min(this.quality.textureSize, this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number);
    const smaller = (w: number, h: number): ImageBitmapOptions => { const k = most / Math.max(w, h); return k < 1 ? { ...options, resizeWidth: Math.max(1, Math.round(w * k)), resizeHeight: Math.max(1, Math.round(h * k)), resizeQuality: 'high' } : options; };
    if (size) return createImageBitmap(file, smaller(...size));
    const whole = await createImageBitmap(file, options);
    if (Math.max(whole.width, whole.height) <= most) return whole;
    try { return await createImageBitmap(whole, smaller(whole.width, whole.height)); } finally { whole.close(); }
  }

  /** Waits until there is memory for decoding a picture of this size. One picture is always allowed. */
  private room(pixels: number): Promise<void> {
    return new Promise((go, stop) => { this.queue.push({ pixels, go, stop }); this.leave(0); });
  }

  private leave(pixels: number): void {
    this.decoding -= pixels;
    for (const w of [...this.queue]) if (!this.decoding || this.decoding + w.pixels <= this.quality.decodePixels) {
      this.queue.splice(this.queue.indexOf(w), 1);
      this.decoding += w.pixels;
      w.go();
    }
  }

  private picture(index: number, srgb: boolean): GpuTexture | null {
    const img = this.json.images?.[index];
    if (!img) return null;
    let p = this.pictures.get(img);
    if (!p) this.pictures.set(img, (p = { signature: signature(img) }));
    const kind = srgb ? 'srgb' : 'linear';
    if (!p[kind]) {
      p[kind] = this.create();
      const job: Promise<void> = this.fill(p[kind]!, index, srgb).catch(() => undefined).then(() => { this.jobs.delete(job); });
      this.jobs.add(job);
    }
    return p[kind]!;
  }

  private async fill(made: GpuTexture, index: number, srgb: boolean): Promise<void> {
    const b = await this.bitmap(this.json, index), { gl } = this;
    // The scene may have changed in the meantime.
    if (gl.isTexture(made.tex)) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, made.tex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      // All sizes are reserved at once. Drivers would otherwise make a second, larger copy for the smaller sizes.
      gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(b.width, b.height))) + 1, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, b.width, b.height);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, b);
      gl.generateMipmap(gl.TEXTURE_2D);
      // The driver keeps what was handed over until it has worked on it.
      gl.flush();
      Object.assign(made, { ready: true, width: b.width, height: b.height, version: 1 });
    }
    b.close();
  }

  /** Resolves when all pictures that were asked for are there, or cannot be loaded. */
  async settled(): Promise<void> { while (this.jobs.size) await Promise.all(this.jobs); }

  /** Video textures that a material asked for and that have no picture yet, as index|srgb. */
  private readonly wanted = new Set<string>();

  private sampler(index: number | undefined, mips: boolean): WebGLSampler {
    const { gl } = this;
    const s = index === undefined ? {} : (this.json.samplers?.[index] ?? {});
    const min = s.minFilter ?? gl.LINEAR_MIPMAP_LINEAR;
    const min2 = mips ? min : min === gl.NEAREST || min === gl.NEAREST_MIPMAP_NEAREST || min === gl.NEAREST_MIPMAP_LINEAR ? gl.NEAREST : gl.LINEAR;
    const key = [min2, s.magFilter ?? gl.LINEAR, s.wrapS ?? gl.REPEAT, s.wrapT ?? gl.REPEAT].join();
    let o = this.samplers.get(key);
    if (!o) {
      o = gl.createSampler();
      gl.samplerParameteri(o, gl.TEXTURE_MIN_FILTER, min2);
      gl.samplerParameteri(o, gl.TEXTURE_MAG_FILTER, s.magFilter ?? gl.LINEAR);
      gl.samplerParameteri(o, gl.TEXTURE_WRAP_S, s.wrapS ?? gl.REPEAT);
      gl.samplerParameteri(o, gl.TEXTURE_WRAP_T, s.wrapT ?? gl.REPEAT);
      const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
      if (aniso && min2 === gl.LINEAR_MIPMAP_LINEAR) gl.samplerParameterf(o, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
      this.samplers.set(key, o);
    }
    return o;
  }

  /** Uploads the video frames that are due. Runs before drawing starts, because the conversion renders to a texture. */
  prepare(): void {
    for (const [index, t] of (this.json.textures ?? []).entries()) {
      const video = t.extensions?.MPEG_texture_video;
      const state = video && this.store.state(video.accessor);
      if (!state?.current || closed(state.current.image)) continue;
      let m = this.textures.get(t);
      if (!m) this.textures.set(t, (m = new Map()));
      for (const srgb of [true, false]) {
        const key = `video:${srgb}`;
        let g = m.get(key);
        if (!g && !this.wanted.has(`${index}|${srgb}`)) continue;
        if (!g) m.set(key, (g = this.create()));
        if (g.version !== state.version) { this.uploadFrame(g, t, srgb); g.version = state.version; }
      }
    }
    this.wanted.clear();
  }

  /** The texture in its current state, or null when it has no content yet. `srgb` is set for colour textures. */
  get(index: number | undefined, srgb: boolean): BoundTexture | null {
    const t = index === undefined ? undefined : this.json.textures?.[index];
    if (!t) return null;
    const video = t.extensions?.MPEG_texture_video;
    const state = video && this.store.state(video.accessor);
    // Until the media starts, the static image of the texture is shown (5.3.1.1).
    if (video && state?.current) {
      const g = this.textures.get(t)?.get(`video:${srgb}`);
      if (g?.ready) return { tex: g.tex, sampler: this.sampler(t.sampler, true), version: g.version, width: g.width, height: g.height };
      this.wanted.add(`${this.json.textures!.indexOf(t)}|${srgb}`);
    }
    // Browsers decode WebP and AVIF themselves.
    const source = (t.extensions?.EXT_texture_webp?.source ?? t.extensions?.EXT_texture_avif?.source ?? t.source) as number | undefined;
    if (source === undefined) return null;
    const g = this.picture(source, srgb);
    return g?.ready ? { tex: g.tex, sampler: this.sampler(t.sampler, true), version: g.version, width: g.width, height: g.height } : null;
  }

  private create(): GpuTexture {
    const { gl } = this;
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    return { tex, width: 0, height: 0, ready: false, version: -1 };
  }

  private uploadFrame(g: GpuTexture, t: GltfTexture, srgb: boolean): void {
    const { gl } = this;
    const video = t.extensions!.MPEG_texture_video!;
    const frame = this.store.state(video.accessor)!.current!;
    const width = frame.extraFrameInfo?.width ?? video.width;
    const height = frame.extraFrameInfo?.height ?? video.height;
    const planar = planarLayout(video.format);
    gl.activeTexture(gl.TEXTURE0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (planar) this.convert(g, t, frame.data, width, height, planar, srgb);
    else {
      gl.bindTexture(gl.TEXTURE_2D, g.tex);
      const internal = srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8;
      const same = g.ready && g.width === width && g.height === height;
      if (frame.image) {
        if (same) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, frame.image);
        else gl.texImage2D(gl.TEXTURE_2D, 0, internal, gl.RGBA, gl.UNSIGNED_BYTE, frame.image);
      } else gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, toRgba(this.store.get(video.accessor)!.data as Uint8Array, video.format ?? 'RGB', width * height));
    }
    gl.bindTexture(gl.TEXTURE_2D, g.tex);
    gl.generateMipmap(gl.TEXTURE_2D);
    Object.assign(g, { width, height, ready: true });
  }

  /** Runs the sampler conversion once per frame and stores the result, so that materials sample it like any other texture. */
  private convert(g: GpuTexture, t: GltfTexture, data: Uint8Array, w: number, h: number, planar: 'NV12' | 'I420', srgb: boolean): void {
    const { gl } = this;
    const cw = (w + 1) >> 1, ch = (h + 1) >> 1;
    if (!g.planes) {
      g.planes = [0, 1, 2].map(() => {
        const p = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, p);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v);
        return p;
      });
      g.fbo = gl.createFramebuffer();
    }
    const put = (i: number, iw: number, ih: number, internal: number, format: number, at: number): void => {
      gl.bindTexture(gl.TEXTURE_2D, g.planes![i]!);
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, iw, ih, 0, format, gl.UNSIGNED_BYTE, data, at);
    };
    put(0, w, h, gl.R8, gl.RED, 0);
    if (planar === 'NV12') { put(1, cw, ch, gl.RG8, gl.RG, w * h); put(2, 1, 1, gl.R8, gl.RED, 0); }
    else { put(1, cw, ch, gl.R8, gl.RED, w * h); put(2, cw, ch, gl.R8, gl.RED, w * h + cw * ch); }
    if (g.width !== w || g.height !== h) {
      gl.deleteTexture(g.tex);
      g.tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, g.tex);
      gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(w, h))) + 1, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, w, h);
    }
    const s = (t.sampler === undefined ? undefined : this.json.samplers?.[t.sampler]?.extensions?.MPEG_sampler_YCbCr) ?? {};
    const p = this.programs.get('ycbcr', fullscreen, ycbcr, srgb ? {} : { LINEAR_TARGET: true }).use();
    p.texture('uLuma', gl.TEXTURE_2D, g.planes[0]!).texture('uChroma', gl.TEXTURE_2D, g.planes[1]!).texture('uChroma2', gl.TEXTURE_2D, g.planes[2]!);
    p.set('uPlanes', planar === 'NV12' ? 2 : 3).set('uModel', s.ycbcrModel ?? 1).set('uRange', s.ycbcrRange ?? 0).set('uFilter', s.chromaFilter ?? 0);
    p.set('uSwizzle', s.components ?? [0, 0, 0, 0]).set('uChromaOffset', [s.xChromaOffset ?? 0, s.yChromaOffset ?? 0]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, g.fbo!);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, g.tex, 0);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.bindVertexArray(null);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
  }
}

/** Expands the pixel formats of Table 11 to RGBA. */
export function toRgba(src: Uint8Array, format: string, pixels: number): Uint8Array {
  if (format === 'RGBA') return src;
  const map: Record<string, number[]> = { RED: [0, -1, -1], GREEN: [-1, 0, -1], BLUE: [-1, -1, 0], RG: [0, 1, -1], RGB: [0, 1, 2], BGR: [2, 1, 0], BGRA: [2, 1, 0, 3], DEPTH_COMPONENT: [0, 0, 0] };
  const m = map[format];
  if (!m) throw new Error(`video texture format ${format} is not supported`);
  const n = Math.max(...m) + 1;
  const out = new Uint8Array(pixels * 4);
  for (let i = 0; i < pixels; i++) for (let c = 0; c < 4; c++) { const k = m[c]; out[i * 4 + c] = k === undefined ? 255 : k < 0 ? 0 : src[i * n + k]!; }
  return out;
}
