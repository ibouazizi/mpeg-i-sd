// Input sources of the users, addressed with OpenXR paths as clause 8.2 asks ([OpenXR, section 6]).
import { m4, v3 } from '../math/math.ts';
import type { Mat4, Ray } from '../math/math.ts';

export interface InputPath { user: string; pose: string | null; input: string | null; component: string | null }

const GRASP = new Set(['grip', 'squeeze', 'grasp']);
const COMPONENTS = new Set(['click', 'touch', 'force', 'value', 'x', 'y', 'twist']);

/** Reads "/user/hand/left/input/trigger/click", "/user/hand/left/aim/pose" and the short form "/user/hand/left/grip" of Table 33. */
export function parseInputPath(text: string): InputPath | null {
  const path = text.replace(/[\s"“”]/g, '').toLowerCase().replace(/\/+$/, '');
  const m = /^(\/user\/(?:hand\/(?:left|right)|[^/]+))(?:\/(.*))?$/.exec(path);
  if (!m) return null;
  const rest = (m[2] ?? '').split('/').filter((s) => s && s !== 'input');
  const last = rest.at(-1);
  if (last === 'pose' || rest.length === 0) return { user: m[1]!, pose: rest.length > 1 ? rest[0]!.replace(/_ext$/, '') : 'aim', input: null, component: null };
  if (rest.length === 1 && (last === 'aim' || last === 'palm' || last === 'gaze_ext')) return { user: m[1]!, pose: last.replace(/_ext$/, ''), input: null, component: null };
  const component = rest.length > 1 && COMPONENTS.has(last!) ? last! : null;
  const input = component ? rest.slice(0, -1).join('/') : rest.join('/');
  return { user: m[1]!, pose: null, input: GRASP.has(input) ? 'squeeze' : input, component };
}

export class InputState {
  /** Values from 0 to 1 by full path, for example /user/hand/right/input/trigger/click. */
  readonly values = new Map<string, number>();
  /** World poses by path, for example /user/hand/right/aim. */
  readonly poses = new Map<string, Mat4>();
  /** Speed of the sources in m/s. */
  readonly speeds = new Map<string, number>();
  /** Cursor position of a flat pointing device in normalized device coordinates, for sources without a real rotation. */
  cursor: [number, number] | null = null;

  press(user: string, inputs: string[], on: boolean): void {
    for (const i of inputs) { const p = `${user}/input/${i}`; if (on) this.values.set(p, 1); else this.values.delete(p); }
  }

  setPose(user: string, name: string, pose: Mat4 | null, dt = 0): void {
    const key = `${user}/${name}`;
    const old = this.poses.get(key);
    if (!pose) { this.poses.delete(key); return; }
    if (old && dt > 0) this.speeds.set(user, v3.dist(m4.pos(old), m4.pos(pose)) / dt);
    this.poses.set(key, pose);
  }

  active(text: string): boolean {
    const p = parseInputPath(text);
    if (!p) return false;
    if (p.pose) return this.poses.has(`${p.user}/${p.pose}`);
    const base = `${p.user}/input/${p.input}`;
    if (p.component) return (this.values.get(`${base}/${p.component}`) ?? 0) > 0.5;
    return ['click', 'value', 'force'].some((c) => (this.values.get(`${base}/${c}`) ?? 0) > 0.5);
  }

  /** Local space of the source that a path belongs to. */
  pose(text: string): Mat4 | null {
    const p = parseInputPath(text);
    if (!p) return null;
    return this.poses.get(`${p.user}/${p.pose ?? (p.input === 'squeeze' ? 'grip' : 'aim')}`) ?? this.poses.get(`${p.user}/aim`) ?? this.poses.get(`${p.user}/grip`) ?? null;
  }

  ray(text: string): Ray | null {
    const p = parseInputPath(text);
    const m = p && (this.poses.get(`${p.user}/aim`) ?? this.pose(text));
    return m ? { origin: m4.pos(m), dir: v3.norm(m4.dir(m, [0, 0, -1])) } : null;
  }
}

export interface User { id: string; view: Mat4; projection: Mat4; input: InputState }

/** Constraint of the form "max speed = 0.5" (Table 52). Other strings are left to the application. */
export function meetsInputParameters(list: string[] | undefined, measure: { speed: number; distance: number }): boolean {
  for (const s of list ?? []) {
    const m = /^\s*(min|max)\s*(speed|distance)\s*[=:]\s*([\d.]+)/i.exec(s);
    if (!m) continue;
    const v = measure[m[2]!.toLowerCase() as 'speed' | 'distance'];
    if (m[1]!.toLowerCase() === 'max' ? v > Number(m[3]) : v < Number(m[3])) return false;
  }
  return true;
}
