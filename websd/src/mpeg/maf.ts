// Media access function API (6.2). Interfaces and names follow the IDL of 6.2; additions are marked "websd".
import type { AccessorType } from '../gltf/types.ts';
import type { CircularBuffer } from './buffer.ts';

export type PipelineState = 'IDLE' | 'READY' | 'ACTIVE' | 'ERROR';

export type AttributeType =
  | 'ATTRIB_NORMAL' | 'ATTRIB_POSITION' | 'ATTRIB_COLOR' | 'ATTRIB_TEXCOORD' | 'ATTRIB_INDEX' | 'ATTRIB_TANGENT' | 'ATTRIB_WEIGHTS'
  | 'ATTRIB_JOINTS' | 'ATTRIB_PCM' | 'ATTRIB_METADATA';

export interface Track { track: string; codecs?: string; id: number; bufferId?: number }
export interface AlternativeLocation { mimeType: string; tracks: Track[]; uri: string; extraParams?: any }
export interface MediaInfo { name: string; alternatives: AlternativeLocation[] }

export interface TimeInfo {
  startTime: number;
  timeOffset: number;
  autoplay: boolean;
  loop: boolean;
  /** websd: MPEG_media.endTimeOffset, which the IDL leaves out. */
  endTimeOffset?: number;
}

/** What the data in a buffer is for. websd: tells the MAF which clause 7 sample format feeds the accessor. */
export type BufferRole = 'texture' | 'pcm' | 'correspondence' | 'pose' | 'weights' | 'animation-timing' | 'raw';

export interface BufferInfo {
  bufferId: number;
  handle: CircularBuffer | null;
  componentType: number;
  type: AccessorType;
  offset: number;
  stride: number;
  attributeType: AttributeType;
  outputMedia?: { width?: number; height?: number; format?: string; sampleRate?: number };
  /** websd: elements per frame, frame capacity in bytes, and where the timed accessor information header goes. */
  count: number;
  byteLength: number;
  role: BufferRole;
  header?: { offset: number; immutable: boolean; normalized: boolean };
  /** websd: MPEG_buffer_circular.tracks. */
  tracks?: number[];
}

export interface ViewInfo {
  pose: { position: [number, number, number]; orientation: [number, number, number, number] };
  camera: { type: 'PERSPECTIVE' | 'ORTHOGRAPHIC'; zNear: number; zFar: number; perspective?: { aspectRatio: number; yFov: number }; orthographic?: { xmag: number; ymag: number } };
  objectTransform: Float32Array;
}

export interface Pipeline {
  readonly buffers: CircularBuffer[];
  readonly state: PipelineState;
  onstatechange: ((s: PipelineState) => void) | null;
  initialize(mediaInfo: MediaInfo, bufferInfo: BufferInfo[]): Promise<void>;
  startFetching(timeInfo?: TimeInfo, viewInfo?: ViewInfo): void;
  updateView(viewInfo: ViewInfo): void;
  stopFetching(): void;
  destroy(): void;
  /** websd: duration of the selected media in seconds, known once READY. */
  readonly duration: number;
  /** websd: true when each buffer holds its first frame, so that playback can start (4.3, autoplayGroup). */
  readonly primed: boolean;
  readonly error: Error | null;
  /** websd: tells the pipeline where playback is, so that it can skip what is already too late. */
  sync(position: number, playing: boolean): void;
  readonly selected: AlternativeLocation | null;
}

export interface MediaFetcher {
  bytes(uri: string): Promise<Uint8Array>;
  /** As `bytes`, but nobody else gets the same array. */
  own(uri: string): Promise<Uint8Array>;
  url(uri: string): Promise<string>;
}

/** Turns one buffer's share of a media source into buffer frames. */
export interface Feeder {
  readonly duration: number;
  readonly primed: boolean;
  start(time: TimeInfo): void;
  pump(): void;
  sync(position: number, playing: boolean): void;
  stop(): void;
  destroy(): void;
}

export interface FeederContext {
  alternative: AlternativeLocation;
  buffer: CircularBuffer;
  /** Accessors that read this buffer. */
  infos: BufferInfo[];
  /** Tracks of the alternative that feed this buffer. */
  tracks: Track[];
  fetcher: MediaFetcher;
  fail(e: unknown): void;
}

export interface MediaHandler {
  name: string;
  supports(a: AlternativeLocation): boolean | Promise<boolean>;
  open(ctx: FeederContext): Promise<Feeder>;
}

class MafPipeline implements Pipeline {
  buffers: CircularBuffer[] = [];
  state: PipelineState = 'IDLE';
  onstatechange: ((s: PipelineState) => void) | null = null;
  error: Error | null = null;
  selected: AlternativeLocation | null = null;
  view: ViewInfo | null = null;
  private feeders: Feeder[] = [];
  private readonly handlers: MediaHandler[];
  private readonly fetcher: MediaFetcher;

  constructor(handlers: MediaHandler[], fetcher: MediaFetcher) { this.handlers = handlers; this.fetcher = fetcher; }

  get duration(): number { return this.feeders.reduce((d, f) => Math.max(d, f.duration), 0) || Infinity; }
  get primed(): boolean { return this.state === 'ACTIVE' && this.feeders.every((f) => f.primed); }

  private set(s: PipelineState): void {
    if (this.state === s) return;
    this.state = s;
    this.onstatechange?.(s);
  }

  private readonly fail = (e: unknown): void => {
    this.error = e instanceof Error ? e : new Error(String(e));
    for (const f of this.feeders) f.stop();
    this.set('ERROR');
  };

  async initialize(media: MediaInfo, infos: BufferInfo[]): Promise<void> {
    if (this.state !== 'IDLE') throw new Error(`initialize: the pipeline is ${this.state}, not IDLE`);
    if (!media.alternatives.length) throw new Error(`media "${media.name}" lists no alternatives`);
    const ids = [...new Set(infos.map((i) => i.bufferId))];
    this.buffers = ids.map((id) => {
      const own = infos.filter((i) => i.bufferId === id);
      const handle = own.find((i) => i.handle)?.handle;
      if (!handle) throw new Error(`buffer ${id} was not allocated`);
      return handle;
    });
    const reasons: string[] = [];
    // Alternatives carry the same content: take the first one that this browser can open (5.2.1).
    for (const alternative of media.alternatives) {
      try {
        const handler = await this.pick(alternative);
        if (!handler) { reasons.push(`${alternative.mimeType} is not supported`); continue; }
        const feeders: Feeder[] = [];
        for (const [k, id] of ids.entries()) {
          const own = infos.filter((i) => i.bufferId === id);
          // Some files number tracks that the alternative does not describe. Then the handler finds the right one in the file.
          const listed = alternative.tracks.length ? own[0]!.tracks : undefined;
          const tracks = listed ? listed.map((t) => alternative.tracks[t]).filter((t) => t !== undefined) : alternative.tracks;
          if (listed && tracks.length !== listed.length) throw new Error(`buffer ${id} refers to a track that the alternative does not list`);
          feeders.push(await handler.open({ alternative, buffer: this.buffers[k]!, infos: own, tracks, fetcher: this.fetcher, fail: this.fail }));
        }
        this.feeders = feeders;
        this.selected = alternative;
        this.set('READY');
        return;
      } catch (e) {
        reasons.push(`${alternative.uri}: ${(e as Error).message}`);
      }
    }
    this.fail(new Error(`media "${media.name}": ${reasons.join('; ')}`));
    throw this.error!;
  }

  private async pick(a: AlternativeLocation): Promise<MediaHandler | undefined> {
    for (const h of this.handlers) if (await h.supports(a)) return h;
    return undefined;
  }

  startFetching(time?: TimeInfo, view?: ViewInfo): void {
    if (this.state !== 'READY') throw new Error(`startFetching: the pipeline is ${this.state}, not READY`);
    if (view) this.view = view;
    // Without a start time, fetching resumes from the current point (Table 21, stopFetching).
    if (time) for (const f of this.feeders) f.start(time);
    for (const f of this.feeders) f.pump();
    this.set('ACTIVE');
  }

  updateView(view: ViewInfo): void { this.view = view; }

  sync(position: number, playing: boolean): void {
    if (this.state !== 'ACTIVE') return;
    for (const f of this.feeders) { f.sync(position, playing); f.pump(); }
  }

  stopFetching(): void {
    if (this.state !== 'ACTIVE') return;
    for (const f of this.feeders) f.stop();
    this.set('READY');
  }

  destroy(): void {
    for (const f of this.feeders) f.destroy();
    for (const b of this.buffers) b.free();
    this.feeders = [];
    this.buffers = [];
    this.set('IDLE');
  }
}

/** A media access function. Handlers registered later are asked first, so applications can add or replace media types. */
export class MediaAccessFunction {
  readonly handlers: MediaHandler[] = [];
  private readonly fetcher: MediaFetcher;
  constructor(fetcher: MediaFetcher) { this.fetcher = fetcher; }
  register(h: MediaHandler): void { this.handlers.unshift(h); }
  createPipeline(): Pipeline { return new MafPipeline(this.handlers, this.fetcher); }
}

/** Maps a continuous media position to a loop number and a time inside the source. */
export class LoopWindow {
  readonly start: number;
  readonly end: number;
  readonly loop: boolean;
  constructor(t: TimeInfo, duration: number) {
    this.start = t.timeOffset;
    this.end = Math.min(t.endTimeOffset ?? Infinity, duration);
    this.loop = t.loop && this.end > this.start;
  }
  get span(): number { return this.end - this.start; }
  locate(position: number): { pass: number; time: number } {
    if (!this.loop || position < this.end) return { pass: 0, time: position };
    const pass = Math.floor((position - this.start) / this.span + 1e-9);
    return { pass, time: position - pass * this.span };
  }
}
