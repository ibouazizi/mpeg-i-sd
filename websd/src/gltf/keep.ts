// Keeps large files on the device, because browsers do not do it by themselves. A page that starts again, after it was stopped or
// on a later visit, only asks the server whether the file is still the same.
const STORE = 'websd-files';
const LARGE = 3e6;

const tag = (r: Response): string | null => r.headers.get('etag') ?? r.headers.get('last-modified');

export async function fetchKept(url: string): Promise<Response> {
  if (typeof caches === 'undefined' || !/^https?:/.test(url)) return fetch(url);
  const store = await caches.open(STORE).catch(() => null);
  const old = await store?.match(url).catch(() => undefined);
  if (old) {
    const now = await fetch(url, { method: 'HEAD', cache: 'no-cache' }).catch(() => null);
    // Without a network, the file of the last visit is better than none.
    if (!now || (now.ok && tag(now) === tag(old))) return old;
  }
  const r = await fetch(url);
  if (store && r.ok && tag(r) && Number(r.headers.get('content-length')) > LARGE && !r.headers.get('content-encoding')) store.put(url, r.clone()).catch(() => undefined);
  return r;
}
