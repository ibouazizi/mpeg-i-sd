// Finds a way on foot: a grid of places to stand that is filled where it is needed, A* on it, and paths without corners.
import { v3 } from '../math/math.ts';
import type { Vec3 } from '../math/math.ts';

/** Height of the ground at (x, z) where a body can stand, if there is one within one step up or down of the height y. */
export type Ground = (x: number, z: number, y: number) => number | null;

/** Highest step in metres that the avatar climbs. */
export const MAX_STEP = 0.25;
const NEIGHBOURS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

interface Place { ix: number; iz: number; y: number }

/** Columns of cells. A column can be entered at several heights, so that a path can lead over a bridge and below it. */
export class WalkGrid {
  readonly size: number;
  private readonly ground: Ground;
  private readonly known = new Map<number, number | null>();
  private readonly frontier: Place[] = [];
  private readonly flooded = new Set<number>();

  constructor(ground: Ground, size = 0.2) { this.ground = ground; this.size = size; }

  get cells(): number { return this.known.size; }

  /** Heights are kept in steps of 10 cm. */
  key(ix: number, iz: number, y: number): number { return ((ix + 8192) * 16384 + (iz + 8192)) * 8192 + Math.round(y * 10) + 4096; }

  at(ix: number, iz: number, y: number): number | null {
    const k = this.key(ix, iz, y);
    let h = this.known.get(k);
    if (h === undefined) this.known.set(k, (h = this.ground(ix * this.size, iz * this.size, Math.round(y * 10) / 10)));
    return h !== null && Math.abs(h - y) <= MAX_STEP + 0.02 ? h : null;
  }

  point(p: Place): Vec3 { return [p.ix * this.size, p.y, p.iz * this.size]; }

  /** The cell closest to a point where a body can stand. */
  nearest(p: Vec3, reach = 0.8): Place | null {
    const cx = Math.round(p[0] / this.size), cz = Math.round(p[2] / this.size), n = Math.ceil(reach / this.size);
    let best: Place | null = null, least = reach;
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
      const d = Math.hypot((cx + i) * this.size - p[0], (cz + j) * this.size - p[2]);
      if (d >= least) continue;
      const y = this.at(cx + i, cz + j, p[1]);
      if (y !== null) { best = { ix: cx + i, iz: cz + j, y }; least = d; }
    }
    return best;
  }

  /** Cells that can be reached with one step. A diagonal step needs both cells beside it, so that corners are not cut. */
  *steps(p: Place): Generator<Place & { cost: number }> {
    const side: boolean[] = [];
    for (const [k, [dx, dz]] of NEIGHBOURS.entries()) {
      if (k >= 4 && !(side[dx > 0 ? 0 : 1] && side[dz > 0 ? 2 : 3])) continue;
      const y = this.at(p.ix + dx, p.iz + dz, p.y);
      side[k] = y !== null;
      if (y !== null) yield { ix: p.ix + dx, iz: p.iz + dz, y, cost: Math.hypot(dx * this.size, dz * this.size, y - p.y) };
    }
  }

  /** A border or a wall is next to this cell. */
  edge(p: Place): boolean { return NEIGHBOURS.slice(0, 4).some(([dx, dz]) => this.at(p.ix + dx, p.iz + dz, p.y) === null); }

  /** Fills the grid ahead of the first request, a few milliseconds at a time. Returns true when all that can be reached is known. */
  explore(from: Vec3, milliseconds: number, limit = 40000): boolean {
    if (!this.flooded.size) { const s = this.nearest(from); if (!s) return true; this.frontier.push(s); this.flooded.add(this.key(s.ix, s.iz, s.y)); }
    const end = performance.now() + milliseconds;
    while (this.frontier.length && this.flooded.size < limit) {
      for (const n of this.steps(this.frontier.shift()!)) { const k = this.key(n.ix, n.iz, n.y); if (!this.flooded.has(k)) { this.flooded.add(k); this.frontier.push(n); } }
      if (performance.now() > end) return false;
    }
    return true;
  }

  /** True when a body can walk from a to b in a straight line. */
  clear(a: Vec3, b: Vec3): boolean {
    const d = Math.hypot(b[0] - a[0], b[2] - a[2]), n = Math.max(1, Math.ceil(d / (this.size / 2)));
    let y = a[1];
    for (let i = 0; i <= n; i++) {
      const h = this.at(Math.round((a[0] + ((b[0] - a[0]) * i) / n) / this.size), Math.round((a[2] + ((b[2] - a[2]) * i) / n) / this.size), y);
      if (h === null) return false;
      y = h;
    }
    return Math.abs(y - b[1]) <= MAX_STEP;
  }
}

/** Priority queue of numbers with a cost. */
class Heap {
  private readonly items: { cost: number; value: number }[] = [];
  get size(): number { return this.items.length; }
  push(cost: number, value: number): void {
    const a = this.items;
    let i = a.push({ cost, value }) - 1;
    for (let p = (i - 1) >> 1; i > 0 && a[p]!.cost > a[i]!.cost; i = p, p = (i - 1) >> 1) [a[p], a[i]] = [a[i]!, a[p]!];
  }
  pop(): number {
    const a = this.items, top = a[0]!.value, last = a.pop()!;
    if (a.length) {
      a[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l]!.cost < a[m]!.cost) m = l;
        if (r < a.length && a[r]!.cost < a[m]!.cost) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i]!, a[m]!];
        i = m;
      }
    }
    return top;
  }
}

/** Shortest way over the grid, or null when there is none. The path starts at `from` and ends at `to`, or as close to it as a body can stand. */
export function findPath(grid: WalkGrid, from: Vec3, to: Vec3, limit = 60000): Vec3[] | null {
  const start = grid.nearest(from), goal = grid.nearest(to);
  if (!start || !goal) return null;
  const target = grid.point(goal);
  const distance = (p: Place): number => v3.dist(grid.point(p), target);
  const nodes: (Place & { cost: number; before: number; done: boolean })[] = [{ ...start, cost: 0, before: -1, done: false }];
  const index = new Map([[grid.key(start.ix, start.iz, start.y), 0]]);
  const open = new Heap();
  open.push(distance(start), 0);
  while (open.size && nodes.length < limit) {
    const i = open.pop(), n = nodes[i]!;
    if (n.done) continue;
    n.done = true;
    if (n.ix === goal.ix && n.iz === goal.iz && Math.abs(n.y - goal.y) < 0.11) {
      const path: Vec3[] = [];
      for (let k = i; k >= 0; k = nodes[k]!.before) path.push(grid.point(nodes[k]!));
      path.push(from);
      if (Math.hypot(target[0] - to[0], target[2] - to[2]) < grid.size) path[0] = [to[0], goal.y, to[2]];
      return straighten(grid, path.reverse());
    }
    for (const s of grid.steps(n)) {
      // Paths keep off walls and borders where there is room.
      const cost = n.cost + s.cost * (grid.edge(s) ? 1.7 : 1);
      const k = grid.key(s.ix, s.iz, s.y);
      let j = index.get(k);
      if (j === undefined) { index.set(k, (j = nodes.length)); nodes.push({ ix: s.ix, iz: s.iz, y: s.y, cost: Infinity, before: -1, done: false }); }
      const m = nodes[j]!;
      if (m.done || cost >= m.cost) continue;
      m.cost = cost;
      m.before = i;
      open.push(cost + distance(m), j);
    }
  }
  return null;
}

/** Leaves out the points between which a body can walk straight on. */
function straighten(grid: WalkGrid, path: Vec3[]): Vec3[] {
  const out = [path[0]!];
  for (let i = 0; i < path.length - 1;) {
    let j = path.length - 1;
    while (j > i + 1 && !grid.clear(path[i]!, path[j]!)) j--;
    out.push(path[j]!);
    i = j;
  }
  return roundCorners(grid, out);
}

/** Cuts the corners off, up to 0.8 m from each, as long as the way stays free. */
function roundCorners(grid: WalkGrid, path: Vec3[], times = 2): Vec3[] {
  for (let t = 0, cut = 0.8; t < times; t++, cut /= 3) {
    path = path.flatMap((p, i) => {
      const a = path[i - 1], b = path[i + 1];
      if (!a || !b) return [p];
      const near = (q: Vec3): Vec3 => { const d = v3.dist(p, q); return v3.lerp(p, q, d > 1e-6 ? Math.min(cut / d, 1 / 3) : 0); };
      const x = near(a), y = near(b);
      return grid.clear(x, y) ? [x, y] : [p];
    });
  }
  return path;
}

/** A line of points that can be asked for the place at a distance from its start. Heights do not count. */
export class Route {
  readonly length: number;
  private readonly points: Vec3[];
  private readonly at: number[] = [0];
  constructor(points: Vec3[]) {
    this.points = points;
    for (let i = 1; i < points.length; i++) this.at.push(this.at[i - 1]! + Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![2] - points[i - 1]![2]));
    this.length = this.at.at(-1)!;
  }
  point(s: number): Vec3 {
    const i = Math.max(1, this.at.findIndex((x) => x >= s));
    if (s >= this.length || this.points.length < 2) return this.points.at(-1)!;
    const a = this.at[i - 1]!, b = this.at[i]!;
    return v3.lerp(this.points[i - 1]!, this.points[i]!, b > a ? Math.max(0, s - a) / (b - a) : 0);
  }
}
