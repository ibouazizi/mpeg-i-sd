// Files from the network. Large ones are kept on the device, because browsers do not do it by themselves: a page that starts again,
// after it was stopped or on a later visit, only asks the server whether the file is still the same. They are also read from there
// piece by piece, so that the page never holds them as a whole.
const STORE = 'websd-files';
export const LARGE = 3e6;

const tag = (r: Response): string | null => r.headers.get('etag') ?? r.headers.get('last-modified');

/** Tells how many bytes have passed. */
function counted(r: Response, progress: (bytes: number) => void): Response {
  if (!r.body) return r;
  const count = new TransformStream<Uint8Array, Uint8Array>({ transform(c, to) { progress(c.length); to.enqueue(c); } });
  return new Response(r.body.pipeThrough(count), { headers: r.headers });
}

const failed = (url: string, r: Response): Error => new Error(`${url}: HTTP ${r.status}`);

/** `begin` gets the size of the file when it is known, `progress` the bytes of each piece that arrives. */
export async function fetchBlob(url: string, begin: (size: number) => void, progress: (bytes: number) => void): Promise<Blob> {
  const store = typeof caches === 'undefined' || !/^https?:/.test(url) ? null : await caches.open(STORE).catch(() => null);
  const old = await store?.match(url).catch(() => undefined);
  if (old) {
    const now = await fetch(url, { method: 'HEAD', cache: 'no-cache' }).catch(() => null);
    // Without a network, the file of the last visit is better than none.
    if (!now || (now.ok && tag(now) === tag(old))) {
      const b = await old.blob().catch(() => null);
      if (b) { begin(b.size); progress(b.size); return b; }
    }
  }
  const r = await fetch(url);
  if (!r.ok) throw failed(url, r);
  // The length is that of the transfer, so it says nothing about the file if the transfer is compressed.
  const size = r.headers.get('content-encoding') ? 0 : Number(r.headers.get('content-length')) || 0;
  begin(size);
  let seen = 0;
  const count = (n: number): void => { seen += n; if (size) progress(n); };
  if (store && size > LARGE && tag(r) && (await room(size))) {
    const kept = await store.put(url, counted(r, count)).then(() => store.match(url)).then((k) => k?.blob()).catch(() => null);
    if (kept?.size === size) {
      // Another version of the same scene is not needed any more.
      const folder = (u: string): string => u.slice(0, u.lastIndexOf('/'));
      for (const k of await store.keys()) if (k.url !== url && folder(k.url) === folder(url)) await store.delete(k);
      return kept;
    }
    await store.delete(url).catch(() => false);
    const again = await fetch(url);
    if (!again.ok) throw failed(url, again);
    if (size) progress(size - seen);
    return again.blob();
  }
  return (size ? counted(r, count) : r).blob();
}

async function room(size: number): Promise<boolean> {
  const e = await navigator.storage?.estimate?.().catch(() => null);
  return !e?.quota || e.quota - (e.usage ?? 0) > 1.5 * size;
}
