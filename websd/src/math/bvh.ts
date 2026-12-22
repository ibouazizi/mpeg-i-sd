// Bounding volume hierarchy over a triangle list, for picking, visibility and static colliders.
import { aabb, rayTriangle } from './math.ts';
import type { Aabb, Ray, Vec3 } from './math.ts';
import { free } from '../gltf/free.ts';

/** Triangles of a leaf, unless they all have the same center. */
const LEAF = 8;

export class TriangleBvh {
  readonly box: Aabb;
  private readonly pos: ArrayLike<number>;
  private readonly tris: ArrayLike<number>;
  private readonly order: Uint32Array;
  /** Per node the corners of its box. Scenes have hundreds of thousands of nodes, so they are no objects. */
  private boxes: Float64Array;
  /** Per node the first of its two children or -1, the first triangle and the number of triangles. */
  private links: Int32Array;
  private size = 0;

  constructor(pos: ArrayLike<number>, tris: ArrayLike<number>) {
    this.pos = pos;
    this.tris = tris;
    const n = Math.floor(tris.length / 3);
    this.order = new Uint32Array(n);
    const centers = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      this.order[i] = i;
      for (let k = 0; k < 3; k++) centers[i * 3 + k] = (pos[tris[i * 3]! * 3 + k]! + pos[tris[i * 3 + 1]! * 3 + k]! + pos[tris[i * 3 + 2]! * 3 + k]!) / 3;
    }
    this.boxes = new Float64Array(0);
    this.links = new Int32Array(0);
    if (n) {
      this.reserve(Math.max(1, Math.ceil(n / LEAF) * 4));
      this.size = 1;
      this.build(0, 0, n, centers);
      const { boxes, links } = this;
      this.boxes = boxes.slice(0, this.size * 6);
      this.links = links.slice(0, this.size * 3);
      free(boxes);
      free(links);
      free(centers);
    }
    const b = this.boxes;
    this.box = n ? { min: [b[0]!, b[1]!, b[2]!], max: [b[3]!, b[4]!, b[5]!] } : aabb.empty();
  }

  triangle(i: number): [Vec3, Vec3, Vec3] {
    const v = (k: number): Vec3 => { const o = this.tris[i * 3 + k]! * 3; return [this.pos[o]!, this.pos[o + 1]!, this.pos[o + 2]!]; };
    return [v(0), v(1), v(2)];
  }

  private reserve(nodes: number): void {
    if (this.links.length >= nodes * 3) return;
    const boxes = new Float64Array(nodes * 6), links = new Int32Array(nodes * 3);
    boxes.set(this.boxes);
    links.set(this.links);
    this.boxes = boxes;
    this.links = links;
  }

  private build(at: number, start: number, end: number, centers: Float32Array): void {
    const { pos, tris, order } = this;
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity], from = [Infinity, Infinity, Infinity], to = [-Infinity, -Infinity, -Infinity];
    for (let i = start; i < end; i++) {
      const t = order[i]! * 3;
      for (let k = 0; k < 3; k++) {
        for (let c = 0; c < 3; c++) { const x = pos[tris[t + c]! * 3 + k]!; if (x < low[k]!) low[k] = x; if (x > high[k]!) high[k] = x; }
        const x = centers[t + k]!;
        if (x < from[k]!) from[k] = x;
        if (x > to[k]!) to[k] = x;
      }
    }
    this.boxes.set(low, at * 6);
    this.boxes.set(high, at * 6 + 3);
    this.links.set([-1, start, end - start], at * 3);
    const size = to.map((x, k) => x - from[k]!) as Vec3;
    const axis = size[0] >= size[1] && size[0] >= size[2] ? 0 : size[1] >= size[2] ? 1 : 2;
    if (end - start <= LEAF || !(size[axis]! > 0)) return;
    const mid = (start + end) >> 1, child = this.size;
    this.split(start, end - 1, mid, centers, axis);
    this.size += 2;
    if (this.links.length < this.size * 3) this.reserve(this.size * 2);
    this.links[at * 3] = child;
    this.build(child, start, mid, centers);
    this.build(child + 1, mid, end, centers);
  }

  /** Moves the triangles so that none before `mid` lies beyond one after it. That is much faster than sorting them. */
  private split(low: number, high: number, mid: number, centers: Float32Array, axis: number): void {
    const { order } = this;
    while (low < high) {
      const pivot = centers[order[(low + high) >> 1]! * 3 + axis]!;
      let i = low, j = high;
      while (i <= j) {
        while (centers[order[i]! * 3 + axis]! < pivot) i++;
        while (centers[order[j]! * 3 + axis]! > pivot) j--;
        if (i <= j) { const t = order[i]!; order[i++] = order[j]!; order[j--] = t; }
      }
      if (mid <= j) high = j; else if (mid >= i) low = i; else return;
    }
  }

  /** Nearest hit within `max`. */
  raycast(ray: Ray, max = Infinity): { t: number; triangle: number } | null {
    const { boxes, links } = this;
    const [ox, oy, oz] = ray.origin, ix = 1 / ray.dir[0], iy = 1 / ray.dir[1], iz = 1 / ray.dir[2];
    let best: { t: number; triangle: number } | null = null;
    const stack = this.size ? [0] : [];
    while (stack.length) {
      const n = stack.pop()!, b = n * 6;
      // Where the ray enters and leaves the box. A ray in the plane of a side gives NaN, which counts as inside.
      let near = 0, far = best?.t ?? max;
      const side = (lo: number, hi: number): void => { if (Math.min(lo, hi) > near) near = Math.min(lo, hi); if (Math.max(lo, hi) < far) far = Math.max(lo, hi); };
      side((boxes[b]! - ox) * ix, (boxes[b + 3]! - ox) * ix);
      side((boxes[b + 1]! - oy) * iy, (boxes[b + 4]! - oy) * iy);
      side((boxes[b + 2]! - oz) * iz, (boxes[b + 5]! - oz) * iz);
      if (near > far) continue;
      const child = links[n * 3]!, start = links[n * 3 + 1]!, end = start + links[n * 3 + 2]!;
      if (child >= 0) { stack.push(child, child + 1); continue; }
      for (let i = start; i < end; i++) {
        const t = rayTriangle(ray, ...this.triangle(this.order[i]!));
        if (t !== null && t < (best?.t ?? max)) best = { t, triangle: this.order[i]! };
      }
    }
    return best;
  }

  query(box: Aabb): number[] {
    const { boxes, links, pos, tris } = this;
    const out: number[] = [];
    const stack = this.size ? [0] : [];
    while (stack.length) {
      const n = stack.pop()!, b = n * 6;
      if ([0, 1, 2].some((k) => boxes[b + k]! > box.max[k]! || boxes[b + 3 + k]! < box.min[k]!)) continue;
      const child = links[n * 3]!, start = links[n * 3 + 1]!, end = start + links[n * 3 + 2]!;
      if (child >= 0) { stack.push(child, child + 1); continue; }
      for (let i = start; i < end; i++) {
        const t = this.order[i]! * 3;
        const hit = [0, 1, 2].every((k) => {
          const x = pos[tris[t]! * 3 + k]!, y = pos[tris[t + 1]! * 3 + k]!, z = pos[tris[t + 2]! * 3 + k]!;
          return Math.min(x, y, z) <= box.max[k]! && Math.max(x, y, z) >= box.min[k]!;
        });
        if (hit) out.push(this.order[i]!);
      }
    }
    return out;
  }
}
