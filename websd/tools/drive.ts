// Drives the viewer from scripts with a clock of its own, so that checks also work in a tab that is not visible.
//   const d = (await import('/tools/drive.ts')).drive(engine, controls); await d.run(2); await d.drag([x, y], [x2, y2]);
import type { Engine } from '../src/engine/engine.ts';
import type { Controls } from '../src/app/controls.ts';
import { m4 } from '../src/math/math.ts';
import type { Vec3 } from '../src/math/math.ts';

const turn = (): Promise<void> => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });

export function drive(engine: Engine, controls: Controls) {
  engine.stop();
  const clock = engine.runtime!.clock as unknown as { source: () => number; base: number; started: number | null; now: number };
  let t = 0;
  const now = clock.now;
  clock.source = () => t; clock.base = now; clock.started = 0;
  const ev = (type: string, p: number[], button = 0): void => { engine.canvas.dispatchEvent(new PointerEvent(type, { pointerId: 77, clientX: p[0]!, clientY: p[1]!, button, bubbles: true })); };
  const api = {
    async run(seconds: number, fps = 60, pause = 0): Promise<void> {
      for (let i = 0; i < Math.round(seconds * fps); i++) { t += 1 / fps; controls.update(1 / fps); engine.frame(); await turn(); if (pause) await new Promise((r) => setTimeout(r, pause)); }
    },
    async drag(a: number[], b: number[], seconds = 0.5): Promise<void> {
      ev('pointermove', a); await api.run(0.05); ev('pointerdown', a); await api.run(0.05);
      const n = 20;
      for (let i = 1; i <= n; i++) { ev('pointermove', a.map((x, k) => x + (b[k]! - x) * (i / n))); await api.run(seconds / n); }
      ev('pointerup', b); await api.run(0.05);
    },
    async click(p: number[]): Promise<void> { ev('pointermove', p); await api.run(0.05); ev('pointerdown', p); await api.run(0.05); ev('pointerup', p); await api.run(0.05); },
    /** Position of a node on the canvas in CSS pixels. */
    screen(name: string): number[] { return api.project(m4.pos(api.node(name).world)); },
    project(p: Vec3): number[] {
      const vp = m4.mul(engine.projection, m4.invert(engine.world));
      const h = [0, 1, 3].map((r) => vp[r]! * p[0] + vp[4 + r]! * p[1] + vp[8 + r]! * p[2] + vp[12 + r]!) as [number, number, number];
      return [((h[0] / h[2] + 1) / 2) * engine.canvas.clientWidth, ((1 - h[1] / h[2]) / 2) * engine.canvas.clientHeight];
    },
    node(name: string) { const n = engine.runtime!.graph.nodes.find((x) => x.json.name === name); if (!n) throw new Error(`no node ${name}`); return n; },
    pos(name: string): number[] { return m4.pos(api.node(name).world).map((x) => Math.round(x * 1000) / 1000); },
    log(): string[] { return engine.runtime!.interactivity.log.map((l) => `${l.time.toFixed(2)} ${l.behavior === null ? '-' : (engine.runtime!.interactivity.behaviors[l.behavior]!.def as { name?: string }).name} ${l.text}`); },
  };
  return api;
}
