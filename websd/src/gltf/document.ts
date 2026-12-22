// Opens a scene description from its possible containers: .gltf, .glb, glTF items (7.3.2) or a glTF JSON track (7.2) in ISOBMFF.
import { isIsobmff, readItems, sampleData } from '../mpeg/isobmff.ts';
import { parseShared } from '../mpeg/iso-cache.ts';
import { free } from './free.ts';
import { fetchBlob, LARGE } from './keep.ts';
import type { MediaFetcher } from '../mpeg/maf.ts';
import type { Gltf } from './types.ts';

/** An item of a file that is not in memory. */
export interface Part { name: string; data: Blob; encoding: string; bytes?: WeakRef<Uint8Array>; pending?: Promise<Uint8Array> | undefined }

/** Resolves URIs against a base URL and a set of in-memory files (items of an ISOBMFF file, or files dropped by the user). */
export class Resources implements MediaFetcher {
  readonly files = new Map<string, Uint8Array>();
  /** Items of a large file, which are read when they are needed. */
  readonly parts = new Map<string, Part>();
  base: string;
  /** Called while files come from the network, with the bytes so far and all that are known. */
  onprogress: ((done: number, total: number) => void) | null = null;
  private done = 0;
  private total = 0;
  private readonly cache = new Map<string, Promise<Uint8Array>>();
  private readonly blobs = new Map<string, string>();

  constructor(base: string) { this.base = base; }

  private find<T>(files: Map<string, T>, uri: string): T | undefined {
    const clean = uri.split('#')[0]!;
    if (files.has(clean)) return files.get(clean);
    let name = clean;
    try { name = decodeURIComponent(clean); } catch { /* not percent-encoded */ }
    name = name.replace(/^\.\//, '');
    return files.get(name) ?? files.get(name.split('/').pop()!);
  }

  bytes(uri: string): Promise<Uint8Array> {
    const l = this.find(this.files, uri);
    if (l) return Promise.resolve(l);
    const part = this.find(this.parts, uri);
    if (part) return this.unpacked(part);
    const url = this.absolute(uri);
    let p = this.cache.get(url);
    if (!p) {
      p = this.fetch(url).then(async (b) => new Uint8Array(await b.arrayBuffer()));
      p.catch(() => this.cache.delete(url));
      this.cache.set(url, p);
    }
    return p;
  }

  /** As `bytes`, but nobody else gets the same array, so the caller can free it. */
  async own(uri: string): Promise<Uint8Array> {
    const part = this.find(this.files, uri) ? undefined : this.find(this.parts, uri);
    return part ? decoded(part.data, part.encoding, part.name) : (await this.bytes(uri)).slice();
  }

  /** The content as a file, which is not in memory if it need not be. */
  async blob(uri: string): Promise<Blob> {
    const part = this.find(this.files, uri) ? undefined : this.find(this.parts, uri);
    if (part && plain(part.encoding)) return part.data;
    if (!part) return new Blob([(await this.bytes(uri)) as BlobPart]);
    const b = await this.own(uri), out = new Blob([b as BlobPart]);
    free(b);
    return out;
  }

  /** As `bytes`, but a large file is not read into memory. */
  async open(uri: string): Promise<Uint8Array | Blob> {
    const b = await this.fetch(this.absolute(uri));
    return b.size > LARGE ? b : new Uint8Array(await b.arrayBuffer());
  }

  private absolute(uri: string): string { return uri.startsWith('data:') ? uri : new URL(uri.split('#')[0]!, this.base).href; }

  private fetch(url: string): Promise<Blob> {
    return fetchBlob(url, (n) => { this.total += n; }, (n) => { this.done += n; this.onprogress?.(this.done, this.total); });
  }

  /** The content of an item. Whoever needs it at the same time gets the same bytes, and nobody keeps them here. */
  private unpacked(p: Part): Promise<Uint8Array> {
    const kept = p.bytes?.deref();
    if (kept) return Promise.resolve(kept);
    return (p.pending ??= decoded(p.data, p.encoding, p.name).then((b) => { p.bytes = new WeakRef(b); return b; }).finally(() => { p.pending = undefined; }));
  }

  /** An address for elements that load files by themselves. */
  async url(uri: string): Promise<string> {
    if (!this.find(this.files, uri) && !this.find(this.parts, uri)) return this.absolute(uri);
    let u = this.blobs.get(uri);
    if (!u) this.blobs.set(uri, (u = URL.createObjectURL(await this.blob(uri))));
    return u;
  }

  dispose(): void {
    for (const u of this.blobs.values()) URL.revokeObjectURL(u);
    this.blobs.clear();
    this.cache.clear();
    this.files.clear();
    this.parts.clear();
  }
}

export interface LoadedDocument { json: Gltf; resources: Resources; container: 'gltf' | 'glb' | 'isobmff item' | 'isobmff track' }

const GLB_MAGIC = 0x46546c67;

export function parseGlb(b: Uint8Array): { json: Gltf; bin?: Uint8Array } {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (d.getUint32(0, true) !== GLB_MAGIC) throw new Error('not a GLB file');
  if (d.getUint32(4, true) !== 2) throw new Error(`GLB version ${d.getUint32(4, true)} is not supported`);
  let json: Gltf | undefined;
  let bin: Uint8Array | undefined;
  for (let p = 12; p + 8 <= d.getUint32(8, true); ) {
    const n = d.getUint32(p, true);
    const type = d.getUint32(p + 4, true);
    const body = b.subarray(p + 8, p + 8 + n);
    if (type === 0x4e4f534a) json = parseJson(body);
    else if (type === 0x004e4942) bin ??= body;
    p += 8 + n;
  }
  if (!json) throw new Error('the GLB file has no JSON chunk');
  return { json, ...(bin ? { bin } : {}) };
}

export function parseJson(b: Uint8Array): Gltf {
  const g = JSON.parse(new TextDecoder().decode(b)) as Gltf;
  if (!g.asset?.version?.startsWith('2.')) throw new Error(`glTF version ${g.asset?.version ?? 'unknown'} is not supported`);
  return g;
}

/** Name under which the binary chunk of a GLB container is reachable. */
export const GLB_BUFFER = 'glb:bin';

const plain = (encoding: string): boolean => ['', 'identity'].includes(encoding.trim().toLowerCase());

/** Undoes the content encoding of an item (7.3.2). */
async function decoded(data: Blob, encoding: string, name: string): Promise<Uint8Array> {
  if (plain(encoding)) return new Uint8Array(await data.arrayBuffer());
  const e = encoding.trim().toLowerCase();
  if (e !== 'gzip' && e !== 'x-gzip' && e !== 'deflate') throw new Error(`${name}: content encoding ${e} is not supported`);
  // A gzip file ends with the size of its content, which saves collecting the pieces first.
  const size = e === 'deflate' ? 0 : new DataView(await data.slice(-4).arrayBuffer()).getUint32(0, true);
  const reader = data.stream().pipeThrough(new DecompressionStream(e === 'deflate' ? 'deflate' : 'gzip')).getReader();
  let out = new Uint8Array(Math.min(size, 1032 * data.size)), at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return at === out.length ? out : out.slice(0, at);
    if (at + value.length > out.length) { const more = new Uint8Array(Math.max(2 * out.length, at + value.length)); more.set(out); free(out); out = more; }
    out.set(value, at);
    at += value.length;
    free(value);
  }
}

export async function openDocument(data: Uint8Array | Blob, name: string, resources: Resources): Promise<LoadedDocument> {
  if (data instanceof Blob) {
    const file = await readItems(data);
    const item = file && (file.items.find((i) => i.id === file.primaryItem) ?? file.items.find((i) => i.contentType.startsWith('model/')));
    if (!item) return openDocument(new Uint8Array(await data.arrayBuffer()), name, resources);
    resources.parts.set(name, { name, data, encoding: '' });
    for (const i of file.items) resources.parts.set(i.name, { name: i.name, data: i.data, encoding: i.contentEncoding });
    return { ...(await openDocument(await resources.bytes(item.name), item.name, resources)), container: 'isobmff item' };
  }
  if (isIsobmff(data)) {
    const file = parseShared(data);
    resources.files.set(name, data);
    for (const i of file.items) resources.files.set(i.name, plain(i.contentEncoding) ? i.data : await decoded(new Blob([i.data as BlobPart]), i.contentEncoding, i.name));
    const item = file.items.find((i) => i.id === file.primaryItem) ?? file.items.find((i) => i.contentType.startsWith('model/'));
    if (item) return { ...(await openDocument(resources.files.get(item.name)!, item.name, resources)), container: 'isobmff item' };
    const track = file.tracks.find((t) => t.entry.type === 'mett' && t.entry.mimeFormat === 'model/gltf+json');
    const first = track?.samples.find((s) => s.sync);
    if (first) return { json: parseJson(sampleData(file, first)), resources, container: 'isobmff track' };
    throw new Error(`${name} holds neither a glTF item nor a glTF JSON track`);
  }
  if (data.length >= 12 && new DataView(data.buffer, data.byteOffset).getUint32(0, true) === GLB_MAGIC) {
    const { json, bin } = parseGlb(data);
    if (bin) resources.files.set(GLB_BUFFER, bin);
    return { json, resources, container: 'glb' };
  }
  return { json: parseJson(data), resources, container: 'gltf' };
}
