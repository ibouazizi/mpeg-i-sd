// Ties the runtime to its outputs: camera control, renderer and audio. This is the class that applications use.
import { aabb, m4, quat, v3 } from '../math/math.ts';
import type { Mat4, Quat, Vec3 } from '../math/math.ts';
import { createWebMaf } from '../mpeg/handlers.ts';
import type { RealTimeResolver } from '../mpeg/handlers.ts';
import { Renderer } from '../render/renderer.ts';
import type { Overlay, RenderStats, StereoMode } from '../render/renderer.ts';
import { AudioEngine } from './audio.ts';
import { nodeTrigger } from './colliders.ts';
import { buildOverlay } from './debug.ts';
import type { DebugLayers } from './debug.ts';
import { collectLights } from './lights.ts';
import { QUALITY } from './quality.ts';
import type { Level, Quality } from './quality.ts';
import { SceneRuntime } from './runtime.ts';
import type { RuntimeOptions, Source } from './runtime.ts';
import { cameraProjection, recommendedView, recommendedViewports } from './viewport.ts';

export interface Settings {
  stereo: StereoMode; eyeDistance: number; convergence: number; exposure: number; showSky: boolean; background: Vec3; shadows: boolean; variant: number | null;
  /** Strength of the glow around bright parts of the picture, 0 for none. */
  bloom: number;
  /** Still water and flat mirrors reflect the scene and not only the environment. */
  reflections: boolean;
  /** An avatar with the animations "walk" and "idle" goes where the user clicks. */
  clickToWalk: boolean;
  /** Upper limit of the rendering resolution, relative to CSS pixels. */
  pixelRatio: number; debug: DebugLayers;
}

export const DEFAULT_SETTINGS: Settings = {
  stereo: 'mono', eyeDistance: 0.063, convergence: 2.5, exposure: 1, showSky: true, background: [0.02, 0.022, 0.028], shadows: true, variant: null, bloom: 0.5, reflections: true, clickToWalk: true, pixelRatio: 2,
  debug: { triggers: false, colliders: false, anchors: false, lights: false, audio: false },
};

/** How the view is chosen: by the user, from behind the avatar, from its eyes, by a camera node of the document, or by a recommended viewport. */
export type ViewMode = { kind: 'free' } | { kind: 'follow' } | { kind: 'first' } | { kind: 'camera'; node: number } | { kind: 'recommended'; index: number };

export class Engine {
  readonly canvas: HTMLCanvasElement;
  renderer: Renderer;
  private quality: Quality;
  /** Falls below 1 while the device is too slow for the resolution. */
  private scale = 1;
  private judged = 0;
  /** How often in a row the device was too slow even for the lowest resolution. */
  private slow = 0;
  /** Changes of the level whose pictures are not ready yet. */
  private switching = 0;
  readonly audio = new AudioEngine();
  settings: Settings = structuredClone(DEFAULT_SETTINGS);
  runtime: SceneRuntime | null = null;
  view: ViewMode = { kind: 'free' };
  /** Pose of the user while they move freely, as a point to look at and a distance to it. */
  orbit = { target: [0, 0, 0] as Vec3, distance: 5, yaw: 0, pitch: -0.2 };
  world: Mat4 = m4.identity();
  projection: Mat4 = m4.identity();
  fps = 0;
  onmessage: ((m: string) => void) | null = null;
  onframe: ((dt: number) => void) | null = null;
  onload: (() => void) | null = null;
  onrendered: (() => void) | null = null;
  /** The browser took the graphics memory away, usually because there is too little of it. Nothing is drawn any more until `restore`. */
  onlost: (() => void) | null = null;
  /** The device is too slow for this level, even at half the resolution. */
  onslow: (() => void) | null = null;
  /** The files are there, and the pictures in them are made ready. */
  onprepare: (() => void) | null = null;
  private freeCamera: number | null = null;
  /** State of the views that move with the avatar: times of the last step, of the last turn by the user, of the last walk and of the last walk with keys, the distance that walls allow, the slope behind the avatar, and the eyes. */
  private chase: { at: number; turned: number; walked: number; steered: number; distance: number; rise: number; eye: Vec3 | null } = { at: 0, turned: 0, walked: 0, steered: 0, distance: 0, rise: 0, eye: null };
  /** The camera flies from an earlier pose to the one of the present view. */
  private glide: { from: () => Mat4 | null; start: number; time: number } | null = null;
  private raf = 0;
  private last = 0;
  private token = 0;
  private readonly options: Omit<RuntimeOptions, 'maf' | 'report'>;
  private readonly realTime: RealTimeResolver | undefined;

  constructor(canvas: HTMLCanvasElement, options: Omit<RuntimeOptions, 'maf' | 'report'> & { realTime?: RealTimeResolver; quality?: Level } = {}) {
    this.canvas = canvas;
    this.options = options;
    this.realTime = options.realTime;
    this.quality = QUALITY[options.quality ?? 'full'];
    this.renderer = this.createRenderer();
    this.apply(this.quality);
    // Without this the browser would not give the context back.
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.stop(); this.renderer.end(); this.onlost?.(); });
    this.audio.onerror = (m) => this.onmessage?.(m);
  }

  onprogress: ((done: number, total: number) => void) | null = null;

  /** How much memory and work the picture may take. */
  get level(): Level { return this.quality.level; }
  set level(l: Level) {
    if (l === this.level) return;
    const rt = this.runtime, running = this.raf !== 0 || this.switching > 0;
    this.stop();
    this.apply(QUALITY[l]);
    this.renderer.setQuality(this.quality);
    // The last picture stays until the new one is complete.
    if (!running) return;
    this.switching++;
    void (rt ? this.prepare(rt) : Promise.resolve()).then(() => { if (!--this.switching) this.start(); });
  }

  /** Loads the pictures before the first frame. After a while the scene appears without those that are still missing. */
  private async prepare(rt: SceneRuntime): Promise<void> {
    const late = new Promise<void>((ok) => { setTimeout(ok, 20_000); });
    // The graphics memory can be lost while pictures load. Then there is another renderer.
    for (let r: Renderer | null = null; r !== this.renderer; ) {
      r = this.renderer;
      r.setScene(rt.json, rt.store, rt.resources);
      await Promise.race([r.prepare(rt.json), late]);
    }
  }

  private createRenderer(): Renderer {
    const r = new Renderer(this.canvas, this.quality);
    r.onerror = (m) => this.onmessage?.(m);
    return r;
  }

  /**
   * Draws again after the graphics memory was lost. The scene itself goes on where it was: only textures, buffers and shaders are
   * made again. False when the browser does not give the graphics memory back.
   */
  async restore(level: Level = this.level): Promise<boolean> {
    const { canvas } = this, { gl } = this.renderer;
    if (gl.isContextLost()) await new Promise<void>((ok) => { canvas.addEventListener('webglcontextrestored', () => ok(), { once: true }); setTimeout(ok, 8000); });
    if (gl.isContextLost()) return false;
    this.stop();
    this.apply(QUALITY[level]);
    this.renderer = this.createRenderer();
    if (this.runtime) await this.prepare(this.runtime);
    this.start();
    return true;
  }

  private apply(q: Quality): void {
    this.quality = q;
    this.scale = 1;
    this.judged = this.slow = 0;
    Object.assign(this.settings, { pixelRatio: q.pixelRatio, bloom: q.bloom, reflections: q.reflections });
  }

  async load(source: Source, play = true): Promise<SceneRuntime | null> {
    const token = ++this.token;
    const rt = await SceneRuntime.open(source, { ...this.options, maf: (f) => createWebMaf(f, this.realTime), report: (m) => this.onmessage?.(m), progress: (d, t) => { if (token === this.token) this.onprogress?.(d, t); } });
    // Another scene was chosen while this one loaded.
    if (token !== this.token) { rt.destroy(); return null; }
    this.unload();
    this.onprepare?.();
    await this.prepare(rt);
    if (token !== this.token) { rt.destroy(); return null; }
    this.runtime = rt;
    rt.onupdate = () => this.renderer.setScene(rt.json, rt.store, rt.resources);
    const [camera] = rt.cameras;
    this.view = { kind: 'free' };
    this.freeCamera = null;
    rt.step(this.world, this.projection);
    this.glide = null;
    const [opening] = recommendedViewports(rt.json, rt.scene);
    if (this.walkable) {
      // The view that the author recommends shows the place first, then the camera flies to the avatar.
      this.setView({ kind: 'follow' });
      let first: Mat4 | null = null;
      this.glide = opening ? { from: () => (first ??= recommendedView(opening, rt.store, this.aspect).world), start: 0, time: 6 } : null;
    } else if (opening) this.setView({ kind: 'recommended', index: 0 });
    else if (camera !== undefined) this.setView({ kind: 'camera', node: camera });
    else this.frameScene();
    if (play) rt.clock.start();
    this.onload?.();
    return rt;
  }

  unload(): void {
    this.audio.clear();
    this.runtime?.destroy();
    this.runtime = null;
    this.renderer.dispose();
  }

  get playing(): boolean { return this.runtime?.clock.running ?? false; }
  play(): void { this.runtime?.clock.start(); }
  pause(): void { this.runtime?.clock.pause(); }

  setView(v: ViewMode): void {
    const { world } = this;
    this.glide = v.kind === 'follow' && this.view.kind !== 'first' ? { from: () => world, start: 0, time: 0.9 } : null;
    this.view = v;
    const rt = this.runtime;
    if (!rt) return;
    if (v.kind === 'camera') { rt.cameraNode = v.node; rt.graph.nodes[v.node]!.driven = null; }
    if (v.kind === 'recommended') rt.cameraNode = null;
    const w = rt.avatars.walker;
    if (v.kind === 'first' && w) {
      this.freeCamera = null;
      this.chase = { at: 0, turned: 0, walked: 0, steered: 0, distance: 0, rise: 0, eye: null };
      this.orbit = { ...this.orbit, yaw: w.place.yaw + Math.PI, pitch: -0.08 };
    }
    if (v.kind === 'follow' && w) {
      this.freeCamera = null;
      this.chase = { at: 0, turned: 0, walked: 0, steered: 0, distance: 3.4, rise: 0, eye: null };
      this.orbit = { target: v3.add(w.place.pos, [0, 1.3, 0]), distance: 3.4, yaw: w.place.yaw + Math.PI, pitch: -0.18 };
    }
  }

  /** Between behind the avatar and its eyes. Any other view goes back behind the avatar. */
  switchPerson(): void { if (this.runtime?.avatars.walker) this.setView({ kind: this.view.kind === 'follow' ? 'first' : 'follow' }); }

  /** The view moves with the avatar. */
  get attached(): boolean { return this.view.kind === 'follow' || this.view.kind === 'first'; }

  /** Walks the avatar with keys, in the directions of the view: 1 is right and back. */
  steer(right: number, back: number, dt: number): void {
    const rt = this.runtime;
    if (!rt || !this.walkable || !this.playing) return;
    const o = this.orbit;
    if (this.view.kind === 'first') { o.yaw -= right * dt * 1.7; right = 0; back = Math.min(0, back); this.chase.turned = performance.now(); }
    if (!right && !back) return;
    this.chase.steered = performance.now();
    rt.avatars.steer(v3.norm(quat.rotate(quat.axisAngle([0, 1, 0], o.yaw), [right, 0, back])), rt.clock.now);
  }

  /**
   * The user takes over. A camera of the document that was active stays active and moves with the user, as a head-mounted display
   * would move it, so visibility triggers and children of the camera keep working. `turning` is set when the user only turns or
   * zooms, which a view that follows the avatar allows.
   */
  takeOver(turning = false): void {
    this.glide = null;
    if (this.view.kind === 'free') return;
    if (this.attached) {
      this.chase.turned = performance.now();
      if (turning) return;
      if (this.view.kind === 'first') this.fromMatrix(this.world); else this.orbit.distance = this.chase.distance;
      this.view = { kind: 'free' };
      return;
    }
    this.freeCamera = this.view.kind === 'camera' ? this.view.node : null;
    this.view = { kind: 'free' };
    this.fromMatrix(this.world);
  }

  /** Reads the orbit from a pose. The target is what the camera looks at, else a point at a sensible distance. */
  private fromMatrix(m: Mat4): void {
    const eye = m4.pos(m);
    const dir = v3.norm(m4.dir(m, [0, 0, -1]));
    const hit = this.runtime?.spatial.raycast({ origin: eye, dir });
    const box = this.bounds();
    const distance = hit?.distance ?? (aabb.valid(box) ? Math.max(0.5, Math.min(v3.dist(eye, aabb.center(box)), 50)) : 5);
    this.orbit = { target: v3.mad(eye, dir, distance), distance, yaw: Math.atan2(-dir[0], -dir[2]), pitch: Math.asin(Math.max(-1, Math.min(1, dir[1]))) };
  }

  private bounds() {
    const b = aabb.empty();
    const rt = this.runtime;
    if (rt) for (const r of rt.graph.roots) if (r.active) aabb.union(b, rt.spatial.bounds(r));
    return b;
  }

  /** Places the free camera so that the whole scene is in view. */
  frameScene(): void {
    this.takeOver();
    const b = this.bounds();
    if (!aabb.valid(b)) return;
    const o = { target: aabb.center(b), distance: 0.1, yaw: 0.5, pitch: -0.3 };
    // As close as all corners of the box allow. A lens of the document has not been applied yet, so this uses the one of the free camera.
    const p = cameraProjection(undefined, this.aspect), back = quat.conj(Engine.rotation(o));
    for (let i = 0; i < 8; i++) {
      const [x, y, z] = quat.rotate(back, v3.sub([0, 1, 2].map((k) => (i >> k & 1 ? b.max : b.min)[k]!) as Vec3, o.target));
      o.distance = Math.max(o.distance, z + 1.04 * Math.max(Math.abs(x) * p[0]!, Math.abs(y) * p[5]!));
    }
    this.orbit = o;
  }

  /** Keeps the avatar in view, slowly turns behind it while it walks, and stays in front of walls. */
  private follow(rt: SceneRuntime): void {
    const w = rt.avatars.walker, { orbit: o, chase: c } = this;
    if (!w) { this.takeOver(); return; }
    const now = performance.now(), dt = c.at ? Math.min(0.1, (now - c.at) / 1000) : 1;
    c.at = now;
    o.target = v3.lerp(o.target, v3.add(w.place.pos, [0, 1.3, 0]), 1 - Math.exp(-dt * 7));
    const behind = w.place.yaw + Math.PI - o.yaw;
    if (w.speed > 0.2) c.walked = now;
    // It does not swing around when the user walks the avatar towards the camera with keys, whose directions would turn with it.
    if (w.speed > 0.2 && now - c.turned > 2500 && (now - c.steered > 700 || Math.cos(behind) > -0.5)) o.yaw += (behind - 2 * Math.PI * Math.round(behind / (2 * Math.PI))) * (1 - Math.exp(-dt * 1.2));
    // On steps and slopes it stays at the same height above the ground behind the avatar, and closer.
    const [bx, bz] = [Math.sin(o.yaw) * 0.9, Math.cos(o.yaw) * 0.9], [px, py, pz] = w.place.pos;
    const ground = rt.avatars.terrain.raycast([px + bx, py + 1.2, pz + bz], [0, -1, 0], 2.6);
    c.rise += ((ground ? Math.max(-1, Math.min(1, (ground.point[1] - py) / 0.9)) : 0) - c.rise) * (1 - Math.exp(-dt * 2.5));
    if (now - c.walked < 2000 && now - c.turned > 2500) o.pitch += (-Math.asin(Math.max(-0.6, Math.min(0.8, c.rise * 0.72 + 0.176))) - o.pitch) * (1 - Math.exp(-dt * 1.8));
    const back = quat.rotate(Engine.rotation(o), [0, 0, 1]), reach = o.distance * (1 - 0.35 * Math.abs(c.rise));
    const wall = rt.avatars.terrain.raycast(o.target, back, reach + 0.25);
    const free = wall ? Math.max(0.4, wall.distance - 0.25) : reach;
    c.distance = free < c.distance ? free : c.distance + (free - c.distance) * (1 - Math.exp(-dt * 4));
  }

  /** The view from the eyes of the avatar. It looks where the avatar walks, unless the user looks around. */
  private first(rt: SceneRuntime): void {
    const w = rt.avatars.walker, eye = rt.avatars.eye, { orbit: o, chase: c } = this;
    if (!w || !eye) { this.takeOver(); return; }
    const now = performance.now(), dt = c.at ? Math.min(0.1, (now - c.at) / 1000) : 1;
    c.at = now;
    // Steps move the head up and down more than a view should.
    const k = 1 - Math.exp(-dt * 9), far = c.eye && v3.dist(c.eye, eye) > 1;
    c.eye = c.eye && !far ? [eye[0], c.eye[1] + (eye[1] - c.eye[1]) * k, eye[2]] : eye;
    const ahead = w.place.yaw + Math.PI - o.yaw;
    if (now - c.turned > 2500 && w.speed > 0.2) {
      const t = 1 - Math.exp(-dt * 2.5);
      o.yaw += (ahead - 2 * Math.PI * Math.round(ahead / (2 * Math.PI))) * t;
      o.pitch += (-0.08 - o.pitch) * t;
    }
    this.world = m4.compose(c.eye, Engine.rotation(o), [1, 1, 1]);
  }

  /** Avatars of this scene can be sent to a place. */
  get walkable(): boolean { return this.settings.clickToWalk && (this.runtime?.avatars.canWalk ?? false); }

  /** Sends the avatar to a point on the ground. False when there is no avatar that walks, or no way. */
  walkTo(point: Vec3): boolean { return this.walkable && this.runtime!.avatars.walkTo(point, this.runtime!.clock.now); }

  /** Sends the avatar to the ground that a ray points at. Things that move, avatars and things in front of the ground do not count. */
  walkAlong(origin: Vec3, dir: Vec3): boolean {
    const rt = this.runtime;
    if (!rt || !this.walkable) return false;
    const seen = rt.spatial.raycast({ origin, dir });
    for (let n = seen?.node ?? null; n; n = n.parent) if (n.json.extensions?.MPEG_node_avatar || nodeTrigger(n, 0)?.isStatic === false) return false;
    const p = rt.avatars.pick(seen, origin, dir);
    return p !== null && this.walkTo(p);
  }

  static rotation(o: { yaw: number; pitch: number }): Quat { return quat.mul(quat.axisAngle([0, 1, 0], o.yaw), quat.axisAngle([1, 0, 0], o.pitch)); }

  private updateCamera(rt: SceneRuntime, aspect: number): void {
    const v = this.view;
    rt.avatars.worn = v.kind === 'first';
    if (v.kind === 'camera') {
      const n = rt.graph.nodes[v.node];
      if (n?.json.camera !== undefined) { const { t, r } = m4.decompose(n.world); this.world = m4.compose(t, r, [1, 1, 1]); this.projection = cameraProjection(rt.json.cameras?.[n.json.camera], aspect); return; }
      this.takeOver();
    } else if (v.kind === 'recommended') {
      const def = recommendedViewports(rt.json, rt.scene)[v.index];
      if (def) {
        const r = recommendedView(def, rt.store, aspect);
        if (r.world) this.world = r.world;
        this.projection = r.projection ?? cameraProjection(undefined, aspect);
        return;
      }
      this.takeOver();
    }
    if (this.view.kind === 'first') { this.first(rt); this.projection = cameraProjection({ type: 'perspective', perspective: { yfov: 1.05, znear: 0.04 } }, aspect); if (this.attached) return; }
    if (this.view.kind === 'follow') this.follow(rt);
    const q = Engine.rotation(this.orbit);
    this.world = m4.compose(v3.mad(this.orbit.target, quat.rotate(q, [0, 0, 1]), this.view.kind === 'follow' ? this.chase.distance : this.orbit.distance), q, [1, 1, 1]);
    if (this.glide) {
      const now = performance.now(), g = this.glide;
      g.start ||= now;
      const from = g.from(), t = Math.min(1, (now - g.start) / 1000 / g.time), k = t * t * t * (t * (6 * t - 15) + 10);
      const a = m4.decompose(from ?? this.world), b = m4.decompose(this.world);
      // It flies in a low arc, over what stands between. The pose may be timed data that arrives a moment later.
      if (!from) g.start = 0;
      else if (t < 1) this.world = m4.compose(v3.add(v3.lerp(a.t, b.t, k), [0, Math.sin(Math.PI * k) * 0.16 * v3.dist(a.t, b.t), 0]), quat.slerp(a.r, b.r, k), [1, 1, 1]); else this.glide = null;
    }
    const n = this.freeCamera === null ? undefined : rt.graph.nodes[this.freeCamera];
    this.projection = cameraProjection(n ? rt.json.cameras?.[n.json.camera ?? -1] : undefined, aspect);
    if (n) { n.driven = this.world; rt.cameraNode = n.index; }
  }

  /** Half the window for each eye, else all of it. */
  get aspect(): number { const { clientWidth: w, clientHeight: h } = this.canvas; return Math.max(0.1, (this.settings.stereo === 'side-by-side' ? w / 2 : w) / Math.max(1, h)); }

  frame(): void {
    const rt = this.runtime;
    const { canvas, settings: s } = this;
    const k = Math.min(s.pixelRatio, devicePixelRatio || 1, Math.sqrt(this.quality.pixels / Math.max(1, canvas.clientWidth * canvas.clientHeight))) * this.scale;
    const w = Math.max(1, Math.round(canvas.clientWidth * k)), h = Math.max(1, Math.round(canvas.clientHeight * k));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    if (!rt || this.renderer.gl.isContextLost()) return;
    this.updateCamera(rt, this.aspect);
    rt.step(this.world, this.projection);
    // Cameras in the scene moved in this step.
    if (this.view.kind !== 'free') this.updateCamera(rt, this.aspect);
    this.renderer.render({
      json: rt.json, scene: rt.scene, store: rt.store, graph: rt.graph, camera: { world: this.world, projection: this.projection }, lights: collectLights(rt.json, rt.graph, rt.store),
      stereo: s.stereo, eyeDistance: s.eyeDistance, convergence: s.convergence, exposure: s.exposure, showSky: s.showSky, background: s.background, shadows: s.shadows, variant: s.variant, bloom: s.bloom, reflections: s.reflections, reveal: this.view.kind === 'follow' && !this.glide && rt.avatars.walker ? v3.add(rt.avatars.walker.place.pos, [0, 0.95, 0]) : null,
      anchoredLights: rt.anchors.lights, replace: (node, prim) => rt.linker.resolve(rt.json, rt.store, rt.graph, node, prim), overlay: this.overlay(rt),
    });
    this.audio.update(rt, this.world);
    rt.refill();
    this.onrendered?.();
  }

  private overlay(rt: SceneRuntime): Overlay | null { return rt.avatars.walker?.marker || Object.values(this.settings.debug).some(Boolean) ? buildOverlay(rt, this.settings.debug, this.world) : null; }

  get stats(): RenderStats { return this.renderer.stats; }

  /** Fewer pixels for a device that shows less than 20 frames per second, and more again when it has time left. */
  private judge(now: number): void {
    if (!this.runtime || now - this.judged < 3000) return;
    if (this.judged && this.fps < 20) {
      this.slow = this.scale === 0.5 && this.fps < 15 ? this.slow + 1 : 0;
      this.scale = Math.max(0.5, this.scale * 0.85);
      if (this.slow === 3) this.onslow?.();
    } else if (this.fps > 45) { this.scale = Math.min(1, this.scale / 0.85); this.slow = 0; }
    this.judged = now;
  }

  /** A step or a picture failed. The browser says a moment later when lost graphics memory was the reason, and then `onlost` is enough. */
  private failed(e: Error): void {
    const { gl } = this.renderer;
    this.stop();
    setTimeout(() => { if (gl === this.renderer.gl && gl.isContextLost() || this.raf) return; console.error(e); this.onmessage?.(e.message); }, 1000);
  }

  start(): void {
    const loop = (t: number): void => {
      this.raf = requestAnimationFrame(loop);
      const dt = this.last ? (t - this.last) / 1000 : 0;
      this.last = t;
      if (dt > 0) this.fps += (1 / dt - this.fps) * 0.05;
      // The browser itself makes pages slow that nobody sees.
      if (dt > 0.9) this.judged = t;
      try { this.onframe?.(dt); this.frame(); this.judge(t); } catch (e) { this.failed(e as Error); }
    };
    this.stop();
    this.raf = requestAnimationFrame(loop);
  }
  stop(): void { cancelAnimationFrame(this.raf); this.raf = this.last = 0; }
}
