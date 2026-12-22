// Bounding volume hierarchy over a triangle list, for picking, visibility and static colliders.
import { aabb, rayAabb, rayTriangle } from './math.ts';
import type { Aabb, Ray, Vec3 } from './math.ts';

interface Node { box: Aabb; left: number; right: number; start: number; count: number }

export class TriangleBvh {
  readonly box: Aabb;
  private readonly pos: ArrayLike<number>;
  private readonly tris: ArrayLike<number>;
  private readonly order: Uint32Array;
  private readonly nodes: Node[] = [];

  constructor(pos: ArrayLike<number>, tris: ArrayLike<number>) {
    this.pos = pos;
    this.tris = tris;
    const n = Math.floor(tris.length / 3);
    this.order = Uint32Array.from({ length: n }, (_, i) => i);
    const centers = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const [a, b, c] = this.triangle(i); for (let k = 0; k < 3; k++) centers[i * 3 + k] = (a[k]! + b[k]! + c[k]!) / 3; }
    if (n) this.build(0, n, centers);
    this.box = this.nodes[0]?.box ?? aabb.empty();
  }

  triangle(i: number): [Vec3, Vec3, Vec3] {
    const v = (k: number): Vec3 => { const o = this.tris[i * 3 + k]! * 3; return [this.pos[o]!, this.pos[o + 1]!, this.pos[o + 2]!]; };
    return [v(0), v(1), v(2)];
  }

  private build(start: number, end: number, centers: Float32Array): number {
    const box = aabb.empty();
    const cb = aabb.empty();
    for (let i = start; i < end; i++) {
      const t = this.order[i]!;
      for (const p of this.triangle(t)) aabb.add(box, p);
      aabb.add(cb, [centers[t * 3]!, centers[t * 3 + 1]!, centers[t * 3 + 2]!]);
    }
    const at = this.nodes.length;
    const node: Node = { box, left: -1, right: -1, start, count: end - start };
    this.nodes.push(node);
    const size = aabb.size(cb);
    const axis = size[0] >= size[1] && size[0] >= size[2] ? 0 : size[1] >= size[2] ? 1 : 2;
    if (end - start <= 8 || size[axis]! <= 0) return at;
    const part = this.order.subarray(start, end).slice().sort((a, b) => centers[a * 3 + axis]! - centers[b * 3 + axis]!);
    this.order.set(part, start);
    const mid = (start + end) >> 1;
    node.left = this.build(start, mid, centers);
    node.right = this.build(mid, end, centers);
    return at;
  }

  /** Nearest hit within `max`. */
  raycast(ray: Ray, max = Infinity): { t: number; triangle: number } | null {
    let best: { t: number; triangle: number } | null = null;
    const stack = this.nodes.length ? [0] : [];
    while (stack.length) {
      const n = this.nodes[stack.pop()!]!;
      const enter = rayAabb(ray, n.box);
      if (enter === null || enter > (best?.t ?? max)) continue;
      if (n.left >= 0) { stack.push(n.left, n.right); continue; }
      for (let i = n.start; i < n.start + n.count; i++) {
        const t = rayTriangle(ray, ...this.triangle(this.order[i]!));
        if (t !== null && t < (best?.t ?? max)) best = { t, triangle: this.order[i]! };
      }
    }
    return best;
  }

  query(box: Aabb): number[] {
    const out: number[] = [];
    const hit = (b: Aabb): boolean => [0, 1, 2].every((k) => b.min[k]! <= box.max[k]! && b.max[k]! >= box.min[k]!);
    const stack = this.nodes.length ? [0] : [];
    while (stack.length) {
      const n = this.nodes[stack.pop()!]!;
      if (!hit(n.box)) continue;
      if (n.left >= 0) { stack.push(n.left, n.right); continue; }
      for (let i = n.start; i < n.start + n.count; i++) {
        const b = aabb.empty();
        for (const p of this.triangle(this.order[i]!)) aabb.add(b, p);
        if (hit(b)) out.push(this.order[i]!);
      }
    }
    return out;
  }
}
