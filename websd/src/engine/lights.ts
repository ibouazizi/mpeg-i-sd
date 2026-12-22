// Punctual lights: KHR_lights_punctual with the timed values of MPEG_lights_punctual (8.4).
import type { Vec3 } from '../math/math.ts';
import type { Gltf, MpegPunctualLight, PunctualLight } from '../gltf/types.ts';
import type { SceneGraph } from './graph.ts';
import type { AccessorStore } from './store.ts';

export interface LightInstance { type: 'directional' | 'point' | 'spot'; color: Vec3; intensity: number; range: number; inner: number; outer: number; world: Float32Array }

export function collectLights(json: Gltf, graph: SceneGraph, store: AccessorStore): LightInstance[] {
  const defs: PunctualLight[] = json.extensions?.KHR_lights_punctual?.lights ?? [];
  const timed: MpegPunctualLight[] = json.extensions?.MPEG_lights_punctual?.lights ?? [];
  const out: LightInstance[] = [];
  for (const n of graph.nodes) {
    const i = n.json.extensions?.KHR_lights_punctual?.light as number | undefined;
    const l = i === undefined ? undefined : defs[i];
    if (!l || !n.active) continue;
    const t = timed.find((x) => x.light === i);
    // Until the first sample is there, the constant value of the light applies.
    const color = store.floats(t?.color_accessor), intensity = store.floats(t?.intensity_accessor), range = store.floats(t?.range_accessor);
    out.push({
      type: l.type, color: (color && color.length >= 3 ? [color[0]!, color[1]!, color[2]!] : (l.color ?? [1, 1, 1])) as Vec3, intensity: intensity?.[0] ?? l.intensity ?? 1, range: range?.[0] ?? l.range ?? 0,
      inner: l.spot?.innerConeAngle ?? 0, outer: l.spot?.outerConeAngle ?? Math.PI / 4, world: n.world,
    });
  }
  // Directional lights first, because the first light that can cast a shadow does.
  return out.sort((a, b) => Number(b.type === 'directional') - Number(a.type === 'directional'));
}
