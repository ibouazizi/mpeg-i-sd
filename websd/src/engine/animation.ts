// glTF animations with the state machine of MPEG_animation_timing (7.6, Table 26).
import { quat, v3 } from '../math/math.ts';
import type { Quat, Vec3 } from '../math/math.ts';
import type { Gltf, GltfAnimation } from '../gltf/types.ts';
import type { NodeState, SceneGraph } from './graph.ts';
import type { AccessorStore } from './store.ts';

export const AnimationControl = { play: 0, stopAtInitial: 1, stopAtFinal: 2, pause: 3, restart: 4, update: 5, loop: 6, loopRelative: 7 } as const;

export interface AnimationEvent {
  index: number; speed: number; state: number; startFrame?: number; endFrame?: number; order: number; channels: { weight: number; index: number }[];
}
export interface AnimationSample { applyToAll: boolean; events: AnimationEvent[] }

/** Parses a glTFAnimationSample (7.6.3). */
export function parseAnimationSample(b: Uint8Array): AnimationSample {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const applyToAll = d.getUint8(0) >> 7 === 1;
  const n = d.getUint16(1);
  const events: AnimationEvent[] = [];
  let p = 3;
  for (let i = 0; i < n; i++) {
    const e: AnimationEvent = { index: d.getUint32(p), speed: d.getInt32(p + 4) / 65536, state: d.getUint8(p + 8), order: 0, channels: [] };
    p += 9;
    if (e.state === AnimationControl.loop) { e.startFrame = d.getUint32(p); e.endFrame = d.getUint32(p + 4); p += 8; }
    e.order = d.getUint8(p);
    const c = d.getUint32(p + 1);
    p += 5;
    // The syntax says int(8), but the unit of 1/255 only makes sense for unsigned values.
    for (let k = 0; k < c; k++, p += 5) e.channels.push({ weight: d.getUint8(p) / 255, index: d.getUint32(p + 1) });
    events.push(e);
  }
  if (applyToAll && n !== 1) throw new Error('animation sample: apply_to_all needs exactly one event (7.6.4)');
  return { applyToAll, events };
}

/** What an animation gives a node at one time. */
export interface NodePose { t?: Vec3; r?: Quat; s?: Vec3; weights?: number[] }
export type Pose = Map<NodeState, NodePose>;

type Mode = 'initial' | 'playing' | 'paused' | 'final';

export class AnimationState {
  mode: Mode = 'initial';
  speed = 1;
  loop: 'none' | 'loop' | 'relative' = 'none';
  order = 0;
  start = 0;
  end = 0;
  duration = 0;
  readonly weights = new Map<number, number>();
  /** Unwrapped animation time at the scene time `at`. */
  private time = 0;
  private at = 0;
  /** Scene time at which the clock of this animation was stopped. */
  private held: number | null = null;

  /** Unwrapped position: it leaves [start, end] while the animation loops. */
  raw(now: number): number { return this.mode === 'playing' ? this.time + ((this.held ?? now) - this.at) * this.speed : this.time; }

  /** Stops the clock of the animation without changing its state, so that controls that arrive in between still count. */
  hold(now: number): void { this.held ??= now; }

  /** Goes on from the point at which `hold` was called. */
  release(now: number): void { if (this.held !== null) { this.at += now - this.held; this.held = null; } }

  private anchor(now: number): void { this.time = this.raw(now); this.at = now; }

  control(state: number, time: number, speed?: number, start?: number, end?: number): void {
    const now = this.held ?? time;
    switch (state) {
      case AnimationControl.play:
      case AnimationControl.loop:
      case AnimationControl.loopRelative:
        this.anchor(now);
        if (speed !== undefined) this.speed = speed;
        this.loop = state === AnimationControl.play ? 'none' : state === AnimationControl.loop ? 'loop' : 'relative';
        this.start = start ?? 0;
        this.end = end ?? this.duration;
        if (this.mode === 'initial' || this.mode === 'final') this.rewind();
        this.mode = 'playing';
        break;
      case AnimationControl.stopAtInitial: this.mode = 'initial'; this.rewind(); break;
      case AnimationControl.stopAtFinal: this.time = this.speed < 0 ? this.start : this.end; this.mode = 'final'; break;
      case AnimationControl.pause: if (this.mode === 'playing') { this.anchor(now); this.mode = 'paused'; } break;
      case AnimationControl.restart:
        if (speed !== undefined) this.speed = speed;
        if (this.end === this.start) this.end = this.duration;
        this.rewind(); this.at = now; this.mode = 'playing';
        break;
      case AnimationControl.update: this.anchor(now); if (speed !== undefined) this.speed = speed; break;
      default: throw new Error(`animation state ${state} is reserved`);
    }
  }

  /** Continues a paused animation without touching its range or loop mode. */
  resume(now: number): void { if (this.mode === 'paused') { this.at = this.held ?? now; this.mode = 'playing'; } }

  private rewind(): void { this.time = this.speed < 0 ? this.end : this.start; }

  /** Position inside the key frames, and the number of completed loops. */
  sample(now: number): { time: number; pass: number } | null {
    if (this.mode === 'initial') return null;
    const t = this.raw(now);
    const span = this.end - this.start;
    if (this.loop === 'none' || span <= 0 || this.mode === 'final') {
      const c = Math.min(this.end, Math.max(this.start, t));
      if (this.mode === 'playing' && c !== t) { this.time = c; this.mode = 'final'; }
      return { time: c, pass: 0 };
    }
    const pass = Math.floor((t - this.start) / span);
    return { time: t - pass * span, pass };
  }
}

interface Curve { times: Float32Array; values: Float32Array; stride: number; mode: 'LINEAR' | 'STEP' | 'CUBICSPLINE'; rotation: boolean }

export function evaluate(c: Curve, t: number): number[] {
  const { times, values, stride: n, mode } = c;
  const last = times.length - 1;
  const cubic = mode === 'CUBICSPLINE';
  const at = (k: number, part = 1): number[] => {
    const o = cubic ? (k * 3 + part) * n : k * n;
    return Array.from(values.subarray(o, o + n));
  };
  if (t <= times[0]!) return at(0);
  if (t >= times[last]!) return at(last);
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (times[mid]! <= t) lo = mid; else hi = mid; }
  if (mode === 'STEP') return at(lo);
  const dt = times[hi]! - times[lo]!;
  const u = (t - times[lo]!) / dt;
  const a = at(lo);
  const b = at(hi);
  if (cubic) {
    const m0 = at(lo, 2), m1 = at(hi, 0);
    const u2 = u * u, u3 = u2 * u;
    const v = a.map((x, i) => (2 * u3 - 3 * u2 + 1) * x + dt * (u3 - 2 * u2 + u) * m0[i]! + (3 * u2 - 2 * u3) * b[i]! + dt * (u3 - u2) * m1[i]!);
    return c.rotation ? quat.norm(v as Quat) : v;
  }
  return c.rotation ? quat.slerp(a as Quat, b as Quat, u) : a.map((x, i) => x + (b[i]! - x) * u);
}

const power = (q: Quat, n: number): Quat => {
  let r = quat.identity();
  const b = n < 0 ? quat.conj(q) : q;
  // The exponent is a loop count, so fold it by angle rather than multiplying it out.
  const half = Math.acos(Math.min(1, Math.max(-1, b[3])));
  const s = Math.sin(half);
  if (s > 1e-6) { const h = (half * Math.abs(n)) % (2 * Math.PI); r = [(b[0] / s) * Math.sin(h), (b[1] / s) * Math.sin(h), (b[2] / s) * Math.sin(h), Math.cos(h)]; }
  return r;
};

export class AnimationSystem {
  private readonly states = new Map<GltfAnimation, AnimationState>();
  private json: Gltf = { asset: { version: '2.0' } };
  private readonly store: AccessorStore;
  /** False while avatar or viewport control suspends the animations. */
  enabled = true;

  constructor(store: AccessorStore) { this.store = store; }

  rebuild(json: Gltf): void {
    this.json = json;
    const live = new Set(json.animations);
    for (const a of this.states.keys()) if (!live.has(a)) this.states.delete(a);
    for (const a of json.animations ?? []) {
      let s = this.states.get(a);
      if (!s) this.states.set(a, (s = new AnimationState()));
      const d = Math.max(0, ...a.samplers.map((x) => { const t = this.store.floats(x.input); return t ? t[t.length - 1]! : 0; }));
      if (s.end === s.duration) s.end = d;
      s.duration = d;
    }
  }

  state(index: number): AnimationState | undefined {
    const a = this.json.animations?.[index];
    return a && this.states.get(a);
  }

  /** Time of a key frame, taken from the sampler with the most key frames. */
  frameTime(index: number, frame: number): number {
    const inputs = (this.json.animations?.[index]?.samplers ?? []).map((s) => this.store.floats(s.input)).filter((x) => x !== null);
    const longest = inputs.reduce<Float32Array | null>((m, x) => (!m || x.length > m.length ? x : m), null);
    return longest ? longest[Math.min(frame, longest.length - 1)]! : 0;
  }

  apply(s: AnimationSample, now: number): void {
    const [first] = s.events;
    const events = s.applyToAll && first ? (this.json.animations ?? []).map((_, index) => ({ ...first, index })) : s.events;
    for (const e of events) {
      const a = this.state(e.index);
      if (!a) continue;
      const range = e.state === AnimationControl.loop ? [this.frameTime(e.index, e.startFrame!), this.frameTime(e.index, e.endFrame!)] : [];
      a.control(e.state, now, e.speed, range[0], range[1]);
      a.order = e.order;
      if (e.channels.length) { a.weights.clear(); for (const c of e.channels) a.weights.set(c.index, c.weight); }
    }
  }

  /** Loops the animations that nothing in the scene controls. */
  playAll(now: number, controlled: Set<number>): void {
    for (const [i, a] of (this.json.animations ?? []).entries()) { const s = this.states.get(a)!; if (s.mode === 'initial' && !controlled.has(i)) s.control(AnimationControl.loop, now); }
  }

  /** Pose at a time of an animation, apart from its state. `only` limits it to some nodes. */
  pose(graph: SceneGraph, index: number, time: number, only?: Set<NodeState>): Pose {
    const out: Pose = new Map();
    const a = this.json.animations?.[index];
    for (const ch of a?.channels ?? []) {
      const node = ch.target.node === undefined ? undefined : graph.nodes[ch.target.node];
      const curve = node && (!only || only.has(node)) ? this.curve(a!, ch) : null;
      if (!node || !curve) continue;
      const v = evaluate(curve, time);
      let p = out.get(node);
      if (!p) out.set(node, (p = {}));
      if (ch.target.path === 'translation') p.t = v as Vec3;
      else if (ch.target.path === 'scale') p.s = v as Vec3;
      else if (curve.rotation) p.r = v as Quat;
      else p.weights = v;
    }
    return out;
  }

  private curve(a: GltfAnimation, ch: GltfAnimation['channels'][number]): Curve | null {
    const smp = a.samplers[ch.sampler]!;
    const times = this.store.floats(smp.input), values = this.store.floats(smp.output);
    if (!times?.length || !values) return null;
    const mode = smp.interpolation ?? 'LINEAR';
    return { times, values, mode, rotation: ch.target.path === 'rotation', stride: values.length / times.length / (mode === 'CUBICSPLINE' ? 3 : 1) };
  }

  update(graph: SceneGraph, now: number): void {
    for (const n of graph.nodes) { n.animated = {}; n.animatedWeights = null; }
    if (!this.enabled) return;
    const list = (this.json.animations ?? []).map((a) => ({ a, s: this.states.get(a)! })).sort((x, y) => x.s.order - y.s.order);
    for (const { a, s } of list) {
      const p = s.sample(now);
      if (!p) continue;
      for (const [i, ch] of a.channels.entries()) {
        const node = ch.target.node === undefined ? undefined : graph.nodes[ch.target.node];
        const curve = node && this.curve(a, ch);
        if (!node || !curve) continue;
        const { rotation } = curve;
        let v = evaluate(curve, p.time);
        if (s.loop === 'relative' && p.pass && ch.target.path !== 'weights' && ch.target.path !== 'scale') {
          const a0 = evaluate(curve, s.start), a1 = evaluate(curve, s.end);
          v = rotation ? quat.mul(power(quat.mul(a1 as Quat, quat.conj(a0 as Quat)), p.pass), v as Quat) : v3.mad(v as Vec3, v3.sub(a1 as Vec3, a0 as Vec3), p.pass);
        }
        const w = s.weights.get(i) ?? 1;
        const { animated, local } = node;
        if (ch.target.path === 'translation') animated.t = v3.lerp(animated.t ?? local.t, v as Vec3, w);
        else if (ch.target.path === 'scale') animated.s = v3.lerp(animated.s ?? local.s, v as Vec3, w);
        else if (rotation) animated.r = quat.slerp(animated.r ?? local.r, v as Quat, w);
        else { const base = node.animatedWeights ?? node.weights ?? v.map(() => 0); node.animatedWeights = v.map((x, k) => (base[k] ?? 0) + (x - (base[k] ?? 0)) * w); }
      }
    }
  }
}
