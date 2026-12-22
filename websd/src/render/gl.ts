// Thin layer over WebGL2: shader assembly, program cache, uniform upload by reflection, and render targets.
import common from './shaders/common.glsl?raw';
import layers from './shaders/layers.glsl?raw';
import tone from './shaders/tone.glsl?raw';

const INCLUDES: Record<string, string> = { common, layers, tone };

/** Resolves includes and the texture macros of the shaders. */
export function assemble(src: string): string {
  return src.replace(/^#include (\w+)$/gm, (_, n: string) => INCLUDES[n] ?? `#error unknown include ${n}`)
    .replace(/^TEXTURE\((\w+)\)$/gm, 'uniform sampler2D u$1; uniform vec3 u$1Uv[2]; uniform int u$1Set;')
    .replace(/\bTEXEL\((\w+)\)/g, 'texture(u$1, UV($1))')
    .replace(/\bUV\((\w+)\)/g, 'uvOf(u$1Uv, u$1Set)');
}

export type UniformValue = number | ArrayLike<number>;

export class Program {
  readonly handle: WebGLProgram;
  private readonly gl: WebGL2RenderingContext;
  private readonly uniforms = new Map<string, { loc: WebGLUniformLocation; type: number; size: number; unit: number }>();
  private readonly name: string;

  constructor(gl: WebGL2RenderingContext, name: string, vert: string, frag: string, defines: Record<string, string | number | true>) {
    this.gl = gl;
    this.name = name;
    const head = `#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\nprecision highp samplerCube;\n${Object.entries(defines).map(([k, v]) => `#define ${k}${v === true ? '' : ` ${v}`}`).join('\n')}\n`;
    const p = (this.handle = gl.createProgram());
    const shaders = ([[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]] as const).map(([type, src]) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, head + assemble(src));
      gl.compileShader(s);
      gl.attachShader(p, s);
      return s;
    });
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      const log = [...shaders.map((s) => gl.getShaderInfoLog(s)), gl.getProgramInfoLog(p)].filter(Boolean).join('\n');
      throw new Error(`shader ${name} [${Object.keys(defines).join(' ')}]: ${log}`);
    }
    for (const s of shaders) gl.deleteShader(s);
    let unit = 0;
    gl.useProgram(p);
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
      const u = gl.getActiveUniform(p, i)!;
      const loc = gl.getUniformLocation(p, u.name)!;
      const sampler = [gl.SAMPLER_2D, gl.SAMPLER_CUBE, gl.SAMPLER_2D_SHADOW, gl.SAMPLER_2D_ARRAY, gl.UNSIGNED_INT_SAMPLER_2D].includes(u.type as never);
      // Every sampler gets its own unit for good, so samplers of different types never share one.
      this.uniforms.set(u.name.replace(/\[0\]$/, ''), { loc, type: u.type, size: u.size, unit: sampler ? unit : -1 });
      if (sampler) gl.uniform1i(loc, unit++);
    }
  }

  use(): this { this.gl.useProgram(this.handle); return this; }

  has(name: string): boolean { return this.uniforms.has(name); }

  /** Sets a uniform of the program in use. Uniforms that the compiler removed are ignored. */
  set(name: string, v: UniformValue): this {
    const u = this.uniforms.get(name);
    if (!u) return this;
    const { gl } = this;
    if (typeof v === 'number') {
      if (u.type === gl.INT || u.type === gl.BOOL) gl.uniform1i(u.loc, v); else gl.uniform1f(u.loc, v);
      return this;
    }
    const a = v as Float32List;
    switch (u.type) {
      case gl.FLOAT: gl.uniform1fv(u.loc, a); break;
      case gl.FLOAT_VEC2: gl.uniform2fv(u.loc, a); break;
      case gl.FLOAT_VEC3: gl.uniform3fv(u.loc, a); break;
      case gl.FLOAT_VEC4: gl.uniform4fv(u.loc, a); break;
      case gl.FLOAT_MAT3: gl.uniformMatrix3fv(u.loc, false, a); break;
      case gl.FLOAT_MAT4: gl.uniformMatrix4fv(u.loc, false, a); break;
      case gl.INT_VEC2: gl.uniform2iv(u.loc, v as Int32List); break;
      case gl.INT_VEC4: gl.uniform4iv(u.loc, v as Int32List); break;
      default: throw new Error(`shader ${this.name}: uniform ${name} has an unhandled type`);
    }
    return this;
  }

  texture(name: string, target: number, tex: WebGLTexture | null, sampler: WebGLSampler | null = null): this {
    const u = this.uniforms.get(name);
    if (!u) return this;
    this.gl.activeTexture(this.gl.TEXTURE0 + u.unit);
    this.gl.bindTexture(target, tex);
    this.gl.bindSampler(u.unit, sampler);
    return this;
  }
}

export class ProgramCache {
  private readonly cache = new Map<string, Program>();
  private readonly gl: WebGL2RenderingContext;
  constructor(gl: WebGL2RenderingContext) { this.gl = gl; }
  get(name: string, vert: string, frag: string, defines: Record<string, string | number | true> = {}): Program {
    const key = `${name}|${Object.entries(defines).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join(',')}`;
    let p = this.cache.get(key);
    if (!p) this.cache.set(key, (p = new Program(this.gl, name, vert, frag, defines)));
    return p;
  }
  get size(): number { return this.cache.size; }
}

export function texture2d(gl: WebGL2RenderingContext, w: number, h: number, internal: number, filter: number = gl.NEAREST): WebGLTexture {
  const t = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texStorage2D(gl.TEXTURE_2D, 1, internal, w, h);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

/** RGBA32F texture for data that shaders fetch by index. It grows as needed and is reused for updates. */
export class DataTexture {
  handle: WebGLTexture | null = null;
  width = 0;
  height = 0;
  private readonly gl: WebGL2RenderingContext;
  constructor(gl: WebGL2RenderingContext) { this.gl = gl; }
  upload(data: Float32Array, width: number): void {
    const { gl } = this;
    const height = Math.max(1, Math.ceil(data.length / 4 / width));
    if (height > gl.getParameter(gl.MAX_TEXTURE_SIZE)) throw new Error('data texture: too many elements for this device');
    if (width !== this.width || height > this.height) {
      gl.deleteTexture(this.handle);
      this.handle = texture2d(gl, width, height, gl.RGBA32F);
      this.width = width;
      this.height = height;
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.handle);
    const rows = Math.floor(data.length / 4 / width);
    if (rows) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, rows, gl.RGBA, gl.FLOAT, data);
    const rest = data.length / 4 - rows * width;
    if (rest) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, rows, rest, 1, gl.RGBA, gl.FLOAT, data, rows * width * 4);
  }
  dispose(): void { this.gl.deleteTexture(this.handle); this.handle = null; this.width = this.height = 0; }
}

/** One image of the bloom chain. */
export interface Level { tex: WebGLTexture; fbo: WebGLFramebuffer; width: number; height: number }

/** Colour targets of one view: a multisampled HDR target, its resolved copy, and the display-referred image. */
export class ViewTarget {
  readonly msaa: WebGLFramebuffer;
  readonly hdr: WebGLFramebuffer;
  readonly ldr: WebGLFramebuffer;
  readonly hdrTex: WebGLTexture;
  readonly ldrTex: WebGLTexture;
  /** What transmissive materials see behind them: a copy of the opaque scene with mip levels. Made on first use. */
  sceneTex: WebGLTexture | null = null;
  private sceneFbo: WebGLFramebuffer | null = null;
  private levels: Level[] | null = null;
  readonly width: number;
  readonly height: number;
  private readonly gl: WebGL2RenderingContext;
  private readonly renderbuffers: WebGLRenderbuffer[] = [];

  constructor(gl: WebGL2RenderingContext, width: number, height: number, samples: number) {
    this.gl = gl;
    this.width = width;
    this.height = height;
    const rb = (format: number, n: number): WebGLRenderbuffer => {
      const r = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, r);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, format, width, height);
      this.renderbuffers.push(r);
      return r;
    };
    const n = Math.min(samples, ...(gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) as Int32Array).slice(0, 1));
    this.hdrTex = texture2d(gl, width, height, gl.RGBA16F);
    this.ldrTex = texture2d(gl, width, height, gl.RGBA8, gl.LINEAR);
    const depth = rb(gl.DEPTH_COMPONENT24, 0);
    this.msaa = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msaa);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, rb(gl.RGBA16F, n));
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb(gl.DEPTH_COMPONENT24, n));
    const make = (t: WebGLTexture): WebGLFramebuffer => {
      const f = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('incomplete framebuffer');
      return f;
    };
    this.hdr = make(this.hdrTex);
    this.ldr = make(this.ldrTex);
  }

  resolve(): void {
    const { gl, width: w, height: h } = this;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msaa);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.hdr);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
  }

  /** Copies what has been drawn so far to `sceneTex` and leaves the multisampled target bound. */
  captureScene(): void {
    const { gl, width: w, height: h } = this;
    if (!this.sceneTex) {
      this.sceneTex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.sceneTex);
      gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(w, h))) + 1, gl.RGBA16F, w, h);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v);
      this.sceneFbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.sceneTex, 0);
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msaa);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.sceneFbo);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sceneTex);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msaa);
  }

  /** Images of half, a quarter, ... of the size. Made on first use. */
  chain(): Level[] {
    const { gl } = this;
    if (this.levels) return this.levels;
    this.levels = [];
    for (let w = this.width >> 1, h = this.height >> 1; this.levels.length < 7 && Math.min(w, h) >= 4; w >>= 1, h >>= 1) {
      const tex = texture2d(gl, w, h, gl.R11F_G11F_B10F, gl.LINEAR);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      this.levels.push({ tex, fbo, width: w, height: h });
    }
    return this.levels;
  }

  dispose(): void {
    const { gl } = this;
    for (const l of this.levels ?? []) { gl.deleteFramebuffer(l.fbo); gl.deleteTexture(l.tex); }
    for (const f of [this.msaa, this.hdr, this.ldr, this.sceneFbo]) gl.deleteFramebuffer(f);
    gl.deleteTexture(this.sceneTex);
    for (const r of this.renderbuffers) gl.deleteRenderbuffer(r);
    gl.deleteTexture(this.hdrTex);
    gl.deleteTexture(this.ldrTex);
  }
}
