// Decodes an audio source and delivers PCM in the layout that the accessors of an MPEG_audio_spatial source describe.
import type { CircularBuffer } from '../buffer.ts';
import { LoopWindow } from '../maf.ts';
import type { BufferInfo, Feeder, TimeInfo } from '../maf.ts';
import { COMPONENTS, COMPONENT_BYTES } from '../../gltf/accessor.ts';
import { free } from '../../gltf/free.ts';

/** Whole tracks are kept, so decoded ones have 16 bits per sample and not 32. */
export interface Pcm { rate: number; channels: (Float32Array | Int16Array)[] }

export class AudioFeeder implements Feeder {
  readonly duration: number;
  primed = false;
  private readonly pcm: Pcm;
  private readonly buffer: CircularBuffer;
  private readonly infos: BufferInfo[];
  private window: LoopWindow | null = null;
  /** Samples delivered since the start; frames are contiguous over loops. */
  private position = 0;

  constructor(pcm: Pcm, buffer: CircularBuffer, infos: BufferInfo[]) {
    this.pcm = pcm;
    this.buffer = buffer;
    this.infos = infos;
    this.duration = pcm.channels[0]!.length / pcm.rate;
    const n = infos[0]!.count;
    if (infos.some((i) => i.count !== n)) throw new Error('the accessors of an audio buffer must have the same count');
  }

  start(time: TimeInfo): void {
    this.window = new LoopWindow(time, this.duration);
    this.position = 0;
    this.primed = false;
    this.buffer.clear();
  }

  pump(): void {
    const w = this.window;
    if (!w) return;
    const { rate, channels } = this.pcm;
    const first = Math.round(w.start * rate);
    const total = Math.round(w.span * rate);
    const n = this.infos[0]!.count;
    while (this.buffer.writable && (w.loop || this.position < total)) {
      const out = new DataView(new ArrayBuffer(Math.max(...this.infos.map((i) => i.byteLength))));
      let ch = 0;
      for (const info of this.infos) for (let c = 0; c < COMPONENTS[info.type]; c++, ch++) {
        const src = channels[ch];
        if (!src) continue;
        const unit = src instanceof Int16Array ? 1 / 32767 : 1;
        const at = info.offset + c * COMPONENT_BYTES[info.componentType]!;
        for (let i = 0; i < n; i++) {
          let k = this.position + i;
          if (w.loop) k %= total;
          else if (k >= total) break;
          const v = (src[first + k] ?? 0) * unit;
          if (info.componentType === 5126) out.setFloat32(at + i * info.stride, v, true);
          else out.setInt16(at + i * info.stride, Math.round(Math.max(-1, Math.min(1, v)) * 32767), true);
        }
      }
      this.buffer.writeFrame({ timestamp: w.start + this.position / rate, data: new Uint8Array(out.buffer) });
      this.position += n;
      this.primed = true;
    }
  }

  sync(position: number, playing: boolean): void {
    const w = this.window;
    if (!playing || !w || this.buffer.unread || !w.loop) return;
    const behind = position - (w.start + this.position / this.pcm.rate);
    const n = this.infos[0]!.count;
    if (behind > 0.5) this.position += Math.ceil((behind * this.pcm.rate) / n) * n;
  }

  stop(): void { /* Bounded by the circular buffer. */ }
  destroy(): void { this.window = null; }
}

let last: Promise<unknown> = Promise.resolve();

/** Sounds are decoded one after the other, because each takes many times the size of its file while that happens. `bytes` gives an array of its own. */
export function decodeAudio(bytes: () => Promise<Uint8Array>, rate: number): Promise<Pcm> {
  const p = last.then(async () => decode(await bytes(), rate));
  last = p.catch(() => undefined);
  return p;
}

/** The offline context resamples to the rate that the source asks for (Table 14, targetSampleRate). */
async function decode(bytes: Uint8Array, rate: number): Promise<Pcm> {
  const ctx = new OfflineAudioContext(1, 1, rate);
  const b = await ctx.decodeAudioData(bytes.buffer as ArrayBuffer);
  return { rate, channels: Array.from({ length: b.numberOfChannels }, (_, i) => {
    const f = b.getChannelData(i), out = new Int16Array(f.length);
    for (let k = 0; k < f.length; k++) out[k] = Math.round(Math.max(-1, Math.min(1, f[k]!)) * 32767);
    free(f);
    return out;
  }) };
}
