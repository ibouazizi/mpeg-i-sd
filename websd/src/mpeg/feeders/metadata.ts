// Feeder for timed metadata tracks: clause 7.4 ('vcor'), 7.5 ('post'), 7.6 ('glat') and raw buffer frames ('mett').
import { COMPONENTS, COMPONENT_BYTES } from '../../gltf/accessor.ts';
import type { CircularBuffer } from '../buffer.ts';
import { sampleData } from '../isobmff.ts';
import type { IsoFile, Sample, Track } from '../isobmff.ts';
import { LoopWindow } from '../maf.ts';
import type { BufferInfo, Feeder, TimeInfo } from '../maf.ts';
import { encodeTimedHeader } from '../timed-accessor.ts';

/** Writes accessor elements, and the timed accessor information header when the accessor declares one, into a frame. */
export function packAccessor(frame: DataView, info: BufferInfo, count: number, value: (element: number, component: number) => number): void {
  const n = COMPONENTS[info.type];
  const b = COMPONENT_BYTES[info.componentType]!;
  if (!info.header && count !== info.count) throw new Error(`the sample holds ${count} elements but the accessor declares ${info.count} and has no information header`);
  for (let i = 0; i < count; i++) for (let c = 0; c < n; c++) {
    const p = info.offset + i * info.stride + c * b;
    const v = value(i, c);
    if (info.componentType === 5126) frame.setFloat32(p, v, true);
    else if (info.componentType === 5125) frame.setUint32(p, v, true);
    else if (info.componentType === 5123) frame.setUint16(p, v, true);
    else if (info.componentType === 5122) frame.setInt16(p, v, true);
    else frame.setUint8(p, v & 255);
  }
  if (info.header) {
    const { offset, immutable, normalized } = info.header;
    new Uint8Array(frame.buffer).set(encodeTimedHeader({
      timestampDelta: 0, ...(immutable ? {} : { format: { componentType: info.componentType, type: info.type, normalized } }), byteOffset: 0, count,
      max: [], min: [], bufferViewByteOffset: info.offset, bufferViewByteLength: info.stride * count, bufferViewByteStride: info.stride,
    }, info), offset);
  }
}

/** Converts one track sample into the frame layout that the accessors describe (6.2: the pipeline shall match the buffer format). */
export function convertSample(track: Track, data: Uint8Array, infos: BufferInfo[]): Uint8Array {
  const { type } = track.entry;
  if (type === 'glat') {
    // Animation samples vary in size, while the accessor covers the longest one. The syntax itself tells where a sample ends.
    const size = Math.max(...infos.map((i) => i.byteLength));
    if (data.byteLength >= size) return data;
    const padded = new Uint8Array(size);
    padded.set(data);
    return padded;
  }
  if (type !== 'vcor' && type !== 'post') return data;
  const d = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const out = new DataView(new ArrayBuffer(Math.max(...infos.map((i) => i.byteLength))));
  for (const info of infos) {
    if (type === 'vcor' && info.role === 'correspondence') {
      const p = track.entry.precision!;
      const want = p === 1 ? 5121 : p === 2 ? 5123 : 5125;
      if (info.componentType !== want) throw new Error(`vcor precision ${p} needs componentType ${want}, the accessor has ${info.componentType} (7.4.4)`);
      packAccessor(out, info, d.getUint32(0), (i) => { let v = 0; for (let k = 0; k < p; k++) v = v * 256 + d.getUint8(4 + i * p + k); return v; });
    } else if (type === 'post') {
      const nodes = track.entry.nodeIndices!.length;
      if (info.role === 'pose') packAccessor(out, info, nodes, (i, c) => d.getFloat32((i * 16 + c) * 4));
      else if (info.role === 'weights') packAccessor(out, info, track.entry.morphTargets!, (i) => d.getFloat32((nodes * 16 + i) * 4));
    }
  }
  return new Uint8Array(out.buffer);
}

const trackFor = (tracks: Track[], infos: BufferInfo[]): Track | undefined => {
  const want: Record<string, string> = { correspondence: 'vcor', pose: 'post', weights: 'post', 'animation-timing': 'glat' };
  return tracks.find((t) => infos.some((i) => want[i.role] === t.entry.type)) ?? tracks.find((t) => t.entry.type === 'mett') ?? tracks[0];
};

export class MetadataFeeder implements Feeder {
  readonly duration: number;
  primed = false;
  readonly track: Track;
  private readonly file: IsoFile;
  private readonly buffer: CircularBuffer;
  private readonly infos: BufferInfo[];
  private window: LoopWindow | null = null;
  private cursor = 0;
  private pass = 0;
  private running = false;
  /** The first sample delivered after a start or a jump may be a redundant one; later ones are skipped (7.7). */
  private entry = true;

  constructor(file: IsoFile, tracks: Track[], buffer: CircularBuffer, infos: BufferInfo[]) {
    const track = trackFor(tracks, infos);
    if (!track) throw new Error('the file has no metadata track for this buffer');
    this.file = file;
    this.track = track;
    this.buffer = buffer;
    this.infos = infos;
    this.duration = track.duration;
  }

  start(time: TimeInfo): void {
    this.window = new LoopWindow(time, this.duration);
    this.buffer.clear();
    this.primed = false;
    this.seek(time.timeOffset);
  }

  private seek(position: number): void {
    const { pass, time } = this.window!.locate(position);
    const s = this.track.samples;
    let i = s.findIndex((x) => x.pts + x.duration > time + 1e-6);
    if (i < 0) i = s.length;
    this.cursor = i;
    this.pass = pass;
    this.entry = true;
  }

  private next(): Sample | null {
    const w = this.window!;
    for (;;) {
      const s = this.track.samples[this.cursor];
      if (s && s.pts < w.end - 1e-6) return s;
      if (!w.loop) return null;
      this.pass++;
      this.cursor = Math.max(0, this.track.samples.findIndex((x) => x.pts + x.duration > w.start + 1e-6));
      this.entry = true;
    }
  }

  pump(): void {
    if (!this.window) return;
    this.running = true;
    while (this.buffer.writable) {
      const s = this.next();
      if (!s) break;
      this.cursor++;
      if (s.redundant && !this.entry) continue;
      this.entry = false;
      const w = this.window;
      this.buffer.writeFrame({ timestamp: Math.max(s.pts, w.start) + this.pass * (w.loop ? w.span : 0), data: convertSample(this.track, sampleData(this.file, s), this.infos) });
      this.primed = true;
    }
    // A track that is empty in this window must not hold back an autoplayGroup.
    if (!this.primed && !this.next()) this.primed = true;
  }

  sync(position: number, playing: boolean): void {
    if (!playing || !this.running || !this.window) return;
    const last = this.buffer.frames.reduce((m, f) => Math.max(m, f?.timestamp ?? -Infinity), -Infinity);
    if (this.buffer.unread === 0 && last < position - 1 && this.next()) this.seek(position);
  }

  stop(): void { this.running = false; }
  destroy(): void { this.window = null; }
}
