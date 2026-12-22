// What keeps the viewer small: shared arrays, compact sound and collision data, and quality levels for small devices.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { compare, deviceLevel, isComputer, lower, QUALITY, versionFor } from '../src/engine/quality.ts';
import { unpack } from '../src/gltf/accessor.ts';
import { openDocument, Resources } from '../src/gltf/document.ts';
import { TriangleBvh } from '../src/math/bvh.ts';
import { rayTriangle } from '../src/math/math.ts';
import type { Vec3 } from '../src/math/math.ts';
import { CircularBuffer } from '../src/mpeg/buffer.ts';
import { AudioFeeder } from '../src/mpeg/feeders/audio.ts';
import { readItems } from '../src/mpeg/isobmff.ts';
import { entries, writeIsobmff } from '../src/mpeg/isobmff-writer.ts';
import type { BufferInfo } from '../src/mpeg/maf.ts';
import { imageSize } from '../src/render/image-size.ts';

test('packed elements are shared with the file, all others are copied', () => {
  const file = new Uint8Array(new Float32Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer);
  const l = { componentType: 5126, type: 'VEC3' as const, normalized: false, count: 2, offset: 4, stride: 12 };
  const shared = unpack(file, l, true);
  assert.equal(shared.buffer, file.buffer);
  assert.deepEqual([...shared], [2, 3, 4, 5, 6, 7]);
  assert.notEqual(unpack(file, l).buffer, file.buffer);
  const wide = unpack(file, { ...l, offset: 0, stride: 16 }, true);
  assert.notEqual(wide.buffer, file.buffer);
  assert.deepEqual([...wide], [1, 2, 3, 5, 6, 7]);
  const odd = new Uint8Array(33);
  odd.set(file, 1);
  assert.deepEqual([...unpack(odd.subarray(1), l, true)], [2, 3, 4, 5, 6, 7]);
  assert.throws(() => unpack(file, { ...l, count: 3 }, true), /past the end/);
});

test('the triangle hierarchy finds the same hits as a search through all triangles', () => {
  let seed = 7;
  const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const n = 900, pos = new Float32Array(n * 9);
  for (let i = 0; i < n; i++) { const c = [random() * 10, random() * 10, random() * 10]; for (let k = 0; k < 9; k++) pos[i * 9 + k] = c[k % 3]! + random() - 0.5; }
  const bvh = new TriangleBvh(pos, Uint32Array.from({ length: n * 3 }, (_, i) => i));
  let hits = 0;
  for (let r = 0; r < 200; r++) {
    const origin: Vec3 = [random() * 10, random() * 10, -3], dir: Vec3 = r % 4 ? [random() - 0.5, random() - 0.5, 1] : [0, 0, 1];
    let best = Infinity;
    for (let i = 0; i < n; i++) { const t = rayTriangle({ origin, dir }, ...bvh.triangle(i)); if (t !== null && t < best) best = t; }
    const hit = bvh.raycast({ origin, dir });
    assert.equal(hit?.t ?? Infinity, best);
    if (hit) { hits++; assert.equal(bvh.raycast({ origin, dir }, hit.t), null); }
  }
  assert.ok(hits > 50);
  const box = { min: [2, 2, 2] as Vec3, max: [4, 3, 5] as Vec3 };
  const inside = Array.from({ length: n }, (_, i) => i).filter((i) => [0, 1, 2].every((k) => { const x = bvh.triangle(i).map((p) => p[k]!); return Math.min(...x) <= box.max[k]! && Math.max(...x) >= box.min[k]!; }));
  assert.deepEqual(bvh.query(box).sort((a, b) => a - b), inside);
  const flat = new TriangleBvh([0, 0, 0, 1, 0, 0, 0, 0, 1], Array.from({ length: 60 }, (_, i) => i % 3));
  assert.equal(flat.raycast({ origin: [0.2, 1, 0.2], dir: [0, -1, 0] })?.t, 1);
  assert.equal(new TriangleBvh([], []).raycast({ origin: [0, 0, 0], dir: [0, 0, 1] }), null);
});

test('sound that is kept with 16 bits is delivered as before', () => {
  const info: BufferInfo = { bufferId: 0, handle: null, componentType: 5126, type: 'SCALAR', offset: 0, stride: 4, count: 4, byteLength: 16, role: 'pcm', attributeType: 'ATTRIB_PCM' };
  const play = (channels: (Float32Array | Int16Array)[], i: BufferInfo): Uint8Array => {
    const buffer = new CircularBuffer(2), f = new AudioFeeder({ rate: 8, channels }, buffer, [i]);
    f.start({ startTime: 0, timeOffset: 0, autoplay: true, loop: false });
    f.pump();
    return buffer.readDue(0)!.data;
  };
  const kept = new Int16Array([0, 32767, -32767, 16384]);
  const out = new Float32Array(play([kept], info).slice().buffer);
  assert.ok(Math.abs(out[1]! - 1) < 1e-6 && Math.abs(out[2]! + 1) < 1e-6 && Math.abs(out[3]! - 0.5) < 1e-4);
  assert.deepEqual([...new Int16Array(play([kept], { ...info, componentType: 5122, stride: 2, byteLength: 8 }).slice().buffer)], [...kept]);
});

test('small devices start with a simpler picture', () => {
  const ua = {
    fridge: 'Mozilla/5.0 (Linux; Tizen; SAMSUNG Family Hub 11.0) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/1.0 Chrome/130.0.6723.116 Mobile Safari/537.36',
    iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1',
    mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15',
    windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  };
  assert.equal(deviceLevel({ userAgent: ua.fridge }), 'light');
  assert.equal(deviceLevel({ userAgent: ua.iphone, maxTouchPoints: 5 }), 'medium');
  assert.equal(deviceLevel({ userAgent: ua.mac, maxTouchPoints: 0 }), 'full');
  assert.equal(deviceLevel({ userAgent: ua.mac, maxTouchPoints: 5 }), 'medium');
  assert.equal(deviceLevel({ userAgent: ua.windows, deviceMemory: 8 }), 'full');
  // Computers start with everything.
  assert.equal(deviceLevel({ userAgent: ua.windows, deviceMemory: 2 }), 'full');
  assert.equal(deviceLevel({ userAgent: 'Mozilla/5.0 (Linux; Android 10; K) Mobile', deviceMemory: 2 }), 'light');
  assert.deepEqual([ua.windows, ua.mac, ua.iphone, ua.fridge].map((userAgent) => isComputer({ userAgent })), [true, true, false, false]);
  assert.ok(compare('full', 'light') > 0 && compare('light', 'medium') < 0);
  const scene = { url: 'a.mp4', versions: { medium: 'a-medium.mp4' } };
  assert.deepEqual((['full', 'medium', 'light'] as const).map((l) => versionFor(scene, l)), ['a.mp4', 'a-medium.mp4', 'a-medium.mp4']);
  assert.equal(versionFor({ url: 'b.gltf' }, 'light'), 'b.gltf');
  assert.deepEqual([lower('full'), lower('medium'), lower('light')], ['medium', 'light', null]);
  assert.ok(QUALITY.light.textureSize < QUALITY.medium.textureSize && QUALITY.medium.textureSize < QUALITY.full.textureSize);
});

test('the size of a picture is read from its first bytes', () => {
  const file = (...b: number[]): Uint8Array => Uint8Array.from([...b, ...Array(30).fill(0)]);
  assert.deepEqual(imageSize(file(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 16, 0, 0, 0, 12, 78)), [4096, 3150]);
  // A JPEG with an APP0 segment, a Huffman table and a progressive frame.
  assert.deepEqual(imageSize(file(0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc4, 0, 3, 9, 0xff, 0xc2, 0, 11, 8, 2, 0, 4, 0)), [1024, 512]);
  const text = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
  assert.deepEqual(imageSize(file(...text('RIFF'), 0, 0, 0, 0, ...text('WEBPVP8X'), 10, 0, 0, 0, 0, 0, 0, 0, 0xff, 3, 0, 0xff, 1, 0)), [1024, 512]);
  assert.equal(imageSize(file(1, 2, 3)), null);
});

test('the memory of a dropped frame can be used again', () => {
  const b = new CircularBuffer(2), dropped: Uint8Array[] = [], frame = (timestamp: number) => ({ timestamp, data: new Uint8Array(1), ondrop: (d: Uint8Array) => dropped.push(d) });
  const first = b.writeFrame(frame(0)), shown = b.readFrame();
  b.writeFrame(frame(1));
  assert.equal(shown, first);
  // The frame that is shown stays until the next one has been read.
  assert.equal(dropped.length, 0);
  b.readFrame();
  b.writeFrame(frame(2));
  assert.deepEqual(dropped, [first.data]);
});

test('a file that is not in memory gives the same items as one that is', async () => {
  const text = new TextEncoder(), json = text.encode(JSON.stringify({ asset: { version: '2.0' }, scenes: [{ name: 'here' }] })), bin = Uint8Array.from({ length: 5000 }, (_, i) => i % 7);
  const file = writeIsobmff({ brands: ['isom', 'gltf'], items: [
    { name: 'a.gltf', contentType: 'model/gltf+json', data: json }, { name: 'a b.bin', contentType: 'application/octet-stream', contentEncoding: 'gzip', data: gzipSync(bin) }] });
  const r = new Resources('http://x/');
  const doc = await openDocument(new Blob([file as BlobPart]), 'a.mp4', r);
  assert.equal(doc.container, 'isobmff item');
  assert.equal(doc.json.scenes![0]!.name, 'here');
  assert.equal(r.files.size, 0);
  const [one, two] = await Promise.all([r.bytes('a%20b.bin'), r.bytes('./a b.bin')]);
  assert.deepEqual(one, bin);
  assert.equal(one, two);
  // A file with tracks is read as a whole.
  assert.equal(await readItems(new Blob([writeIsobmff({ brands: ['isom'], tracks: [{ handler: 'meta', timescale: 10, entry: entries.glat(), samples: [{ data: new Uint8Array(4), duration: 1 }] }] }) as BlobPart])), null);
});
