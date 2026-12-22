import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateSync, gzipSync } from 'node:zlib';
import { openDocument, Resources } from '../src/gltf/document.ts';
import { CircularBuffer, decodeFrameHeader, encodeFrameHeader } from '../src/mpeg/buffer.ts';
import { MediaTimeline, PresentationClock, startDueMedia } from '../src/mpeg/clock.ts';
import { compileExpression } from '../src/mpeg/expression.ts';
import { entries, samples, writeIsobmff } from '../src/mpeg/isobmff-writer.ts';
import { findTrack, parseIsobmff, sampleData } from '../src/mpeg/isobmff.ts';
import { applyPatch, validateReferences } from '../src/mpeg/json-patch.ts';
import { encodeTimedHeader, parseTimedHeader, readTimed } from '../src/mpeg/timed-accessor.ts';
import { m4, quat, v3 } from '../src/math/math.ts';
import type { Vec3 } from '../src/math/math.ts';

const near = (a: ArrayLike<number>, b: ArrayLike<number>, eps = 1e-5): void => {
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i]! - b[i]!) < eps, `[${i}] ${a[i]} != ${b[i]}`);
};
const bytes = (n: number): Uint8Array => new Uint8Array(n);

test('matrix compose, decompose and invert agree', () => {
  const q = quat.norm([0.2, -0.5, 0.3, 0.7]);
  const m = m4.compose([1, 2, 3], q, [2, 0.5, 1.5]);
  const d = m4.decompose(m);
  near(d.t, [1, 2, 3]); near(d.s, [2, 0.5, 1.5]);
  near(quat.rotate(d.r, [1, 0, 0]), quat.rotate(q, [1, 0, 0]));
  near(m4.mul(m, m4.invert(m)), m4.identity());
  const p: Vec3 = [0.3, -1, 2];
  near(m4.point(m, p), v3.add(quat.rotate(q, v3.mul(p, [2, 0.5, 1.5])), [1, 2, 3]));
});

test('circular buffer: equal pointers mean empty, overwriting drops the oldest unread frame', () => {
  const b = new CircularBuffer(4);
  assert.throws(() => b.readFrame(), /empty/);
  for (let i = 0; i < 3; i++) { assert.ok(b.writable); b.writeFrame({ timestamp: i, data: bytes(i + 1) }); }
  assert.equal(b.writable, false);
  b.writeFrame({ timestamp: 3, data: bytes(4) });
  assert.equal(b.dropped, 1);
  assert.equal(b.readFrame().timestamp, 1);
  assert.equal(b.readFrame(1).timestamp, 1, 'a frame that was read stays available by timestamp');
  assert.equal(b.readDue(2.5)!.timestamp, 2);
  assert.equal(b.readDue(2.5), null);
  assert.equal(b.readFrame().length, 4);
  assert.throws(() => { b.writeFrame({ timestamp: 9, data: bytes(1) }); b.writeFrame({ timestamp: 8, data: bytes(1) }); }, /does not follow/);
});

test('buffer frame header (Table 25) round trip', () => {
  const h = encodeFrameHeader({ index: 3, timestamp: 12.25, length: 777, data: bytes(0), extraFrameInfo: { width: 640, height: 360 } });
  assert.equal(h.length, 22);
  assert.deepEqual(decodeFrameHeader(h), { index: 3, timestamp: 12.25, length: 777, width: 640, height: 360, size: 22 });
});

test('timed accessor header (Table 8) overrides the document', () => {
  const fb = { componentType: 5126, type: 'VEC3' as const };
  const h = { timestampDelta: 0.5, format: { componentType: 5123, type: 'VEC2' as const, normalized: true }, byteOffset: 4, count: 2, max: [9, 8], min: [1, 2], bufferViewByteOffset: 40, bufferViewByteLength: 20, bufferViewByteStride: 8 };
  const e = encodeTimedHeader(h, fb);
  assert.equal(e.length, 4 + 6 + 8 + 8 + 12);
  assert.deepEqual(parseTimedHeader(e, false, fb), h);
  const frame = bytes(60);
  frame.set(e, 0);
  new Uint16Array(frame.buffer, 44, 2).set([10, 11]);
  new Uint16Array(frame.buffer, 52, 2).set([20, 21]);
  const g: any = {
    accessors: [{ bufferView: 0, componentType: 5126, type: 'VEC3', count: 99, extensions: { MPEG_accessor_timed: { immutable: false, bufferView: 1 } } }],
    bufferViews: [{ buffer: 0, byteOffset: 40, byteLength: 20 }, { buffer: 0, byteLength: 38 }],
  };
  const r = readTimed(g, 0, frame);
  assert.deepEqual(Array.from(r.data), [10, 11, 20, 21]);
  assert.equal(r.layout.normalized, true);
});

test('trigger expressions: precedence, NOT, grouping, empty string', () => {
  const on = (...t: number[]) => (i: number): boolean => t.includes(i);
  const e = compileExpression('#1&~#2|(#3&#4)', [1, 2, 3, 4]);
  assert.equal(e(on(1)), true);
  assert.equal(e(on(1, 2)), false);
  assert.equal(e(on(1, 2, 3, 4)), true);
  assert.equal(compileExpression('~(#0|#1)', [0, 1])(on()), true);
  assert.equal(compileExpression('', [5, 6])(on(6)), true);
  assert.equal(compileExpression('#0', [7])(on(7)), true, 'numbers that are not in the list count within the behavior');
  assert.equal(compileExpression('#0', [7])(on(0)), false);
  assert.equal(compileExpression('#0', [7, 0])(on(7)), false, 'numbers in the list are indices of the scene');
  assert.throws(() => compileExpression('#1&', [1]), /invalid expression/);
});

test('JSON patch keeps identity, discards unknown nodes and rolls back as one transaction', () => {
  const g: any = { nodes: [{ name: 'a' }, { name: 'b' }], scenes: [{ nodes: [0, 1] }] };
  const b = g.nodes[1];
  const r = applyPatch(g, [
    { op: 'replace', path: '/nodes/7/name', value: 'x' },
    { op: 'add', path: '/nodes/0', value: { name: 'new' } },
    { op: 'replace', path: '/scenes/0/nodes', value: [0, 2] },
  ], validateReferences);
  assert.equal(r.applied, 2);
  assert.equal(r.discarded.length, 1);
  assert.equal(g.nodes[2], b, 'object identity survives an index shift');
  const before = JSON.stringify(g);
  assert.throws(() => applyPatch(g, [{ op: 'remove', path: '/nodes/2' }, { op: 'replace', path: '/nodes/0/name', value: 'z' }], validateReferences), /inconsistent references/);
  assert.equal(JSON.stringify(g), before);
  assert.throws(() => applyPatch(g, [{ op: 'remove', path: '/nodes/0' }, { op: 'test', path: '/scenes/0/nodes', value: [] }]), /test failed/);
  assert.equal(JSON.stringify(g), before);
});

test('media timeline: offsets, loop, pause and resume', () => {
  const m = new MediaTimeline({ alternatives: [], startTimeOffset: 1, endTimeOffset: 3, loop: true });
  m.duration = 10;
  m.play(5);
  assert.equal(m.position(5), 1);
  assert.equal(m.position(8), 4, 'the buffer timestamp keeps growing over a loop');
  assert.equal(m.sourceTime(8), 2);
  m.pause(8);
  assert.equal(m.position(20), 4);
  m.resume(20);
  assert.equal(m.position(21), 5);
  const n = new MediaTimeline({ alternatives: [] });
  n.duration = 2;
  n.play(0);
  assert.equal(n.update(1), false);
  assert.equal(n.update(2.1), true);
  assert.equal(n.state, 'ended');
});

test('autoplay groups start together, startTime items start on the scene timeline', () => {
  const a = new MediaTimeline({ alternatives: [], autoplay: true, autoplayGroup: 1 });
  const b = new MediaTimeline({ alternatives: [], autoplay: true, autoplayGroup: 1 });
  const c = new MediaTimeline({ alternatives: [], startTime: 2 });
  const d = new MediaTimeline({ alternatives: [] });
  const done = new WeakSet<MediaTimeline>();
  a.ready = c.ready = d.ready = true;
  assert.deepEqual(startDueMedia([a, b, c, d], 1, done), []);
  b.ready = true;
  assert.deepEqual(startDueMedia([a, b, c, d], 1.5, done), [a, b]);
  assert.deepEqual(startDueMedia([a, b, c, d], 2.25, done), [c]);
  assert.equal(c.position(2.25), 0.25);
  assert.equal(d.state, 'waiting', 'without autoplay or startTime the media waits for an action');
});

test('presentation clock pauses', () => {
  let t = 100;
  const c = new PresentationClock(() => t);
  c.start(); t = 103; c.pause(); t = 200;
  assert.equal(c.now, 3);
  c.start(); t = 201;
  assert.equal(c.now, 4);
});

test('ISOBMFF: clause 7 tracks and glTF items survive a round trip', () => {
  const enc = new TextEncoder();
  const f = parseIsobmff(writeIsobmff({
    brands: ['isom', 'gltf', 'glti'],
    tracks: [
      { handler: 'meta', timescale: 1000, entry: entries.mett('model/gltf+json', 1), samples: [
        { data: samples.json({ asset: { version: '2.0' } }), duration: 500 },
        { data: samples.json([{ op: 'test', path: '/a', value: 1 }]), duration: 1500, sync: false, redundant: true }] },
      { handler: 'meta', timescale: 10, entry: entries.vcor(3), samples: [{ data: samples.vcor([1, 70000], 3), duration: 10 }] },
      { handler: 'meta', timescale: 10, entry: entries.post([4, 5], 2), samples: [{ data: samples.post([m4.identity(), m4.identity()], [0.25, 1]), duration: 10 }] },
      { handler: 'meta', timescale: 10, entry: entries.glat(), samples: [{ data: samples.glat([{ index: 1, speed: -1.5, state: 6, startFrame: 2, endFrame: 9 }]), duration: 10 }] },
    ],
    items: [{ name: 'scene.gltf', contentType: 'model/gltf+json', data: enc.encode('{"x":1}') }, { name: 'data.bin', contentType: 'application/gltf-buffer', data: bytes(5).fill(7) }],
  }));
  assert.deepEqual(f.brands, ['isom', 'gltf', 'glti']);
  const [scene, vcor, post, glat] = f.tracks;
  assert.equal(scene!.entry.mimeFormat, 'model/gltf+json');
  assert.equal(scene!.entry.updateMode, 1);
  assert.deepEqual(scene!.samples.map((s) => [s.pts, s.duration, s.sync, s.redundant]), [[0, 0.5, true, false], [0.5, 1.5, false, true]]);
  assert.equal(vcor!.entry.precision, 3);
  assert.deepEqual(Array.from(sampleData(f, vcor!.samples[0]!)), [0, 0, 0, 2, 0, 0, 1, 1, 0x11, 0x70]);
  assert.deepEqual([post!.entry.nodeIndices, post!.entry.morphTargets, post!.samples[0]!.size], [[4, 5], 2, 136]);
  assert.equal(glat!.samples[0]!.size, 3 + 4 + 4 + 1 + 8 + 1 + 4);
  assert.equal(findTrack(f, '#track=2'), vcor);
  assert.equal(f.metaHandler, 'gltf');
  assert.equal(f.primaryItem, f.items[0]!.id);
  assert.equal(new TextDecoder().decode(f.items[0]!.data), '{"x":1}');
  assert.deepEqual([f.items[1]!.name, f.items[1]!.contentType, Array.from(f.items[1]!.data)], ['data.bin', 'application/gltf-buffer', [7, 7, 7, 7, 7]]);
  assert.equal(f.gltfGroup!.length, 5);
});

test('ISOBMFF items with a content encoding (7.3.2)', async () => {
  const json = new TextEncoder().encode('{"asset":{"version":"2.0"}}'), bin = bytes(1000).fill(9);
  const open = (contentEncoding: string) => openDocument(writeIsobmff({
    brands: ['isom', 'gltf'],
    items: [{ name: 'a.gltf', contentType: 'model/gltf+json', contentEncoding, data: gzipSync(json) }, { name: 'a.bin', contentType: 'application/octet-stream', contentEncoding: 'deflate', data: deflateSync(bin) }],
  }), 'a.mp4', new Resources('file:///'));
  const doc = await open('gzip');
  assert.equal(doc.container, 'isobmff item');
  assert.equal(doc.json.asset.version, '2.0');
  assert.deepEqual(await doc.resources.bytes('a.bin'), bin);
  await assert.rejects(open('br'), /content encoding br/);
});
