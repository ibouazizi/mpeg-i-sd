import { entries, writeIsobmff } from '../../src/mpeg/isobmff-writer.ts';
import type { TrackInput } from '../../src/mpeg/isobmff-writer.ts';

/** Metadata track whose samples all last 1/fps seconds. */
export const track = (entry: Uint8Array, frames: Uint8Array[], fps: number, sync: (i: number) => boolean = () => true): TrackInput => ({ handler: 'meta', timescale: 1000, entry, samples: frames.map((data, i) => ({ data, duration: Math.round(1000 / fps), sync: sync(i) })) });
export const file = (...tracks: TrackInput[]): Uint8Array => writeIsobmff({ brands: ['isom', 'iso8', 'mp42'], tracks });
/** Raw buffer frames, described by the accessors. */
export const raw = (frames: Uint8Array[], fps: number): Uint8Array => file(track(entries.mett('application/octet-stream'), frames, fps));
export const floats = (...v: ArrayLike<number>[]): Uint8Array => { const f = new Float32Array(v.reduce((n, a) => n + a.length, 0)); let o = 0; for (const a of v) { f.set(a, o); o += a.length; } return new Uint8Array(f.buffer); };

export const lerp3 = (a: number[], b: number[], t: number): number[] => a.map((x, i) => x + (b[i]! - x) * t);
export const hsv = (h: number, s: number, v: number): number[] => [5, 3, 1].map((n) => { const k = (n + h * 6) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); });
export const yaw = (a: number): number[] => [0, Math.sin(a / 2), 0, Math.cos(a / 2)];
export const pitch = (a: number): number[] => [Math.sin(a / 2), 0, 0, Math.cos(a / 2)];
export const FLOOR = pitch(-Math.PI / 2);

/** Rotation of a camera at `eye` that looks at `target`. */
export function look(eye: number[], target: number[]): number[] {
  const d = [0, 1, 2].map((i) => target[i]! - eye[i]!), y = Math.atan2(-d[0]!, -d[2]!), p = Math.atan2(d[1]!, Math.hypot(d[0]!, d[2]!));
  const [sy, cy, sp, cp] = [Math.sin(y / 2), Math.cos(y / 2), Math.sin(p / 2), Math.cos(p / 2)];
  return [cy * sp, sy * cp, -sy * sp, cy * cp];
}
export { entries };
