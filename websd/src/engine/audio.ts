// Plays the sources of MPEG_audio_spatial (5.4) with Web Audio, fed by the PCM frames of the circular buffers.
import { m4, v3 } from '../math/math.ts';
import type { Mat4, Vec3 } from '../math/math.ts';
import type { Gltf, GltfBuffer, MpegAudioSource, MpegAudioSpatial, MpegReverb } from '../gltf/types.ts';
import { readTimed, timedBufferIndex } from '../mpeg/timed-accessor.ts';
import { db, distanceGain, hoaMatrix, impulseResponse, SPEAKERS } from './acoustics.ts';
import type { NodeState } from './graph.ts';
import type { MediaEntry } from './media.ts';
import type { SceneRuntime } from './runtime.ts';

const AHEAD = 0.25;

interface Chunk { timestamp: number; channels: Float32Array[]; node: AudioBufferSourceNode | null; end: number }
interface Voice {
  key: string; source: MpegAudioSource; node: NodeState | null; buffer: GltfBuffer; media: MediaEntry; input: GainNode; gain: GainNode; panners: PannerNode[]; reverb: GainNode[]; nodes: AudioNode[];
  queue: Chunk[]; nextAt: number; level: number; distance: number;
}
interface ReverbUnit { signature: string; input: DelayNode; convolver: ConvolverNode; output: GainNode }

export type Listening = 'headphones' | 'loudspeakers';
export interface VoiceStatus { id: number; type: string; gain: number; distance: number; playing: boolean }

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private voices = new Map<string, Voice>();
  private units = new Map<number, ReverbUnit>();
  private volume = 1;
  private model: PanningModelType = 'HRTF';
  onerror: ((m: string) => void) | null = null;
  private reported = new Set<string>();

  /** Browsers only start audio after a user gesture. Call this from an event handler. */
  async unlock(): Promise<void> {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      const limit = this.ctx.createDynamicsCompressor();
      limit.threshold.value = -3;
      limit.ratio.value = 12;
      this.master.connect(limit).connect(this.ctx.destination);
    }
    await this.ctx.resume();
  }

  get running(): boolean { return this.ctx?.state === 'running'; }
  setVolume(v: number): void { this.volume = v; if (this.master && this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02); }

  /** Headphones get the filters of a human head (HRTF). Through loudspeakers these are barely heard for low notes, so there the levels of left and right give the direction. */
  get listening(): Listening { return this.model === 'HRTF' ? 'headphones' : 'loudspeakers'; }
  set listening(l: Listening) {
    this.model = l === 'headphones' ? 'HRTF' : 'equalpower';
    for (const v of this.voices.values()) for (const p of v.panners) p.panningModel = this.model;
  }

  private report(m: string): void { if (!this.reported.has(m)) { this.reported.add(m); this.onerror?.(m); } }

  static sources(json: Gltf, graph: NodeState[], scene: number): { source: MpegAudioSource; node: NodeState | null }[] {
    const own = (e: any): MpegAudioSource[] => (e?.MPEG_audio_spatial as MpegAudioSpatial | undefined)?.sources ?? [];
    return [
      ...graph.filter((n) => n.inScene).flatMap((node) => [...own(node.json.extensions), ...own(json.cameras?.[node.json.camera ?? -1]?.extensions)].map((source) => ({ source, node }))),
      ...own(json.scenes?.[scene]?.extensions).map((source) => ({ source, node: null })),
    ];
  }

  private reverbs(json: Gltf, scene: number): MpegReverb[] {
    return [json.extensions, json.scenes?.[scene]?.extensions, ...(json.nodes ?? []).map((n) => n.extensions)].flatMap((e) => (e?.MPEG_audio_spatial as MpegAudioSpatial | undefined)?.reverbs ?? []);
  }

  private unit(r: MpegReverb): ReverbUnit {
    const ctx = this.ctx!;
    const signature = JSON.stringify(r);
    const old = this.units.get(r.id);
    if (old?.signature === signature) return old;
    old?.output.disconnect();
    const input = ctx.createDelay(Math.max(1, (r.predelay ?? 0) + 0.1));
    input.delayTime.value = r.predelay ?? 0;
    const convolver = ctx.createConvolver();
    convolver.normalize = false;
    const ir = impulseResponse(r, ctx.sampleRate);
    const b = ctx.createBuffer(2, ir[0]!.length, ctx.sampleRate);
    ir.forEach((c, i) => b.copyToChannel(c as Float32Array<ArrayBuffer>, i));
    convolver.buffer = b;
    const output = ctx.createGain();
    input.connect(convolver).connect(output).connect(this.master!);
    const u = { signature, input, convolver, output };
    this.units.set(r.id, u);
    return u;
  }

  private panner(p: Vec3): PannerNode {
    // The distance gain follows Annex D and is applied before, so the panner only adds the direction.
    const n = new PannerNode(this.ctx!, { panningModel: this.model, distanceModel: 'linear', rolloffFactor: 0 });
    place(n, p, this.ctx!.currentTime, true);
    return n;
  }

  private voice(key: string, source: MpegAudioSource, node: NodeState | null, rt: SceneRuntime): Voice | null {
    const ctx = this.ctx!;
    const { json } = rt;
    const buffer = json.buffers![timedBufferIndex(json, source.accessors[0]!)]!;
    const media = rt.media.get(buffer.extensions!.MPEG_buffer_circular!.media);
    if (!media) return null;
    const input = ctx.createGain(), gain = ctx.createGain();
    input.gain.value = db(source.pregain ?? 0);
    gain.gain.value = 0;
    input.connect(gain);
    const nodes: AudioNode[] = [input, gain];
    let panners: PannerNode[];
    if (source.type === 'HOA') {
      const split = ctx.createChannelSplitter(4);
      gain.channelCount = 4; gain.channelCountMode = 'explicit'; gain.channelInterpretation = 'discrete';
      input.channelCount = 4; input.channelCountMode = 'explicit'; input.channelInterpretation = 'discrete';
      gain.connect(split);
      nodes.push(split);
      const matrix = hoaMatrix();
      panners = SPEAKERS.map((s, i) => {
        const p = this.panner(s);
        for (let c = 0; c < 4; c++) { const g = ctx.createGain(); g.gain.value = matrix[i]![c]!; split.connect(g, c); g.connect(p); nodes.push(g); }
        p.connect(this.master!);
        return p;
      });
    } else {
      const p = this.panner([0, 0, 0]);
      gain.connect(p).connect(this.master!);
      panners = [p];
    }
    const units = this.reverbs(json, rt.scene);
    const reverb = (source.reverbFeed ?? []).flatMap((id, i) => {
      const r = units.find((u) => u.id === id);
      if (!r) { this.report(`audio source ${source.id}: reverb ${id} does not exist`); return []; }
      const g = ctx.createGain();
      g.gain.value = db(source.reverbFeedGain?.[i] ?? 0);
      // The diffuse field does not depend on the distance to the source, so the feed is taken before the distance gain.
      input.connect(g).connect(this.unit(r).input);
      nodes.push(g);
      return [g];
    });
    return { key, source, node, buffer, media, input, gain, panners, reverb, nodes, queue: [], nextAt: 0, level: 0, distance: 0 };
  }

  private drop(v: Voice): void {
    for (const c of v.queue) stop(c);
    for (const n of [...v.nodes, ...v.panners]) n.disconnect();
    this.voices.delete(v.key);
  }

  /** One step per rendered frame. `view` is the pose of the user, used when the scene has no listener node. */
  update(rt: SceneRuntime, view: Mat4): void {
    const { ctx } = this;
    if (!ctx || ctx.state !== 'running') { this.drain(rt); return; }
    const now = rt.clock.now;
    const list = AudioEngine.sources(rt.json, rt.graph.nodes, rt.scene);
    const seen = new Set<string>();
    const listener = rt.graph.nodes.find((n) => n.inScene && (n.json.extensions?.MPEG_audio_spatial as MpegAudioSpatial | undefined)?.listener);
    // A listener at or below a camera moves with it (5.4.1.1). The user is that camera, wherever the view comes from. Without any listener, they hear from the eye point.
    let camera = listener ?? null;
    while (camera && camera.json.camera === undefined) camera = camera.parent;
    const ear = !listener ? view : camera ? m4.mul(view, m4.mul(m4.invert(camera.world), listener.world)) : listener.world;
    this.listen(ear);
    const at = m4.pos(ear);
    for (const { source, node } of list) {
      const key = `${node?.index ?? 'scene'}|${JSON.stringify(source)}`;
      seen.add(key);
      let v = this.voices.get(key);
      if (v && (!rt.store.circular.has(v.buffer) || !rt.media.entries.includes(v.media))) { this.drop(v); v = undefined; }
      if (!v) { const made = this.voice(key, source, node, rt); if (!made) continue; this.voices.set(key, (v = made)); }
      this.place(v, ear, at);
      this.feed(v, rt, now);
    }
    for (const v of this.voices.values()) if (!seen.has(v.key)) this.drop(v);
  }

  /** Frames that cannot be heard are still read, so that the buffers keep moving with the timeline. */
  private drain(rt: SceneRuntime): void {
    for (const e of rt.media.entries) for (const b of e.buffers) if (rt.media.isAudio(b) && e.timeline.state === 'playing') rt.store.circular.get(b)?.buffer.readDue(e.timeline.position(rt.clock.now));
  }

  private listen(m: Mat4): void {
    const l = this.ctx!.listener;
    const p = m4.pos(m), f = v3.norm(m4.dir(m, [0, 0, -1])), u = v3.norm(m4.dir(m, [0, 1, 0]));
    if (l.positionX) {
      const t = this.ctx!.currentTime;
      for (const [a, x] of [[l.positionX, p[0]], [l.positionY, p[1]], [l.positionZ, p[2]], [l.forwardX, f[0]], [l.forwardY, f[1]], [l.forwardZ, f[2]], [l.upX, u[0]], [l.upY, u[1]], [l.upZ, u[2]]] as const) a.setTargetAtTime(x, t, 0.02);
    } else { l.setPosition(...p); l.setOrientation(...f, ...u); }
  }

  private place(v: Voice, ear: Mat4, at: Vec3): void {
    const { source, node } = v;
    const t = this.ctx!.currentTime;
    const active = node ? node.active : true;
    let g = active ? 1 : 0;
    if (source.type === 'HOA') {
      // HOA sources ignore the position of their node and only follow rotations: the loudspeakers surround the listener.
      SPEAKERS.forEach((s, i) => place(v.panners[i]!, v3.add(at, node ? v3.norm(m4.dir(node.world, s)) : s), t));
    } else {
      const p = node ? m4.pos(node.world) : at;
      v.distance = v3.dist(p, at);
      if (source.attenuation === 'custom') this.report(`audio source ${source.id}: custom attenuation functions have no effect`);
      g *= distanceGain(source.attenuation, v.distance, source.referenceDistance ?? 1, source.attenuationParameters);
      // A source right at the ear has no direction.
      place(v.panners[0]!, v.distance < 1e-3 ? v3.add(at, m4.dir(ear, [0, 0, -0.01])) : p, t);
    }
    v.level = g;
    v.gain.gain.setTargetAtTime(g, t, 0.03);
    for (const [i, r] of v.reverb.entries()) r.gain.setTargetAtTime(active ? db(source.reverbFeedGain?.[i] ?? 0) : 0, t, 0.05);
  }

  private feed(v: Voice, rt: SceneRuntime, now: number): void {
    const ctx = this.ctx!;
    const state = rt.store.circular.get(v.buffer);
    const { timeline } = v.media;
    if (!state) return;
    const speed = Math.min(2, Math.max(0.5, v.source.playbackSpeed ?? 1));
    const at = timeline.startOffset + (timeline.position(now) - timeline.startOffset) * speed;
    if (timeline.state !== 'playing' || !rt.clock.running) {
      // Keep what was not heard yet, to continue from there.
      for (const c of v.queue) stop(c);
      v.nextAt = 0;
      if (timeline.state === 'waiting') v.queue = [];
      return;
    }
    const rate = v.source.targetSampleRate ?? 48000;
    const length = (c: Chunk): number => c.channels[0]!.length / rate;
    // A jump back means that the media started again.
    if (v.queue[0] && v.queue[0].timestamp > at + 2) { for (const c of v.queue) stop(c); v.queue = []; v.nextAt = 0; }
    v.queue = v.queue.filter((c) => c.timestamp + length(c) > at - 0.05);
    while (true) {
      const last = v.queue.at(-1);
      if (last && last.timestamp + length(last) > at + AHEAD * speed) break;
      const f = state.buffer.peek();
      if (!f) break;
      state.buffer.readFrame();
      const channels = v.source.accessors.flatMap((a) => {
        const { data, layout } = readTimed(rt.json, a, f.data);
        const n = layout.type === 'SCALAR' ? 1 : Number(layout.type.at(-1));
        const scale = layout.componentType === 5122 ? 1 / 32768 : 1;
        return Array.from({ length: n }, (_, c) => Float32Array.from({ length: layout.count }, (_x, i) => data[i * n + c]! * scale));
      });
      const c: Chunk = { timestamp: f.timestamp, channels, node: null, end: 0 };
      if (c.timestamp + length(c) > at) v.queue.push(c);
    }
    for (const c of v.queue) {
      if (c.node) continue;
      const ideal = ctx.currentTime + (c.timestamp - at) / speed;
      // Consecutive chunks join without a gap. The clock of the scene only takes over when both drift apart.
      const start = v.nextAt && Math.abs(v.nextAt - ideal) < 0.06 ? v.nextAt : ideal;
      const skip = Math.max(0, ctx.currentTime - start) * speed;
      const channels = v.source.type === 'HOA' ? c.channels.slice(0, 4) : c.channels.slice(0, 1);
      if (skip >= length(c)) { c.end = 0; continue; }
      const b = ctx.createBuffer(channels.length, channels[0]!.length, rate);
      channels.forEach((x, i) => b.copyToChannel(x as Float32Array<ArrayBuffer>, i));
      const n = new AudioBufferSourceNode(ctx, { buffer: b, playbackRate: speed });
      n.connect(v.input);
      n.start(Math.max(ctx.currentTime, start), skip);
      c.node = n;
      c.end = v.nextAt = start + length(c) / speed;
    }
  }

  status(): VoiceStatus[] { return [...this.voices.values()].map((v) => ({ id: v.source.id, type: v.source.type, gain: v.level, distance: v.distance, playing: v.queue.some((c) => c.node) })); }

  /** Forgets the scene. The context stays unlocked. */
  clear(): void {
    for (const v of this.voices.values()) this.drop(v);
    for (const u of this.units.values()) u.output.disconnect();
    this.units.clear();
    this.reported.clear();
  }
}

function stop(c: Chunk): void { if (c.node) { try { c.node.stop(); } catch { /* It has already ended. */ } c.node.disconnect(); c.node = null; } }

function place(p: PannerNode, at: Vec3, t: number, now = false): void {
  for (const [a, x] of [[p.positionX, at[0]], [p.positionY, at[1]], [p.positionZ, at[2]]] as const) if (now) a.value = x; else a.setTargetAtTime(x, t, 0.02);
}
