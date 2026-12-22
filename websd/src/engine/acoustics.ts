// Signal processing of MPEG_audio_spatial that does not need Web Audio: distance gains (Annex D), reverberation and HOA decoding.
import type { MpegAudioSource, MpegReverb } from '../gltf/types.ts';

export const db = (x: number): number => 10 ** (x / 20);

/**
 * Distance attenuation of Annex D. `parameters` holds the maximum distance and the roll factor, with
 * the defaults of OpenAL, which Annex D refers to. Where a function has no value,
 * the gain is 1. "custom" is outside the scope of the standard and has no effect.
 */
export function distanceGain(kind: MpegAudioSource['attenuation'], d: number, reference = 1, parameters: number[] = []): number {
  const [max = 3.4e38, roll = 1] = parameters;
  const x = Math.min(max, Math.max(d, reference));
  let g = 1;
  if (kind === 'inverseDistance') g = reference / (reference + roll * (x - reference));
  else if (kind === undefined || kind === 'linearDistance') g = 1 - (roll * (x - reference)) / (max - reference);
  else if (kind === 'exponentialDistance') g = (x / reference) ** -roll;
  return Number.isFinite(g) ? Math.max(0, g) : 1;
}

/** Second-order band-pass or edge filter (RBJ cookbook), applied in place. */
function biquad(x: Float32Array, rate: number, type: 'low' | 'high', f: number): void {
  const w = (2 * Math.PI * Math.min(f, rate * 0.49)) / rate;
  const c = Math.cos(w), a = Math.sin(w) / Math.SQRT2;
  const k = type === 'low' ? (1 - c) / 2 : (1 + c) / 2;
  const b0 = k / (1 + a), b1 = ((type === 'low' ? 1 : -1) * 2 * k) / (1 + a), a1 = (-2 * c) / (1 + a), a2 = (1 - a) / (1 + a);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!;
    const y = b0 * v + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = v; y2 = y1; y1 = y;
    x[i] = y;
  }
}

/**
 * Impulse response with the RT60 and the diffuse-to-source ratio of each frequency band (Table 17). The bands meet halfway
 * between the listed frequencies. The energy of each band equals its DSR, read as decibels.
 */
export function impulseResponse(r: MpegReverb, rate: number, channels = 2, random: () => number = Math.random): Float32Array[] {
  const bands = [...r.properties].sort((a, b) => a.frequency - b.frequency).filter((b) => b.RT60 > 0);
  const length = Math.max(1, Math.ceil(Math.min(12, Math.max(0.01, ...bands.map((b) => b.RT60))) * rate));
  return Array.from({ length: channels }, () => {
    const out = new Float32Array(length);
    for (const [i, b] of bands.entries()) {
      const n = Float32Array.from({ length }, () => random() * 2 - 1);
      if (i > 0) biquad(n, rate, 'high', Math.sqrt(bands[i - 1]!.frequency * b.frequency));
      if (i < bands.length - 1) biquad(n, rate, 'low', Math.sqrt(bands[i + 1]!.frequency * b.frequency));
      // 60 dB of decay over RT60.
      const k = Math.log(1000) / (b.RT60 * rate);
      let e = 0;
      for (let j = 0; j < length; j++) { const v = n[j]! * Math.exp(-k * j); n[j] = v; e += v * v; }
      const g = e > 0 ? Math.sqrt(10 ** (b.DSR / 10) / e) : 0;
      for (let j = 0; j < length; j++) out[j] = out[j]! + n[j]! * g;
    }
    return out;
  });
}

/** Corners of a cube: virtual loudspeakers for first-order ambisonics. */
export const SPEAKERS: [number, number, number][] = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [(i & 1 ? 1 : -1) / Math.sqrt(3), (i & 2 ? 1 : -1) / Math.sqrt(3), (i & 4 ? 1 : -1) / Math.sqrt(3)]);

/**
 * Gains from the first four ACN channels with N3D normalization (ISO/IEC 23008-3, Annex F.1) to the virtual loudspeakers.
 * Ambisonics has x forward, y left and z up. glTF has -z forward, -x left and y up.
 */
export function hoaMatrix(): number[][] {
  return SPEAKERS.map(([x, y, z]) => {
    const s = Math.sqrt(3);
    const [w, ay, az, ax] = [1, -x * s, y * s, -z * s];
    return [w, ay, az, ax].map((v) => v / SPEAKERS.length);
  });
}
