// MPEG_node_mapping and the Generic Render Control API (G.5): keeps external renderers aligned with this one.
import { m4 } from '../math/math.ts';
import type { Mat4 } from '../math/math.ts';
import type { Gltf, NodeMapping } from '../gltf/types.ts';
import { compileExpression } from '../mpeg/expression.ts';
import type { NodeState, SceneGraph } from './graph.ts';
import type { MediaManager } from './media.ts';

export const DEFAULT_COMPONENT = 'urn:mpeg:sd:component:default';

export interface MappedPose { referenceId: number; pose: Mat4 }
export interface GraphChange { operation: 'ADD' | 'REMOVE' | 'UPDATE'; referenceId: number; attributes?: Record<string, unknown> }
export interface RenderConfiguration {
  /** Presentation time that corresponds to `mediaTime` of the source media, and the clock rate in ticks per second. */
  presentationTime: number; mediaTime: number; clockRate: number; nodes: MappedPose[]; mainCamera: Mat4;
}
/** Answers the questions of an external renderer at any time, for example for the pose of the user. */
export type StatusCallback = (what: 'userPose' | 'time' | 'node', referenceId?: number) => unknown;

/** Table G.21. Implemented by external renderers. */
export interface GenericRenderControl {
  init(source: { index: number; name: string; media: unknown; buffers: unknown[] }): void;
  configure(c: RenderConfiguration): void;
  start(): void;
  pause(): void;
  resume(): void;
  stop(): void;
  update(nodes: MappedPose[]): void;
  updateGraph(changes: GraphChange[]): void;
  registerCallback(f: StatusCallback): void;
}

interface Mapped { node: NodeState; def: NodeMapping; key: string; frames: number; last: Mat4 | null }
interface Session { component: GenericRenderControl; urn: string; source: number; nodes: Mapped[]; configured: boolean; state: 'idle' | 'running' | 'paused' }

/** The schema and the tables spell some properties differently. Both are read. */
export function mappingUpdate(m: any): { occurrences: number[]; events: number[]; frames: number; combination: string } {
  const u = m.updateRecommendation ?? m.updateRecommandation ?? {};
  const names = ['ONCE', 'EVENT', 'N_FRAME'];
  const list = (u.synchronizationOccurrences ?? u.synchronizationOccurences ?? [1]) as (number | string)[];
  return {
    occurrences: list.map((x) => (typeof x === 'string' ? names.indexOf(x) : x)), events: u.events ?? [], frames: Math.max(1, u.frameNumber ?? u.numberOfFrames ?? 1),
    combination: u.synchronizationOccurrenceCombination ?? u.synchronizationOccurenceCombination ?? '|',
  };
}

export class NodeMappingSystem {
  private readonly components = new Map<string, () => GenericRenderControl>();
  private sessions: Session[] = [];
  readonly missing = new Set<string>();
  private json: Gltf = { asset: { version: '2.0' } };
  private now = 0;
  private view: Mat4 = m4.identity();

  /** Makes a component available. The factory runs once for each media source that nodes are mapped to. */
  register(urn: string, make: () => GenericRenderControl): void { this.components.set(urn, make); }

  rebuild(json: Gltf, graph: SceneGraph): void {
    this.json = json;
    const wanted = new Map<string, Mapped[]>();
    for (const node of graph.nodes) for (const def of (node.json.extensions?.MPEG_node_mapping?.mappings ?? []) as NodeMapping[]) {
      const urn = def.component ?? DEFAULT_COMPONENT;
      const id = `${def.source}|${urn}`;
      wanted.set(id, [...(wanted.get(id) ?? []), { node, def, key: JSON.stringify(def), frames: 0, last: null }]);
    }
    this.missing.clear();
    const kept: Session[] = [];
    for (const [id, nodes] of wanted) {
      const [source, urn] = [Number(id.slice(0, id.indexOf('|'))), id.slice(id.indexOf('|') + 1)];
      const old = this.sessions.find((s) => s.source === source && s.urn === urn);
      if (old) {
        // A scene update changed the mapped nodes: tell the renderer what came, went or changed.
        const find = (l: Mapped[], m: Mapped): Mapped | undefined => l.find((x) => x.def.referenceId === m.def.referenceId);
        const changes: GraphChange[] = [
          ...old.nodes.filter((m) => !find(nodes, m)).map((m) => ({ operation: 'REMOVE' as const, referenceId: m.def.referenceId })),
          ...nodes.flatMap((m): GraphChange[] => { const o = find(old.nodes, m); return !o ? [{ operation: 'ADD', referenceId: m.def.referenceId, attributes: { source } }] : o.key !== m.key ? [{ operation: 'UPDATE', referenceId: m.def.referenceId, attributes: { transform: m.def.transform, supportsInteractivity: m.def.supportsInteractivity } }] : []; }),
        ];
        if (changes.length && old.configured) old.component.updateGraph(changes);
        old.nodes = nodes.map((m) => { const o = find(old.nodes, m); return o && o.key === m.key && o.node === m.node ? o : m; });
        kept.push(old);
        continue;
      }
      const make = this.components.get(urn);
      if (!make) { this.missing.add(urn); continue; }
      kept.push({ component: make(), urn, source, nodes, configured: false, state: 'idle' });
    }
    for (const s of this.sessions) if (!kept.includes(s)) s.component.stop();
    this.sessions = kept;
  }

  /** The transform maps scene coordinates to those of the external renderer, below an anchor those of the trackable (Table G.22). */
  private pose(m: Mapped): Mat4 {
    let world = m.node.world;
    for (let n: NodeState | null = m.node; n; n = n.parent) if (n.override) { world = m4.mul(m4.invert(n.override), world); break; }
    return m.def.transform ? m4.mul(m4.from(m.def.transform), world) : m4.from(world);
  }

  update(now: number, view: Mat4, triggers: boolean[], media: MediaManager): void {
    this.now = now;
    this.view = view;
    for (const s of this.sessions) {
      const c = s.component;
      const entry = media.get(s.source);
      if (!s.configured) {
        const item = this.json.extensions?.MPEG_media?.media?.[s.source];
        c.init({ index: s.source, name: item?.name ?? `media ${s.source}`, media: item, buffers: entry?.pipeline?.buffers ?? [] });
        c.registerCallback((what, id) => (what === 'userPose' ? this.view : what === 'time' ? this.now : s.nodes.filter((m) => m.def.referenceId === id).map((m) => this.pose(m))[0]));
        c.configure({ presentationTime: now, mediaTime: entry?.timeline.position(now) ?? 0, clockRate: 1000, nodes: s.nodes.map((m) => ({ referenceId: m.def.referenceId, pose: this.pose(m) })), mainCamera: view });
        s.configured = true;
        continue;
      }
      const playing = !entry || entry.timeline.state === 'playing';
      if (playing && s.state === 'idle') { c.start(); s.state = 'running'; }
      else if (!playing && s.state === 'running' && entry!.timeline.state === 'paused') { c.pause(); s.state = 'paused'; }
      else if (playing && s.state === 'paused') { c.resume(); s.state = 'running'; }
      else if (entry && ['waiting', 'ended'].includes(entry.timeline.state) && s.state !== 'idle') { c.stop(); s.state = 'idle'; }
      const poses: MappedPose[] = [];
      for (const m of s.nodes) {
        const u = mappingUpdate(m.def);
        m.frames++;
        const holds = u.occurrences.map((o) => (o === 1 ? u.events.some((e) => triggers[e]) : o === 2 ? m.frames % u.frames === 0 : false));
        const simple = /^\s*[|&]?\s*$/.test(u.combination);
        const all = u.occurrences.map((_, i) => i);
        const due = simple ? (u.combination.includes('&') ? holds.every(Boolean) : holds.some(Boolean)) : compileExpression(u.combination, all)((i) => holds[i] ?? false);
        if (!due) continue;
        poses.push({ referenceId: m.def.referenceId, pose: this.pose(m) });
      }
      if (poses.length) c.update(poses);
    }
  }

  destroy(): void { for (const s of this.sessions) s.component.stop(); this.sessions = []; }

  get active(): { urn: string; source: number; nodes: number }[] { return this.sessions.map((s) => ({ urn: s.urn, source: s.source, nodes: s.nodes.length })); }
}

/** A renderer that only records the calls, for tests and for the inspector of the viewer. */
export class RecordingRenderer implements GenericRenderControl {
  readonly calls: { method: string; detail: string; count: number }[] = [];
  callback: StatusCallback | null = null;
  poses = new Map<number, Mat4>();
  private add(method: string, detail = ''): void {
    const last = this.calls.at(-1);
    if (last?.method === method && last.detail === detail) { last.count++; return; }
    this.calls.push({ method, detail, count: 1 });
    if (this.calls.length > 60) this.calls.shift();
  }
  init(s: { name: string }): void { this.add('init', s.name); }
  configure(c: RenderConfiguration): void { for (const n of c.nodes) this.poses.set(n.referenceId, n.pose); this.add('configure', `${c.nodes.length} nodes`); }
  start(): void { this.add('start'); }
  pause(): void { this.add('pause'); }
  resume(): void { this.add('resume'); }
  stop(): void { this.add('stop'); }
  update(nodes: MappedPose[]): void { for (const n of nodes) this.poses.set(n.referenceId, n.pose); this.add('update', nodes.map((n) => `#${n.referenceId}`).join(' ')); }
  updateGraph(c: GraphChange[]): void { this.add('updateGraph', c.map((x) => `${x.operation} #${x.referenceId}`).join(' ')); }
  registerCallback(f: StatusCallback): void { this.callback = f; this.add('registerCallback'); }
}
