// Run-time state of nodes. The JSON document stays the source of truth; states are kept per JSON object, so they survive
// scene updates that shift array indices.
import { m4, quat } from '../math/math.ts';
import type { Mat4, Quat, Trs, Vec3 } from '../math/math.ts';
import type { Gltf, GltfNode } from '../gltf/types.ts';

export class NodeState {
  index: number;
  readonly json: GltfNode;
  parent: NodeState | null = null;
  children: NodeState[] = [];
  /** Local transform. Changed by interactivity, physics, anchoring and avatar control. */
  local: Trs;
  /** Transform produced by animations in this frame, if any. */
  animated: Partial<Trs> = {};
  world: Mat4 = m4.identity();
  weights: number[] | null = null;
  animatedWeights: number[] | null = null;
  /** Set by the anchor runtime: the node hangs off a trackable instead of its parent (8.1.3). */
  override: Mat4 | null = null;
  /** World transform given by the user, for the camera node that the user moves. Children follow. */
  driven: Mat4 | null = null;
  /** ACTION_BLOCK: animations, physics and actions leave the transform alone. */
  blocked = false;
  /** ACTION_ACTIVATE (Table 41) and anchoring can take a node out of the rendering and processing. */
  enabled = true;
  hiddenByAnchor = false;
  /** Material that replaces those of the primitives (ACTION_SET_MATERIAL). */
  material: number | null = null;
  inScene = false;
  signature = '';

  constructor(index: number, json: GltfNode) { this.index = index; this.json = json; this.local = documentTrs(json); }

  get name(): string { return this.json.name ?? `node ${this.index}`; }
  get active(): boolean {
    for (let n: NodeState | null = this; n; n = n.parent) if (!n.enabled || n.hiddenByAnchor) return false;
    return this.inScene;
  }

  /** Freezes the pose that the node has now, animation included. */
  block(): void {
    const { t, r, s } = this.animated;
    this.local = { t: t ?? this.local.t, r: r ?? this.local.r, s: s ?? this.local.s };
    this.blocked = true;
  }

  setWorld(m: Mat4): void {
    if (this.blocked) return;
    const p = this.parent;
    const base = this.override ?? p?.world;
    this.local = m4.decompose(base ? m4.mul(m4.invert(base), m) : m);
  }

  *subtree(): Generator<NodeState> {
    yield this;
    for (const c of this.children) yield* c.subtree();
  }
}

export function documentTrs(n: GltfNode): Trs {
  if (n.matrix) return m4.decompose(m4.from(n.matrix));
  return { t: [...(n.translation ?? [0, 0, 0])] as Vec3, r: quat.norm([...(n.rotation ?? [0, 0, 0, 1])] as Quat), s: [...(n.scale ?? [1, 1, 1])] as Vec3 };
}

const signature = (n: GltfNode): string => JSON.stringify([n.translation, n.rotation, n.scale, n.matrix, n.weights]);

export class SceneGraph {
  nodes: NodeState[] = [];
  roots: NodeState[] = [];
  private states = new Map<GltfNode, NodeState>();

  rebuild(json: Gltf, scene: number): void {
    const next = new Map<GltfNode, NodeState>();
    this.nodes = (json.nodes ?? []).map((n, i) => {
      const s = this.states.get(n) ?? new NodeState(i, n);
      s.index = i;
      s.parent = null;
      s.children = [];
      s.inScene = false;
      const sig = signature(n);
      // A transform that a scene update changed replaces the run-time one. An untouched node keeps its state.
      if (sig !== s.signature) { s.local = documentTrs(n); s.weights = n.weights ? [...n.weights] : null; s.signature = sig; }
      next.set(n, s);
      return s;
    });
    this.states = next;
    for (const s of this.nodes) for (const c of s.json.children ?? []) { const k = this.nodes[c]!; s.children.push(k); k.parent = s; }
    this.roots = (json.scenes?.[scene]?.nodes ?? []).map((i) => this.nodes[i]!);
    for (const r of this.roots) for (const n of r.subtree()) n.inScene = true;
    this.update();
  }

  update(): void {
    const visit = (n: NodeState, parent: Mat4 | null): void => {
      const { t, r, s } = n.local;
      const a = n.blocked ? {} : n.animated;
      const l = m4.compose(a.t ?? t, a.r ?? r, a.s ?? s);
      const base = n.override ?? parent;
      n.world = n.driven ?? (base ? m4.mul(base, l) : l);
      for (const c of n.children) visit(c, n.world);
    };
    for (const n of this.nodes) if (!n.parent) visit(n, null);
  }
}
