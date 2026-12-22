// MPEG_media, MPEG_buffer_circular and the MAF: which buffers a scene needs, their pipelines, and the timelines of the media.
import { elementBytes, staticLayout } from '../gltf/accessor.ts';
import type { Gltf, GltfBuffer, MpegMediaItem } from '../gltf/types.ts';
import { CircularBuffer } from '../mpeg/buffer.ts';
import { MediaTimeline, startDueMedia } from '../mpeg/clock.ts';
import type { AttributeType, BufferInfo, BufferRole, MediaAccessFunction, MediaInfo, Pipeline, TimeInfo, ViewInfo } from '../mpeg/maf.ts';
import { isTimed, timedBufferIndex, timedHeaderLength } from '../mpeg/timed-accessor.ts';
import type { AccessorStore } from './store.ts';

export interface MediaEntry {
  index: number;
  item: MpegMediaItem;
  timeline: MediaTimeline;
  pipeline: Pipeline | null;
  buffers: GltfBuffer[];
  signature: string;
  error: string | null;
}

/** Collects the use of each timed accessor, which decides the format that the MAF has to deliver. */
export function accessorRoles(json: Gltf): Map<number, { role: BufferRole; attributeType: AttributeType; outputMedia?: BufferInfo['outputMedia'] }> {
  const out: ReturnType<typeof accessorRoles> = new Map();
  const set = (a: number | undefined, role: BufferRole, attributeType: AttributeType = 'ATTRIB_METADATA', outputMedia?: BufferInfo['outputMedia']): void => {
    if (a !== undefined) out.set(a, { role, attributeType, ...(outputMedia ? { outputMedia } : {}) });
  };
  for (const m of json.meshes ?? []) {
    for (const p of m.primitives) {
      for (const [name, a] of Object.entries(p.attributes)) {
        const kind = /^(NORMAL|POSITION|COLOR|TEXCOORD|TANGENT|WEIGHTS|JOINTS)/.exec(name)?.[1];
        set(a, 'raw', kind ? (`ATTRIB_${kind}` as AttributeType) : 'ATTRIB_METADATA');
      }
      set(p.indices, 'raw', 'ATTRIB_INDEX');
    }
    const l = m.extensions?.MPEG_mesh_linking;
    if (l) { set(l.correspondence, 'correspondence'); set(l.pose, 'pose'); set(l.weights, 'weights'); }
  }
  for (const t of json.textures ?? []) {
    const v = t.extensions?.MPEG_texture_video;
    if (v) set(v.accessor, 'texture', 'ATTRIB_METADATA', { width: v.width, height: v.height, format: v.format ?? 'RGB' });
  }
  for (const n of [...(json.nodes ?? []), ...(json.cameras ?? []), ...(json.scenes ?? [])]) {
    for (const s of n.extensions?.MPEG_audio_spatial?.sources ?? []) for (const a of s.accessors) set(a, 'pcm', 'ATTRIB_PCM', { sampleRate: s.targetSampleRate ?? 48000 });
  }
  for (const s of json.scenes ?? []) set(s.extensions?.MPEG_animation_timing?.accessor, 'animation-timing');
  return out;
}

/** The buffer descriptions that the Presentation Engine hands to the MAF (Table 22). */
export function bufferInfos(json: Gltf, buffer: number): BufferInfo[] {
  const roles = accessorRoles(json);
  const out: BufferInfo[] = [];
  for (const [i, a] of (json.accessors ?? []).entries()) {
    if (!isTimed(json, i) || timedBufferIndex(json, i) !== buffer) continue;
    const l = staticLayout(json, i);
    const ext = a.extensions!.MPEG_accessor_timed!;
    const immutable = ext.immutable ?? true;
    const r = roles.get(i) ?? { role: 'raw' as const, attributeType: 'ATTRIB_METADATA' as const };
    const view = json.bufferViews![a.bufferView!]!;
    const headerView = ext.bufferView === undefined ? undefined : json.bufferViews![ext.bufferView]!;
    if (headerView && headerView.byteLength < timedHeaderLength(immutable, a.componentType, a.type)) throw new Error(`accessor ${i}: bufferView ${ext.bufferView} is too small for the timed accessor information header`);
    out.push({
      bufferId: buffer, handle: null, componentType: l.componentType, type: l.type, offset: l.offset, stride: l.stride, count: l.count, ...r,
      byteLength: Math.max((view.byteOffset ?? 0) + view.byteLength, l.count ? l.offset + l.stride * (l.count - 1) + elementBytes(l.type, l.componentType) : 0, headerView ? (headerView.byteOffset ?? 0) + headerView.byteLength : 0),
      ...(headerView ? { header: { offset: headerView.byteOffset ?? 0, immutable, normalized: l.normalized } } : {}),
      ...(json.buffers![buffer]!.extensions!.MPEG_buffer_circular!.tracks ? { tracks: json.buffers![buffer]!.extensions!.MPEG_buffer_circular!.tracks! } : {}),
    });
  }
  return out;
}

/** Frames to allocate. `count` is a recommendation (Table 9); audio needs enough to schedule ahead of time. */
export function frameCount(recommended: number, infos: BufferInfo[]): number {
  const pcm = infos.find((i) => i.role === 'pcm');
  const ahead = pcm ? Math.ceil((0.5 * (pcm.outputMedia?.sampleRate ?? 48000)) / Math.max(1, pcm.count)) + 1 : 3;
  return Math.max(recommended, ahead);
}

export class MediaManager {
  entries: MediaEntry[] = [];
  private json: Gltf = { asset: { version: '2.0' } };
  private readonly store: AccessorStore;
  private readonly maf: MediaAccessFunction;
  private started = new WeakSet<MediaTimeline>();
  onended: ((index: number) => void) | null = null;
  onerror: ((message: string) => void) | null = null;

  constructor(store: AccessorStore, maf: MediaAccessFunction) { this.store = store; this.maf = maf; }

  /** Creates, keeps or removes pipelines so that they match the document. Media that did not change keep playing (4.3). */
  rebuild(json: Gltf): void {
    this.json = json;
    const items: MpegMediaItem[] = json.extensions?.MPEG_media?.media ?? [];
    const old = new Map(this.entries.map((e) => [e.item, e]));
    this.entries = items.map((item, index) => {
      const buffers = (json.buffers ?? []).filter((b) => b.extensions?.MPEG_buffer_circular?.media === index);
      const infos = buffers.map((b) => bufferInfos(json, json.buffers!.indexOf(b)));
      const { startTime: _s, ...fetched } = item;
      const signature = JSON.stringify([fetched, infos.map((l) => l.map(({ bufferId: _b, ...i }) => i))]);
      const e = old.get(item);
      if (e && e.signature === signature && buffers.every((b, i) => b === e.buffers[i])) {
        old.delete(item);
        e.index = index;
        return e;
      }
      if (e) { this.close(e); old.delete(item); }
      const entry: MediaEntry = { index, item, timeline: new MediaTimeline(item), pipeline: null, buffers, signature, error: null };
      if (e) { entry.timeline = e.timeline; entry.timeline.ready = false; }
      void this.open(entry, infos);
      return entry;
    });
    for (const e of old.values()) this.close(e);
  }

  private async open(e: MediaEntry, infos: BufferInfo[][]): Promise<void> {
    if (!infos.some((i) => i.length)) { e.timeline.ready = true; return; }
    const pipeline = (e.pipeline = this.maf.createPipeline());
    for (const [k, b] of e.buffers.entries()) {
      const buffer = new CircularBuffer(frameCount(b.extensions!.MPEG_buffer_circular!.count ?? 2, infos[k]!));
      for (const i of infos[k]!) i.handle = buffer;
      this.store.circular.set(b, { buffer, current: null, version: 0 });
    }
    pipeline.onstatechange = (s) => { if (s === 'ERROR') { e.error = pipeline.error!.message; this.onerror?.(`${e.item.name ?? `media ${e.index}`}: ${e.error}`); } };
    const media: MediaInfo = {
      name: e.item.name ?? `media ${e.index}`,
      alternatives: e.item.alternatives.map((a) => ({ mimeType: a.mimeType, uri: a.uri, extraParams: a.extraParams, tracks: (a.tracks ?? []).map((t, id) => ({ ...t, id })) })),
    };
    try {
      await pipeline.initialize(media, infos.flat());
      if (pipeline.state !== 'READY') return;
      e.timeline.duration = pipeline.duration;
      pipeline.startFetching(this.timeInfo(e));
    } catch { /* Reported through onstatechange. */ }
  }

  private timeInfo(e: MediaEntry): TimeInfo {
    const i = e.item;
    return { startTime: i.startTime ?? 0, timeOffset: i.startTimeOffset ?? 0, autoplay: i.autoplay ?? false, loop: i.loop ?? false, ...(i.endTimeOffset === undefined ? {} : { endTimeOffset: i.endTimeOffset }) };
  }

  private close(e: MediaEntry): void {
    e.pipeline?.destroy();
    for (const b of e.buffers) this.store.circular.delete(b);
  }

  /** One step of the presentation: starts due media, moves every buffer to its newest due frame, and refills the buffers. */
  update(now: number): void {
    for (const e of this.entries) if (e.pipeline) e.timeline.ready ||= e.pipeline.primed || e.pipeline.state === 'ERROR';
    // The scene waits for no broken media: an autoplayGroup starts without them.
    startDueMedia(this.entries.map((e) => e.timeline), now, this.started);
    for (const e of this.entries) {
      if (e.timeline.update(now)) this.onended?.(e.index);
      if (!e.pipeline || e.pipeline.state !== 'ACTIVE') continue;
      if (e.timeline.state !== 'waiting') {
        const p = e.timeline.position(now);
        for (const b of e.buffers) {
          const s = this.store.circular.get(b);
          if (!s || this.isAudio(b)) continue;
          const f = s.buffer.readDue(p);
          if (f) { s.current = f; s.version++; }
        }
      }
    }
  }

  /** Runs after rendering, so that no frame is overwritten while the renderer reads it. */
  refill(now: number): void {
    for (const e of this.entries) e.pipeline?.sync(e.timeline.position(now), e.timeline.state === 'playing');
  }

  private audio = new WeakMap<GltfBuffer, boolean>();
  isAudio(b: GltfBuffer): boolean {
    let a = this.audio.get(b);
    if (a === undefined) this.audio.set(b, (a = bufferInfos(this.json, this.json.buffers!.indexOf(b)).some((i) => i.role === 'pcm')));
    return a;
  }

  get(index: number): MediaEntry | undefined { return this.entries[index]; }

  /** Media controls of ACTION_MEDIA (Table 41) and of the `controls` property. */
  play(index: number, now: number): void {
    const e = this.entries[index];
    if (!e) return;
    if (e.timeline.state === 'paused') return e.timeline.resume(now);
    if (e.timeline.state === 'playing') return;
    if (e.timeline.state === 'ended') this.rewind(e);
    this.started.add(e.timeline);
    e.timeline.play(now);
  }
  pause(index: number, now: number): void { this.entries[index]?.timeline.pause(now); }
  resume(index: number, now: number): void { this.entries[index]?.timeline.resume(now); }
  stop(index: number): void {
    const e = this.entries[index];
    if (!e) return;
    this.started.add(e.timeline);
    e.timeline.stop();
    this.rewind(e);
  }
  private rewind(e: MediaEntry): void {
    if (e.pipeline?.state !== 'ACTIVE') return;
    e.pipeline.stopFetching();
    e.pipeline.startFetching(this.timeInfo(e));
  }

  /** Restarts everything from T0. */
  restart(): void {
    this.started = new WeakSet();
    for (const e of this.entries) {
      e.timeline.stop();
      for (const b of e.buffers) { const s = this.store.circular.get(b); if (s?.current) { s.current = null; s.version++; } }
      this.rewind(e);
    }
  }

  updateView(v: ViewInfo): void { for (const e of this.entries) e.pipeline?.updateView(v); }
  destroy(): void { for (const e of this.entries) this.close(e); this.entries = []; }
}
