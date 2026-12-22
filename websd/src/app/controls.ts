// Mouse, touch and keyboard: moves the free camera, and feeds the same devices to the scene as OpenXR input paths.
import { aabb, m4, quat, v3 } from '../math/math.ts';
import type { Mat4, Vec3 } from '../math/math.ts';
import { nodeTrigger } from '../engine/colliders.ts';
import { Engine } from '../engine/engine.ts';

/** Shown first when the scene has an avatar that walks. */
export const WALK_HELP: [string, string] = ['Click the ground', 'send the avatar there'];

export const HELP: [string, string][] = [
  ['Drag', 'orbit'], ['Right-drag', 'pan'], ['Wheel or pinch', 'zoom'], ['W A S D, arrows', 'move'], ['Q E', 'down, up'], ['Double-click', 'look at a point'], ['Drag + wheel', 'push or pull an object'], ['F', 'frame the scene'],
];

/** The same keys when the view moves with an avatar. */
export const AVATAR_HELP: [string, string][] = [
  WALK_HELP, ['W A S D, arrows', 'walk'], ['V', 'first or third person'], ['Drag', 'look around'], ['Wheel or pinch', 'zoom, up to first person'], ['Right-drag', 'free camera'], ['Drag + wheel', 'push or pull an object'], ['F', 'frame the scene'],
];

const RIGHT = '/user/hand/right', LEFT = '/user/hand/left', KEYBOARD = '/user/keyboard';
const BUTTON = ['select/click', 'trigger/click', 'trigger/value'], GRIP = ['squeeze/click', 'squeeze/value'];

/** Pose of a pointing device whose ray (-z) leaves the camera through a point of the canvas, in normalized device coordinates. */
export function pointerPose(world: Mat4, projection: Mat4, x: number, y: number): Mat4 {
  const inv = m4.mul(world, m4.invert(projection));
  const at = (z: number): Vec3 => {
    const h = [0, 1, 2, 3].map((r) => inv[r]! * x + inv[4 + r]! * y + inv[8 + r]! * z + inv[12 + r]!);
    return [h[0]! / h[3]!, h[1]! / h[3]!, h[2]! / h[3]!];
  };
  const near = at(-1), back = v3.norm(v3.sub(near, at(0)));
  const up = v3.norm(m4.dir(world, [0, 1, 0]));
  const right = v3.norm(v3.cross(up, back));
  const top = v3.cross(back, right);
  // A perspective ray starts at the eye, so that distances are those from the user.
  const origin = projection[15] === 0 ? m4.pos(world) : near;
  return m4.from([...right, 0, ...top, 0, ...back, 0, ...origin, 1]);
}

export class Controls {
  private readonly engine: Engine;
  private readonly keys = new Set<string>();
  /** Keys pressed since the last frame, so that a short tap between two frames still counts. */
  private readonly taps = new Set<string>();
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private mode: 'orbit' | 'pan' | 'scene' | null = null;
  private cursor: [number, number] | null = null;
  /** Path of the pointer since it went down in pixels, and when that was. A short one is a click. */
  private press = { path: 0, at: 0 };
  private hand = RIGHT;
  /** How far the pointer has been pushed along its ray, which moves a held object away or closer. */
  private reach = 0;
  /** The same, but chosen so that a held object rests on what is under the cursor. A mouse has no depth of its own. */
  private depth = 0;
  private readonly abort = new AbortController();

  constructor(engine: Engine) {
    this.engine = engine;
    const c = engine.canvas;
    c.tabIndex = 0;
    c.style.touchAction = 'none';
    c.style.outline = 'none';
    const o = { signal: this.abort.signal };
    c.addEventListener('pointerdown', (e) => this.down(e), o);
    c.addEventListener('pointermove', (e) => this.moved(e), o);
    for (const t of ['pointerup', 'pointercancel'] as const) c.addEventListener(t, (e) => this.up(e), o);
    c.addEventListener('pointerleave', () => { if (!this.pointers.size) this.cursor = null; }, o);
    c.addEventListener('contextmenu', (e) => e.preventDefault(), o);
    c.addEventListener('dblclick', (e) => { this.track(e); this.focus(); }, o);
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.wheel(Math.max(-0.5, Math.min(0.5, e.deltaY * (e.deltaMode === 1 ? 0.03 : 0.001)))); }, { ...o, passive: false });
    window.addEventListener('keydown', (e) => this.key(e, true), o);
    window.addEventListener('keyup', (e) => this.key(e, false), o);
    window.addEventListener('blur', () => this.release(), o);
  }

  dispose(): void { this.release(); this.abort.abort(); }

  private get input() { return this.engine.runtime?.user.input; }

  private track(e: MouseEvent): void {
    const r = this.engine.canvas.getBoundingClientRect();
    this.cursor = [((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2];
    this.aim(0);
  }

  /** Nodes that react to a pointer take the drag; anywhere else it moves the camera. */
  private hitsScene(): boolean {
    const rt = this.engine.runtime;
    const pose = rt?.user.input.pose(`${this.hand}/aim/pose`);
    if (!rt || !pose) return false;
    const targets = new Set((rt.interactivity.definition?.triggers ?? []).filter((t) => t.type === 2).flatMap((t) => t.nodes ?? []));
    if (!targets.size) return false;
    const hit = rt.spatial.raycast({ origin: m4.pos(pose), dir: v3.norm(m4.dir(pose, [0, 0, -1])) });
    for (let n = hit?.node ?? null; n; n = n.parent) if (targets.has(n.index)) return true;
    return false;
  }

  private down(e: PointerEvent): void {
    const { canvas } = this.engine;
    canvas.focus({ preventScroll: true });
    // Events made by scripts have no pointer to capture.
    try { canvas.setPointerCapture(e.pointerId); } catch { /* keep going without it */ }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size > 1) { this.releaseButton(); this.mode = 'pan'; return; }
    if (e.button !== 0) { this.mode = 'pan'; return; }
    this.input?.setPose(this.hand, 'aim', null);
    this.hand = e.shiftKey ? LEFT : RIGHT;
    this.track(e);
    this.input?.press(this.hand, BUTTON, true);
    this.mode = this.hitsScene() ? 'scene' : 'orbit';
    this.press = { path: 0, at: performance.now() };
  }

  private moved(e: PointerEvent): void {
    const p = this.pointers.get(e.pointerId);
    this.track(e);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    const all = [...this.pointers.values()];
    const spread = (): number => (all.length > 1 ? Math.hypot(all[0]!.x - all[1]!.x, all[0]!.y - all[1]!.y) : 0);
    const before = spread();
    p.x = e.clientX; p.y = e.clientY;
    this.press.path += Math.hypot(dx, dy);
    if (this.mode === 'orbit') this.orbit(dx, dy);
    else if (this.mode === 'pan') { this.pan(dx / all.length, dy / all.length); const after = spread(); if (before > 0 && after > 0) this.zoom(before / after); }
  }

  private up(e: PointerEvent): void {
    if (e.type === 'pointerup' && this.mode === 'orbit' && this.pointers.size === 1 && this.press.path < 6 && performance.now() - this.press.at < 500) this.walk();
    this.pointers.delete(e.pointerId);
    this.releaseButton();
    // One finger that stays down after a pinch goes on turning the view.
    this.mode = this.pointers.size === 1 ? 'orbit' : null;
    if (e.pointerType === 'touch' && !this.pointers.size) this.cursor = null;
  }

  /** A click on the ground sends the avatar there. */
  private walk(): void {
    const { engine } = this;
    if (!this.cursor || !engine.walkable) return;
    const pose = pointerPose(engine.world, engine.projection, ...this.cursor);
    engine.walkAlong(m4.pos(pose), v3.norm(m4.dir(pose, [0, 0, -1])));
  }

  private releaseButton(): void { this.reach = this.depth = 0; this.input?.press(RIGHT, BUTTON, false); this.input?.press(LEFT, BUTTON, false); }

  private release(): void {
    for (const k of this.keys) this.input?.press(KEYBOARD, [`${k}/click`], false);
    this.keys.clear();
    this.input?.press(RIGHT, GRIP, false);
    this.releaseButton();
    this.pointers.clear();
    this.mode = null;
  }

  private key(e: KeyboardEvent, on: boolean): void {
    if (e.target instanceof HTMLElement && e.target.closest('input, select, textarea, button, [contenteditable]')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // The position of the key counts, so that W A S D stay together on every keyboard layout.
    const k = e.code.replace(/^(Key|Digit|Arrow)/, '').toLowerCase();
    if (!on) this.keys.delete(k); else { this.keys.add(k); this.taps.add(k); }
    this.input?.press(KEYBOARD, [`${k}/click`], on);
    if (k === 'g') this.input?.press(RIGHT, GRIP, on);
    if (on && !e.repeat && k === 'f') this.engine.frameScene();
    if (on && !e.repeat && k === 'v') this.engine.switchPerson();
    if (['up', 'down', 'left', 'right', 'space'].includes(k)) e.preventDefault();
  }

  private orbit(dx: number, dy: number): void {
    if (!dx && !dy) return;
    this.engine.takeOver(true);
    const o = this.engine.orbit;
    if (this.engine.view.kind === 'first') { o.yaw += dx * 0.004; o.pitch = Math.max(-1.3, Math.min(1.3, o.pitch + dy * 0.004)); return; }
    o.yaw -= dx * 0.006;
    o.pitch = Math.max(-1.55, Math.min(1.55, o.pitch - dy * 0.006));
  }

  /** The point below the cursor, at the distance of the target, stays below the cursor. */
  private pan(dx: number, dy: number): void {
    const { engine } = this;
    engine.takeOver();
    const o = engine.orbit;
    const q = Engine.rotation(o);
    const k = (2 * o.distance) / (engine.projection[5]! * Math.max(1, engine.canvas.clientHeight));
    o.target = v3.add(o.target, quat.rotate(q, [-dx * k, dy * k, 0]));
  }

  private wheel(d: number): void {
    if (this.mode === 'scene') this.reach -= d * 2;
    else this.zoom(Math.exp(d));
  }

  private zoom(k: number): void {
    const { engine } = this;
    // Close behind the avatar is its own view, and back out again.
    if (engine.view.kind === 'first') { if (k > 1) { engine.setView({ kind: 'follow' }); engine.orbit.distance = 1.6; } return; }
    engine.takeOver(true);
    const o = engine.orbit;
    o.distance = Math.max(0.02, Math.min(2000, o.distance * k));
    if (engine.view.kind === 'follow' && o.distance < 1) engine.setView({ kind: 'first' });
  }

  private focus(): void {
    const { engine } = this;
    const pose = this.input?.pose(`${this.hand}/aim/pose`);
    const hit = pose && engine.runtime?.spatial.raycast({ origin: m4.pos(pose), dir: v3.norm(m4.dir(pose, [0, 0, -1])) });
    if (!hit) return;
    engine.takeOver();
    engine.orbit.target = hit.point;
  }

  private follow(dt: number): void {
    const rt = this.engine.runtime;
    const ray = this.mode === 'scene' && this.cursor && rt ? pointerPose(this.engine.world, this.engine.projection, ...this.cursor) : null;
    const held = ray && rt ? rt.interactivity.carried(rt.user) : [];
    const first = held[0];
    if (!ray || !rt || !first || first.distance <= 0) return;
    const dir = v3.norm(m4.dir(ray, [0, 0, -1]));
    const own = new Set(held.flatMap((h) => [...h.node.subtree()]));
    // Things that can be pushed are no surface to rest on, so a ball dragged over them knocks them down.
    const hit = rt.spatial.raycast({ origin: m4.pos(ray), dir }, (n) => own.has(n) || nodeTrigger(n, 0)?.isStatic === false, first.distance * 4);
    if (!hit) return;
    const half = v3.scale(aabb.size(rt.spatial.bounds(first.node)), 0.5);
    const thick = hit.normal.reduce((s, n, i) => s + Math.abs(n) * half[i]!, 0);
    const goal = Math.max(first.distance * 0.2, hit.distance - thick / Math.max(0.25, -v3.dot(hit.normal, dir))) - first.distance;
    this.depth += (goal - this.depth) * (1 - Math.exp(-dt * 14));
  }

  private aim(dt: number): void {
    const { engine, input } = this;
    if (!input) return;
    input.cursor = this.cursor;
    if (dt > 0) this.follow(dt);
    const reach = this.reach + this.depth;
    const pose = this.cursor && pointerPose(engine.world, engine.projection, ...this.cursor);
    input.setPose(this.hand, 'aim', pose && (reach ? m4.mul(pose, m4.compose([0, 0, -reach], [0, 0, 0, 1], [1, 1, 1])) : pose), dt);
    input.setPose('/user/eyes_ext', 'gaze', engine.world, dt);
  }

  /** Call once per frame, before the engine draws. */
  update(dt: number): void {
    const { engine } = this;
    const keys = new Set([...this.keys, ...this.taps]);
    this.taps.clear();
    const axis = (minus: string[], plus: string[]): number => Number(plus.some((k) => keys.has(k))) - Number(minus.some((k) => keys.has(k)));
    const d: Vec3 = [axis(['a', 'left'], ['d', 'right']), axis(['q'], ['e']), axis(['w', 'up'], ['s', 'down'])];
    if (engine.attached && engine.walkable && (d[0] || d[2]) && !d[1]) engine.steer(d[0], d[2], Math.min(dt, 0.1));
    else if (d.some(Boolean) && dt > 0) {
      engine.takeOver();
      const o = engine.orbit;
      const speed = Math.max(0.4, o.distance * 0.7) * (keys.has('shiftleft') || keys.has('shiftright') ? 3 : 1) * Math.min(dt, 0.1);
      const step = v3.scale(quat.rotate(Engine.rotation(o), [d[0], 0, d[2]]), speed);
      o.target = v3.add(o.target, [step[0], step[1] + d[1] * speed, step[2]]);
    }
    this.aim(dt);
  }
}
