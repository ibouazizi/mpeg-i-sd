// MPEG_scene_interactivity and MPEG_node_interactivity (8.2) with the multi-user triggers of Annex I.
import { m4, quat, v3 } from '../math/math.ts';
import type { Mat4, Quat, Vec3 } from '../math/math.ts';
import type { Gltf, MpegSceneInteractivity, SceneAction, SceneBehavior, SceneTrigger } from '../gltf/types.ts';
import { compileExpression } from '../mpeg/expression.ts';
import type { Expression } from '../mpeg/expression.ts';
import { AnimationControl } from './animation.ts';
import type { AnimationSystem } from './animation.ts';
import { insidePrimitive, nodeTrigger, touchesPrimitive } from './colliders.ts';
import type { Colliders } from './colliders.ts';
import type { NodeState, SceneGraph } from './graph.ts';
import { meetsInputParameters, parseInputPath } from './input.ts';
import type { User } from './input.ts';
import type { MediaManager } from './media.ts';
import type { Spatial } from './spatial.ts';

export const TriggerType = { collision: 0, proximity: 1, userInput: 2, visibility: 3 } as const;
export const ActionType = { activate: 0, transform: 1, block: 2, animation: 3, media: 4, manipulate: 5, setMaterial: 6, haptic: 7, setAvatar: 8 } as const;
export const Activation = { firstEnter: 0, eachEnter: 1, on: 2, firstExit: 3, eachExit: 4, off: 5 } as const;
export const Manipulate = { free: 0, slide: 1, translate: 2, rotate: 3, scale: 4 } as const;

export interface InteractivityContext {
  graph: SceneGraph; spatial: Spatial; media: MediaManager; animations: AnimationSystem; colliders: Colliders; users: User[];
  /** Node of the active camera, if the view belongs to a camera of the document. */
  cameraNode: number | null;
}

export interface LogEntry { time: number; behavior: number | null; text: string }

/** Rising and falling edges of one condition (Table 43). */
export class ActivationState {
  private last = false;
  private done = false;
  /** Returns 'edge' or 'level' when the actions are due: 'level' repeats an activation that already started. */
  step(control: number, on: boolean): 'edge' | 'level' | null {
    const was = this.last;
    this.last = on;
    switch (control) {
      case Activation.firstEnter: if (on && !was && !this.done) { this.done = true; return 'edge'; } return null;
      case Activation.eachEnter: return on && !was ? 'edge' : null;
      case Activation.on: return on ? (was ? 'level' : 'edge') : null;
      case Activation.firstExit: if (!on && was && !this.done) { this.done = true; return 'edge'; } return null;
      case Activation.eachExit: return !on && was ? 'edge' : null;
      case Activation.off: { const first = !this.done; if (on) { this.done = false; return null; } this.done = true; return first ? 'edge' : 'level'; }
      default: throw new Error(`triggersActivationControl ${control} is not defined`);
    }
  }
}

/** Annex I: the condition has to be met by enough users within a window that opens when the first user meets it. */
export class MultiUserState {
  private opened: number | null = null;
  private readonly seen = new Set<string>();
  step(o: { multiCondition?: number | string; duration?: number; number?: number }, met: string[], users: number, now: number): boolean {
    const window = o.duration ?? 2;
    if (this.opened !== null && now - this.opened > window && !met.length) { this.opened = null; this.seen.clear(); }
    if (this.opened === null) { if (!met.length) return false; this.opened = now; }
    if (now - this.opened <= window) for (const u of met) this.seen.add(u);
    const c = typeof o.multiCondition === 'string' ? ['ALL', 'ONLYN', 'ATLEASTN'].indexOf(o.multiCondition) : (o.multiCondition ?? 0);
    const n = o.number ?? 1;
    if (c === 0) return this.seen.size >= users;
    // "Exactly N" can only be decided once the window has closed.
    if (c === 1) return now - this.opened >= window && this.seen.size === n;
    return this.seen.size >= n;
  }
}

interface Behavior {
  index: number; key: string; def: SceneBehavior; expression: Expression; activation: Map<string, ActivationState>; value: boolean;
  /** Definitions as they were when the behavior was read, with the nodes resolved, because a scene update can move indices. */
  actions: Resolved[]; interrupt: Resolved | null; nodes: Set<NodeState>; played: Set<Resolved>;
}
interface Resolved { index: number; def: SceneAction; nodes: NodeState[] }
interface Pending { time: number; run: () => void; behavior: Behavior | null; action: Resolved }
interface Session { behavior: Behavior | null; user: User; action: Resolved; start: Mat4; cursor: [number, number] | null; nodes: { node: NodeState; world: Mat4 }[]; value: boolean }

export interface BehaviorStatus { index: number; name: string; triggers: { index: number; active: boolean }[]; value: boolean; runs: number; priority: number }

export class Interactivity {
  behaviors: Behavior[] = [];
  readonly log: LogEntry[] = [];
  triggerValues: boolean[] = [];
  runs: number[] = [];
  onaction: ((a: SceneAction, nodes: NodeState[]) => void) | null = null;
  onavatar: ((urn: string, nodes: NodeState[], action: SceneAction) => void) | null = null;
  private def: MpegSceneInteractivity | null = null;
  private pending: Pending[] = [];
  private sessions: Session[] = [];
  private multi = new Map<string, MultiUserState>();
  /** What each user pointed at when a button went down. This stays the target of the button until it is released. */
  private pressed = new Map<string, { node: NodeState; distance: number } | null>();
  private readonly ctx: InteractivityContext;

  constructor(ctx: InteractivityContext) { this.ctx = ctx; }

  get definition(): MpegSceneInteractivity | null { return this.def; }

  private resolve(i: number, list: SceneAction[]): Resolved {
    const def = list[i];
    if (!def) throw new Error(`action ${i} does not exist`);
    return { index: i, def, nodes: (def.nodes ?? []).map((n) => this.ctx.graph.nodes[n]).filter((n) => n !== undefined) };
  }

  /** Indices of animations and media that behaviors start or stop. */
  get controlled(): { animations: Set<number>; media: Set<number> } {
    const a = (this.def?.actions ?? []);
    return { animations: new Set(a.flatMap((x) => (x.type === ActionType.animation ? [x.animation!] : []))), media: new Set(a.flatMap((x) => (x.type === ActionType.media ? [x.media!] : []))) };
  }

  /** Reads the definitions. Behaviors that did not change keep their state over a scene update. */
  rebuild(json: Gltf, scene: number): void {
    const def = (json.scenes?.[scene]?.extensions?.MPEG_scene_interactivity ?? null) as MpegSceneInteractivity | null;
    this.def = def;
    const old = new Map(this.behaviors.map((b) => [b.key, b]));
    const seen = new Map<string, number>();
    this.behaviors = (def?.behaviors ?? []).map((b, index) => {
      const base = JSON.stringify(b);
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      const key = `${base}#${n}`;
      const actions = b.actions.map((a) => this.resolve(a, def!.actions));
      const nodes = new Set(actions.flatMap((a) => (a.def.type === ActionType.animation
        ? (json.animations?.[a.def.animation!]?.channels ?? []).flatMap((c) => { const t = c.target.node === undefined ? undefined : this.ctx.graph.nodes[c.target.node]; return t ? [t] : []; })
        : a.nodes)));
      const o = old.get(key);
      const next: Behavior = {
        index, key, def: structuredClone(b), actions, nodes, expression: compileExpression(b.triggersCombinationControl ?? '', b.triggers),
        interrupt: b.interruptAction === undefined ? null : this.resolve(b.interruptAction, def!.actions), activation: o?.activation ?? new Map(), value: o?.value ?? false, played: o?.played ?? new Set(),
      };
      if (o) {
        for (const p of this.pending) if (p.behavior === o) p.behavior = next;
        for (const s of this.sessions) if (s.behavior === o) s.behavior = next;
      }
      return next;
    });
    if (this.runs.length !== this.behaviors.length) this.runs = this.behaviors.map(() => 0);
    this.triggerValues = (def?.triggers ?? []).map(() => false);
  }

  /** Table 42: on-going means that the condition holds, a played media or animation still runs, or a delay has not expired. */
  private ongoing(b: Behavior): boolean {
    const { media, animations } = this.ctx;
    return b.value || this.pending.some((p) => p.behavior === b) || [...b.played].some((a) => (a.def.type === ActionType.media
      ? ['playing', 'paused'].includes(media.get(a.def.media!)?.timeline.state ?? '') : ['playing', 'paused'].includes(animations.state(a.def.animation!)?.mode ?? '')));
  }

  /** Figure 13: runs before the graph takes over the new document `json`. */
  sceneUpdate(json: Gltf, scene: number, now: number): void {
    const next = (json.scenes?.[scene]?.extensions?.MPEG_scene_interactivity as MpegSceneInteractivity | undefined)?.behaviors ?? [];
    const left = new Map<string, number>();
    for (const b of next) { const k = JSON.stringify(b); left.set(k, (left.get(k) ?? 0) + 1); }
    const nodes = new Set(json.nodes);
    for (const b of this.behaviors) {
      const k = JSON.stringify(b.def);
      const defined = (left.get(k) ?? 0) > 0 && b.actions.every((a) => a.nodes.every((n) => nodes.has(n.json)));
      left.set(k, (left.get(k) ?? 0) - 1);
      if (defined || !this.ongoing(b)) continue;
      if (b.interrupt) { this.note(now, b.index, `interrupt action ${b.interrupt.index}`); this.execute(b.interrupt, now, b, this.ctx.users[0]!, 'edge'); }
      this.pending = this.pending.filter((p) => p.behavior !== b);
      this.sessions = this.sessions.filter((s) => s.behavior !== b);
    }
  }

  private note(time: number, behavior: number | null, text: string): void { this.log.push({ time, behavior, text }); if (this.log.length > 200) this.log.shift(); }

  // ---------------------------------------------------------------- triggers

  /** Without a user in the condition, the behavior is evaluated once, not once per user. */
  private perUser(t: SceneTrigger): boolean {
    return !t.extras?.multiUsers && (t.type === TriggerType.userInput || t.type === TriggerType.visibility || (t.type === TriggerType.proximity && t.referenceNode === undefined));
  }

  evaluate(t: SceneTrigger, user: User): boolean {
    const { graph, spatial, colliders } = this.ctx;
    const nodes = (t.nodes ?? []).map((i) => graph.nodes[i]).filter((n) => n !== undefined);
    switch (t.type) {
      case TriggerType.collision: {
        const live = nodes.filter((n) => n.active);
        if (t.primitives?.length) return live.some((n) => t.primitives!.some((p) => touchesPrimitive(p, m4.identity(), colliders.worldShapes(n))));
        // A single node is tested against every collider of the scene.
        if (nodes.length === 1) return live.length === 1 && colliders.colliderNodes().some((o) => o !== live[0] && colliders.touching(live[0]!, o));
        for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) if (colliders.touching(live[i]!, live[j]!)) return true;
        return false;
      }
      case TriggerType.proximity: {
        const ref = t.referenceNode === undefined ? null : graph.nodes[t.referenceNode];
        const reference = ref ? ref.world : user.view;
        const at = m4.pos(reference);
        return nodes.length > 0 && nodes.every((n) => {
          if (!n.active) return false;
          const own = nodeTrigger(n, TriggerType.proximity);
          const p = m4.pos(n.world);
          const d = v3.dist(p, at);
          const near = own?.primitives?.length ? own.primitives.some((x) => insidePrimitive(x, n.world, at))
            : t.primitives?.length ? t.primitives.some((x) => insidePrimitive(x, reference, p))
              : d >= (t.distanceLowerLimit ?? 0) * (own?.lowerDistanceWeight ?? 1) && d <= (t.distanceUpperLimit ?? Infinity) * (own?.upperDistanceWeight ?? 1);
          return near && (!own?.allowOcclusion || spatial.clear(at, p, new Set([...n.subtree(), ...(ref ? ref.subtree() : [])])));
        });
      }
      case TriggerType.userInput: {
        const d = t.userInputDescription ?? '';
        if (!user.input.active(d)) return false;
        const ray = user.input.ray(d);
        const speed = user.input.speeds.get(/^\/user\/(hand\/)?[^/]+/i.exec(d)?.[0] ?? '') ?? 0;
        if (!nodes.length) return true;
        // With nodes, the input counts when the source points at one of them.
        const held = this.pressed.get(`${user.id}|${d}`);
        const hit = held === undefined ? ray && spatial.raycast(ray) : held;
        const target = hit && nodes.find((n) => { for (let k: NodeState | null = hit.node; k; k = k.parent) if (k === n) return true; return false; });
        return !!target && meetsInputParameters(nodeTrigger(target, TriggerType.userInput)?.userInputParameters, { speed, distance: hit!.distance });
      }
      case TriggerType.visibility: {
        if (t.cameraNode !== this.ctx.cameraNode) return false;
        return nodes.length > 0 && nodes.every((n) => {
          const own = nodeTrigger(n, TriggerType.visibility);
          const partial = own?.allowsPartialOcclusion ?? true;
          const ignore = new Set((partial ? [] : (own?.nodes ?? [])).map((i) => graph.nodes[i]!));
          return spatial.visible(n, user.view, user.projection, { partial, ignore, ...(own?.mesh === undefined ? {} : { mesh: own.mesh }) });
        });
      }
      default: throw new Error(`trigger type ${t.type} is not defined`);
    }
  }

  // ---------------------------------------------------------------- behaviors

  update(now: number): void {
    const { users } = this.ctx;
    const triggers = this.def?.triggers ?? [];
    const used = new Set(this.behaviors.flatMap((b) => b.def.triggers));
    this.capture(triggers, used);
    const results = triggers.map((t, i): Map<string, boolean> => {
      if (!used.has(i)) return new Map();
      const multi = t.extras?.multiUsers;
      if (multi) {
        const met = users.filter((u) => this.evaluate(t, u)).map((u) => u.id);
        const key = `${i}`;
        let s = this.multi.get(key);
        if (!s) this.multi.set(key, (s = new MultiUserState()));
        const v = s.step(multi, met, users.length, now);
        return new Map(users.map((u) => [u.id, v]));
      }
      if (!this.perUser(t)) { const v = this.evaluate(t, users[0]!); return new Map(users.map((u) => [u.id, v])); }
      return new Map(users.map((u) => [u.id, this.evaluate(t, u)]));
    });
    this.triggerValues = results.map((r) => [...r.values()].some(Boolean));

    const due: { b: Behavior; user: User; kind: 'edge' | 'level' }[] = [];
    for (const b of this.behaviors) {
      const list = b.def.triggers.some((t) => this.perUser(triggers[t]!)) ? users : users.slice(0, 1);
      let any = false;
      for (const user of list) {
        const on = b.expression((i) => results[i]?.get(user.id) ?? false);
        any ||= on;
        let s = b.activation.get(user.id);
        if (!s) b.activation.set(user.id, (s = new ActivationState()));
        const kind = s.step(b.def.triggersActivationControl, on);
        if (kind) due.push({ b, user, kind });
        for (const x of this.sessions) if (x.behavior === b && x.user === user && x.value !== on) this.sessions = this.sessions.filter((y) => y !== x);
      }
      b.value = any;
    }

    // The highest priority wins for each node. Behaviors of equal priority all run, in document order, so the last one prevails.
    const claimed = new Map<NodeState, number>();
    for (const s of this.sessions) for (const n of s.nodes) claimed.set(n.node, Math.max(claimed.get(n.node) ?? -Infinity, s.behavior?.def.priority ?? 0));
    for (const { b, user, kind } of due.sort((x, y) => (y.b.def.priority ?? 0) - (x.b.def.priority ?? 0) || x.b.index - y.b.index)) {
      const p = b.def.priority ?? 0;
      if ([...b.nodes].some((n) => (claimed.get(n) ?? -Infinity) > p)) { if (kind === 'edge') this.note(now, b.index, 'skipped, a behavior with a higher priority affects the same node'); continue; }
      for (const n of b.nodes) claimed.set(n, p);
      if (kind === 'edge') { this.runs[b.index] = (this.runs[b.index] ?? 0) + 1; this.note(now, b.index, `activated${users.length > 1 ? ` by ${user.id}` : ''}`); }
      this.launch(b, b.actions, user, now, kind);
    }

    const ready = this.pending.filter((p) => p.time <= now + 1e-9).sort((a, b) => a.time - b.time);
    this.pending = this.pending.filter((p) => p.time > now + 1e-9);
    for (const p of ready) p.run();
    this.manipulate();
  }

  private capture(triggers: SceneTrigger[], used: Set<number>): void {
    for (const i of used) {
      const t = triggers[i]!, d = t.userInputDescription ?? '';
      if (t.type !== TriggerType.userInput || !t.nodes?.length || parseInputPath(d)?.pose) continue;
      for (const user of this.ctx.users) {
        const key = `${user.id}|${d}`;
        if (!user.input.active(d)) this.pressed.delete(key);
        else if (!this.pressed.has(key)) { const ray = user.input.ray(d); this.pressed.set(key, ray ? this.ctx.spatial.raycast(ray) : null); }
      }
    }
  }

  private launch(b: Behavior | null, actions: Resolved[], user: User, now: number, kind: 'edge' | 'level'): void {
    // In sequence, each action waits for the delays of those before it.
    let wait = 0;
    for (const a of actions) {
      const delay = a.def.delay ?? 0;
      wait = b && b.def.actionsControl === 0 ? wait + delay : delay;
      if (wait <= 0) this.execute(a, now, b, user, kind);
      else if (!this.pending.some((p) => p.action === a && p.behavior === b)) this.pending.push({ time: now + wait, behavior: b, action: a, run: () => this.execute(a, now + wait, b, user, kind) });
    }
  }

  /** Runs actions outside a behavior, as an anchor does once its pose is known (Table 28). */
  runActions(indices: number[], now: number): void {
    if (this.def) this.launch(null, indices.map((i) => this.resolve(i, this.def!.actions)), this.ctx.users[0]!, now, 'edge');
  }

  private execute(a: Resolved, now: number, b: Behavior | null, user: User, kind: 'edge' | 'level'): void {
    const { media, animations } = this.ctx;
    const d = a.def;
    if (kind === 'edge') this.onaction?.(d, a.nodes);
    switch (d.type) {
      case ActionType.activate: for (const n of a.nodes) n.enabled = (d.activationStatus ?? 0) === 0; break;
      case ActionType.transform: { const t = m4.decompose(m4.from(d.transform!)); for (const n of a.nodes) if (!n.blocked) n.local = structuredClone(t); break; }
      case ActionType.block: for (const n of a.nodes) if (!n.blocked) n.block(); break;
      case ActionType.animation: {
        const s = animations.state(d.animation!);
        // While a condition holds, PLAY must not start over in every frame.
        if (!s || (kind === 'level' && d.animationControl === 0)) break;
        if (d.animationControl === 0) { s.control(AnimationControl.restart, now); s.loop = 'none'; if (b) b.played.add(a); }
        else if (d.animationControl === 1) s.control(AnimationControl.pause, now);
        else if (d.animationControl === 2) s.resume(now);
        else s.control(AnimationControl.stopAtInitial, now);
        break;
      }
      case ActionType.media:
        if (kind === 'level' && d.mediaControl === 0) break;
        if (d.mediaControl === 0) { media.play(d.media!, now); if (b) b.played.add(a); }
        else if (d.mediaControl === 1) media.pause(d.media!, now);
        else if (d.mediaControl === 2) media.resume(d.media!, now);
        else media.stop(d.media!);
        break;
      case ActionType.manipulate: {
        const start = kind === 'edge' ? user.input.pose(d.userInputDescription ?? '') : null;
        if (!start) break;
        const nodes = a.nodes.filter((n) => !n.blocked && n.active);
        this.sessions.push({ behavior: b, user, action: a, start: m4.from(start), cursor: user.input.cursor && [...user.input.cursor], nodes: nodes.map((node) => ({ node, world: m4.from(node.world) })), value: b ? b.expression((i) => this.triggerValues[i] ?? false) : false });
        break;
      }
      case ActionType.setMaterial: for (const n of a.nodes) for (const c of n.json.mesh === undefined ? n.subtree() : [n]) c.material = d.material ?? null; break;
      case ActionType.haptic: break;
      case ActionType.setAvatar: if (kind === 'edge') this.onavatar?.(d.avatarAction ?? '', a.nodes, d); break;
      default: throw new Error(`action type ${d.type} is not defined`);
    }
  }

  // ---------------------------------------------------------------- ACTION_MANIPULATE

  private manipulate(): void {
    const { held } = this.ctx.colliders;
    held.clear();
    for (const s of this.sessions) {
      const d = s.action.def;
      const pose = s.user.input.pose(d.userInputDescription ?? '');
      if (!pose) continue;
      const cursor = s.user.input.cursor;
      const from = m4.decompose(s.start), to = m4.decompose(pose);
      const axis = v3.norm(quat.rotate(from.r, (d.axis ?? [0, 1, 0]) as Vec3));
      for (const { node, world } of s.nodes) {
        held.add(node);
        const w = m4.decompose(world);
        const follow = m4.point(m4.mul(m4.compose(to.t, to.r, [1, 1, 1]), m4.invert(m4.compose(from.t, from.r, [1, 1, 1]))), w.t);
        const move = v3.sub(follow, w.t);
        const turn = quat.norm(quat.mul(to.r, quat.conj(from.r)));
        let { t, r, s: scale } = w;
        switch (d.manipulateActionType) {
          case Manipulate.free: t = follow; r = quat.norm(quat.mul(turn, w.r)); break;
          case Manipulate.slide: t = v3.mad(w.t, axis, v3.dot(move, axis)); break;
          case Manipulate.translate: t = follow; break;
          case Manipulate.rotate: r = quat.norm(quat.mul(quat.axisAngle(axis, this.angle(s, turn, axis, cursor)), w.r)); break;
          case Manipulate.scale: {
            // A flat pointer scales with its vertical motion, a tracked one with its distance to the node.
            const k = cursor && s.cursor ? Math.exp((cursor[1] - s.cursor[1]) * 1.5) : v3.dist(to.t, w.t) / Math.max(1e-3, v3.dist(from.t, w.t));
            scale = v3.scale(w.s, Math.min(20, Math.max(0.05, k)));
            break;
          }
          default: throw new Error(`manipulateActionType ${d.manipulateActionType} is not defined`);
        }
        const m = m4.compose(t, r, scale);
        node.setWorld(m);
        node.world = m;
      }
    }
  }

  private angle(s: Session, turn: Quat, axis: Vec3, cursor: [number, number] | null): number {
    if (!cursor || !s.cursor) return 2 * Math.atan2(v3.dot([turn[0], turn[1], turn[2]], axis), turn[3]);
    // A flat pointer has no roll of its own: dragging across the axis turns the node like a wheel.
    const view = m4.decompose(s.start).r;
    const a = quat.rotate(quat.conj(view), axis);
    const dx = cursor[0] - s.cursor[0], dy = cursor[1] - s.cursor[1];
    return Math.PI * (dx * a[1] - dy * a[0] - dx * a[2]);
  }

  /** Nodes that a user moves around freely, with their distance along the pointing ray when they were taken. */
  carried(user: User): { node: NodeState; distance: number }[] {
    return this.sessions.filter((s) => s.user === user && [Manipulate.free, Manipulate.translate].includes(s.action.def.manipulateActionType as 0 | 2))
      .flatMap((s) => { const inv = m4.invert(s.start); return s.nodes.map(({ node, world }) => ({ node, distance: -m4.point(inv, m4.pos(world))[2] })); });
  }

  get manipulating(): NodeState[] { return this.sessions.flatMap((s) => s.nodes.map((n) => n.node)); }

  /** Runs a behavior as if its condition had just been met, for the test buttons of the viewer. */
  force(index: number, now: number): void {
    const b = this.behaviors[index];
    if (!b) return;
    this.runs[index] = (this.runs[index] ?? 0) + 1;
    this.note(now, index, 'started by hand');
    this.launch(b, b.actions, this.ctx.users[0]!, now, 'edge');
  }

  status(): BehaviorStatus[] {
    return this.behaviors.map((b) => ({
      index: b.index, name: (b.def as { name?: string }).name ?? `behavior ${b.index}`, value: b.value, runs: this.runs[b.index] ?? 0, priority: b.def.priority ?? 0,
      triggers: b.def.triggers.map((t) => ({ index: t, active: this.triggerValues[t] ?? false })),
    }));
  }

  reset(): void { this.pending = []; this.sessions = []; this.multi.clear(); this.pressed.clear(); this.log.length = 0; this.runs = this.runs.map(() => 0); for (const b of this.behaviors) { b.activation.clear(); b.value = false; b.played.clear(); } }
}
