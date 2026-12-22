// Video feeders. VideoFeeder decodes ISOBMFF tracks with WebCodecs; ElementFeeder uses a video element, for other containers
// and for the real-time streams of Annex C.
import type { CircularBuffer } from '../buffer.ts';
import { sampleData } from '../isobmff.ts';
import type { IsoFile, Track } from '../isobmff.ts';
import { LoopWindow } from '../maf.ts';
import type { BufferInfo, Feeder, TimeInfo } from '../maf.ts';

export type PlanarLayout = 'NV12' | 'I420';

/** 4:2:0 YCbCr formats of MPEG_texture_video, named as in Vulkan 1.3 (Table 11). */
export function planarLayout(format: string | undefined): PlanarLayout | null {
  const f = (format ?? '').replace(/^VK_FORMAT_/, '');
  if (f === 'G8_B8R8_2PLANE_420_UNORM') return 'NV12';
  if (f === 'G8_B8_R8_3PLANE_420_UNORM') return 'I420';
  return null;
}

/** Arrays of one size that are used again and again. A video would otherwise leave many megabytes behind every second. */
class Pool {
  private spare: Uint8Array[] = [];
  take(size: number): Uint8Array { const a = this.spare.pop(); return a?.length === size ? a : new Uint8Array(size); }
  readonly give = (a: Uint8Array): void => { if (this.spare.length < 4) this.spare.push(a); };
}

/** Copies a decoded picture into tightly packed planes in the layout that the scene description asks for. */
async function copyPlanes(frame: VideoFrame, want: PlanarLayout, pool: Pool): Promise<Uint8Array> {
  if (frame.format !== 'NV12' && frame.format !== 'I420') throw new Error(`the decoder delivers ${frame.format ?? 'an opaque format'}, which cannot be read as 4:2:0 planes`);
  const { width: w, height: h } = frame.visibleRect!;
  const cw = (w + 1) >> 1, ch = (h + 1) >> 1;
  const src = pool.take(w * h + 2 * cw * ch);
  await frame.copyTo(src, { layout: frame.format === 'NV12' ? [{ offset: 0, stride: w }, { offset: w * h, stride: cw * 2 }] : [{ offset: 0, stride: w }, { offset: w * h, stride: cw }, { offset: w * h + cw * ch, stride: cw }] });
  if (frame.format === want) return src;
  const out = pool.take(src.length);
  out.set(src.subarray(0, w * h));
  const n = cw * ch, p = w * h;
  if (want === 'NV12') for (let i = 0; i < n; i++) { out[p + 2 * i] = src[p + i]!; out[p + 2 * i + 1] = src[p + n + i]!; }
  else for (let i = 0; i < n; i++) { out[p + i] = src[p + 2 * i]!; out[p + n + i] = src[p + 2 * i + 1]!; }
  pool.give(src);
  return out;
}

const EMPTY = new Uint8Array(0);
const MAX_IN_FLIGHT = 12;

export class VideoFeeder implements Feeder {
  readonly duration: number;
  primed = false;
  private readonly file: IsoFile;
  private readonly track: Track;
  private readonly buffer: CircularBuffer;
  private readonly planar: PlanarLayout | null;
  private readonly fail: (e: unknown) => void;
  private decoder: VideoDecoder | null = null;
  private window: LoopWindow | null = null;
  private cursor = 0;
  private pass = 0;
  private inFlight = 0;
  private flushed = false;
  private decoded: { timestamp: number; data: Uint8Array; width: number; height: number; image?: VideoFrame }[] = [];
  private chain: Promise<void> = Promise.resolve();
  private readonly pool = new Pool();
  /** Increases on every restart, so that late output of a previous run is dropped. */
  private run = 0;

  private constructor(file: IsoFile, track: Track, buffer: CircularBuffer, infos: BufferInfo[], fail: (e: unknown) => void) {
    this.file = file;
    this.track = track;
    this.buffer = buffer;
    this.planar = planarLayout(infos[0]?.outputMedia?.format);
    this.duration = track.duration;
    this.fail = fail;
  }

  private get config(): VideoDecoderConfig {
    const e = this.track.entry;
    return {
      codec: e.codec, codedWidth: e.width!, codedHeight: e.height!, optimizeForLatency: true,
      // Planes can only be read back from software-decoded pictures on some platforms.
      hardwareAcceleration: this.planar ? 'prefer-software' : 'no-preference', ...(e.description ? { description: e.description } : {}),
    };
  }

  static async open(file: IsoFile, track: Track, buffer: CircularBuffer, infos: BufferInfo[], fail: (e: unknown) => void): Promise<VideoFeeder> {
    const f = new VideoFeeder(file, track, buffer, infos, fail);
    if (!(await VideoDecoder.isConfigSupported(f.config)).supported) throw new Error(`codec ${track.entry.codec} is not supported`);
    return f;
  }

  start(time: TimeInfo): void {
    this.window = new LoopWindow(time, this.duration);
    this.primed = false;
    this.buffer.clear();
    this.seek(time.timeOffset);
  }

  private seek(position: number): void {
    const { pass, time } = this.window!.locate(position);
    const s = this.track.samples;
    let i = 0;
    for (let k = 0; k < s.length; k++) if (s[k]!.sync && s[k]!.pts <= time + 1e-6) i = k;
    this.cursor = i;
    this.pass = pass;
    this.reset(position);
  }

  private reset(from: number): void {
    this.run++;
    if (this.decoder && this.decoder.state !== 'closed') this.decoder.close();
    for (const d of this.decoded) d.image?.close();
    this.decoded = [];
    this.inFlight = 0;
    this.flushed = false;
    this.chain = Promise.resolve();
    const run = this.run;
    const w = this.window!;
    this.decoder = new VideoDecoder({
      output: (frame) => {
        if (run !== this.run) return frame.close();
        const t = frame.timestamp / 1e6;
        const end = w.loop ? Infinity : w.end;
        const half = this.track.samples[0]!.duration / 2;
        // Pictures decoded only to reach the start point are not presented.
        if (t + half < from || t >= end - 1e-6) { this.inFlight--; frame.close(); this.pump(); return; }
        const { width, height } = frame.visibleRect!;
        if (!this.planar) { this.inFlight--; this.decoded.push({ timestamp: t, data: EMPTY, width, height, image: frame }); this.pump(); return; }
        this.chain = this.chain.then(async () => {
          const data = await copyPlanes(frame, this.planar!, this.pool);
          frame.close();
          if (run !== this.run) return;
          this.inFlight--;
          this.decoded.push({ timestamp: t, data, width, height });
          this.pump();
        }).catch((e: unknown) => { frame.close(); if (run === this.run) this.fail(e); });
      },
      error: (e) => { if (run === this.run) this.fail(e); },
    });
    this.decoder.configure(this.config);
  }

  pump(): void {
    const w = this.window;
    if (!w || !this.decoder || this.decoder.state !== 'configured') return;
    while (this.decoded.length && this.buffer.writable) {
      const d = this.decoded.shift()!;
      this.buffer.writeFrame({ timestamp: d.timestamp, data: d.data, extraFrameInfo: { width: d.width, height: d.height }, ...(d.image ? { image: d.image } : { ondrop: this.pool.give }) });
      this.primed = true;
    }
    const s = this.track.samples;
    while (this.inFlight < MAX_IN_FLIGHT && this.decoded.length < 2 && !this.flushed) {
      let next = s[this.cursor];
      // Samples are in decoding order, so stop at the first sync sample after the end of the window.
      if (!next || (next.sync && next.pts >= w.end - 1e-6)) {
        if (!w.loop) { this.flushed = true; const run = this.run; this.decoder.flush().then(() => { if (run === this.run) this.pump(); }, () => undefined); return; }
        this.pass++;
        this.cursor = 0;
        for (let k = 0; k < s.length; k++) if (s[k]!.sync && s[k]!.pts <= w.start + 1e-6) this.cursor = k;
        next = s[this.cursor]!;
      }
      this.cursor++;
      if (w.loop && (next.pts >= w.end - 1e-6 || next.pts < w.start - 1e-6)) {
        // Outside the loop window. Such a sample may still be a reference picture, so it is decoded but presented in no pass.
        if (next.pts >= w.end - 1e-6) continue;
      }
      this.inFlight++;
      this.decoder.decode(new EncodedVideoChunk({
        type: next.sync ? 'key' : 'delta', timestamp: Math.round((next.pts + this.pass * (w.loop ? w.span : 0)) * 1e6), duration: Math.round(next.duration * 1e6),
        data: sampleData(this.file, next),
      }));
    }
  }

  sync(position: number, playing: boolean): void {
    if (!playing || !this.primed || !this.window) return;
    const last = this.buffer.frames.reduce((m, f) => Math.max(m, f?.timestamp ?? -Infinity), -Infinity);
    // More than a second behind, for example after the tab was hidden: continue at the current position.
    if (this.buffer.unread === 0 && last < position - 1 && (this.window.loop || position < this.window.end)) this.seek(position);
  }

  stop(): void { /* The circular buffer limits how far decoding runs ahead. */ }

  destroy(): void {
    this.run++;
    if (this.decoder && this.decoder.state !== 'closed') this.decoder.close();
    for (const d of this.decoded) d.image?.close();
    this.decoded = [];
    this.window = null;
  }
}

export class ElementFeeder implements Feeder {
  primed = false;
  readonly video: HTMLVideoElement;
  private readonly buffer: CircularBuffer;
  private readonly live: boolean;
  private window: LoopWindow | null = null;
  private last = -Infinity;
  private alive = true;

  private constructor(video: HTMLVideoElement, buffer: CircularBuffer, live: boolean) { this.video = video; this.buffer = buffer; this.live = live; }

  get duration(): number { return Number.isFinite(this.video.duration) ? this.video.duration : Infinity; }

  static async open(src: string | MediaStream, buffer: CircularBuffer): Promise<ElementFeeder> {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.crossOrigin = 'anonymous';
    v.preload = 'auto';
    await new Promise<void>((ok, no) => {
      v.onloadeddata = () => ok();
      v.onerror = () => no(new Error(v.error?.message || 'the browser cannot play this media'));
      if (typeof src === 'string') v.src = src; else { v.srcObject = src; void v.play(); }
    });
    const f = new ElementFeeder(v, buffer, typeof src !== 'string');
    const tick = (): void => {
      if (!f.alive) return;
      f.capture();
      v.requestVideoFrameCallback(tick);
    };
    v.requestVideoFrameCallback(tick);
    return f;
  }

  start(time: TimeInfo): void {
    this.window = new LoopWindow(time, this.duration);
    this.buffer.clear();
    this.last = -Infinity;
    this.primed = false;
    if (!this.live) this.video.currentTime = time.timeOffset;
    this.capture();
  }

  /** The element has its own clock, so the frame it shows is always due: only its time stamp is passed on. */
  private position = 0;
  private capture(): void {
    if (!this.window || this.video.readyState < 2) return;
    const t = this.primed ? this.position : this.window.start;
    if (t <= this.last) return;
    this.last = t;
    this.buffer.writeFrame({ timestamp: t, data: EMPTY, extraFrameInfo: { width: this.video.videoWidth, height: this.video.videoHeight }, image: this.video });
    this.primed = true;
  }

  pump(): void { if (!this.primed) this.capture(); }

  sync(position: number, playing: boolean): void {
    this.position = position;
    if (this.live || !this.window) return;
    if (playing && this.video.paused) void this.video.play().catch(() => undefined);
    if (!playing && !this.video.paused) this.video.pause();
    const { time } = this.window.locate(position);
    if (Math.abs(this.video.currentTime - time) > 0.25 && !this.video.seeking) this.video.currentTime = time;
  }

  stop(): void { if (!this.live) this.video.pause(); }
  destroy(): void { this.alive = false; this.video.pause(); this.video.removeAttribute('src'); this.video.srcObject = null; }
}
