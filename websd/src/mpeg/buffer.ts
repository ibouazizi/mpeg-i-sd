// Buffer API (6.3) and circular buffer behaviour (5.2.3.3).

export type FrameImage = VideoFrame | ImageBitmap | HTMLVideoElement;

export interface Frame {
  /** Position in the buffer, assigned by writeFrame. */
  index: number;
  /** Presentation timestamp in seconds. It keeps increasing when the media loops (Table 4, loop). */
  timestamp: number;
  length: number;
  data: Uint8Array;
  extraFrameInfo?: { width: number; height: number };
  /**
   * Decoded picture that stays in GPU memory. Used in place of `data` for RGB(A) video textures, so that frames do not
   * make a round trip through system memory before they are uploaded.
   */
  image?: FrameImage;
  /** Called when the buffer drops the frame. Its memory can then be used for another one. */
  ondrop?: (data: Uint8Array) => void;
}

/**
 * read_idx equal to write_idx means that no frame can be read (Table 24). One slot is therefore always the write slot, and
 * a buffer of `count` frames holds at most count - 1 unread frames.
 */
export class CircularBuffer {
  frames: (Frame | null)[] = [];
  count = 0;
  readIdx = 0;
  writeIdx = 0;
  headerLength = 0;
  dropped = 0;
  onframewrite: ((f: Frame) => void) | null = null;
  onframeread: ((f: Frame) => void) | null = null;

  constructor(count?: number) {
    if (count !== undefined) this.allocate(count);
  }

  allocate(count: number): void {
    if (!Number.isInteger(count) || count < 2) throw new RangeError(`CircularBuffer: count must be an integer of at least 2, got ${count}`);
    this.free();
    this.count = count;
    this.frames = new Array<Frame | null>(count).fill(null);
  }

  get unread(): number {
    return this.count ? (this.writeIdx - this.readIdx + this.count) % this.count : 0;
  }

  /** True when a frame can be written without dropping one that has not been read. */
  get writable(): boolean {
    return this.count > 0 && this.unread < this.count - 1;
  }

  writeFrame(frame: Omit<Frame, 'index' | 'length'>): Frame {
    if (!this.count) throw new Error('CircularBuffer: write to a buffer that is not allocated');
    const last = this.frames[(this.writeIdx - 1 + this.count) % this.count];
    if (this.unread && last && frame.timestamp <= last.timestamp) {
      throw new Error(`CircularBuffer: timestamp ${frame.timestamp} does not follow ${last.timestamp}`);
    }
    const f: Frame = { ...frame, index: this.writeIdx, length: frame.data.byteLength };
    this.discard(this.writeIdx);
    this.frames[this.writeIdx] = f;
    this.writeIdx = (this.writeIdx + 1) % this.count;
    // The write pointer caught up: move the read pointer to the earliest remaining frame, which drops one frame.
    if (this.writeIdx === this.readIdx) {
      this.readIdx = (this.readIdx + 1) % this.count;
      this.dropped++;
    }
    this.onframewrite?.(f);
    return f;
  }

  /** The next unread frame, without moving the read pointer. */
  peek(): Frame | null {
    return this.unread ? this.frames[this.readIdx]! : null;
  }

  /**
   * Without a timestamp: the frame at the read pointer, and the pointer moves on.
   * With a timestamp: the newest stored frame that is not later than it, and the pointer does not move.
   */
  readFrame(timestamp?: number): Frame {
    if (timestamp !== undefined) {
      let best: Frame | null = null;
      for (const f of this.frames) if (f && f.timestamp <= timestamp && (!best || f.timestamp > best.timestamp)) best = f;
      if (!best) throw new Error(`CircularBuffer: no frame at or before ${timestamp}`);
      return best;
    }
    const f = this.peek();
    if (!f) throw new Error('CircularBuffer: the buffer is empty');
    this.readIdx = (this.readIdx + 1) % this.count;
    this.onframeread?.(f);
    return f;
  }

  /** Reads up to the newest frame that is due at `now`. Returns null when no new frame is due (5.3.1.3: keep the previous one). */
  readDue(now: number): Frame | null {
    let due: Frame | null = null;
    for (let f = this.peek(); f && f.timestamp <= now + 1e-6; f = this.peek()) due = this.readFrame();
    return due;
  }

  releaseFrame(index: number): void {
    if (index === this.readIdx && this.unread) this.readIdx = (this.readIdx + 1) % this.count;
    this.discard(index);
  }

  /** Drops all frames, for a restart of the media. */
  clear(): void {
    for (let i = 0; i < this.count; i++) this.discard(i);
    this.readIdx = this.writeIdx = 0;
  }

  free(): void {
    this.clear();
    this.frames = [];
    this.count = 0;
  }

  private discard(i: number): void {
    const f = this.frames[i];
    if (f?.image && 'close' in f.image) f.image.close();
    this.frames[i] = null;
    f?.ondrop?.(f.data);
  }
}

/** Buffer frame header of Table 25, for exchange with implementations that carry it in the frame data. */
export function encodeFrameHeader(f: Frame): Uint8Array {
  const dims = f.extraFrameInfo;
  const o = new DataView(new ArrayBuffer(dims ? 22 : 14));
  const sec = Math.floor(f.timestamp);
  o.setUint8(0, f.index);
  o.setUint32(1, sec);
  o.setUint32(5, Math.min(0xffffffff, Math.round((f.timestamp - sec) * 2 ** 32)));
  o.setUint32(9, f.length);
  o.setUint8(13, dims ? 1 : 0);
  if (dims) { o.setUint32(14, dims.width); o.setUint32(18, dims.height); }
  return new Uint8Array(o.buffer);
}

export function decodeFrameHeader(b: Uint8Array): { index: number; timestamp: number; length: number; width?: number; height?: number; size: number } {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const dims = (d.getUint8(13) & 1) === 1;
  return {
    index: d.getUint8(0), timestamp: d.getUint32(1) + d.getUint32(5) / 2 ** 32, length: d.getUint32(9),
    ...(dims ? { width: d.getUint32(14), height: d.getUint32(18) } : {}), size: dims ? 22 : 14,
  };
}
