// Line drawings that make invisible parts of a scene visible: trigger regions, colliders, anchors, lights and audio sources.
import { aabb, m4, v3 } from '../math/math.ts';
import type { Mat4, Vec3 } from '../math/math.ts';
import type { SceneTrigger } from '../gltf/types.ts';
import type { Overlay } from '../render/renderer.ts';
import type { Shape } from '../physics/shapes.ts';
import { AudioEngine } from './audio.ts';
import { nodeTrigger, primitiveShape } from './colliders.ts';
import type { SceneRuntime } from './runtime.ts';
import type { Marker } from './walker.ts';

export interface DebugLayers { triggers: boolean; colliders: boolean; anchors: boolean; lights: boolean; audio: boolean }
type Rgba = [number, number, number, number];

const IDLE: Rgba = [0.35, 0.7, 1, 0.8], ACTIVE: Rgba = [0.3, 1, 0.45, 1], BODY: Rgba = [1, 0.62, 0.2, 0.8], ASLEEP: Rgba = [0.6, 0.6, 0.65, 0.7], SOUND: Rgba = [0.9, 0.5, 1, 0.8], LAMP: Rgba = [1, 0.9, 0.4, 0.9];

export class Drawing implements Overlay {
  lines: number[] = [];
  triangles: number[] = [];
  /** The overlay is blended with premultiplied alpha. */
  line(a: Vec3, b: Vec3, c: Rgba): void { const k = [c[0] * c[3], c[1] * c[3], c[2] * c[3], c[3]]; this.lines.push(...a, ...k, ...b, ...k); }
  loop(p: Vec3[], c: Rgba): void { p.forEach((x, i) => this.line(x, p[(i + 1) % p.length]!, c)); }
  circle(center: Vec3, u: Vec3, v: Vec3, c: Rgba, n = 40): void {
    this.loop(Array.from({ length: n }, (_, i): Vec3 => { const a = (i / n) * 2 * Math.PI; return v3.mad(v3.mad(center, u, Math.cos(a)), v, Math.sin(a)); }), c);
  }
  /** A flat ring that lies on the ground. */
  ring(p: Vec3, inner: number, outer: number, c: Rgba, n = 48): void {
    const at = (r: number, i: number): number[] => { const a = (i / n) * 2 * Math.PI; return [p[0] + r * Math.cos(a), p[1], p[2] + r * Math.sin(a), ...c]; };
    for (let i = 0; i < n; i++) this.triangles.push(...at(inner, i), ...at(outer, i), ...at(outer, i + 1), ...at(inner, i), ...at(outer, i + 1), ...at(inner, i + 1));
  }
  sphere(p: Vec3, r: number, c: Rgba): void { this.circle(p, [r, 0, 0], [0, r, 0], c); this.circle(p, [0, 0, r], [0, r, 0], c); this.circle(p, [r, 0, 0], [0, 0, r], c); }
  axes(m: Mat4, size: number): void {
    const o = m4.pos(m);
    for (const [d, c] of [[[size, 0, 0], [1, 0.25, 0.25, 1]], [[0, size, 0], [0.3, 1, 0.3, 1]], [[0, 0, size], [0.35, 0.5, 1, 1]]] as [Vec3, Rgba][]) this.line(o, m4.point(m, d), c);
  }
  shape(s: Shape, c: Rgba): void {
    if (s.kind === 'sphere') this.sphere(s.center, s.radius, c);
    else if (s.kind === 'capsule') { this.sphere(s.a, s.radius, c); this.sphere(s.b, s.radius, c); this.line(s.a, s.b, c); }
    else if (s.kind === 'hull') for (const [a, b] of s.hull.edges) this.line(s.hull.verts[a]!, s.hull.verts[b]!, c);
    else {
      const k = aabb.corners(s.bvh.box);
      for (const [a, b] of [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]] as const) this.line(k[a]!, k[b]!, c);
    }
  }
}

function trigger(d: Drawing, rt: SceneRuntime, t: SceneTrigger, on: boolean, view: Mat4): void {
  const c = on ? ACTIVE : IDLE;
  const nodes = (t.nodes ?? []).map((i) => rt.graph.nodes[i]).filter((n) => n?.active);
  if (t.type === 1) {
    for (const n of nodes) {
      const own = nodeTrigger(n!, 1);
      if (own?.primitives?.length) { for (const p of own.primitives) d.shape(primitiveShape(p, n!.world), c); continue; }
      if (t.primitives?.length) continue;
      const o = m4.pos(n!.world);
      const far = (t.distanceUpperLimit ?? 0) * (own?.upperDistanceWeight ?? 1), near = (t.distanceLowerLimit ?? 0) * (own?.lowerDistanceWeight ?? 1);
      if (far > 0 && far < 1e4) d.sphere(o, far, c);
      if (near > 0) d.sphere(o, near, c);
    }
    if (t.primitives?.length) { const ref = t.referenceNode === undefined ? view : rt.graph.nodes[t.referenceNode]!.world; for (const p of t.primitives) d.shape(primitiveShape(p, ref), c); }
  } else if (t.type === 0) {
    for (const p of t.primitives ?? []) d.shape(primitiveShape(p, m4.identity()), c);
    if (!t.primitives?.length) for (const n of nodes) for (const s of rt.colliders.worldShapes(n!)) d.shape(s, c);
  } else for (const n of nodes) { const b = rt.spatial.bounds(n!); if (aabb.valid(b)) d.shape({ kind: 'mesh', bvh: { box: b } as never }, c); }
}

/** Shows where the avatar goes. The ring closes when the avatar is there; a place that cannot be reached gets a red one. */
function goal(d: Drawing, { point, reached, blocked, age }: Marker): void {
  const fade = reached ? Math.max(0, 1 - age / 0.8) : Math.min(1, age * 5);
  const c = (a: number): Rgba => (blocked ? [1, 0.25, 0.15, a * fade] : [1, 0.86, 0.55, a * fade]);
  const p = v3.add(point, [0, 0.015, 0]);
  const r = reached ? 0.28 * fade + 0.02 : 0.28;
  d.ring(p, Math.max(0, r - 0.035), r, c(0.95));
  if (reached) return;
  const wave = (age * 0.8) % 1;
  d.ring(p, 0.02, 0.05, c(0.9));
  d.ring(p, 0.05 + 0.2 * wave, 0.065 + 0.2 * wave, c(0.5 * (1 - wave)));
}

export function buildOverlay(rt: SceneRuntime, o: DebugLayers, view: Mat4): Overlay {
  const d = new Drawing();
  const w = rt.avatars.walker;
  if (w?.marker) goal(d, w.marker);
  if (o.triggers) for (const [i, t] of (rt.interactivity.definition?.triggers ?? []).entries()) trigger(d, rt, t, rt.interactivity.triggerValues[i] ?? false, view);
  if (o.colliders) for (const n of rt.colliders.colliderNodes()) for (const s of rt.colliders.worldShapes(n)) d.shape(s, nodeTrigger(n, 0)?.isStatic ? ASLEEP : BODY);
  if (o.anchors) for (const s of rt.anchors.states) if (s.pose) d.axes(s.pose, 0.3);
  if (o.lights) for (const n of rt.graph.nodes) if (n.active && n.json.extensions?.KHR_lights_punctual) { const p = m4.pos(n.world); d.sphere(p, 0.05, LAMP); d.line(p, v3.mad(p, v3.norm(m4.dir(n.world, [0, 0, -1])), 0.4), LAMP); }
  if (o.audio) for (const { source, node } of AudioEngine.sources(rt.json, rt.graph.nodes, rt.scene)) if (node?.active) { const p = m4.pos(node.world); d.sphere(p, 0.08, SOUND); d.circle(p, [source.referenceDistance ?? 1, 0, 0], [0, 0, source.referenceDistance ?? 1], SOUND); }
  return d;
}
