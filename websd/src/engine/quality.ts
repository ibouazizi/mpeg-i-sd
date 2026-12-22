// How much memory and work a picture may take. Phones, televisions and refrigerators stop a page that takes too much.
export type Level = 'full' | 'medium' | 'light';

export interface Quality {
  level: Level;
  /** Longest side of a texture. Larger pictures are made smaller. */
  textureSize: number;
  shadowSize: number;
  /** Samples per pixel, 0 for no smooth edges. */
  samples: number;
  /** Upper limits of the resolution, relative to CSS pixels and in pixels. */
  pixelRatio: number; pixels: number;
  bloom: number; reflections: boolean;
  /** Pixels of the pictures that are decoded at the same time, each of which takes four bytes. */
  decodePixels: number;
  /** The resolution falls when the device is too slow for it. */
  adapt: boolean;
}

export const QUALITY: Record<Level, Quality> = {
  full: { level: 'full', textureSize: 8192, shadowSize: 4096, samples: 4, pixelRatio: 2, pixels: Infinity, bloom: 0.5, reflections: true, decodePixels: 8e7, adapt: false },
  medium: { level: 'medium', textureSize: 1024, shadowSize: 2048, samples: 4, pixelRatio: 1.5, pixels: 1.2e6, bloom: 0.5, reflections: true, decodePixels: 2e7, adapt: true },
  light: { level: 'light', textureSize: 512, shadowSize: 1024, samples: 0, pixelRatio: 1, pixels: 0.9e6, bloom: 0, reflections: false, decodePixels: 1.7e7, adapt: true },
};

export const isLevel = (s: unknown): s is Level => typeof s === 'string' && s in QUALITY;

/** The next level down, or null when there is none. */
export const lower = (l: Level): Level | null => (l === 'full' ? 'medium' : l === 'medium' ? 'light' : null);

/** A first guess from what the browser says about the device. */
export function deviceLevel(n: { userAgent: string; maxTouchPoints?: number; deviceMemory?: number }): Level {
  if (/Tizen|SMART-?TV|Family Hub|Web0S|webOS|BRAVIA|CrKey|AFT[A-Z]/i.test(n.userAgent) || (n.deviceMemory ?? 8) <= 2) return 'light';
  // An iPad says that it is a Mac.
  const hand = /iPhone|iPad|iPod|Android|Mobile/i.test(n.userAgent) || (/Macintosh/.test(n.userAgent) && (n.maxTouchPoints ?? 0) > 1);
  return hand || (n.deviceMemory ?? 8) <= 4 ? 'medium' : 'full';
}
