// WebGL2 renderer: shadow map, mirrored view, HDR colour pass, bloom, tone mapping, splats and overlays, once per eye.
import type { NodeState, SceneGraph } from '../engine/graph.ts';
import type { LightInstance } from '../engine/lights.ts';
import { jointMatrices } from '../engine/deform.ts';
import type { AccessorStore, AccessorView } from '../engine/store.ts';
import type { Resources } from '../gltf/document.ts';
import type { Gltf, GltfMaterial, GltfPrimitive, MpegTextureLight, StereoLayer, TextureInfo } from '../gltf/types.ts';
import { aabb, frustum, m4, v3 } from '../math/math.ts';
import type { Aabb, Mat4, Quat, Vec3, Vec4 } from '../math/math.ts';
import { Bloom } from './bloom.ts';
import { EnvironmentManager } from './environment.ts';
import type { EnvironmentLight } from './environment.ts';
import { GeometryCache } from './geometry.ts';
import type { Geometry } from './geometry.ts';
import { ProgramCache, ViewTarget } from './gl.ts';
import type { Program } from './gl.ts';
import { isTransmissive, planMaterial, usesSheen } from './material.ts';
import { clipBehind, coverage, facingPlane, flatSurface, isMirror, reflectionMatrix } from './planar.ts';
import type { FlatSurface } from './planar.ts';
import { splatExtension } from './splat-data.ts';
import { SplatRenderer } from './splats.ts';
import type { SplatItem } from './splats.ts';
import { TextureManager } from './textures.ts';
import { QUALITY } from '../engine/quality.ts';
import type { Quality } from '../engine/quality.ts';
import compositeFrag from './shaders/composite.frag?raw';
import depthFrag from './shaders/depth.frag?raw';
import fullscreen from './shaders/fullscreen.vert?raw';
import lineFrag from './shaders/line.frag?raw';
import lineVert from './shaders/line.vert?raw';
import meshFrag from './shaders/mesh.frag?raw';
import meshVert from './shaders/mesh.vert?raw';
import skyFrag from './shaders/sky.frag?raw';
import tonemapFrag from './shaders/tonemap.frag?raw';

export type StereoMode = 'mono' | 'side-by-side' | 'anaglyph';

export interface CameraPose { world: Mat4; projection: Mat4; far?: number }

/** Lines and translucent triangles in world space: 7 floats per vertex (position, colour). */
export interface Overlay { lines: number[]; triangles: number[] }

export interface FrameInput {
  json: Gltf; scene: number; store: AccessorStore; graph: SceneGraph; camera: CameraPose; lights: LightInstance[]; stereo: StereoMode; eyeDistance: number;
  convergence: number; exposure: number; showSky: boolean; background: Vec3;
  anchoredLights: Map<number, { position: Vec3; rotation: Quat }>;
  replace(node: NodeState, prim: GltfPrimitive): Record<string, AccessorView> | null;
  overlay: Overlay | null;
  shadows: boolean;
  /** Index into KHR_materials_variants, or null for the default materials. */
  variant: number | null;
  /** Strength of the glow around bright parts. 0 turns it off. */
  bloom: number;
  /** Still water and flat mirrors show the scene, not only the environment. */
  reflections: boolean;
  /** Middle of an avatar that must not be hidden by things in front of it. */
  reveal: Vec3 | null;
}

interface DrawItem { node: NodeState; prim: GltfPrimitive; geo: Geometry; material: GltfMaterial; joints: Float32Array | null; world: Mat4; bounds: Aabb; center: Vec3 }

interface Shadow { matrix: Mat4; light: number; texel: number }

/** The mirror of a view: the items that reflect, and where the picture that they show was taken from. */
interface Mirror { items: Set<DrawItem>; plane: { normal: Vec3; offset: number }; viewProj: Mat4 }

/** What all draw calls of one picture share. */
interface Pass { f: FrameInput; vp: Mat4; camera: Vec3; env: EnvironmentLight; shadow: Shadow | null; eye: 0 | 1 | null; mirror: Mirror | null; /** The view is a mirror image, so the winding is reversed. */ mirrored: boolean; planes: Vec4[] }

export interface RenderStats { draws: number; triangles: number; splats: number; programs: number; environment: string }

/** Mirrors that cover less of the view than this keep the environment map. */
const MIN_MIRROR = 0.004;
const BIAS = m4.from([0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 0.5, 0.5, 0.5, 1]);

/** The layer an eye sees: its own channel, else the primary reference (G.6.4). `eye` is null without stereo rendering. */
export function stereoLayer(layers: StereoLayer[], eye: 0 | 1 | null): StereoLayer | undefined {
  const primary = layers.find((l) => l.primaryReference ?? (l as any).primaryComponent) ?? layers[0];
  return eye === null ? primary : (layers.find((l) => l.eyeChannel === eye) ?? primary);
}

export const stereoLayers = (m: GltfMaterial): StereoLayer[] | undefined => (m.extensions?.MPEG_material_stereo ?? m.extensions?.MPEG_Material_stereo)?.layers;

export class Renderer {
  readonly gl: WebGL2RenderingContext;
  readonly canvas: HTMLCanvasElement;
  readonly textures: TextureManager;
  readonly environment: EnvironmentManager;
  stats: RenderStats = { draws: 0, triangles: 0, splats: 0, programs: 0, environment: '' };
  /** World bounds of the last frame, for camera framing and the shadow frustum. */
  bounds: Aabb = aabb.empty();
  onerror: ((m: string) => void) | null = null;
  private readonly programs: ProgramCache;
  private readonly geometry: GeometryCache;
  private readonly splats: SplatRenderer;
  private targets: ViewTarget[] = [];
  private shadowTex: WebGLTexture | null = null;
  private readonly shadowFbo: WebGLFramebuffer;
  private readonly overlayVao: WebGLVertexArrayObject;
  private readonly overlayBuffer: WebGLBuffer;
  private readonly boxes = new WeakMap<AccessorView, { version: number; box: Aabb }>();
  private readonly flats = new WeakMap<GltfPrimitive, { key: string; surface: FlatSurface | null }>();
  private readonly bloom: Bloom;
  private shadowSize = 0;
  private quality: Quality;
  /** The mirrored view. Both eyes use it one after the other. */
  private mirrorTarget: ViewTarget | null = null;
  private lastMirror: GltfPrimitive | null = null;
  /** Programs that already have the uniforms of the current pass. */
  private readonly ready = new Map<Program, Pass>();
  private reported = new Set<string>();
  private readonly units: number;

  constructor(canvas: HTMLCanvasElement, quality: Quality = QUALITY.full) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('This browser does not provide WebGL2.');
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('This device cannot render to floating-point textures (EXT_color_buffer_float).');
    gl.getExtension('OES_texture_float_linear');
    this.gl = gl;
    this.canvas = canvas;
    this.units = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) as number;
    this.programs = new ProgramCache(gl);
    this.bloom = new Bloom(gl, this.programs);
    this.quality = quality;
    this.textures = new TextureManager(gl, this.programs, quality);
    this.environment = new EnvironmentManager(gl, this.programs, this.textures);
    this.geometry = new GeometryCache(gl);
    this.splats = new SplatRenderer(gl, this.programs);
    this.splats.onerror = (m) => this.report(m);
    this.textures.onerror = (m) => this.report(m);
    this.shadowFbo = gl.createFramebuffer();
    this.createShadow();
    this.overlayVao = gl.createVertexArray();
    this.overlayBuffer = gl.createBuffer();
    gl.bindVertexArray(this.overlayVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.overlayBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Pictures, shadows and render targets are made again in the size of the new level. */
  setQuality(q: Quality): void {
    this.quality = q;
    this.textures.setQuality(q);
    this.createShadow();
    for (const t of [...this.targets, this.mirrorTarget]) t?.dispose();
    this.targets = [];
    this.mirrorTarget = null;
  }

  private createShadow(): void {
    const { gl } = this;
    this.shadowSize = Math.min(this.quality.shadowSize, gl.getParameter(gl.MAX_TEXTURE_SIZE) as number);
    gl.deleteTexture(this.shadowTex);
    this.shadowTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT32F, this.shadowSize, this.shadowSize);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0);
    gl.drawBuffers([gl.NONE]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Each problem is reported once, not in every frame. */
  private report(m: string): void { if (!this.reported.has(m)) { this.reported.add(m); this.onerror?.(m); } }

  setScene(json: Gltf, store: AccessorStore, resources: Resources): void {
    this.reported.clear();
    this.textures.setScene(json, store, resources);
    const prims = new Set((json.meshes ?? []).flatMap((m) => m.primitives));
    this.geometry.prune(prims, new Set(json.nodes ?? []));
    this.splats.prune(prims);
  }

  /** Loads the pictures of all materials that meshes use, so that nothing is white when the scene appears. */
  async prepare(json: Gltf): Promise<void> {
    const used = new Set((json.meshes ?? []).flatMap((m) => m.primitives.map((p) => p.material)));
    const ask = (t: number, srgb: boolean): boolean => { this.textures.get(t, srgb); return false; };
    for (const m of used) if (m !== undefined && json.materials?.[m]) planMaterial(json.materials[m], { ready: ask, units: this.units, baseTexture: undefined, hasNormal: true, hasTangent: true, thin: false, mirror: false });
    for (const l of (json.extensions?.MPEG_lights_texture_based?.lights ?? []) as MpegTextureLight[]) for (const t of l.specularImages) ask(t, true);
    await this.textures.settled();
  }

  dispose(): void {
    this.geometry.dispose();
    this.splats.dispose();
    this.textures.dispose();
    this.environment.dispose();
    this.mirrorTarget?.dispose();
    this.mirrorTarget = this.lastMirror = null;
    this.ready.clear();
    this.bounds = aabb.empty();
  }

  /** Frees everything. The canvas can then get another renderer. */
  end(): void { this.dispose(); this.splats.end(); }

  /** Local bounds of a view; min and max of the accessor are not trusted for timed data. */
  box(v: AccessorView, store: AccessorStore): Aabb {
    let b = this.boxes.get(v);
    if (!b || b.version !== v.version) {
      const f = store.viewFloats(v);
      const box = aabb.empty();
      for (let i = 0; i + 2 < f.length; i += 3) aabb.add(box, [f[i]!, f[i + 1]!, f[i + 2]!]);
      this.boxes.set(v, (b = { version: v.version, box }));
    }
    return b.box;
  }

  private collect(f: FrameInput): { items: DrawItem[]; splats: SplatItem[] } {
    const items: DrawItem[] = [];
    const splats: SplatItem[] = [];
    this.bounds = aabb.empty();
    for (const node of f.graph.nodes) {
      if (node.json.mesh === undefined || !node.active) continue;
      const mesh = f.json.meshes?.[node.json.mesh];
      if (!mesh) continue;
      const joints = jointMatrices(f.json, f.store, f.graph, node);
      for (const prim of mesh.primitives) {
        if (splatExtension(prim)) {
          const s = this.splats.prepare(f.json, f.store, f.graph, node, prim);
          if (s) { splats.push(s); aabb.union(this.bounds, aabb.transform(s.set.bounds, s.model)); continue; }
          // Without the mandatory splat attributes, the primitive is shown as a point cloud, like glTF viewers without the extension do.
        }
        const replace = f.replace(node, prim) ?? undefined;
        const geo = this.geometry.get(prim, f.store, replace);
        if (!geo) continue;
        const pos = replace?.POSITION ?? f.store.get(prim.attributes.POSITION)!;
        const local = this.morphed(this.box(pos, f.store), prim, node, mesh.weights, f.store);
        const bounds = aabb.empty();
        if (joints) for (let i = 0; i < joints.length; i += 16) aabb.union(bounds, aabb.transform(local, m4.mul(node.world, joints.subarray(i, i + 16) as Mat4)));
        else aabb.union(bounds, aabb.transform(local, node.world));
        aabb.union(this.bounds, bounds);
        const variant = f.variant === null ? undefined : (prim.extensions?.KHR_materials_variants?.mappings as { material: number; variants: number[] }[] | undefined)?.find((x) => x.variants.includes(f.variant!))?.material;
        const material = f.json.materials?.[node.material ?? variant ?? prim.material ?? -1] ?? {};
        items.push({ node, prim, geo, material, joints: replace ? null : joints, world: node.world, bounds, center: aabb.center(bounds) });
      }
    }
    return { items, splats };
  }

  /** Bounds that hold for the present weights of the morph targets, so that nothing is culled too early. */
  private morphed(box: Aabb, prim: GltfPrimitive, node: NodeState, rest: number[] | undefined, store: AccessorStore): Aabb {
    const w = node.animatedWeights ?? node.weights ?? rest;
    if (!prim.targets?.length || !w) return box;
    const b: Aabb = { min: [...box.min], max: [...box.max] };
    for (const [i, t] of prim.targets.entries()) {
      const v = w[i] ? store.get(t.POSITION) : null;
      if (!v) continue;
      const d = this.box(v, store);
      for (let k = 0; k < 3; k++) { b.min[k] = b.min[k]! + Math.min(0, w[i]! * d.min[k]!, w[i]! * d.max[k]!); b.max[k] = b.max[k]! + Math.max(0, w[i]! * d.min[k]!, w[i]! * d.max[k]!); }
    }
    return b;
  }

  /** Projection of the shadow map, and the size of its texels in the scene. */
  private shadowMatrix(l: LightInstance): { matrix: Mat4; texel: number } {
    const b = this.bounds;
    const center = aabb.center(b);
    const r = Math.max(v3.len(aabb.size(b)) / 2, 0.01);
    if (l.type === 'spot') {
      const angle = Math.min(2.9, l.outer * 2.05), d = v3.dist(m4.pos(l.world), center);
      return { matrix: m4.mul(m4.perspective(angle, 1, Math.max(0.02, r / 200), d + r), m4.invert(l.world)), texel: (2 * d * Math.tan(angle / 2)) / this.shadowSize };
    }
    // The map covers the scene as the light sees it, in steps, so that shadow edges stay still while something at the border moves.
    const view = m4.invert(m4.lookAt([0, 0, 0], v3.norm(m4.dir(l.world, [0, 0, -1]))));
    const seen = aabb.transform(b, view);
    const grid = 2 ** Math.ceil(Math.log2(r)) / 16;
    const [x0, y0] = [0, 1].map((k) => Math.floor(seen.min[k]! / grid) * grid) as [number, number];
    const [x1, y1] = [0, 1].map((k) => Math.ceil(seen.max[k]! / grid) * grid) as [number, number];
    const place = m4.compose([-(x0 + x1) / 2, -(y0 + y1) / 2, -seen.max[2] - 0.02 * r], [0, 0, 0, 1], [1, 1, 1]);
    const w = Math.max(x1 - x0, grid) / 2, h = Math.max(y1 - y0, grid) / 2;
    return { matrix: m4.mul(m4.orthographic(w, h, 0, seen.max[2] - seen.min[2] + 0.04 * r), m4.mul(place, view)), texel: (2 * Math.max(w, h)) / this.shadowSize };
  }

  /** Casters are drawn when a view sees them or can see their shadow. */
  private casters(items: DrawItem[], matrix: Mat4, l: LightInstance, views: Vec4[][]): DrawItem[] {
    const light = frustum.planes(matrix);
    const dir = l.type === 'spot' ? null : v3.norm(m4.dir(l.world, [0, 0, -1]));
    return items.filter((i) => frustum.sees(light, i.bounds) && (!dir || views.some((v) => frustum.sees(v, i.bounds, dir))));
  }

  /** The mean plane of an item that could show a mirror image. */
  private flat(i: DrawItem, f: FrameInput): FlatSurface | null {
    if (!isMirror(i.material) || i.joints || i.geo.morphCount || (i.prim.mode ?? 4) !== 4) return null;
    const view = f.replace(i.node, i.prim)?.POSITION ?? f.store.get(i.prim.attributes.POSITION);
    const index = i.prim.indices === undefined ? null : f.store.get(i.prim.indices);
    if (!view || (i.prim.indices !== undefined && !index)) return null;
    const key = `${view.version},${i.world.join()}`;
    let e = this.flats.get(i.prim);
    if (e?.key !== key) this.flats.set(i.prim, (e = { key, surface: flatSurface(f.store.viewFloats(view), index?.data ?? null, i.world, !!i.material.doubleSided) }));
    return e.surface;
  }

  /** The flat mirror that covers most of the view, together with others in the same plane. */
  private findMirror(items: DrawItem[], f: FrameInput, vp: Mat4, camera: Vec3): Omit<Mirror, 'viewProj'> & { depth: number } | null {
    const planes = frustum.planes(vp);
    const list = items.flatMap((item) => {
      if (!isMirror(item.material) || !frustum.sees(planes, item.bounds)) return [];
      const s = this.flat(item, f), plane = s && facingPlane(s, camera);
      // The mirror that is in use has an advantage, so that two of the same size do not take turns.
      return plane ? [{ item, plane, depth: s.thickness, size: coverage(vp, item.bounds) * (item.prim === this.lastMirror ? 1.5 : 1) }] : [];
    });
    const best = list.reduce<typeof list[0] | null>((m, x) => (!m || x.size > m.size ? x : m), null);
    this.lastMirror = best?.item.prim ?? null;
    if (!best || best.size < MIN_MIRROR) return null;
    const { plane, depth } = best;
    const same = list.filter((x) => v3.dot(x.plane.normal, plane.normal) > 0.9995 && Math.abs(x.plane.offset - plane.offset) < 0.01 + Math.max(depth, x.depth));
    return { items: new Set(same.map((x) => x.item)), plane, depth };
  }

  private bindTexture(p: Program, name: string, info: TextureInfo | undefined, index: number, srgb: boolean): void {
    const t = this.textures.get(index, srgb);
    const { gl } = this;
    p.texture(`u${name}`, gl.TEXTURE_2D, t!.tex, t!.sampler);
    const x = info?.extensions?.KHR_texture_transform;
    const [ox, oy] = x?.offset ?? [0, 0];
    const [sx, sy] = x?.scale ?? [1, 1];
    const c = Math.cos(x?.rotation ?? 0), s = Math.sin(x?.rotation ?? 0);
    p.set(`u${name}Uv`, [c * sx, s * sy, ox, -s * sx, c * sy, oy]).set(`u${name}Set`, x?.texCoord ?? info?.texCoord ?? 0);
  }

  private drawGeometry(p: Program, i: DrawItem): void {
    const { gl } = this;
    const { geo, node } = i;
    if (i.joints) p.texture('uJointTex', gl.TEXTURE_2D, this.geometry.jointTexture(node.json, i.joints));
    if (geo.morphCount) {
      const w = node.animatedWeights ?? node.weights ?? this.meshWeights(i) ?? [];
      p.texture('uMorphTex', gl.TEXTURE_2D_ARRAY, geo.morph).set('uMorphWeights', Array.from({ length: geo.morphCount }, (_, k) => w[k] ?? 0));
    }
    gl.bindVertexArray(geo.vao);
    if (!geo.has.COLOR_0) gl.vertexAttrib4f(5, 1, 1, 1, 1);
    const mode = i.prim.mode ?? 4;
    if (geo.index) gl.drawElements(mode, geo.count, geo.index.type, 0);
    else gl.drawArrays(mode, 0, geo.count);
    this.stats.draws++;
    if (mode === 4) this.stats.triangles += geo.count / 3;
  }

  private weights = new Map<GltfPrimitive, number[]>();
  private meshWeights(i: DrawItem): number[] | undefined { return this.weights.get(i.prim); }

  private geometryDefines(i: DrawItem): Record<string, number | true> {
    const d: Record<string, number | true> = {};
    if (i.joints && i.geo.has.JOINTS_0 && i.geo.has.WEIGHTS_0) { d.SKIN = true; if (i.geo.has.JOINTS_1 && i.geo.has.WEIGHTS_1) d.SKIN8 = true; }
    if (i.geo.morphCount) d.MORPH = i.geo.morphCount;
    return d;
  }

  private renderShadow(items: DrawItem[], matrix: Mat4): void {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
    gl.viewport(0, 0, this.shadowSize, this.shadowSize);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.clearDepth(1);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(2, 2);
    for (const i of items) {
      if (i.material.alphaMode === 'BLEND' || isTransmissive(i.material) || (i.prim.mode ?? 4) < 4) continue;
      const mask = i.material.alphaMode === 'MASK';
      const base = i.material.pbrMetallicRoughness?.baseColorTexture;
      const tex = mask && base && this.textures.get(base.index, true);
      const p = this.programs.get('depth', meshVert, depthFrag, { DEPTH_ONLY: true, ...this.geometryDefines(i), ...(mask ? { ALPHA_MASK: true } : {}), ...(tex ? { BASE_TEX: true } : {}) }).use();
      p.set('uModel', i.world).set('uViewProj', matrix).set('uPointSize', 1);
      if (mask) p.set('uBaseColor', i.material.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1]).set('uAlphaCutoff', i.material.alphaCutoff ?? 0.5);
      if (tex) this.bindTexture(p, 'BaseTex', base, base.index, true);
      this.drawGeometry(p, i);
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);
  }

  /** Uniforms that are the same for all items of a pass are set once per program. */
  private preparePass(p: Program, pass: Pass): void {
    if (this.ready.get(p) === pass) return;
    this.ready.set(p, pass);
    const { f, env, shadow, mirror } = pass;
    p.set('uViewProj', pass.vp).set('uPointSize', 3 * Math.max(1, devicePixelRatio)).set('uCamera', pass.camera).set('uExposure', f.exposure);
    // Mirror images are not seen from the camera, so nothing is in the way there.
    const seen = pass.mirrored ? null : f.reveal, to = seen && v3.sub(seen, pass.camera), far = to ? v3.len(to) : 0;
    p.set('uReveal', seen && to && far > 0.6 ? [...seen, ...v3.scale(to, 1 / far), far, 0, 0] : [0, 0, 0, 0, 0, 0, 0, 0, 0]);
    if (!p.has('uSh')) return;
    p.set('uSh', env.sh).set('uEnvLevels', env.levels).set('uEnvIntensity', env.intensity).set('uEnvRotation', env.rotation);
    const lights = f.lights.slice(0, 8);
    p.set('uLightCount', lights.length);
    for (const [k, l] of lights.entries()) {
      const dir = v3.norm(m4.dir(l.world, [0, 0, -1]));
      const scale = 1 / Math.max(0.001, Math.cos(l.inner) - Math.cos(l.outer));
      p.set(`uLights[${k}].position`, [...m4.pos(l.world), { directional: 0, point: 1, spot: 2 }[l.type]]).set(`uLights[${k}].direction`, [...dir, l.range]);
      p.set(`uLights[${k}].color`, [...v3.scale(l.color, l.intensity), 0]).set(`uLights[${k}].cone`, [scale, -Math.cos(l.outer) * scale, 0, 0]);
    }
    p.set('uShadowLight', shadow ? shadow.light : -1);
    if (shadow) p.set('uShadowMatrix', m4.mul(BIAS, shadow.matrix)).set('uShadowBias', [shadow.texel, 0.00015]);
    if (mirror) p.set('uMirrorViewProj', mirror.viewProj).set('uMirrorPlane', [...mirror.plane.normal, mirror.plane.offset]);
  }

  private drawItem(i: DrawItem, pass: Pass, scene: WebGLTexture | null = null): void {
    const { gl } = this;
    const { env, mirror, eye } = pass;
    const m = i.material;
    const layers = stereoLayers(m);
    const plan = planMaterial(m, {
      ready: (t, srgb) => !!this.textures.get(t, srgb), units: this.units, baseTexture: layers && stereoLayer(layers, eye)?.texture,
      hasNormal: !!i.geo.has.NORMAL, hasTangent: !!i.geo.has.TANGENT, thin: (i.prim.mode ?? 4) < 4, mirror: !!mirror?.items.has(i),
    });
    for (const t of plan.dropped) this.report(`material ${m.name ?? ''}: ${t} is not used, this device has ${this.units} texture units`);
    const d = { ...plan.defines, ...this.geometryDefines(i) };
    const p = this.programs.get('mesh', meshVert, meshFrag, d).use();
    this.preparePass(p, pass);
    p.set('uModel', i.world).set('uNormalMatrix', m4.normal(i.world));
    for (const [k, v] of Object.entries(plan.uniforms)) p.set(k, v);
    for (const t of plan.textures) this.bindTexture(p, t.name, t.info, t.index, t.srgb);
    if (plan.sheen) p.texture('uSheenMap', gl.TEXTURE_CUBE_MAP, env.sheen());
    if (plan.transmissive) p.texture('uScene', gl.TEXTURE_2D, scene);
    if (!d.UNLIT) p.texture('uEnvMap', gl.TEXTURE_CUBE_MAP, env.cube).texture('uBrdfLut', gl.TEXTURE_2D, this.environment.brdfLut).texture('uShadowMap', gl.TEXTURE_2D, this.shadowTex);
    if (d.PLANAR) p.texture('uMirror', gl.TEXTURE_2D, this.mirrorTarget!.sceneTex);
    if (m.doubleSided || (i.prim.mode ?? 4) < 4) gl.disable(gl.CULL_FACE); else gl.enable(gl.CULL_FACE);
    // Double-sided materials need the winding too, because the shader flips the normals of back faces.
    const w = i.world;
    gl.frontFace(v3.dot(v3.cross([w[0]!, w[1]!, w[2]!], [w[4]!, w[5]!, w[6]!]), [w[8]!, w[9]!, w[10]!]) < 0 !== pass.mirrored ? gl.CW : gl.CCW);
    this.drawGeometry(p, i);
  }

  private drawOverlay(o: Overlay, vp: Mat4): void {
    const { gl } = this;
    const data = new Float32Array([...o.triangles, ...o.lines]);
    if (!data.length) return;
    gl.bindVertexArray(this.overlayVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.overlayBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
    this.programs.get('line', lineVert, lineFrag).use().set('uViewProj', vp);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    if (o.triangles.length) gl.drawArrays(gl.TRIANGLES, 0, o.triangles.length / 7);
    if (o.lines.length) gl.drawArrays(gl.LINES, o.triangles.length / 7, o.lines.length / 7);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  /** Off-axis projection for one eye. The images of both eyes coincide at the convergence distance. */
  private eye(c: CameraPose, side: -1 | 0 | 1, distance: number, convergence: number): CameraPose {
    if (!side) return c;
    const shift = (side * distance) / 2;
    const world = m4.mul(c.world, m4.compose([shift, 0, 0], [0, 0, 0, 1], [1, 1, 1]));
    const projection = m4.from(c.projection);
    if (projection[11] !== 0) projection[8] = projection[8]! - (projection[0]! * shift) / convergence;
    return { ...c, world, projection };
  }

  render(f: FrameInput): void {
    const { gl, canvas } = this;
    if (!canvas.width || !canvas.height) return;
    this.stats = { draws: 0, triangles: 0, splats: 0, programs: this.programs.size, environment: '' };
    this.weights = new Map((f.json.meshes ?? []).flatMap((m) => (m.weights ? m.primitives.map((p) => [p, m.weights!] as const) : [])));
    this.textures.prepare();
    const { items, splats } = this.collect(f);
    const camera = m4.pos(f.camera.world);
    const env = this.environment.select(f.json, f.scene, f.store, camera, f.anchoredLights);
    this.stats.environment = env.source;
    this.stats.splats = splats.reduce((n, s) => n + s.set.attributes.count, 0);

    this.ready.clear();
    const stereo = f.stereo !== 'mono';
    const views = (stereo ? [0, 1] as const : [null]).map((eye) => {
      const pose = this.eye(f.camera, eye === null ? 0 : eye === 0 ? -1 : 1, f.eyeDistance, f.convergence);
      const view = m4.invert(pose.world), vp = m4.mul(pose.projection, view), at = m4.pos(pose.world);
      return { eye, pose, view, vp, camera: at, planes: frustum.planes(vp), mirror: f.reflections ? this.mirrored(items, f, pose, view, vp, at) : null };
    });

    let shadow: Shadow | null = null;
    const light = f.lights.slice(0, 8).findIndex((l) => l.type !== 'point' && l.intensity > 0);
    if (f.shadows && light >= 0 && aabb.valid(this.bounds)) {
      const l = f.lights[light]!;
      shadow = { ...this.shadowMatrix(l), light };
      this.renderShadow(this.casters(items, shadow.matrix, l, views.flatMap((v) => (v.mirror ? [v.planes, v.mirror.planes] : [v.planes]))), shadow.matrix);
    }

    // Filtering binds its own render targets, so it has to happen before the views are drawn.
    if (items.some((i) => usesSheen(i.material))) env.sheen();

    const w = f.stereo === 'side-by-side' ? Math.max(1, canvas.width >> 1) : canvas.width;
    const h = canvas.height;
    if (this.targets.length !== (stereo ? 2 : 1) || this.targets.some((t) => t.width !== w || t.height !== h)) {
      for (const t of this.targets) t.dispose();
      this.targets = Array.from({ length: stereo ? 2 : 1 }, () => new ViewTarget(gl, w, h, this.quality.samples));
    }
    for (const [k, target] of this.targets.entries()) {
      const v = views[k]!;
      const base = { f, env, shadow, eye: v.eye };
      if (v.mirror) this.renderMirror(items, { ...base, vp: v.mirror.vp, camera: v.mirror.camera, planes: v.mirror.planes, mirror: null, mirrored: true }, v.mirror, w, h);
      this.renderView(items, splats, target, v.view, v.pose.projection, { ...base, vp: v.vp, camera: v.camera, planes: v.planes, mirror: v.mirror?.mirror ?? null, mirrored: false });
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.bindVertexArray(null);
    const p = this.programs.get('composite', fullscreen, compositeFrag).use();
    p.texture('uLeft', gl.TEXTURE_2D, this.targets[0]!.ldrTex).texture('uRight', gl.TEXTURE_2D, (this.targets[1] ?? this.targets[0]!).ldrTex);
    p.set('uMode', { mono: 0, 'side-by-side': 1, anaglyph: 2 }[f.stereo]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const err = gl.getError();
    if (err) this.report(`WebGL error 0x${err.toString(16)}`);
  }

  /** The view of the scene in the largest mirror, or null when there is none to be seen. */
  private mirrored(items: DrawItem[], f: FrameInput, pose: CameraPose, view: Mat4, vp: Mat4, camera: Vec3): { mirror: Mirror; vp: Mat4; sky: Mat4; camera: Vec3; planes: Vec4[] } | null {
    if (pose.projection[11] === 0) return null;
    const found = this.findMirror(items, f, vp, camera);
    if (!found) return null;
    const { normal, offset } = found.plane;
    const flip = reflectionMatrix(normal, offset);
    const back = m4.mul(view, flip);
    // The picture starts a little below the plane, else waves and the coarser pixels would show a gap along the shore.
    const projection = clipBehind(pose.projection, back, normal, offset - 0.02 - Math.min(0.05, found.depth / 2));
    if (!projection) return null;
    const sky = m4.mul(pose.projection, back), own = m4.mul(projection, back);
    return { mirror: { items: found.items, plane: found.plane, viewProj: sky }, vp: own, sky, camera: m4.point(flip, camera), planes: frustum.planes(own) };
  }

  /** Draws the mirrored view at half the resolution. Splats and transmissive objects do not show up in it. */
  private renderMirror(items: DrawItem[], pass: Pass, m: { mirror: Mirror; sky: Mat4 }, width: number, height: number): void {
    const w = Math.max(8, width >> 1), h = Math.max(8, height >> 1);
    if (this.mirrorTarget?.width !== w || this.mirrorTarget.height !== h) { this.mirrorTarget?.dispose(); this.mirrorTarget = new ViewTarget(this.gl, w, h, this.quality.samples); }
    this.drawScene(items.filter((i) => !m.mirror.items.has(i)), this.mirrorTarget, pass, m.sky);
    this.mirrorTarget.captureScene();
  }

  /** Behind everything else: the picture of the environment itself where there is one, because the filtered cube map has no fine detail. */
  private drawSky(pass: Pass, viewProj: Mat4): void {
    const { gl } = this;
    const { env, camera } = pass;
    const b = env.background;
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.bindVertexArray(null);
    const p = this.programs.get('sky', fullscreen, skyFrag, { ...(b.kind === 'equirect' ? { EQUIRECT: true as const } : {}), ...(env.source === 'neutral' ? {} : { DITHER: true as const }) }).use();
    if (b.kind === 'equirect') p.texture('uPanorama', gl.TEXTURE_2D, b.tex, b.sampler); else p.texture('uEnvMap', gl.TEXTURE_CUBE_MAP, b.tex).set('uLod', b.lod);
    p.set('uInvViewProj', m4.invert(viewProj)).set('uEnvRotation', env.rotation).set('uCamera', camera).set('uIntensity', env.intensity);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Opaque objects, sky, transmissive objects (not in a mirror) and blended objects. */
  private drawScene(items: DrawItem[], target: ViewTarget, pass: Pass, sky: Mat4): void {
    const { gl } = this;
    const { f, camera } = pass;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.msaa);
    gl.viewport(0, 0, target.width, target.height);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.clearColor(...f.background, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const seen = items.filter((i) => frustum.sees(pass.planes, i.bounds));
    const depthOf = (i: DrawItem): number => v3.dist(i.center, camera);
    const glass = pass.mirrored ? [] : seen.filter((i) => isTransmissive(i.material));
    for (const i of seen) if (i.material.alphaMode !== 'BLEND' && !isTransmissive(i.material)) this.drawItem(i, pass);
    if (f.showSky && f.camera.projection[11] !== 0) this.drawSky(pass, sky);
    if (glass.length) {
      target.captureScene();
      gl.disable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      for (const i of glass.sort((a, b) => depthOf(b) - depthOf(a))) this.drawItem(i, pass, target.sceneTex);
    }
    const blended = seen.filter((i) => i.material.alphaMode === 'BLEND' && !isTransmissive(i.material)).sort((a, b) => depthOf(b) - depthOf(a));
    if (blended.length) {
      gl.enable(gl.BLEND);
      gl.depthMask(false);
      for (const i of blended) {
        // Alpha tells the bloom how much of a pixel is light and how much is a finished picture.
        gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, i.material.extensions?.KHR_materials_unlit ? gl.ZERO : gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        this.drawItem(i, pass);
      }
    }
  }

  private renderView(items: DrawItem[], splats: SplatItem[], target: ViewTarget, view: Mat4, projection: Mat4, pass: Pass): void {
    const { gl } = this;
    const { f, camera, vp } = pass;
    const { width: w, height: h } = target;
    for (const s of splats) this.splats.sort(s, camera);
    this.drawScene(items, target, pass, vp);
    this.splats.draw(splats, view, projection, camera, [w, h], true);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    target.resolve();

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.depthMask(false);
    gl.bindVertexArray(null);
    const glow = f.bloom > 0 ? this.bloom.render(target, f.exposure) : null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.ldr);
    gl.viewport(0, 0, w, h);
    const p = this.programs.get('tonemap', fullscreen, tonemapFrag, glow ? { BLOOM: true } : {}).use().texture('uHdr', gl.TEXTURE_2D, target.hdrTex).set('uExposure', f.exposure);
    if (glow) p.texture('uBloom', gl.TEXTURE_2D, glow).set('uBloomStrength', f.bloom);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.depthMask(true);
    // Display-referred splats blend in the encoded space for which they were trained.
    this.splats.draw(splats, view, projection, camera, [w, h], false);
    if (f.overlay) this.drawOverlay(f.overlay, vp);
  }
}
