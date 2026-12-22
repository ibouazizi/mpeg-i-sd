// Image-based lights: MPEG_lights_texture_based (8.4), EXT_lights_image_based and a built-in neutral environment.
import { quat, v3 } from '../math/math.ts';
import type { Quat, Vec3 } from '../math/math.ts';
import type { AccessorStore } from '../engine/store.ts';
import type { Gltf, MpegTextureLight } from '../gltf/types.ts';
import type { ProgramCache } from './gl.ts';
import type { TextureManager } from './textures.ts';
import brdf from './shaders/brdf.frag?raw';
import envFrag from './shaders/environment.frag?raw';
import fullscreen from './shaders/fullscreen.vert?raw';

const SIZE = 256;
const LEVELS = 6;
const FACES: number[][] = [
  [0, 0, -1, 0, -1, 0, 1, 0, 0], [0, 0, 1, 0, -1, 0, -1, 0, 0], [1, 0, 0, 0, 0, 1, 0, 1, 0],
  [1, 0, 0, 0, 0, -1, 0, -1, 0], [1, 0, 0, 0, -1, 0, 0, 0, 1], [-1, 0, 0, 0, -1, 0, 0, 0, -1],
];

/** What the sky is drawn from: the panorama as it was delivered, or a level of a cube map. */
export type Background = { kind: 'equirect'; tex: WebGLTexture; sampler: WebGLSampler } | { kind: 'cube'; tex: WebGLTexture; lod: number };

export interface EnvironmentLight { background: Background; cube: WebGLTexture; levels: number; sh: Float32Array; intensity: number; /** Radiance filtered for the sheen lobe, computed when a material needs it. */ sheen(): WebGLTexture; /** World to light space, column-major 3x3. */ rotation: Float32Array; source: string }

export const isCubemap = (p: number | string | undefined): boolean => p === 1 || (typeof p === 'string' && p.toUpperCase() === 'CUBEMAP');

/** Nature of a light, which the tables define as an integer and the schemas as a string. */
export function lightNature(n: number | string | undefined): 'PHYSICAL' | 'VIRTUAL' | 'PHYSICAL_VIRTUAL' | 'UNSPECIFIED' {
  const names = ['PHYSICAL', 'VIRTUAL', 'PHYSICAL_VIRTUAL', 'UNSPECIFIED'] as const;
  if (typeof n === 'number') return names[n] ?? 'UNSPECIFIED';
  return names.find((x) => x === n?.toUpperCase()) ?? (n === undefined ? 'PHYSICAL' : 'UNSPECIFIED');
}

export function rotationMatrix(q: Quat): Float32Array {
  const inv = quat.conj(q);
  return new Float32Array([...quat.rotate(inv, [1, 0, 0]), ...quat.rotate(inv, [0, 1, 0]), ...quat.rotate(inv, [0, 0, 1])]);
}

/** Irradiance coefficients of a small cube map: projection onto the SH basis, then the cosine kernel. */
export function projectIrradiance(faces: Float32Array[], size: number): Float32Array {
  const sh = new Float32Array(27);
  for (const [f, px] of faces.entries()) {
    const m = FACES[f]!;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const s = ((x + 0.5) / size) * 2 - 1, t = ((y + 0.5) / size) * 2 - 1;
      const d: Vec3 = [m[0]! * s + m[3]! * t + m[6]!, m[1]! * s + m[4]! * t + m[7]!, m[2]! * s + m[5]! * t + m[8]!];
      const len = v3.len(d);
      const w = 4 / (size * size * len ** 3);
      const [nx, ny, nz] = v3.scale(d, 1 / len);
      const b = [0.282095, 0.488603 * ny, 0.488603 * nz, 0.488603 * nx, 1.092548 * nx * ny, 1.092548 * ny * nz, 0.315392 * (3 * nz * nz - 1), 1.092548 * nx * nz, 0.546274 * (nx * nx - ny * ny)];
      for (let i = 0; i < 9; i++) for (let c = 0; c < 3; c++) sh[i * 3 + c] = sh[i * 3 + c]! + b[i]! * w * px[(y * size + x) * 4 + c]!;
    }
  }
  const A = [Math.PI, (2 * Math.PI) / 3, Math.PI / 4];
  for (let i = 0; i < 9; i++) for (let c = 0; c < 3; c++) sh[i * 3 + c] = sh[i * 3 + c]! * A[i === 0 ? 0 : i < 4 ? 1 : 2]!;
  return sh;
}

interface Prefiltered { source: WebGLTexture; cube: WebGLTexture; key: string; version: number; sheen: WebGLTexture | null; sheenVersion: number }

export class EnvironmentManager {
  readonly brdfLut: WebGLTexture;
  private readonly gl: WebGL2RenderingContext;
  private readonly programs: ProgramCache;
  private readonly textures: TextureManager;
  private readonly fbo: WebGLFramebuffer;
  /** The left and right edge of a panorama meet, whatever the sampler of the texture says. */
  private readonly panorama: WebGLSampler;
  private readonly lights = new Map<object, Prefiltered>();
  private neutral: { p: Prefiltered; sh: Float32Array } | null = null;

  constructor(gl: WebGL2RenderingContext, programs: ProgramCache, textures: TextureManager) {
    this.gl = gl;
    this.programs = programs;
    this.textures = textures;
    this.fbo = gl.createFramebuffer();
    this.panorama = gl.createSampler();
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.samplerParameteri(this.panorama, k, v);
    this.brdfLut = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.brdfLut);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, 128, 128);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v);
    this.pass(() => {
      this.programs.get('brdf', fullscreen, brdf).use();
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.brdfLut, 0);
      gl.viewport(0, 0, 128, 128);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    });
  }

  private pass(draw: () => void): void {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    draw();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private cube(levels: number): WebGLTexture {
    const { gl } = this;
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, t);
    gl.texStorage2D(gl.TEXTURE_CUBE_MAP, levels, gl.RGBA16F, SIZE, SIZE);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return t;
  }

  /** Renders the source into a cube map and filters it for each roughness level. */
  private filter(p: Prefiltered, defines: Record<string, true>, face: (prog: ReturnType<ProgramCache['get']>, i: number) => void): void {
    const { gl } = this;
    this.pass(() => {
      const src = this.programs.get('environment', fullscreen, envFrag, defines).use();
      gl.viewport(0, 0, SIZE, SIZE);
      for (let i = 0; i < 6; i++) {
        src.set('uFace', FACES[i]!);
        face(src, i);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + i, p.source, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, p.source);
      gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
      p.version++;
      this.prefilter(p.source, p.cube, {});
    });
  }

  private prefilter(source: WebGLTexture, target: WebGLTexture, defines: Record<string, true>): void {
    const { gl } = this;
    const ggx = this.programs.get('environment', fullscreen, envFrag, defines).use();
    ggx.texture('uSource', gl.TEXTURE_CUBE_MAP, source).set('uSourceSize', SIZE);
    for (let l = 0; l < LEVELS; l++) {
      ggx.set('uRoughness', l / (LEVELS - 1));
      gl.viewport(0, 0, SIZE >> l, SIZE >> l);
      for (let i = 0; i < 6; i++) {
        ggx.set('uFace', FACES[i]!);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + i, target, l);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    }
  }

  private sheen(p: Prefiltered): WebGLTexture {
    p.sheen ??= this.cube(LEVELS);
    if (p.sheenVersion !== p.version) { p.sheenVersion = p.version; this.pass(() => this.prefilter(p.source, p.sheen!, { CHARLIE: true })); }
    return p.sheen;
  }

  private create(): Prefiltered {
    return { source: this.cube(Math.log2(SIZE) + 1), cube: this.cube(LEVELS), key: '', version: 0, sheen: null, sheenVersion: -1 };
  }

  private entry(key: object): Prefiltered {
    let p = this.lights.get(key);
    if (!p) this.lights.set(key, (p = this.create()));
    return p;
  }

  private getNeutral(): EnvironmentLight {
    const { gl } = this;
    if (!this.neutral) {
      const p = this.create();
      this.filter(p, { PROCEDURAL: true }, () => undefined);
      const level = 4, n = SIZE >> level;
      const faces: Float32Array[] = [];
      this.pass(() => {
        for (let i = 0; i < 6; i++) {
          const px = new Float32Array(n * n * 4);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + i, p.source, level);
          gl.readPixels(0, 0, n, n, gl.RGBA, gl.FLOAT, px);
          faces.push(px);
        }
      });
      this.neutral = { p, sh: projectIrradiance(faces, n) };
    }
    const n = this.neutral;
    return { background: { kind: 'cube', tex: n.p.cube, lod: 3 }, cube: n.p.cube, sheen: () => this.sheen(n.p), levels: LEVELS, sh: n.sh, intensity: 1, rotation: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]), source: 'neutral' };
  }

  /** The light that applies at a position: the nearest probe with a position, else the global one. */
  select(json: Gltf, scene: number, store: AccessorStore, at: Vec3, anchored: Map<number, { position: Vec3; rotation: Quat }>): EnvironmentLight {
    const s = json.scenes?.[scene]?.extensions;
    const ref = s?.MPEG_lights_texture_based?.light as number | number[] | undefined;
    const defs: MpegTextureLight[] = json.extensions?.MPEG_lights_texture_based?.lights ?? [];
    const candidates = (ref === undefined ? [] : [ref].flat()).filter((i) => defs[i]).map((i) => {
      const l = defs[i]!;
      const pos = anchored.get(i)?.position ?? (l.position as Vec3 | undefined);
      return { i, l, d: pos ? v3.dist(pos, at) : 1e9 };
    }).sort((a, b) => a.d - b.d);
    for (const { i, l } of candidates) {
      const e = this.timedLight(l, store, anchored.get(i)?.rotation);
      if (e) return e;
    }
    const ext = json.extensions?.EXT_lights_image_based?.lights?.[s?.EXT_lights_image_based?.light];
    if (ext) { const e = this.staticLight(ext, json); if (e) return e; }
    return this.getNeutral();
  }

  private timedLight(l: MpegTextureLight, store: AccessorStore, anchorRotation?: Quat): EnvironmentLight | null {
    const { gl } = this;
    const sh = store.floats(l.irradianceAccessor);
    const tex = l.specularImages.map((t) => this.textures.get(t, true));
    if (!sh || sh.length < 27 || tex.some((t) => !t)) return null;
    const p = this.entry(l);
    const key = tex.map((t) => t!.version).join();
    if (p.key !== key) {
      p.key = key;
      if (tex.length === 1 && !isCubemap(l.projection)) this.filter(p, { FROM_EQUIRECT: true }, (g) => g.texture('uSource', gl.TEXTURE_2D, tex[0]!.tex, tex[0]!.sampler));
      else if (tex.length === 1) {
        const [cols, rows] = cubeGrid(tex[0]!.width, tex[0]!.height);
        this.filter(p, { FROM_FACE: true }, (g, i) => g.texture('uSource', gl.TEXTURE_2D, tex[0]!.tex, tex[0]!.sampler).set('uTile', [(i % cols) / cols, Math.floor(i / cols) / rows, 1 / cols, 1 / rows]));
      } else this.filter(p, { FROM_FACE: true }, (g, i) => g.texture('uSource', gl.TEXTURE_2D, tex[i]!.tex, tex[i]!.sampler).set('uTile', [0, 0, 1, 1]));
    }
    const q = anchorRotation ?? (store.floats(l.rotationAccessor) ? (Array.from(store.floats(l.rotationAccessor)!.subarray(0, 4)) as Quat) : quat.identity());
    const background: Background = tex.length === 1 && !isCubemap(l.projection) ? { kind: 'equirect', tex: tex[0]!.tex, sampler: this.panorama } : { kind: 'cube', tex: p.source, lod: 0 };
    return { background, cube: p.cube, sheen: () => this.sheen(p), levels: LEVELS, sh: sh.subarray(0, 27), intensity: store.floats(l.intensityAccessor)?.[0] ?? 1, rotation: rotationMatrix(quat.norm(q)), source: l.name ?? 'MPEG_lights_texture_based' };
  }

  private statics = new WeakMap<object, { tex: WebGLTexture[]; ready: boolean }>();
  private staticLight(l: any, json: Gltf): EnvironmentLight | null {
    const { gl } = this;
    let s = this.statics.get(l);
    if (!s) {
      const made = { tex: [] as WebGLTexture[], ready: false };
      this.statics.set(l, (s = made));
      Promise.all((l.specularImages[0] as number[]).map((i) => this.textures.bitmap(json, i))).then((b) => {
        made.tex = b.map((x) => {
          const t = gl.createTexture();
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, t);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, x);
          x.close();
          for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v);
          return t;
        });
        made.ready = true;
      }, () => undefined);
    }
    if (!s.ready) return null;
    const p = this.entry(l);
    if (!p.key) { p.key = 'static'; this.filter(p, { FROM_FACE: true, RGBD: true }, (g, i) => g.texture('uSource', gl.TEXTURE_2D, s.tex[i]!).set('uTile', [0, 0, 1, 1])); }
    return { background: { kind: 'cube', tex: p.source, lod: 0 }, cube: p.cube, sheen: () => this.sheen(p), levels: LEVELS, sh: Float32Array.from((l.irradianceCoefficients as number[][]).flat()), intensity: l.intensity ?? 1, rotation: rotationMatrix(quat.norm(l.rotation ?? [0, 0, 0, 1])), source: l.name ?? 'EXT_lights_image_based' };
  }

  dispose(): void {
    for (const p of this.lights.values()) { this.gl.deleteTexture(p.source); this.gl.deleteTexture(p.cube); this.gl.deleteTexture(p.sheen); }
    this.lights.clear();
  }
}

/** Columns and rows of six faces packed into one picture, derived from its aspect ratio. */
export function cubeGrid(width: number, height: number): [number, number] {
  const r = width / height;
  const grids: [number, number][] = [[6, 1], [3, 2], [2, 3], [1, 6]];
  return grids.reduce((a, b) => (Math.abs(Math.log(b[0] / b[1] / r)) < Math.abs(Math.log(a[0] / a[1] / r)) ? b : a));
}
