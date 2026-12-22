// Bloom: light that is brighter than the screen can show spreads over its surroundings.
import type { ProgramCache, ViewTarget } from './gl.ts';
import bloomFrag from './shaders/bloom.frag?raw';
import fullscreen from './shaders/fullscreen.vert?raw';

export class Bloom {
  private readonly gl: WebGL2RenderingContext;
  private readonly programs: ProgramCache;
  private readonly linear: WebGLSampler;

  constructor(gl: WebGL2RenderingContext, programs: ProgramCache) {
    this.gl = gl;
    this.programs = programs;
    this.linear = gl.createSampler();
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.samplerParameteri(this.linear, k, v);
  }

  /** Filters the resolved HDR image down a chain of half-size images and back up. Expects depth test, culling and blending to be off. */
  render(target: ViewTarget, exposure: number): WebGLTexture {
    const { gl } = this;
    const chain = target.chain();
    const pass = (defines: Record<string, true>, source: WebGLTexture, size: [number, number], to: number): void => {
      const l = chain[to]!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, l.fbo);
      gl.viewport(0, 0, l.width, l.height);
      this.programs.get('bloom', fullscreen, bloomFrag, defines).use().texture('uSource', gl.TEXTURE_2D, source, this.linear).set('uTexel', [1 / size[0], 1 / size[1]]).set('uExposure', exposure);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    gl.bindVertexArray(null);
    pass({ PREFILTER: true }, target.hdrTex, [target.width, target.height], 0);
    for (let i = 1; i < chain.length; i++) pass({}, chain[i - 1]!.tex, [chain[i - 1]!.width, chain[i - 1]!.height], i);
    // On the way up each level is mixed with the wider glow of the levels below, which keeps the amount of light.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
    gl.blendColor(0, 0, 0, 0.62);
    for (let i = chain.length - 1; i > 0; i--) pass({ UPSAMPLE: true }, chain[i]!.tex, [chain[i]!.width, chain[i]!.height], i - 1);
    gl.disable(gl.BLEND);
    return chain[0]!.tex;
  }
}
