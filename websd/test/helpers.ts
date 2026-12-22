import assert from 'node:assert/strict';
import { createWebMaf } from '../src/mpeg/handlers.ts';
import { SceneRuntime } from '../src/engine/runtime.ts';
import type { RuntimeOptions } from '../src/engine/runtime.ts';
import { m4, quat, v3 } from '../src/math/math.ts';
import type { Mat4, Vec3 } from '../src/math/math.ts';
import type { Builder } from '../tools/builder.ts';

export const near = (a: ArrayLike<number>, b: ArrayLike<number>, eps = 1e-4, what = ''): void => {
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i]! - b[i]!) < eps, `${what}[${i}] ${a[i]} != ${b[i]}`);
};

export const lookAt = (eye: Vec3, target: Vec3): Mat4 => {
  const z = v3.norm(v3.sub(eye, target)), x = v3.norm(v3.cross([0, 1, 0], z)), y = v3.cross(z, x);
  return m4.from([...x, 0, ...y, 0, ...z, 0, ...eye, 1]);
};

/** A scene with a clock that only moves when the test says so. */
export class Stage {
  time = 0;
  rt!: SceneRuntime;
  view: Mat4 = lookAt([0, 0, 10], [0, 0, 0]);
  projection: Mat4 = m4.perspective(0.8, 1, 0.05);
  readonly messages: string[] = [];

  static async open(b: Builder, o: Partial<RuntimeOptions> = {}): Promise<Stage> {
    const s = new Stage();
    const files = b.finish();
    const main = [...files.keys()].find((f) => f.endsWith('.gltf'))!;
    s.rt = await SceneRuntime.open({ files, main }, { maf: (f) => createWebMaf(f), now: () => s.time, report: (m) => s.messages.push(m), ...o });
    s.rt.clock.start();
    return s;
  }

  /** Lets the pipelines open, which takes a few turns of the event loop. */
  async settle(): Promise<void> { for (let i = 0; i < 5; i++) { await new Promise((r) => setTimeout(r, 0)); this.step(); } }

  step(): void { this.rt.step(this.view, this.projection); this.rt.refill(); }
  run(seconds: number, fps = 50): void { const n = Math.round(seconds * fps); for (let i = 0; i < n; i++) { this.time += 1 / fps; this.step(); } }

  node(name: string) { const n = this.rt.graph.nodes.find((x) => x.json.name === name); assert.ok(n, `node ${name}`); return n; }
  pos(name: string): Vec3 { return m4.pos(this.node(name).world); }

  /** Points the right hand from the eye at a place and presses or releases its button. */
  point(target: Vec3, down: boolean, user = this.rt.user): void {
    const eye = m4.pos(this.view);
    user.input.setPose('/user/hand/right', 'aim', lookAt(eye, target));
    user.input.press('/user/hand/right', ['select/click', 'trigger/click', 'trigger/value'], down);
  }
}
export { m4, quat, v3 };
