// Minimal ISOBMFF writer. It produces the clause 7 carriage formats, so samples and tests exercise the real file format.

type Part = number[] | Uint8Array | string;

const u = (n: number, bytes: number): number[] => {
  const o: number[] = [];
  for (let i = bytes - 1; i >= 0; i--) o.push(Math.floor(n / 256 ** i) % 256);
  return o;
};
export const u8 = (n: number): number[] => u(n, 1);
export const u16 = (n: number): number[] => u(n, 2);
export const u32 = (n: number): number[] => u(n >>> 0, 4);
export const f32be = (n: number): number[] => { const d = new DataView(new ArrayBuffer(4)); d.setFloat32(0, n); return Array.from(new Uint8Array(d.buffer)); };
const cstr = (s: string): number[] => [...new TextEncoder().encode(s), 0];

export function concat(...parts: Part[]): Uint8Array {
  const a = parts.map((p) => (typeof p === 'string' ? Uint8Array.from(p, (c) => c.charCodeAt(0)) : p instanceof Uint8Array ? p : Uint8Array.from(p)));
  const o = new Uint8Array(a.reduce((n, p) => n + p.length, 0));
  a.reduce((n, p) => (o.set(p, n), n + p.length), 0);
  return o;
}
export const box = (type: string, ...parts: Part[]): Uint8Array => { const b = concat(...parts); return concat(u32(b.length + 8), type, b); };
export const fullBox = (type: string, version: number, flags: number, ...parts: Part[]): Uint8Array => box(type, u8(version), u(flags, 3), ...parts);

export interface TrackInput {
  handler: 'vide' | 'soun' | 'meta';
  timescale: number;
  entry: Uint8Array;
  width?: number;
  height?: number;
  samples: { data: Uint8Array; duration: number; sync?: boolean; redundant?: boolean; cto?: number }[];
}
export interface ItemInput { name: string; contentType: string; contentEncoding?: string; data: Uint8Array }

const sampleEntry = (type: string, ...parts: Part[]): Uint8Array => box(type, [0, 0, 0, 0, 0, 0], u16(1), ...parts);

export const entries = {
  /** 7.2.1: 'mett' with mime_format, and an optional GLTFPatchConfigBox. */
  mett: (mime: string, updateMode?: number): Uint8Array =>
    sampleEntry('mett', cstr(''), cstr(mime), updateMode === undefined ? [] : fullBox('glTC', 0, 0, [updateMode << 5])),
  vcor: (precision: number): Uint8Array => sampleEntry('vcor', [precision << 5]),
  post: (nodes: number[], morphTargets: number): Uint8Array => sampleEntry('post', u16(nodes.length), ...nodes.map(u32), u16(morphTargets)),
  glat: (): Uint8Array => sampleEntry('glat'),
  avc1: (width: number, height: number, avcC: Uint8Array): Uint8Array =>
    sampleEntry('avc1', new Uint8Array(16), u16(width), u16(height), u32(0x480000), u32(0x480000), u32(0), u16(1), new Uint8Array(32), u16(24), u16(0xffff), box('avcC', avcC)),
};

export interface AnimationEvent {
  index: number; speed: number; state: number; startFrame?: number; endFrame?: number; order?: number; channels?: { weight: number; index: number }[];
}

export const samples = {
  /** 7.4.3 VerticesCorrespondenceSample. */
  vcor: (faces: ArrayLike<number>, precision: number): Uint8Array => concat(u32(faces.length), ...Array.from(faces, (f) => u(f, precision))),
  /** 7.5.3 PoseTransformationSample. */
  post: (matrices: ArrayLike<number>[], weights: number[]): Uint8Array => concat(...matrices.map((m) => Array.from(m, f32be).flat()), ...weights.map(f32be)),
  /** 7.6.3 glTFAnimationSample. */
  glat: (events: AnimationEvent[], applyToAll = false): Uint8Array =>
    concat([applyToAll ? 0x80 : 0], u16(events.length), ...events.map((e) => concat(
      u32(e.index), u32(Math.round(e.speed * 65536)), [e.state], e.state === 6 ? [...u32(e.startFrame ?? 0), ...u32(e.endFrame ?? 0)] : [],
      [e.order ?? 0], u32(e.channels?.length ?? 0), ...(e.channels ?? []).map((c) => [c.weight & 255, ...u32(c.index)]),
    ))),
  json: (doc: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(doc)),
};

function rle(values: number[]): [number, number][] {
  const o: [number, number][] = [];
  for (const v of values) { const l = o[o.length - 1]; if (l && l[1] === v) l[0]++; else o.push([1, v]); }
  return o;
}

const MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].flatMap(u32);

export function writeIsobmff(o: { brands: string[]; tracks?: TrackInput[]; items?: ItemInput[]; primaryItem?: number }): Uint8Array {
  const tracks = o.tracks ?? [];
  const items = o.items ?? [];
  const ftyp = box('ftyp', o.brands[0]!, u32(0), ...o.brands);
  const payload = concat(...tracks.flatMap((t) => t.samples.map((s) => s.data)), ...items.map((i) => i.data));

  const build = (mdat: number): Uint8Array => {
    let at = mdat;
    const movieScale = 1000;
    const traks = tracks.map((t, k) => {
      const first = at;
      at += t.samples.reduce((n, s) => n + s.data.length, 0);
      const dur = t.samples.reduce((n, s) => n + s.duration, 0);
      const stbl = box('stbl',
        fullBox('stsd', 0, 0, u32(1), t.entry),
        fullBox('stts', 0, 0, ...((r) => [u32(r.length), ...r.flatMap(([c, d]) => [u32(c), u32(d)])])(rle(t.samples.map((s) => s.duration)))),
        t.samples.some((s) => s.cto) ? fullBox('ctts', 1, 0, ...((r) => [u32(r.length), ...r.flatMap(([c, d]) => [u32(c), u32(d)])])(rle(t.samples.map((s) => s.cto ?? 0)))) : [],
        t.samples.some((s) => s.sync === false) ? fullBox('stss', 0, 0, ...((r) => [u32(r.length), ...r.map(u32)])(t.samples.flatMap((s, i) => (s.sync === false ? [] : [i + 1])))) : [],
        t.samples.some((s) => s.redundant) ? fullBox('sdtp', 0, 0, t.samples.map((s) => (s.redundant ? 1 : 2))) : [],
        fullBox('stsc', 0, 0, u32(1), u32(1), u32(t.samples.length), u32(1)),
        fullBox('stsz', 0, 0, u32(0), u32(t.samples.length), ...t.samples.map((s) => u32(s.data.length))),
        fullBox('stco', 0, 0, u32(1), u32(first)));
      const media = { vide: fullBox('vmhd', 0, 1, new Uint8Array(8)), soun: fullBox('smhd', 0, 0, u32(0)), meta: fullBox('nmhd', 0, 0) }[t.handler];
      return box('trak',
        fullBox('tkhd', 0, 7, u32(0), u32(0), u32(k + 1), u32(0), u32(Math.round((dur / t.timescale) * movieScale)), new Uint8Array(8), u16(0), u16(0), u16(0), u16(0), MATRIX, u32((t.width ?? 0) * 65536), u32((t.height ?? 0) * 65536)),
        box('mdia',
          fullBox('mdhd', 0, 0, u32(0), u32(0), u32(t.timescale), u32(dur), u16(0x55c4), u16(0)),
          fullBox('hdlr', 0, 0, u32(0), t.handler, new Uint8Array(12), cstr('websd')),
          box('minf', media, box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1))), stbl)));
    });
    const longest = Math.max(0, ...tracks.map((t) => (t.samples.reduce((n, s) => n + s.duration, 0) / t.timescale) * movieScale));
    const moov = tracks.length
      ? box('moov', fullBox('mvhd', 0, 0, u32(0), u32(0), u32(movieScale), u32(Math.round(longest)), u32(0x10000), u16(0x100), new Uint8Array(10), MATRIX, new Uint8Array(24), u32(tracks.length + 1)), ...traks)
      : new Uint8Array();
    // 7.3.2: file-level MetaBox, handler 'gltf', infe version 0, iloc version 1 with construction method 0.
    const meta = items.length
      ? fullBox('meta', 0, 0,
          fullBox('hdlr', 0, 0, u32(0), 'gltf', new Uint8Array(12), cstr('')),
          fullBox('pitm', 0, 0, u16((o.primaryItem ?? 0) + 101)),
          fullBox('iloc', 1, 0, u16(0x4400), u16(items.length), ...items.flatMap((i, k) => { const s = at; at += i.data.length; return [u16(101 + k), u16(0), u16(0), u16(1), u32(s), u32(i.data.length)]; })),
          fullBox('iinf', 0, 0, u16(items.length), ...items.map((i, k) => fullBox('infe', 0, 0, u16(101 + k), u16(0), cstr(i.name), cstr(i.contentType), cstr(i.contentEncoding ?? '')))),
          box('grpl', fullBox('gltf', 0, 0, u32(1), u32(1 + tracks.length), u32(101), ...tracks.map((_, k) => u32(k + 1)))))
      : new Uint8Array();
    return concat(ftyp, moov, meta);
  };
  const head = build(0).length;
  return concat(build(head + 8), box('mdat', payload));
}
