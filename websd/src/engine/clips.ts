// Blending of the named animations of an avatar with each other and with the animation that the scene plays.
import type { Vec3 } from '../math/math.ts';

export interface Track { clip: number; time: number; duration: number; loop: boolean; speed: number; weight: number; goal: number }

const towards = (x: number, goal: number, step: number): number => (x < goal ? Math.min(goal, x + step) : Math.max(goal, x - step));

/** Fades between clips. The authored animation is one of the parts, so its share is known at all times. */
export class ClipMixer {
  readonly tracks: Track[] = [];
  /** Duration of a change from one clip to another in seconds. */
  readonly fade: number;
  private authored = 1;
  private wanted: 0 | 1 = 1;

  constructor(fade = 0.25) { this.fade = fade; }

  private add(clip: number, duration: number, loop: boolean, goal: number): Track {
    const t: Track = { clip, time: 0, duration, loop, speed: 1, weight: 0, goal };
    this.tracks.push(t);
    return t;
  }

  /** Fades to a clip that plays once. Its last pose stays until something else fades in. */
  play(clip: number, duration: number): Track {
    for (const t of this.tracks) t.goal = 0;
    this.wanted = 0;
    return this.add(clip, duration, false, 1);
  }

  /** Fades to a mix of looping clips. One that already runs goes on where it is. */
  mix(parts: { clip: number; duration: number; share: number; speed?: number }[]): void {
    for (const t of this.tracks) t.goal = 0;
    this.wanted = 0;
    for (const { clip, duration, share, speed } of parts) {
      const t = this.tracks.find((x) => x.clip === clip && x.loop) ?? (share > 0 ? this.add(clip, duration, true, share) : null);
      if (t) { t.goal = share; t.speed = speed ?? 1; }
    }
  }

  /** Fades back to the authored animation. */
  release(): void { for (const t of this.tracks) t.goal = 0; this.wanted = 1; }

  /** Part of the pose that does not come from the authored animation. */
  get own(): number { return 1 - this.authored; }

  /** Only the authored animation is left. */
  get idle(): boolean { return !this.tracks.length && this.wanted === 1; }

  update(dt: number): void {
    const step = dt / this.fade;
    this.authored = towards(this.authored, this.wanted, step);
    for (const t of this.tracks) {
      t.weight = towards(t.weight, t.goal, step);
      t.time += dt * t.speed;
      if (t.loop && t.duration > 0) t.time %= t.duration;
      else t.time = Math.min(t.time, t.duration);
    }
    if (dt > 0) for (let i = this.tracks.length - 1; i >= 0; i--) if (!this.tracks[i]!.goal && this.tracks[i]!.weight <= 0) this.tracks.splice(i, 1);
  }

  /**
   * How far each track moves the pose that the tracks before it made, the authored animation being the first. Blending in this
   * order gives every part its share, whatever the sum of the weights is.
   */
  blend(): { track: Track; amount: number }[] {
    let sum = this.authored;
    return this.tracks.flatMap((track) => { sum += track.weight; return track.weight > 0 ? [{ track, amount: track.weight / sum }] : []; });
  }
}

/**
 * Speed over ground of a walk that is animated on the spot, facing +z. The foot that carries the body rests on the ground, so in
 * the clip it moves back as fast as the body would walk. `feet` holds the positions of each foot at times `dt` apart.
 */
export function strideSpeed(feet: Vec3[][], dt: number): number {
  const n = Math.min(...feet.map((f) => f.length));
  const speeds: number[] = [];
  for (let k = 1; k < n; k++) {
    const low = feet.reduce((a, b) => (b[k]![1] + b[k - 1]![1] < a[k]![1] + a[k - 1]![1] ? b : a));
    speeds.push((low[k - 1]![2] - low[k]![2]) / dt);
  }
  speeds.sort((a, b) => a - b);
  return speeds[speeds.length >> 1] ?? 0;
}

/**
 * Shares and pace of the walk clip for a speed relative to its own. Slow steps are short ones and not slow motion: the stand takes a
 * part of the pose, and the product of share and pace stays the speed, so that the feet do not slide. `longest` is the longest step, 1 being that of the clip.
 */
export function gait(speed: number, longest = 1): { share: number; pace: number } {
  const share = Math.min(longest, speed * 1.6);
  return { share, pace: share > 0 ? speed / share : 1 };
}
