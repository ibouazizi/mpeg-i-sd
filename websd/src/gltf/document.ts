// Opens a scene description from its possible containers: .gltf, .glb, glTF items (7.3.2) or a glTF JSON track (7.2) in ISOBMFF.
import { isIsobmff, sampleData } from '../mpeg/isobmff.ts';
import { parseShared } from '../mpeg/iso-cache.ts';
import type { Item } from '../mpeg/isobmff.ts';
import { fetchKept } from './keep.ts';
import type { MediaFetcher } from '../mpeg/maf.ts';
import type { Gltf } from './types.ts';

/** Resolves URIs against a base URL and a set of in-memory files (items of an ISOBMFF file, or files dropped by the user). */
export class Resources implements MediaFetcher {
  readonly files = new Map<string, Uint8Array>();
  base: string;
  /** Called while files come from the network, with the bytes so far and all that are known. */
  onprogress: ((done: number, total: number) => void) | null = null;
  private done = 0;
  private total = 0;
  private readonly cache = new Map<string, Promise<Uint8Array>>();
  private readonly blobs = new Map<string, string>();

  constructor(base: string) { this.base = base; }

  private local(uri: string): Uint8Array | undefined {
    const clean = uri.split('#')[0]!;
    if (this.files.has(clean)) return this.files.get(clean);
    let name = clean;
    try { name = decodeURIComponent(clean); } catch { /* not percent-encoded */ }
    name = name.replace(/^\.\//, '');
    return this.files.get(name) ?? this.files.get(name.split('/').pop()!);
  }

  bytes(uri: string): Promise<Uint8Array> {
    const l = this.local(uri);
    if (l) return Promise.resolve(l);
    const url = uri.startsWith('data:') ? uri : new URL(uri.split('#')[0]!, this.base).href;
    let p = this.cache.get(url);
    if (!p) {
      p = fetchKept(url).then(async (r) => {
        if (!r.ok) throw new Error(`${uri}: HTTP ${r.status}`);
        return this.receive(r);
      });
      p.catch(() => this.cache.delete(url));
      this.cache.set(url, p);
    }
    return p;
  }

  private async receive(r: Response): Promise<Uint8Array> {
    const size = Number(r.headers.get('content-length')) || 0;
    this.total += size;
    // The length is that of the transfer, so it can only be used if the transfer is not compressed.
    if (!this.onprogress || !r.body || !size || r.headers.get('content-encoding')) { const b = new Uint8Array(await r.arrayBuffer()); this.done += size; return b; }
    const out = new Uint8Array(size), reader = r.body.getReader();
    for (let at = 0; ; ) {
      const { done, value } = await reader.read();
      if (done) return at === size ? out : out.slice(0, at);
      if (at + value.length > size) throw new Error(`${r.url}: longer than announced`);
      out.set(value, at);
      at += value.length;
      this.done += value.length;
      this.onprogress?.(this.done, this.total);
    }
  }

  url(uri: string): string {
    const l = this.local(uri);
    if (!l) return uri.startsWith('data:') ? uri : new URL(uri, this.base).href;
    let u = this.blobs.get(uri);
    if (!u) this.blobs.set(uri, (u = URL.createObjectURL(new Blob([l as BlobPart]))));
    return u;
  }

  dispose(): void {
    for (const u of this.blobs.values()) URL.revokeObjectURL(u);
    this.blobs.clear();
    this.cache.clear();
    this.files.clear();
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

/** Undoes the content encoding of an item (7.3.2). */
async function decoded(i: Item): Promise<Uint8Array> {
  const e = i.contentEncoding.trim().toLowerCase();
  if (!e || e === 'identity') return i.data;
  if (e !== 'gzip' && e !== 'x-gzip' && e !== 'deflate') throw new Error(`${i.name}: content encoding ${e} is not supported`);
  const stream = new Blob([i.data as BlobPart]).stream().pipeThrough(new DecompressionStream(e === 'deflate' ? 'deflate' : 'gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function openDocument(data: Uint8Array, name: string, resources: Resources): Promise<LoadedDocument> {
  if (isIsobmff(data)) {
    const file = parseShared(data);
    resources.files.set(name, data);
    const plain = new Map(await Promise.all(file.items.map(async (i) => [i, await decoded(i)] as const)));
    for (const [i, d] of plain) resources.files.set(i.name, d);
    const item = file.items.find((i) => i.id === file.primaryItem) ?? file.items.find((i) => i.contentType.startsWith('model/'));
    if (item) return { ...(await openDocument(plain.get(item)!, item.name, resources)), container: 'isobmff item' };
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
