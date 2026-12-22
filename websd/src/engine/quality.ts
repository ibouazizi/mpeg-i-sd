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
}

export const QUALITY: Record<Level, Quality> = {
  full: { level: 'full', textureSize: 8192, shadowSize: 4096, samples: 4, pixelRatio: 2, pixels: Infinity, bloom: 0.5, reflections: true, decodePixels: 8e7 },
  medium: { level: 'medium', textureSize: 1024, shadowSize: 2048, samples: 4, pixelRatio: 1.5, pixels: 1.2e6, bloom: 0.5, reflections: true, decodePixels: 2e7 },
  light: { level: 'light', textureSize: 512, shadowSize: 1024, samples: 0, pixelRatio: 1, pixels: 0.9e6, bloom: 0, reflections: false, decodePixels: 1.7e7 },
};

export const isLevel = (s: unknown): s is Level => typeof s === 'string' && s in QUALITY;

/** The next level down, or null when there is none. */
export const lower = (l: Level): Level | null => (l === 'full' ? 'medium' : l === 'medium' ? 'light' : null);

export interface Device { userAgent: string; maxTouchPoints?: number; deviceMemory?: number }

const TELEVISION = /Tizen|SMART-?TV|Family Hub|Web0S|webOS|BRAVIA|CrKey|AFT[A-Z]/i;

/** A laptop or desktop computer. An iPad says that it is a Mac, but Macs have no touch screen. */
export const isComputer = (n: Device): boolean => !TELEVISION.test(n.userAgent) && !/iPhone|iPad|iPod|Android|Mobile/i.test(n.userAgent) && !(/Macintosh/.test(n.userAgent) && (n.maxTouchPoints ?? 0) > 1);

/** The best level that a device can be expected to show. Computers start with everything. */
export function deviceLevel(n: Device): Level {
  if (isComputer(n)) return 'full';
  return TELEVISION.test(n.userAgent) || (n.deviceMemory ?? 8) <= 2 ? 'light' : 'medium';
}

const ORDER: readonly Level[] = ['light', 'medium', 'full'];
/** Above 0 when `a` shows more than `b`. */
export const compare = (a: Level, b: Level): number => ORDER.indexOf(a) - ORDER.indexOf(b);

/** The address of the version of a scene for a level. When there is none for it, the next better one is taken. */
export function versionFor(scene: { url: string; versions?: Partial<Record<Level, string>> }, l: Level): string {
  return ORDER.slice(ORDER.indexOf(l)).map((x) => scene.versions?.[x]).find(Boolean) ?? scene.url;
}
