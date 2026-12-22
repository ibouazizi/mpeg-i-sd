// Run-time side of MPEG_mesh_linking: keeps the dependent mesh attached to its shadow mesh while animations move the latter.
import type { Gltf, GltfPrimitive } from '../gltf/types.ts';
import { m4 } from '../math/math.ts';
import type { Mat4 } from '../math/math.ts';
import { deform, followMesh, jointMatrices, linkMesh, smoothNormals, triangles } from './deform.ts';
import type { Link } from './deform.ts';
import type { NodeState, SceneGraph } from './graph.ts';
import type { AccessorStore, AccessorView } from './store.ts';

interface State { links: Link[]; key: string; position: AccessorView; normal: AccessorView; tris: Uint32Array; indexVersion: string }

const view = (): AccessorView => ({ data: new Float32Array(0), componentType: 5126, type: 'VEC3', normalized: false, count: 0, version: 0, timed: true });

export class MeshLinker {
  private states = new Map<GltfPrimitive, State>();
  error: string | null = null;

  clear(): void { this.states.clear(); }

  /** Attributes that replace those of the dependent mesh, or null when it is shown as it was captured. */
  resolve(json: Gltf, store: AccessorStore, graph: SceneGraph, node: NodeState, prim: GltfPrimitive): Record<string, AccessorView> | null {
    const ext = json.meshes?.[node.json.mesh!]?.extensions?.MPEG_mesh_linking;
    const shadow = ext && json.meshes?.[ext.mesh]?.primitives[0];
    if (!ext || !shadow) return null;
    // The shadow mesh is usually in no scene. The node that carries it provides the skin that animations drive.
    const owner = graph.nodes.find((n) => n.json.mesh === ext.mesh);
    if (!owner) return null;
    const skin = owner.json.skin === undefined ? undefined : json.skins?.[owner.json.skin];
    const moved = owner.animatedWeights !== null || (skin?.joints ?? []).some((j) => { for (let n: NodeState | null = graph.nodes[j]!; n; n = n.parent) if (n.animated.t || n.animated.r || n.animated.s) return true; return false; });
    if (!moved) return null;

    const position = store.get(prim.attributes.POSITION);
    const faces = store.get(ext.correspondence);
    const pose = store.get(ext.pose);
    const weights = ext.weights === undefined ? null : store.get(ext.weights);
    if (!position || !faces || !pose || (ext.weights !== undefined && !weights)) return null;
    let s = this.states.get(prim);
    const shadowTris = s?.tris ?? triangles(store, shadow, store.get(shadow.attributes.POSITION)?.count ?? 0);
    if (!shadowTris) return null;
    const key = [position.version, faces.version, pose.version, weights?.version].join();
    if (!s || s.key !== key) {
      try {
        // Step 1: bring the shadow mesh into the captured pose and record where each vertex sits (Annex E, E.1 to E.9).
        const m = store.viewFloats(pose);
        const ibm = store.floats(skin?.inverseBindMatrices);
        const joints = Float32Array.from(m);
        if (skin && pose.count !== skin.joints.length) throw new Error(`mesh linking: ${pose.count} pose matrices for ${skin.joints.length} joints`);
        if (ibm) for (let i = 0; i < pose.count; i++) joints.set(m4.mul(m.subarray(i * 16, i * 16 + 16) as Mat4, ibm.subarray(i * 16, i * 16 + 16) as Mat4), i * 16);
        const captured = deform(store, shadow, weights && store.viewFloats(weights), skin ? joints : null);
        if (!captured) return null;
        const links = linkMesh(store.viewFloats(position), faces.data, captured, shadowTris);
        s = { links, key, position: s?.position ?? view(), normal: s?.normal ?? view(), tris: shadowTris, indexVersion: '' };
        this.states.set(prim, s);
        this.error = null;
      } catch (e) { this.error = (e as Error).message; return null; }
    }
    // Step 2: move the shadow mesh as the animations say and let the vertices follow (E.10 to E.12).
    // The result is relative to the node that shows it, wherever the unseen shadow mesh is.
    const target = deform(store, shadow, owner.animatedWeights ?? owner.weights, jointMatrices(json, store, graph, owner, node));
    if (!target) return null;
    const moved3 = followMesh(s.links, target, shadowTris);
    const own = triangles(store, prim, position.count);
    Object.assign(s.position, { data: moved3, count: position.count, version: s.position.version + 1 });
    Object.assign(s.normal, { data: own?.length ? smoothNormals(moved3, own) : new Float32Array(moved3.length).fill(0), count: position.count, version: s.normal.version + 1 });
    return { POSITION: s.position, NORMAL: s.normal };
  }
}
