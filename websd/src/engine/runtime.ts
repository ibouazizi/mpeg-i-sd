// The Presentation Engine without its outputs: document, timing, media, updates, animations, interaction and scene graph.
import { m4 } from '../math/math.ts';
import type { Mat4 } from '../math/math.ts';
import { GLB_BUFFER, openDocument, Resources } from '../gltf/document.ts';
import type { LoadedDocument } from '../gltf/document.ts';
import { checkRequired } from '../gltf/support.ts';
import type { Gltf, MpegAnimationTiming, MpegSceneDynamic, MpegSceneInteractivity } from '../gltf/types.ts';
import { PresentationClock } from '../mpeg/clock.ts';
import { validateReferences } from '../mpeg/json-patch.ts';
import type { MediaAccessFunction, MediaFetcher } from '../mpeg/maf.ts';
import { splatExtension, splatStages, splatTransport } from '../render/splat-data.ts';
import { AnchorSystem, SimulatedRuntime } from './anchors.ts';
import type { XrRuntime } from './anchors.ts';
import { AnimationSystem, parseAnimationSample } from './animation.ts';
import { AvatarSystem, GESTURE } from './avatar.ts';
import { Colliders } from './colliders.ts';
import { SceneGraph } from './graph.ts';
import { InputState } from './input.ts';
import type { User } from './input.ts';
import { Interactivity } from './interactivity.ts';
import { MeshLinker } from './linking.ts';
import { MediaManager } from './media.ts';
import { NodeMappingSystem } from './node-mapping.ts';
import { Spatial } from './spatial.ts';
import { AccessorStore } from './store.ts';
import { loadUpdates, SceneUpdater } from './updates.ts';

export interface RuntimeOptions {
  /** Bytes that came from the network, and all that are known to come. */
  progress?: (done: number, total: number) => void;
  maf: (f: MediaFetcher) => MediaAccessFunction;
  xr?: XrRuntime;
  mapping?: (m: NodeMappingSystem) => void;
  now?: () => number;
  report?: (message: string) => void;
}

export type Source = { url: string } | { files: Map<string, Uint8Array>; main: string };

export class SceneRuntime {
  json: Gltf;
  scene: number;
  readonly container: LoadedDocument['container'];
  readonly resources: Resources;
  readonly store: AccessorStore;
  readonly clock: PresentationClock;
  readonly graph = new SceneGraph();
  readonly media: MediaManager;
  readonly animations: AnimationSystem;
  readonly linker = new MeshLinker();
  readonly spatial: Spatial;
  readonly colliders: Colliders;
  readonly interactivity: Interactivity;
  readonly anchors: AnchorSystem;
  readonly avatars: AvatarSystem;
  readonly mapping = new NodeMappingSystem();
  updater: SceneUpdater | null = null;
  /** The first user is the local one. Others can join for the multi-user triggers of Annex I. */
  readonly users: User[] = [{ id: 'you', view: m4.identity(), projection: m4.perspective(0.8, 1.5, 0.05), input: new InputState() }];
  cameraNode: number | null = null;
  /** Grows with each applied scene update. */
  revision = 0;
  physicsEnabled = true;
  onupdate: (() => void) | null = null;
  private readonly report: (message: string) => void;
  private last: number | null = null;
  private timingVersion = -1;

  private constructor(doc: LoadedDocument, o: RuntimeOptions) {
    this.json = doc.json;
    this.container = doc.container;
    this.resources = doc.resources;
    this.scene = doc.json.scene ?? 0;
    this.report = o.report ?? (() => undefined);
    this.clock = new PresentationClock(o.now);
    this.store = new AccessorStore(this.json, this.resources);
    this.media = new MediaManager(this.store, o.maf(this.resources));
    this.media.onerror = this.report;
    this.animations = new AnimationSystem(this.store);
    this.spatial = new Spatial(this.json, this.store, this.graph);
    this.colliders = new Colliders(this.store, this.graph);
    this.avatars = new AvatarSystem({ graph: this.graph, animations: this.animations, colliders: this.colliders, store: this.store });
    const self = this;
    this.interactivity = new Interactivity({
      graph: this.graph, spatial: this.spatial, media: this.media, animations: this.animations, colliders: this.colliders, users: this.users,
      get cameraNode() { return self.cameraNode; },
    });
    this.interactivity.onavatar = (urn, nodes, action) => this.avatars.act(urn, nodes, action, this.clock.now);
    this.anchors = new AnchorSystem(this.graph, this.spatial, o.xr ?? new SimulatedRuntime());
    this.anchors.onfound = (s) => { if (s.anchor.actions?.length) this.interactivity.runActions(s.anchor.actions, this.clock.now); };
    o.mapping?.(this.mapping);
  }

  static async open(source: Source, o: RuntimeOptions): Promise<SceneRuntime> {
    const resources = new Resources('url' in source ? source.url : 'file:///');
    resources.onprogress = o.progress ?? null;
    let name: string;
    let data: Uint8Array | Blob;
    if ('url' in source) { name = decodeURIComponent(new URL(source.url).pathname.split('/').pop() || 'scene'); data = await resources.open(source.url); }
    else { for (const [k, v] of source.files) resources.files.set(k, v); name = source.main; data = source.files.get(name)!; }
    const doc = await openDocument(data, name, resources);
    checkRequired(doc.json.extensionsRequired);
    validateReferences(doc.json);
    const r = new SceneRuntime(doc, o);
    await r.start();
    resources.onprogress = null;
    return r;
  }

  private async start(): Promise<void> {
    await this.loadBuffers();
    const dyn = this.json.scenes?.[this.scene]?.extensions?.MPEG_scene_dynamic as MpegSceneDynamic | undefined;
    this.build();
    if (dyn) {
      const entry = this.media.get(dyn.media);
      if (!entry) throw new Error(`MPEG_scene_dynamic: media ${dyn.media} does not exist`);
      // The buffers of the MAF do not carry updates, so the scene waits until the track is read.
      entry.timeline.ready = false;
      try { this.updater = new SceneUpdater(await loadUpdates(this.resources, entry.item, dyn), entry.timeline, this.json); } catch (e) { entry.error = (e as Error).message; entry.timeline.ready = true; this.report(`scene updates: ${entry.error}`); }
    }
  }

  /** Gaussian splats with progressive stages show their first stage while the others still load. */
  private async loadBuffers(): Promise<void> {
    const later: number[][] = [];
    for (const m of this.json.meshes ?? []) for (const p of m.primitives) if (splatExtension(p)) for (const [i, s] of splatStages(splatTransport(p)).entries()) if (i) (later[i] ??= []).push(...s.accessors);
    const stages = later.filter(Boolean);
    if (!stages.length) return this.store.load();
    const late = new Set(stages.flat());
    await this.store.load((this.json.accessors ?? []).map((_, i) => i).filter((i) => !late.has(i)));
    void (async () => { for (const s of stages) await this.store.load(s); await this.store.load(); })().catch((e: Error) => this.report(e.message));
  }

  /** Brings all systems in line with the document. */
  private build(): void {
    const { json } = this;
    this.scene = Math.min(json.scene ?? 0, Math.max(0, (json.scenes?.length ?? 1) - 1));
    this.graph.rebuild(json, this.scene);
    this.media.rebuild(json);
    this.animations.rebuild(json);
    this.spatial.json = json;
    const run = (what: string, f: () => void): void => { try { f(); } catch (e) { this.report(`${what}: ${(e as Error).message}`); } };
    run('interactivity', () => this.interactivity.rebuild(json, this.scene));
    run('physics', () => this.colliders.rebuild(json, (json.scenes?.[this.scene]?.extensions?.MPEG_scene_interactivity as MpegSceneInteractivity | undefined)?.physics));
    run('anchors', () => this.anchors.rebuild(json, this.scene));
    const gestures = (this.interactivity.definition?.actions ?? []).map((a) => a.avatarAction ?? '').filter((u) => u.startsWith(GESTURE)).map((u) => u.slice(GESTURE.length).toLowerCase());
    run('avatar', () => this.avatars.rebuild(json, this.scene, gestures));
    run('node mapping', () => this.mapping.rebuild(json, this.graph));
    if (!this.timing) this.animations.playAll(this.clock.now, new Set([...this.interactivity.controlled.animations, ...this.avatars.reserved]));
    if (this.cameraNode !== null && this.graph.nodes[this.cameraNode]?.json.camera === undefined) this.cameraNode = null;
  }

  private get timing(): MpegAnimationTiming | undefined { return this.json.scenes?.[this.scene]?.extensions?.MPEG_animation_timing; }

  get user(): User { return this.users[0]!; }

  private changed(now: number): void {
    this.interactivity.sceneUpdate(this.json, this.scene, now);
    this.store.revalidate(this.json);
    this.linker.clear();
    this.build();
    this.revision++;
    this.onupdate?.();
    void this.store.load().then(() => this.animations.rebuild(this.json), (e: Error) => this.report(e.message));
  }

  /** Advances the scene to the present. `view` is the pose of the local user. */
  step(view: Mat4, projection: Mat4): void {
    const now = this.clock.now;
    const dt = this.last === null ? 0 : Math.min(0.25, Math.max(0, now - this.last));
    this.last = now;
    this.spatial.frame++;
    this.user.view = view;
    this.user.projection = projection;
    this.media.update(now);
    if (this.updater?.update(this.json, now)) this.changed(now);
    const t = this.timing;
    if (t) {
      const v = this.store.get(t.accessor);
      if (v && v.version !== this.timingVersion) {
        this.timingVersion = v.version;
        try { this.animations.apply(parseAnimationSample(new Uint8Array(v.data.buffer, v.data.byteOffset, v.data.byteLength)), now); } catch (e) { this.report(`animation timing: ${(e as Error).message}`); }
      }
    }
    this.animations.update(this.graph, now);
    this.anchors.update(this.user);
    this.graph.update();
    this.avatars.update(now, this.clock.running ? dt : 0, view);
    this.interactivity.update(now);
    this.graph.update();
    if (this.physicsEnabled) this.colliders.update(this.clock.running ? dt : 0);
    this.graph.update();
    this.mapping.update(now, view, this.interactivity.triggerValues, this.media);
  }

  /** Lets the MAF write new frames. Runs after rendering, when no frame is in use any more. */
  refill(): void { this.media.refill(this.clock.now); }

  addUser(id: string): User { const u: User = { id, view: m4.from(this.user.view), projection: m4.from(this.user.projection), input: new InputState() }; this.users.push(u); return u; }

  /** Nodes with a camera, in document order. */
  get cameras(): number[] { return this.graph.nodes.filter((n) => n.json.camera !== undefined && n.inScene).map((n) => n.index); }

  destroy(): void { this.mapping.destroy(); this.media.destroy(); this.resources.dispose(); }

  /** Name of the binary chunk, for tools that list the resources. */
  static readonly binaryChunk = GLB_BUFFER;
}
