// ISO base media file format reader (ISO/IEC 14496-12) for the carriage formats of ISO/IEC 23090-14 clause 7:
// metadata tracks ('mett', 'vcor', 'post', 'glat'), glTF items in a file-level MetaBox, and ordinary audio/video tracks.

export interface Box { type: string; start: number; body: number; end: number }

export interface Sample {
  offset: number; size: number;
  /** Decode time, composition time and duration in seconds on the track timeline, edit list applied. */
  dts: number; pts: number; duration: number;
  sync: boolean; redundant: boolean;
}

export interface SampleEntry {
  type: string;
  codec: string;
  width?: number; height?: number;
  channels?: number; sampleRate?: number;
  /** Decoder configuration record (avcC, hvcC, av1C body) for WebCodecs. */
  description?: Uint8Array;
  mimeFormat?: string; contentEncoding?: string;
  /** GLTFPatchConfigBox.update_mode, 7.2.2. */
  updateMode?: number;
  /** VertexCorrespondenceSampleEntry.precision, 7.4.2. */
  precision?: number;
  /** PoseTransformationSampleEntry, 7.5.2. */
  nodeIndices?: number[]; morphTargets?: number;
}

export interface Track { id: number; handler: string; timescale: number; duration: number; entry: SampleEntry; samples: Sample[] }

export interface Item<T = Uint8Array> { id: number; name: string; contentType: string; /** As in HTTP, for example gzip. Empty if the data is as it should be. */ contentEncoding: string; data: T }

export interface IsoFile {
  data: Uint8Array;
  majorBrand: string;
  brands: string[];
  tracks: Track[];
  /** File-level items ('glti', 7.3.2). */
  items: Item[];
  primaryItem?: number;
  metaHandler?: string;
  /** 'gltf' entity group: item and track identifiers that belong together. */
  gltfGroup?: number[];
}

class Reader {
  readonly u8: Uint8Array;
  readonly d: DataView;
  p: number;
  constructor(u8: Uint8Array, p = 0) {
    this.u8 = u8;
    this.d = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    this.p = p;
  }
  u(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 256 + this.d.getUint8(this.p++);
    return v;
  }
  i32(): number { this.p += 4; return this.d.getInt32(this.p - 4); }
  s(n: number): string { this.p += n; return String.fromCharCode(...this.u8.subarray(this.p - n, this.p)); }
  cstr(end: number): string {
    const a = this.p;
    while (this.p < end && this.u8[this.p] !== 0) this.p++;
    const t = new TextDecoder().decode(this.u8.subarray(a, this.p));
    this.p++;
    return t;
  }
}

export function* boxes(u8: Uint8Array, start: number, end: number): Generator<Box> {
  const d = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let p = start;
  while (p + 8 <= end) {
    let size = d.getUint32(p);
    const type = String.fromCharCode(u8[p + 4]!, u8[p + 5]!, u8[p + 6]!, u8[p + 7]!);
    let body = p + 8;
    if (size === 1) { size = Number(d.getBigUint64(p + 8)); body = p + 16; }
    else if (size === 0) size = end - p;
    if (size < body - p || p + size > end) throw new Error(`ISOBMFF: box '${type}' at ${p} runs past its container`);
    yield { type, start: p, body, end: p + size };
    p += size;
  }
}

const child = (u8: Uint8Array, b: Box, type: string, skip = 0): Box | undefined => {
  for (const c of boxes(u8, b.body + skip, b.end)) if (c.type === type) return c;
  return undefined;
};
const path = (u8: Uint8Array, b: Box | undefined, ...types: string[]): Box | undefined => {
  for (const t of types) b = b && child(u8, b, t);
  return b;
};

export function isIsobmff(u8: Uint8Array): boolean {
  return u8.length > 12 && ['ftyp', 'styp'].includes(String.fromCharCode(...u8.subarray(4, 8)));
}

const hex = (n: number, w = 2): string => n.toString(16).padStart(w, '0');

function videoCodec(type: string, cfgType: string, c: Uint8Array): string {
  if (cfgType === 'avcC') return `${type}.${hex(c[1]!)}${hex(c[2]!)}${hex(c[3]!)}`;
  if (cfgType === 'vpcC') return `vp09.${String(c[4]).padStart(2, '0')}.${String(c[5]).padStart(2, '0')}.${String(c[6]! >> 4).padStart(2, '0')}`;
  if (cfgType === 'av1C') {
    const profile = c[1]! >> 5, level = c[1]! & 31, tier = c[2]! >> 7 ? 'H' : 'M';
    const depth = c[2]! & 0x40 ? (c[2]! & 0x20 ? 12 : 10) : 8;
    return `av01.${profile}.${String(level).padStart(2, '0')}${tier}.${String(depth).padStart(2, '0')}`;
  }
  // hvcC, ISO/IEC 14496-15 E.3
  const space = ['', 'A', 'B', 'C'][c[1]! >> 6]!;
  let compat = 0;
  const flags = ((c[2]! << 24) | (c[3]! << 16) | (c[4]! << 8) | c[5]!) >>> 0;
  for (let i = 0; i < 32; i++) if (flags & (1 << i)) compat |= 1 << (31 - i);
  const constraints = Array.from(c.subarray(6, 12));
  while (constraints.length && constraints[constraints.length - 1] === 0) constraints.pop();
  return [`${type}.${space}${c[1]! & 31}`, (compat >>> 0).toString(16), `${c[1]! & 0x20 ? 'H' : 'L'}${c[12]}`, ...constraints.map((x) => x.toString(16))].join('.');
}

function parseEntry(u8: Uint8Array, stsd: Box): SampleEntry {
  const e = boxes(u8, stsd.body + 8, stsd.end).next().value as Box | undefined;
  if (!e) throw new Error('ISOBMFF: empty sample description');
  const r = new Reader(u8, e.body + 8);
  const out: SampleEntry = { type: e.type, codec: e.type };
  switch (e.type) {
    case 'mett': {
      out.contentEncoding = r.cstr(e.end);
      out.mimeFormat = r.cstr(e.end);
      for (const b of boxes(u8, r.p, e.end)) if (b.type === 'glTC') out.updateMode = u8[b.body + 4]! >> 5;
      return out;
    }
    case 'vcor':
      out.precision = u8[r.p]! >> 5;
      if (out.precision < 1 || out.precision > 4) throw new Error(`vcor: precision ${out.precision} is outside 1..4`);
      return out;
    case 'post': {
      const n = r.u(2);
      out.nodeIndices = Array.from({ length: n }, () => r.u(4));
      out.morphTargets = r.u(2);
      return out;
    }
    case 'glat':
      return out;
  }
  const isVideo = ['avc1', 'avc3', 'hvc1', 'hev1', 'vp08', 'vp09', 'av01'].includes(e.type);
  if (isVideo) {
    r.p += 16;
    out.width = r.u(2);
    out.height = r.u(2);
    for (const b of boxes(u8, e.body + 78, e.end)) {
      if (!['avcC', 'hvcC', 'vpcC', 'av1C'].includes(b.type)) continue;
      const c = u8.slice(b.body, b.end);
      out.codec = videoCodec(e.type, b.type, c);
      if (b.type !== 'vpcC') out.description = c;
    }
  } else if (['mp4a', 'Opus', 'fLaC', 'ipcm', 'twos', 'sowt'].includes(e.type)) {
    r.p += 8;
    out.channels = r.u(2);
    r.p += 6;
    out.sampleRate = r.u(4) / 65536;
  }
  return out;
}

function sampleTable(u8: Uint8Array, stbl: Box): Sample[] {
  const out: Sample[] = [];
  const at = (t: string): Reader | undefined => { const b = child(u8, stbl, t); return b && new Reader(u8, b.body); };
  const sz = at('stsz');
  if (!sz) return out;
  sz.p += 4;
  const fixed = sz.u(4);
  const n = sz.u(4);
  if (!n) return out;
  const sizes = Array.from({ length: n }, () => fixed || sz.u(4));

  const large = !child(u8, stbl, 'stco');
  const co = at(large ? 'co64' : 'stco')!;
  co.p += 4;
  const chunks = Array.from({ length: co.u(4) }, () => co.u(large ? 8 : 4));
  const sc = at('stsc')!;
  sc.p += 4;
  const runs = Array.from({ length: sc.u(4) }, () => ({ first: sc.u(4), per: sc.u(4), desc: sc.u(4) }));

  const tts = at('stts')!;
  tts.p += 4;
  const durations: number[] = [];
  for (let i = tts.u(4); i > 0; i--) { const c = tts.u(4), d = tts.u(4); for (let k = 0; k < c; k++) durations.push(d); }
  const ct = at('ctts');
  const offsets: number[] = [];
  if (ct) { ct.p += 4; for (let i = ct.u(4); i > 0; i--) { const c = ct.u(4), d = ct.i32(); for (let k = 0; k < c; k++) offsets.push(d); } }
  const ss = at('stss');
  let sync: Set<number> | undefined;
  if (ss) { ss.p += 4; sync = new Set(Array.from({ length: ss.u(4) }, () => ss.u(4) - 1)); }
  const sd = at('sdtp');
  if (sd) sd.p += 4;

  let i = 0;
  let dts = 0;
  for (let c = 0, run = 0; c < chunks.length && i < n; c++) {
    while (run + 1 < runs.length && runs[run + 1]!.first <= c + 1) run++;
    let p = chunks[c]!;
    for (let k = 0; k < runs[run]!.per && i < n; k++, i++) {
      const dur = durations[i] ?? 0;
      out.push({
        offset: p, size: sizes[i]!, dts, pts: dts + (offsets[i] ?? 0), duration: dur, sync: sync ? sync.has(i) : true,
        redundant: sd ? (u8[sd.p + i]! & 3) === 1 : false,
      });
      p += sizes[i]!;
      dts += dur;
    }
  }
  return out;
}

function parseTrack(u8: Uint8Array, trak: Box): Track & { editStart: number } {
  const tkhd = new Reader(u8, child(u8, trak, 'tkhd')!.body);
  const tv = tkhd.u(4) >>> 24;
  tkhd.p += tv ? 16 : 8;
  const id = tkhd.u(4);
  const mdia = child(u8, trak, 'mdia')!;
  const mdhd = new Reader(u8, child(u8, mdia, 'mdhd')!.body);
  const mv = mdhd.u(4) >>> 24;
  mdhd.p += mv ? 16 : 8;
  const timescale = mdhd.u(4);
  const duration = mdhd.u(mv ? 8 : 4);
  const hdlr = new Reader(u8, child(u8, mdia, 'hdlr')!.body + 8);
  const handler = hdlr.s(4);
  const stbl = path(u8, mdia, 'minf', 'stbl')!;
  let editStart = 0;
  const elst = path(u8, trak, 'edts', 'elst');
  if (elst) {
    const r = new Reader(u8, elst.body);
    const v = r.u(4) >>> 24;
    for (let i = r.u(4); i > 0; i--) {
      r.p += v ? 8 : 4;
      const t = v ? Number(new DataView(u8.buffer, u8.byteOffset).getBigInt64(r.p)) : new DataView(u8.buffer, u8.byteOffset).getInt32(r.p);
      if (t >= 0) { editStart = t; break; }
      r.p += (v ? 8 : 4) + 4;
    }
  }
  return { id, handler, timescale, duration, entry: parseEntry(u8, child(u8, stbl, 'stsd')!), samples: sampleTable(u8, stbl), editStart };
}

function parseFragment(u8: Uint8Array, moof: Box, tracks: Map<number, Track>, trex: Map<number, number[]>, next: Map<number, number>): void {
  for (const traf of boxes(u8, moof.body, moof.end)) {
    if (traf.type !== 'traf') continue;
    const h = new Reader(u8, child(u8, traf, 'tfhd')!.body);
    const flags = h.u(4) & 0xffffff;
    const id = h.u(4);
    const track = tracks.get(id);
    if (!track) continue;
    const def = trex.get(id) ?? [0, 0, 0];
    const base = flags & 1 ? h.u(8) : moof.start;
    if (flags & 2) h.p += 4;
    const dDur = flags & 8 ? h.u(4) : def[0]!;
    const dSize = flags & 16 ? h.u(4) : def[1]!;
    const dFlags = flags & 32 ? h.u(4) : def[2]!;
    const tfdt = child(u8, traf, 'tfdt');
    let dts = next.get(id) ?? 0;
    if (tfdt) { const r = new Reader(u8, tfdt.body); dts = r.u(4) >>> 24 ? r.u(8) : r.u(4); }
    let pos = base;
    for (const b of boxes(u8, traf.body, traf.end)) {
      if (b.type !== 'trun') continue;
      const r = new Reader(u8, b.body);
      const vf = r.u(4);
      const n = r.u(4);
      if (vf & 1) pos = base + r.i32();
      const first = vf & 4 ? r.u(4) : undefined;
      for (let i = 0; i < n; i++) {
        const dur = vf & 0x100 ? r.u(4) : dDur;
        const size = vf & 0x200 ? r.u(4) : dSize;
        const fl = vf & 0x400 ? r.u(4) : i === 0 && first !== undefined ? first : dFlags;
        const cto = vf & 0x800 ? r.i32() : 0;
        track.samples.push({ offset: pos, size, dts, pts: dts + cto, duration: dur, sync: !(fl & 0x10000), redundant: ((fl >>> 20) & 3) === 1 });
        pos += size;
        dts += dur;
      }
    }
    next.set(id, dts);
  }
}

type MetaPart<T> = Pick<IsoFile, 'primaryItem' | 'metaHandler' | 'gltfGroup'> & { items: Item<T>[] };

/** `piece` cuts a range out of the file, or out of `u8` if the item is stored in the MetaBox itself. */
function parseMeta<T>(u8: Uint8Array, meta: Box, file: MetaPart<T>, piece: (inside: boolean, start: number, end?: number) => T, join: (parts: T[]) => T): void {
  const get = (t: string): Reader | undefined => { const b = child(u8, meta, t, 4); return b && new Reader(u8, b.body); };
  const hdlr = get('hdlr');
  if (hdlr) { hdlr.p += 8; file.metaHandler = hdlr.s(4); }
  const pitm = get('pitm');
  if (pitm) file.primaryItem = pitm.u(4) >>> 24 ? pitm.u(4) : pitm.u(2);
  const idat = child(u8, meta, 'idat', 4);

  const where = new Map<number, { method: number; base: number; extents: [number, number][] }>();
  const iloc = get('iloc');
  if (iloc) {
    const v = iloc.u(4) >>> 24;
    const s = iloc.u(2);
    const [so, sl, sb, si] = [s >> 12, (s >> 8) & 15, (s >> 4) & 15, v ? s & 15 : 0];
    for (let i = iloc.u(v < 2 ? 2 : 4); i > 0; i--) {
      const id = iloc.u(v < 2 ? 2 : 4);
      const method = v ? iloc.u(2) & 15 : 0;
      iloc.p += 2;
      const base = iloc.u(sb!);
      const extents: [number, number][] = [];
      for (let e = iloc.u(2); e > 0; e--) { iloc.u(si!); extents.push([iloc.u(so!), iloc.u(sl!)]); }
      where.set(id, { method, base, extents });
    }
  }
  const iinf = child(u8, meta, 'iinf', 4);
  if (iinf) {
    const v = u8[iinf.body]!;
    for (const b of boxes(u8, iinf.body + 4 + (v ? 4 : 2), iinf.end)) {
      const r = new Reader(u8, b.body);
      const iv = r.u(4) >>> 24;
      const id = r.u(iv === 3 ? 4 : 2);
      r.p += 2;
      let name: string, contentType: string, contentEncoding = '';
      const mime = iv < 2 || r.s(4);
      name = r.cstr(b.end);
      if (mime === true || mime === 'mime') { contentType = r.cstr(b.end); if (r.p < b.end) contentEncoding = r.cstr(b.end); } else contentType = mime;
      const w = where.get(id);
      const parts = (w?.extents ?? []).map(([o, l]) => {
        const inside = w!.method === 1, s = (inside ? (idat?.body ?? 0) : 0) + w!.base + o;
        return piece(inside, s, l ? s + l : undefined);
      });
      // Items are large, so they are only copied when their bytes lie in several places.
      file.items.push({ id, name, contentType, contentEncoding, data: parts.length === 1 ? parts[0]! : join(parts) });
    }
  }
  const grpl = child(u8, meta, 'grpl', 4);
  if (grpl) for (const b of boxes(u8, grpl.body, grpl.end)) {
    if (b.type !== 'gltf') continue;
    const r = new Reader(u8, b.body + 8);
    file.gltfGroup = Array.from({ length: r.u(4) }, () => r.u(4));
  }
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  parts.reduce((a, p) => (out.set(p, a), a + p.length), 0);
  return out;
}

/** The items of a file that is not in memory. Null if it is another kind of file, or one with tracks. */
export async function readItems(file: Blob): Promise<MetaPart<Blob> | null> {
  const bytes = async (start: number, end: number): Promise<Uint8Array> => new Uint8Array(await file.slice(start, end).arrayBuffer());
  if (!isIsobmff(await bytes(0, 16))) return null;
  const out: MetaPart<Blob> = { items: [] };
  for (let p = 0; p + 8 <= file.size; ) {
    const h = new Reader(await bytes(p, p + 16));
    let size = h.u(4);
    const type = h.s(4);
    if (size === 1) size = h.u(8); else if (size === 0) size = file.size - p;
    if (size < 8 || p + size > file.size) throw new Error(`ISOBMFF: box '${type}' at ${p} runs past its container`);
    if (type === 'moov' || type === 'moof') return null;
    if (type === 'meta') {
      const u8 = await bytes(p, p + size);
      parseMeta(u8, boxes(u8, 0, u8.length).next().value as Box, out, (inside, start, end) => (inside ? new Blob([u8.subarray(start, end) as BlobPart]) : file.slice(start, end)), (parts) => new Blob(parts));
    }
    p += size;
  }
  return out;
}

export function parseIsobmff(data: ArrayBuffer | Uint8Array): IsoFile {
  const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
  const file: IsoFile = { data: u8, majorBrand: '', brands: [], tracks: [], items: [] };
  const tracks = new Map<number, Track & { editStart: number }>();
  const trex = new Map<number, number[]>();
  const next = new Map<number, number>();
  for (const b of boxes(u8, 0, u8.length)) {
    if (b.type === 'ftyp') {
      const r = new Reader(u8, b.body);
      file.majorBrand = r.s(4);
      r.p += 4;
      while (r.p < b.end) file.brands.push(r.s(4));
    } else if (b.type === 'moov') {
      for (const t of boxes(u8, b.body, b.end)) if (t.type === 'trak') { const k = parseTrack(u8, t); tracks.set(k.id, k); }
      const mvex = child(u8, b, 'mvex');
      if (mvex) for (const t of boxes(u8, mvex.body, mvex.end)) {
        if (t.type !== 'trex') continue;
        const r = new Reader(u8, t.body + 4);
        const id = r.u(4);
        r.p += 4;
        trex.set(id, [r.u(4), r.u(4), r.u(4)]);
      }
    } else if (b.type === 'moof') parseFragment(u8, b, tracks, trex, next);
    else if (b.type === 'meta') parseMeta(u8, b, file, (_, start, end) => u8.subarray(start, end), concat);
  }
  for (const t of tracks.values()) {
    for (const s of t.samples) {
      s.dts = (s.dts - t.editStart) / t.timescale;
      s.pts = (s.pts - t.editStart) / t.timescale;
      s.duration /= t.timescale;
    }
    const { editStart: _e, ...track } = t;
    track.duration = t.samples.reduce((m, s) => Math.max(m, s.pts + s.duration), 0);
    file.tracks.push(track);
  }
  return file;
}

/** Resolves an MPEG_media track reference such as "#track=2", "#track_ID=2" or "2" (ISO/IEC 14496-12 Annex C URL fragments). */
export function findTrack(file: IsoFile, ref: string): Track | undefined {
  const m = /(\d+)\s*$/.exec(ref);
  if (m) return file.tracks.find((t) => t.id === Number(m[1]));
  const kind = /track=(audio|video|meta)/.exec(ref)?.[1];
  const handler = { audio: 'soun', video: 'vide', meta: 'meta' }[kind ?? ''];
  return handler ? file.tracks.find((t) => t.handler === handler) : undefined;
}

export const sampleData = (file: IsoFile, s: Sample): Uint8Array => file.data.subarray(s.offset, s.offset + s.size);
