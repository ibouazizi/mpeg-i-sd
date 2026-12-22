// A small external renderer for MPEG_node_mapping. It draws HTML labels over the picture and only knows the scene through the
// Generic Render Control API: poses of the mapped nodes, and the pose of the user, which it asks for through the callback.
import type { Engine } from '../engine/engine.ts';
import type { GenericRenderControl, GraphChange, MappedPose, RenderConfiguration, StatusCallback } from '../engine/node-mapping.ts';
import { m4 } from '../math/math.ts';
import type { Mat4 } from '../math/math.ts';
import type { MpegMediaItem } from '../gltf/types.ts';
import { h } from './dom.ts';

export const LABELS = 'urn:websd:labels';
/** Metres from which labels are hidden. */
const FAR = 14;
const active = new Set<LabelRenderer>();

export class LabelRenderer implements GenericRenderControl {
  private readonly engine: Engine;
  private readonly host: HTMLElement;
  private readonly labels = new Map<number, { element: HTMLElement; pose: Mat4 }>();
  private names: Record<string, string> = {};
  private ask: StatusCallback = () => null;
  private visible = false;

  constructor(engine: Engine, host: HTMLElement) { this.engine = engine; this.host = host; }

  init(source: { media: unknown }): void {
    const uri = (source.media as MpegMediaItem | undefined)?.alternatives?.[0]?.uri;
    if (!uri) return;
    this.engine.runtime?.resources.bytes(uri).then((b) => {
      this.names = JSON.parse(new TextDecoder().decode(b)) as Record<string, string>;
      for (const [id, l] of this.labels) l.element.textContent = this.name(id);
    }, (e: Error) => this.engine.onmessage?.(`labels: ${e.message}`));
  }
  private name(id: number): string { return String(this.names[id] ?? `#${id}`); }
  configure(c: RenderConfiguration): void { this.update(c.nodes); }
  start(): void { this.visible = true; active.add(this); }
  pause(): void { /* Labels do not move on their own. */ }
  resume(): void { this.visible = true; }
  stop(): void { this.visible = false; active.delete(this); for (const l of this.labels.values()) l.element.remove(); this.labels.clear(); }
  update(nodes: MappedPose[]): void {
    for (const n of nodes) {
      const l = this.labels.get(n.referenceId);
      if (l) { l.pose = n.pose; continue; }
      const element = h('div', { className: 'label' }, this.name(n.referenceId));
      element.hidden = true;
      this.host.append(element);
      this.labels.set(n.referenceId, { element, pose: n.pose });
    }
  }
  updateGraph(changes: GraphChange[]): void { for (const c of changes) if (c.operation === 'REMOVE') { this.labels.get(c.referenceId)?.element.remove(); this.labels.delete(c.referenceId); } }
  registerCallback(f: StatusCallback): void { this.ask = f; }

  draw(): void {
    const { engine } = this;
    const view = this.ask('userPose') as Mat4 | null;
    if (!view) return;
    const vp = m4.mul(engine.projection, m4.invert(view));
    for (const { element, pose } of this.labels.values()) {
      const [x, y, z] = m4.pos(pose);
      const c = [0, 1, 3].map((r) => vp[r]! * x + vp[4 + r]! * y + vp[8 + r]! * z + vp[12 + r]!);
      // Labels of things that are far away would only cover the scene.
      const near = Math.min(Math.max((FAR - c[2]!) / 3, 0), 1);
      const shown = this.visible && c[2]! > 0 && near > 0 && engine.settings.stereo === 'mono';
      element.hidden = !shown;
      if (!shown) continue;
      element.style.opacity = String(near);
      element.style.transform = `translate(${((c[0]! / c[2]! + 1) / 2) * engine.canvas.clientWidth}px, ${((1 - c[1]! / c[2]!) / 2) * engine.canvas.clientHeight}px) translate(-50%, -100%)`;
    }
  }
}

export function drawLabels(): void { for (const l of active) l.draw(); }
