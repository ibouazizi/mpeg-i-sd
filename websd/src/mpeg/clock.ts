// Timing model (4.3): one presentation timeline per scene, and a timeline per MPEG_media item.
import type { MpegMediaItem } from '../gltf/types.ts';

/** Presentation time in seconds since T0, the activation time of the initial scene document. */
export class PresentationClock {
  private base = 0;
  private started: number | null = null;
  private readonly source: () => number;
  constructor(source: () => number = () => performance.now() / 1000) { this.source = source; }
  get now(): number { return this.base + (this.started === null ? 0 : this.source() - this.started); }
  get running(): boolean { return this.started !== null; }
  start(): void { this.started ??= this.source(); }
  pause(): void { this.base = this.now; this.started = null; }
  reset(): void { this.base = 0; if (this.started !== null) this.started = this.source(); }
}

export type MediaState = 'waiting' | 'playing' | 'paused' | 'ended';

/**
 * Timeline of one media item. `position` is continuous: it starts at startTimeOffset and keeps growing when the media loops,
 * as Table 4 requires for the timestamps in the buffer.
 */
export class MediaTimeline {
  readonly item: MpegMediaItem;
  state: MediaState = 'waiting';
  ready = false;
  duration = Infinity;
  /** Scene time at which the media started, T0 + Tinit, adjusted for pauses. */
  private origin = 0;
  private held = 0;

  constructor(item: MpegMediaItem) { this.item = item; this.held = this.startOffset; }

  get startOffset(): number { return this.item.startTimeOffset ?? 0; }
  get endOffset(): number { return Math.min(this.item.endTimeOffset ?? Infinity, this.duration); }
  /** Length of one pass: endTimeOffset - startTimeOffset, or duration - startTimeOffset. */
  get span(): number { return this.endOffset - this.startOffset; }

  /** Continuous media position at a scene time. */
  position(t: number): number {
    if (this.state !== 'playing') return this.held;
    const p = this.startOffset + Math.max(0, t - this.origin);
    return this.item.loop ? p : Math.min(p, this.endOffset);
  }

  /** Position inside the source file, with loops folded back. */
  sourceTime(t: number): number {
    const p = this.position(t);
    return this.item.loop && Number.isFinite(this.span) && this.span > 0 ? this.startOffset + ((p - this.startOffset) % this.span) : p;
  }

  play(t: number): void { this.origin = t; this.state = 'playing'; this.held = this.startOffset; }
  pause(t: number): void { if (this.state === 'playing') { this.held = this.position(t); this.state = 'paused'; } }
  resume(t: number): void { if (this.state === 'paused') { this.origin = t - (this.held - this.startOffset); this.state = 'playing'; } }
  stop(): void { this.state = 'waiting'; this.held = this.startOffset; }

  /** Marks the end of a media item that does not loop. Returns true on the transition. */
  update(t: number): boolean {
    if (this.state !== 'playing' || this.item.loop || this.position(t) < this.endOffset) return false;
    this.held = this.endOffset;
    this.state = 'ended';
    return true;
  }
}

/** Starts the items that are due: autoplay items when they (and their autoplayGroup) are ready, others at startTime. */
export function startDueMedia(list: MediaTimeline[], t: number, started: WeakSet<MediaTimeline>): MediaTimeline[] {
  const out: MediaTimeline[] = [];
  for (const m of list) {
    if (started.has(m) || m.state !== 'waiting') continue;
    const { autoplay, autoplayGroup, startTime } = m.item;
    if (autoplay) {
      if (list.some((o) => (o === m || (autoplayGroup !== undefined && o.item.autoplay && o.item.autoplayGroup === autoplayGroup)) && !o.ready)) continue;
      m.play(t);
    } else if (startTime !== undefined) {
      if (t < startTime || !m.ready) continue;
      m.play(startTime);
    } else continue;
    started.add(m);
    out.push(m);
  }
  return out;
}
