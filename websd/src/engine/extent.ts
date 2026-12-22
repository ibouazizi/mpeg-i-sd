// Measures the part of a skinned mesh that moves with a joint, in the pose in which the mesh was bound to its skeleton.
import { m4 } from '../math/math.ts';
import type { Mat4, Vec3 } from '../math/math.ts';
import type { NodeState, SceneGraph } from './graph.ts';
import type { AccessorStore } from './store.ts';

export interface Extent { lo: Vec3; hi: Vec3 }

export const within = (n: NodeState, top: NodeState): boolean => { for (let p = n.parent; p; p = p.parent) if (p === top) return true; return false; };

/** Where a joint was when the mesh was bound to it. */
export function bound(store: AccessorStore, graph: SceneGraph, joint: NodeState): Vec3 | null {
  for (const n of graph.nodes) {
    const skin = n.json.skin === undefined ? undefined : store.json.skins?.[n.json.skin], i = skin?.joints.indexOf(joint.index) ?? -1;
    const ibm = i < 0 ? null : store.floats(skin!.inverseBindMatrices);
    if (ibm) return m4.pos(m4.invert(ibm.subarray(i * 16, i * 16 + 16) as Mat4));
  }
  return null;
}

/** Box around the vertices that move with a joint and all joints below it, relative to the joint. */
export function extent(store: AccessorStore, graph: SceneGraph, joint: NodeState): Extent | null {
  const { json } = store, origin = bound(store, graph, joint);
  if (!origin) return null;
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const n of graph.nodes) {
    const skin = n.json.skin === undefined ? undefined : json.skins?.[n.json.skin];
    if (!skin || n.json.mesh === undefined) continue;
    const mine = skin.joints.map((j) => j === joint.index || within(graph.nodes[j]!, joint));
    if (!mine.includes(true)) continue;
    for (const { attributes: { POSITION, JOINTS_0, WEIGHTS_0 } } of json.meshes![n.json.mesh]!.primitives) {
      const p = store.floats(POSITION), j = store.get(JOINTS_0)?.data, w = store.floats(WEIGHTS_0);
      if (!p || !j || !w) continue;
      for (let i = 0; i < p.length / 3; i++) {
        let share = 0;
        for (let k = i * 4; k < i * 4 + 4; k++) if (mine[j[k]!]) share += w[k]!;
        if (share < 0.6) continue;
        for (let a = 0; a < 3; a++) { const d = p[i * 3 + a]! - origin[a]!; lo[a] = Math.min(lo[a]!, d); hi[a] = Math.max(hi[a]!, d); }
      }
    }
  }
  return lo[0] <= hi[0] ? { lo, hi } : null;
}
