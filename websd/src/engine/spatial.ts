// Geometric queries on the scene: picking, occlusion, visibility and bounds.
import { aabb, m4, v3 } from '../math/math.ts';
import type { Aabb, Mat4, Ray, Vec3 } from '../math/math.ts';
import { TriangleBvh } from '../math/bvh.ts';
import type { Gltf, GltfPrimitive } from '../gltf/types.ts';
import { deform, jointMatrices, triangles } from './deform.ts';
import type { NodeState, SceneGraph } from './graph.ts';
import type { AccessorStore } from './store.ts';

export interface Hit { node: NodeState; distance: number; point: Vec3; normal: Vec3 }
interface Part { bvh: TriangleBvh; key: string; samples: Vec3[] }

export class Spatial {
  json: Gltf;
  private readonly store: AccessorStore;
  private readonly graph: SceneGraph;
  private parts = new WeakMap<GltfPrimitive, Part>();
  private posed = new WeakMap<NodeState, Map<GltfPrimitive, Part>>();
  /** Counts frames, so that skinned meshes are deformed at most once per frame. */
  frame = 0;

  constructor(json: Gltf, store: AccessorStore, graph: SceneGraph) { this.json = json; this.store = store; this.graph = graph; }

  private part(node: NodeState, prim: GltfPrimitive): Part | null {
    const view = this.store.get(prim.attributes.POSITION);
    if (!view) return null;
    const posed = (node.json.skin !== undefined && prim.attributes.JOINTS_0 !== undefined) || !!prim.targets?.length;
    const key = posed ? `f${this.frame}` : `v${view.version}`;
    let own = this.posed.get(node);
    if (posed && !own) this.posed.set(node, (own = new Map()));
    const old = posed ? own!.get(prim) : this.parts.get(prim);
    if (old?.key === key) return old;
    const pos = posed ? deform(this.store, prim, node.animatedWeights ?? node.weights ?? null, jointMatrices(this.json, this.store, this.graph, node)) : this.store.viewFloats(view);
    const tris = triangles(this.store, prim, view.count);
    if (!pos || !tris) return null;
    const samples: Vec3[] = [];
    const step = Math.max(1, Math.floor(view.count / 48));
    for (let i = 0; i < view.count; i += step) samples.push([pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!]);
    const p = { bvh: new TriangleBvh(pos, tris), key, samples };
    if (posed) own!.set(prim, p); else this.parts.set(prim, p);
    return p;
  }

  private primitives(node: NodeState): GltfPrimitive[] { return node.json.mesh === undefined ? [] : (this.json.meshes?.[node.json.mesh]?.primitives ?? []); }

  /** Nearest surface along a ray. `skip` leaves nodes out. */
  raycast(ray: Ray, skip?: (n: NodeState) => boolean, max = Infinity, solidOnly = false): Hit | null {
    let best: Hit | null = null;
    let limit = max;
    for (const node of this.graph.nodes) {
      if (node.json.mesh === undefined || !node.active || skip?.(node)) continue;
      const inv = m4.invert(node.world);
      // The direction is not normalized, so that the ray parameter stays the world distance.
      const local: Ray = { origin: m4.point(inv, ray.origin), dir: m4.dir(inv, ray.dir) };
      for (const prim of this.primitives(node)) {
        if (solidOnly && this.json.materials?.[node.material ?? prim.material ?? -1]?.alphaMode === 'BLEND') continue;
        const part = this.part(node, prim);
        const h = part?.bvh.raycast(local, limit);
        if (!h || h.t >= limit) continue;
        const [a, b, c] = part!.bvh.triangle(h.triangle).map((p) => m4.point(node.world, p)) as [Vec3, Vec3, Vec3];
        let normal = v3.norm(v3.cross(v3.sub(b, a), v3.sub(c, a)));
        if (v3.dot(normal, ray.dir) > 0) normal = v3.scale(normal, -1);
        limit = h.t;
        best = { node, distance: h.t, point: v3.mad(ray.origin, ray.dir, h.t), normal };
      }
    }
    return best;
  }

  /** True when nothing solid lies between two points, apart from the nodes in `own`. */
  clear(from: Vec3, to: Vec3, own: Set<NodeState>): boolean {
    const d = v3.sub(to, from);
    const len = v3.len(d);
    if (len < 1e-6) return true;
    return !this.raycast({ origin: from, dir: v3.scale(d, 1 / len) }, (n) => own.has(n), len * 0.999, true);
  }

  /** World bounds of a node and its descendants. */
  bounds(node: NodeState): Aabb {
    const b = aabb.empty();
    for (const n of node.subtree()) for (const p of this.primitives(n)) { const q = this.part(n, p); if (q) aabb.union(b, aabb.transform(q.bvh.box, n.world)); }
    return b;
  }

  /** Points on the surface of a node, in world space. `mesh` replaces the geometry of the node (Table 52). */
  samples(node: NodeState, mesh?: number): Vec3[] {
    const out: Vec3[] = [];
    if (mesh !== undefined) {
      for (const p of this.json.meshes?.[mesh]?.primitives ?? []) {
        const f = this.store.floats(p.attributes.POSITION);
        const step = f ? Math.max(1, Math.floor(f.length / 3 / 48)) : 1;
        if (f) for (let i = 0; i + 2 < f.length; i += 3 * step) out.push(m4.point(node.world, [f[i]!, f[i + 1]!, f[i + 2]!]));
      }
      return out;
    }
    for (const n of node.subtree()) for (const p of this.primitives(n)) { const q = this.part(n, p); if (q) for (const s of q.samples) out.push(m4.point(n.world, s)); }
    return out;
  }

  /** Visibility test of TRIGGER_VISIBILITY: view frustum and occlusion by other nodes. */
  visible(node: NodeState, view: Mat4, projection: Mat4, o: { partial: boolean; ignore: Set<NodeState>; mesh?: number }): boolean {
    if (!node.active) return false;
    const vp = m4.mul(projection, m4.invert(view));
    const eye = m4.pos(view);
    const own = new Set([...node.subtree(), ...o.ignore]);
    const pts = this.samples(node, o.mesh);
    if (!pts.length) return false;
    const seen = (p: Vec3): boolean => {
      const [x, y, z, w] = m4.clip(vp, p);
      return w > 0 && Math.abs(x) <= w && Math.abs(y) <= w && z >= -w && z <= w && this.clear(eye, p, own);
    };
    return o.partial ? pts.some(seen) : pts.every(seen);
  }
}
