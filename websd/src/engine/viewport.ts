// Cameras: those of the document and MPEG_viewport_recommended (5.5.1).
import { m4, quat } from '../math/math.ts';
import type { Mat4, Quat, Vec3 } from '../math/math.ts';
import type { Gltf, GltfCamera, MpegViewport } from '../gltf/types.ts';
import type { AccessorStore } from './store.ts';

export function cameraProjection(c: GltfCamera | undefined, aspect: number): Mat4 {
  if (c?.type === 'orthographic' && c.orthographic) {
    const { xmag, ymag, znear, zfar } = c.orthographic;
    // Keep the whole volume visible when the window has another shape.
    const k = aspect / (xmag / ymag);
    return m4.orthographic(k > 1 ? xmag * k : xmag, k > 1 ? ymag : ymag / k, znear, zfar);
  }
  const p = c?.perspective;
  let yfov = p?.yfov ?? 0.8;
  if (p?.aspectRatio && aspect < p.aspectRatio) yfov = 2 * Math.atan((Math.tan(yfov / 2) * p.aspectRatio) / aspect);
  return m4.perspective(Math.min(yfov, 2.8), aspect, p?.znear ?? 0.05, p?.zfar);
}

export interface RecommendedView { name: string; world: Mat4 | null; projection: Mat4 | null }

/** Accepts the array of the schema and the single object of Table 19. */
export const recommendedViewports = (json: Gltf, scene: number): MpegViewport[] => {
  const e = json.scenes?.[scene]?.extensions?.MPEG_viewport_recommended;
  return e ? (e.viewports ?? (Array.isArray(e) ? e : [e])) : [];
};

/** Current value of a recommended viewport. Parts whose accessor has no data yet are null. */
export function recommendedView(v: MpegViewport, store: AccessorStore, aspect: number): RecommendedView {
  const t = store.floats(v.translation), r = store.floats(v.rotation), p = store.floats(v.parameters);
  const world = t || r ? m4.compose(t ? ([t[0], t[1], t[2]] as Vec3) : [0, 0, 0], r ? quat.norm([r[0], r[1], r[2], r[3]] as Quat) : [0, 0, 0, 1], [1, 1, 1]) : null;
  let projection: Mat4 | null = null;
  if (p) {
    // FLOAT_VEC4 is (aspectRatio, yfov, zfar, znear) or (xmag, ymag, zfar, znear).
    const [a, b, far, near] = [p[0]!, p[1]!, p[2]!, p[3]!];
    projection = v.type === 'orthographic' ? cameraProjection({ type: 'orthographic', orthographic: { xmag: a, ymag: b, znear: near, zfar: far } }, aspect)
      : cameraProjection({ type: 'perspective', perspective: { yfov: b, znear: near, ...(a > 0 ? { aspectRatio: a } : {}), ...(far > near ? { zfar: far } : {}) } }, aspect);
  }
  return { name: v.name ?? 'recommended viewport', world, projection };
}
