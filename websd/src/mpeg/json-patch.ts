// JSON Patch (RFC 6902) as used by MPEG_scene_dynamic (5.2.4).
//
// The patch is applied in place, so that untouched objects keep their identity: the engine uses identity to carry running
// state (animations, media, physics) across updates, even when a patch shifts array positions. The operations of a document
// form one transaction. When one of them fails, everything already done is undone.
import type { Gltf } from '../gltf/types.ts';

export interface PatchOp { op: 'add' | 'remove' | 'replace' | 'move' | 'copy' | 'test'; path: string; from?: string; value?: unknown }

export const parsePointer = (p: string): string[] => {
  if (p === '') return [];
  if (p[0] !== '/') throw new Error(`invalid JSON pointer "${p}"`);
  return p.slice(1).split('/').map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
};

class MissingTarget extends Error {}

const own = (o: any, k: string): boolean => o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);

function index(k: string, limit: number): number {
  if (!/^(0|[1-9]\d*)$/.test(k) || Number(k) > limit) throw new MissingTarget(`array index "${k}" is out of range`);
  return Number(k);
}

function resolve(root: any, keys: string[]): any {
  let o = root;
  for (const k of keys) {
    if (Array.isArray(o)) o = o[index(k, o.length - 1)];
    else if (own(o, k)) o = o[k];
    else throw new MissingTarget(`"${k}" does not exist`);
  }
  return o;
}

function equal(a: any, b: any): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const k = Object.keys(a);
  return k.length === Object.keys(b).length && k.every((x) => own(b, x) && equal(a[x], b[x]));
}

type Undo = () => void;

function add(root: any, keys: string[], value: unknown, undo: Undo[]): void {
  const parent = resolve(root, keys.slice(0, -1));
  const k = keys[keys.length - 1]!;
  if (Array.isArray(parent)) {
    const i = k === '-' ? parent.length : index(k, parent.length);
    parent.splice(i, 0, value);
    undo.push(() => parent.splice(i, 1));
  } else if (parent && typeof parent === 'object') {
    const had = own(parent, k);
    const old = parent[k];
    parent[k] = value;
    undo.push(() => { if (had) parent[k] = old; else delete parent[k]; });
  } else throw new MissingTarget('the parent is not a container');
}

function remove(root: any, keys: string[], undo: Undo[]): unknown {
  const parent = resolve(root, keys.slice(0, -1));
  const k = keys[keys.length - 1]!;
  if (Array.isArray(parent)) {
    const i = index(k, parent.length - 1);
    const [old] = parent.splice(i, 1);
    undo.push(() => parent.splice(i, 0, old));
    return old;
  }
  if (!own(parent, k)) throw new MissingTarget(`"${k}" does not exist`);
  const old = parent[k];
  delete parent[k];
  undo.push(() => { parent[k] = old; });
  return old;
}

export interface PatchResult { applied: number; discarded: { op: PatchOp; reason: string }[] }

/**
 * Applies a patch document as one transaction. An operation on a node that the active scene does not contain is discarded
 * and the rest goes on (5.2.4.3). Any other failure rolls the document back and throws.
 */
export function applyPatch(root: any, ops: PatchOp[], validate?: (root: any) => void): PatchResult {
  const undo: Undo[] = [];
  const res: PatchResult = { applied: 0, discarded: [] };
  try {
    for (const op of ops) {
      const keys = parsePointer(op.path);
      if (!keys.length) throw new Error('a patch shall not replace the whole document; use a sync sample');
      try {
        switch (op.op) {
          case 'add': add(root, keys, structuredClone(op.value), undo); break;
          case 'remove': remove(root, keys, undo); break;
          case 'replace': {
            resolve(root, keys);
            const parent = resolve(root, keys.slice(0, -1));
            const k = keys[keys.length - 1]!;
            const old = parent[k];
            parent[k] = structuredClone(op.value);
            undo.push(() => { parent[k] = old; });
            break;
          }
          case 'move': {
            const from = parsePointer(op.from ?? '');
            if (op.path.startsWith(`${op.from}/`)) throw new Error('move into its own child');
            add(root, keys, remove(root, from, undo), undo);
            break;
          }
          case 'copy': add(root, keys, structuredClone(resolve(root, parsePointer(op.from ?? ''))), undo); break;
          case 'test': if (!equal(resolve(root, keys), op.value)) throw new Error(`test failed at ${op.path}`); break;
          default: throw new Error(`unknown operation "${(op as PatchOp).op}"`);
        }
        res.applied++;
      } catch (e) {
        const onNode = keys[0] === 'nodes' && keys.length > 1 && !root.nodes?.[Number(keys[1])];
        if (e instanceof MissingTarget && onNode && op.op !== 'move') res.discarded.push({ op, reason: e.message });
        else throw new Error(`${op.op} ${op.path}: ${(e as Error).message}`);
      }
    }
    validate?.(root);
  } catch (e) {
    while (undo.length) undo.pop()!();
    throw e;
  }
  return res;
}

/** Throws when an index in the document points outside its array, or when the node hierarchy is not a set of trees. */
export function validateReferences(g: Gltf): void {
  const bad: string[] = [];
  const check = (i: number | undefined, arr: unknown[] | undefined, what: string): void => {
    if (i !== undefined && (!Number.isInteger(i) || i < 0 || i >= (arr?.length ?? 0))) bad.push(`${what} -> ${i}`);
  };
  check(g.scene, g.scenes, 'scene');
  g.scenes?.forEach((s, i) => s.nodes?.forEach((n) => check(n, g.nodes, `scenes[${i}].nodes`)));
  const parents = new Map<number, number>();
  g.nodes?.forEach((n, i) => {
    check(n.mesh, g.meshes, `nodes[${i}].mesh`);
    check(n.skin, g.skins, `nodes[${i}].skin`);
    check(n.camera, g.cameras, `nodes[${i}].camera`);
    n.children?.forEach((c) => {
      check(c, g.nodes, `nodes[${i}].children`);
      if (parents.has(c)) bad.push(`node ${c} has two parents`);
      parents.set(c, i);
    });
  });
  for (const start of parents.keys()) {
    let n: number | undefined = start;
    for (let steps = 0; n !== undefined; n = parents.get(n)) if (steps++ > parents.size) { bad.push(`node ${start} is its own ancestor`); break; }
  }
  g.meshes?.forEach((m, i) => m.primitives.forEach((p) => {
    for (const a of Object.values(p.attributes)) check(a, g.accessors, `meshes[${i}] attribute`);
    check(p.indices, g.accessors, `meshes[${i}].indices`);
    check(p.material, g.materials, `meshes[${i}].material`);
  }));
  g.accessors?.forEach((a, i) => check(a.bufferView, g.bufferViews, `accessors[${i}].bufferView`));
  g.bufferViews?.forEach((b, i) => check(b.buffer, g.buffers, `bufferViews[${i}].buffer`));
  g.textures?.forEach((t, i) => { check(t.source, g.images, `textures[${i}].source`); check(t.sampler, g.samplers, `textures[${i}].sampler`); });
  g.skins?.forEach((s, i) => s.joints.forEach((j) => check(j, g.nodes, `skins[${i}].joints`)));
  g.animations?.forEach((a, i) => a.channels.forEach((c) => { check(c.target.node, g.nodes, `animations[${i}] target`); check(c.sampler, a.samplers, `animations[${i}] sampler`); }));
  const media = g.extensions?.MPEG_media?.media;
  g.buffers?.forEach((b, i) => check(b.extensions?.MPEG_buffer_circular?.media, media, `buffers[${i}] media`));
  if (bad.length) throw new Error(`inconsistent references: ${bad.slice(0, 4).join('; ')}`);
}
