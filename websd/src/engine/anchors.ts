// MPEG_anchor (8.1): places the scene or some of its nodes on trackables that an XR runtime reports.
import { aabb, m4 } from '../math/math.ts';
import type { Mat4, Quat, Vec3 } from '../math/math.ts';
import type { Gltf, MpegAnchor, MpegTrackable } from '../gltf/types.ts';
import type { NodeState, SceneGraph } from './graph.ts';
import type { User } from './input.ts';
import type { Spatial } from './spatial.ts';

export const TrackableType = { floor: 0, viewer: 1, controller: 2, plane: 3, marker2d: 4, marker3d: 5, markerGeo: 6, application: 7 } as const;
export const TRACKABLE_NAMES = ['floor', 'viewer', 'controller', 'plane', '2D marker', '3D marker', 'geographic marker', 'application'];

/** Pose of a trackable in the world, with the free space around it (width, height, depth in its local axes) if known. */
export interface Located { pose: Mat4; space?: Vec3 }
export interface XrRuntime { locate(t: MpegTrackable, index: number, user: User): Located | null }

/**
 * Stands in for a real XR runtime: a room with a floor, a table and a wall. The viewer can move or lose each trackable.
 * The scene keeps its own scale, so one unit is one metre of the simulated room.
 */
export class SimulatedRuntime implements XrRuntime {
  readonly poses = new Map<number, Mat4>();
  readonly spaces = new Map<number, Vec3>();
  readonly lost = new Set<number>();
  /** Longitude, latitude and elevation of the world origin. By default, the first geographic marker is right there. */
  origin: [number, number, number] | null = null;
  readonly application = new Map<string, Located>();

  locate(t: MpegTrackable, index: number, user: User): Located | null {
    if (this.lost.has(index)) return null;
    const moved = this.poses.get(index);
    const space = this.spaces.get(index);
    const at = (pose: Mat4, s?: Vec3): Located => ({ pose: moved ?? pose, ...(space ?? s ? { space: (space ?? s)! } : {}) });
    const place = (p: Vec3, q: Quat = [0, 0, 0, 1]): Mat4 => m4.compose(p, q, [1, 1, 1]);
    switch (t.type) {
      case TrackableType.floor: return at(m4.identity(), [4, 2.5, 4]);
      case TrackableType.viewer: return { pose: m4.compose(m4.pos(user.view), m4.decompose(user.view).r, [1, 1, 1]) };
      case TrackableType.controller: { const p = user.input.pose(t.path ?? ''); return p ? { pose: p } : null; }
      // The wall has its normal (y) along the +Z axis of the room.
      case TrackableType.plane: return t.geometricConstraint === 1 ? at(place([0, 1.5, -2.5], [Math.SQRT1_2, 0, 0, Math.SQRT1_2]), [3, 0.5, 2]) : at(place([0, 0.75, -1]), [1, 1.2, 0.7]);
      case TrackableType.marker2d: return at(place([0.6, 0.75, -1]), [0.4, 1, 0.4]);
      case TrackableType.marker3d: return at(place([-0.8, 0.5, -1.2]));
      case TrackableType.markerGeo: {
        const [lon = 0, lat = 0, up = 0] = t.coordinates ?? t.coordinate ?? t.geoCoordinate ?? [];
        const o = (this.origin ??= [lon, lat, up]);
        // Local tangent plane: x east, y up, -z true north. Good enough for the few kilometres in which a marker is visible.
        const r = 6378137;
        const east = ((lon - o[0]) * Math.PI / 180) * r * Math.cos((o[1] * Math.PI) / 180), north = ((lat - o[1]) * Math.PI / 180) * r;
        return at(place([east, up - o[2], -north]));
      }
      case TrackableType.application: return this.application.get(t.trackableId ?? '') ?? null;
      default: throw new Error(`trackable type ${t.type} is not defined`);
    }
  }
}

export interface AnchorState { index: number; anchor: MpegAnchor; trackable: MpegTrackable; nodes: NodeState[]; tracked: boolean; found: boolean; reason: string; pose: Mat4 | null }

export class AnchorSystem {
  states: AnchorState[] = [];
  runtime: XrRuntime;
  /** AR anchoring starts with the XR mode. Without it, the scene stays where the document puts it. */
  enabled = true;
  onfound: ((s: AnchorState) => void) | null = null;
  private readonly graph: SceneGraph;
  private readonly spatial: Spatial;

  constructor(graph: SceneGraph, spatial: Spatial, runtime: XrRuntime = new SimulatedRuntime()) { this.graph = graph; this.spatial = spatial; this.runtime = runtime; }

  rebuild(json: Gltf, scene: number): void {
    const def = json.extensions?.MPEG_anchor as { trackables?: MpegTrackable[]; anchors?: MpegAnchor[] } | undefined;
    const users = new Map<number, NodeState[]>();
    const add = (i: number | undefined, n: NodeState[]): void => { if (i !== undefined) users.set(i, [...(users.get(i) ?? []), ...n]); };
    const whole = json.scenes?.[scene]?.extensions?.MPEG_anchor?.anchor as number | undefined;
    const nodes = this.graph.nodes.filter((n) => n.json.extensions?.MPEG_anchor?.anchor !== undefined);
    if (whole !== undefined && nodes.length) throw new Error('MPEG_anchor shall not be present at scene and node level at the same time (8.1.3)');
    add(whole, whole === undefined ? [] : this.graph.roots);
    for (const n of nodes) add(n.json.extensions!.MPEG_anchor.anchor, [n]);
    const old = new Map(this.states.map((s) => [s.anchor, s]));
    for (const n of this.graph.nodes) { n.override = null; n.hiddenByAnchor = false; }
    this.states = [...users].map(([index, list]) => {
      const anchor = def?.anchors?.[index];
      const trackable = anchor && def?.trackables?.[anchor.trackable];
      if (!anchor || !trackable) throw new Error(`anchor ${index} does not exist or has no trackable`);
      const o = old.get(anchor);
      return { index, anchor, trackable, nodes: list, tracked: false, found: o?.found ?? false, reason: '', pose: null };
    });
  }

  /** Lights whose pose comes from an anchor: it takes precedence over that of the light (Table 56). */
  get lights(): Map<number, { position: Vec3; rotation: Quat }> {
    const out = new Map<number, { position: Vec3; rotation: Quat }>();
    for (const s of this.states) if (s.pose && s.anchor.light !== undefined) { const { t, r } = m4.decompose(s.pose); out.set(s.anchor.light, { position: t, rotation: r }); }
    return out;
  }

  update(user: User): void {
    for (const s of this.states) {
      const { anchor, nodes } = s;
      const l = this.enabled ? this.runtime.locate(s.trackable, anchor.trackable, user) : null;
      s.tracked = !!l;
      s.reason = '';
      const need = anchor.minimumRequiredSpace;
      const small = !!l?.space && !!need && l.space[0] * l.space[1] * l.space[2] < need[0]! * need[1]! * need[2]!;
      s.pose = l && !small ? l.pose : null;
      if (small) s.reason = 'not enough space';
      else if (!l && this.enabled) s.reason = 'not tracked';
      for (const n of nodes) {
        n.hiddenByAnchor = this.enabled && (small || (!l && anchor.requiresAnchoring));
        n.override = s.pose;
      }
      if (!s.pose || !l) continue;
      if ((anchor.aligned ?? 0) !== 0 && l.space) for (const n of nodes) n.override = m4.mul(l.pose, this.align(nodes, l.pose, l.space, anchor.aligned === 2));
      if (!s.found) { s.found = true; this.onfound?.(s); }
    }
  }

  /** Fits the bounding box of the anchored assets to the free space, which starts at the origin of the trackable. */
  private align(nodes: NodeState[], pose: Mat4, space: Vec3, scaled: boolean): Mat4 {
    const box = aabb.empty();
    const inv = m4.invert(pose);
    for (const n of nodes) {
      // Bounds of the last frame, brought back to the trackable without the alignment that they already contain.
      const from = n.override ? m4.mul(inv, m4.mul(pose, m4.invert(n.world))) : m4.invert(n.world);
      const local = m4.compose(n.local.t, n.local.r, n.local.s);
      aabb.union(box, aabb.transform(this.spatial.bounds(n), m4.mul(local, from)));
    }
    if (!aabb.valid(box)) return m4.identity();
    const size = aabb.size(box), c = aabb.center(box);
    const s = scaled ? ([0, 1, 2].map((i) => (size[i]! > 1e-6 ? space[i]! / size[i]! : 1)) as Vec3) : ([1, 1, 1] as Vec3);
    return m4.compose([-c[0] * s[0], -box.min[1] * s[1], -c[2] * s[2]], [0, 0, 0, 1], s);
  }

  reset(): void { for (const s of this.states) s.found = false; }
}
