# SPDX-License-Identifier: GPL-3.0-or-later
"""Minimal ISO base media file writer for the carriage formats of clause 7. No Blender import, so that it can be tested alone."""
import json
import struct


def u(n, size):
    return int(n).to_bytes(size, 'big')


def _s(text):
    return text.encode('utf-8') + b'\0'


def box(kind, *parts):
    body = b''.join(parts)
    return u(len(body) + 8, 4) + kind.encode('ascii') + body


def full(kind, version, flags, *parts):
    return box(kind, u(version, 1), u(flags, 3), *parts)


def _entry(kind, *parts):
    return box(kind, bytes(6), u(1, 2), *parts)


def mett(mime='application/octet-stream', update_mode=None):
    """7.2.1: metadata entry with mime_format, and the GLTFPatchConfigBox for scene updates."""
    return _entry('mett', _s(''), _s(mime), b'' if update_mode is None else full('glTC', 0, 0, u(update_mode << 5, 1)))


def vcor(precision):
    return _entry('vcor', u(precision << 5, 1))


def post(nodes, morph_targets=0):
    return _entry('post', u(len(nodes), 2), *[u(n, 4) for n in nodes], u(morph_targets, 2))


def glat():
    return _entry('glat')


def vcor_sample(faces, precision):
    return u(len(faces), 4) + b''.join(u(f, precision) for f in faces)


def post_sample(matrices, weights=()):
    values = [float(v) for m in matrices for v in m] + [float(w) for w in weights]
    return struct.pack('>%df' % len(values), *values)


def glat_sample(events, apply_to_all=False):
    """7.6.3. Each event has index, speed, state, and optionally start_frame, end_frame and order."""
    out = [u(0x80 if apply_to_all else 0, 1), u(len(events), 2)]
    for e in events:
        out += [u(e['index'], 4), u(round(e['speed'] * 65536), 4), u(e['state'], 1)]
        if e['state'] == 6:
            out += [u(e.get('start_frame', 0), 4), u(e.get('end_frame', 0), 4)]
        out += [u(e.get('order', 0), 1), u(0, 4)]
    return b''.join(out)


def json_sample(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode('utf-8')


class Track:
    """`samples` is a list of (data, duration in milliseconds). No sample is a sync sample if `sync` is false."""

    def __init__(self, entry, samples, sync=True):
        self.entry, self.samples, self.sync = entry, samples, sync

    @property
    def duration(self):
        return sum(d for _, d in self.samples)


def _runs(values):
    out = []
    for v in values:
        if out and out[-1][1] == v:
            out[-1][0] += 1
        else:
            out.append([1, v])
    return out


_MATRIX = b''.join(u(v, 4) for v in (0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000))


def write(brands, tracks=(), items=()):
    """File with metadata tracks, and with `items` (name, content type, data, content encoding) in a file-level MetaBox (7.3.2). The first item is primary."""
    ftyp = box('ftyp', brands[0].encode(), u(0, 4), *[b.encode() for b in brands])
    payload = b''.join([d for t in tracks for d, _ in t.samples] + [i[2] for i in items])

    def head(at):
        traks = []
        for k, t in enumerate(tracks):
            first, sizes = at, [len(d) for d, _ in t.samples]
            at += sum(sizes)
            runs = _runs([d for _, d in t.samples])
            stbl = box(
                'stbl', full('stsd', 0, 0, u(1, 4), t.entry),
                full('stts', 0, 0, u(len(runs), 4), *[u(c, 4) + u(d, 4) for c, d in runs]),
                b'' if t.sync else full('stss', 0, 0, u(0, 4)),
                full('stsc', 0, 0, u(1, 4), u(1, 4), u(len(sizes), 4), u(1, 4)),
                full('stsz', 0, 0, u(0, 4), u(len(sizes), 4), *[u(n, 4) for n in sizes]),
                full('stco', 0, 0, u(1, 4), u(first, 4)))
            traks.append(box(
                'trak',
                full('tkhd', 0, 7, u(0, 8), u(k + 1, 4), u(0, 4), u(t.duration, 4), bytes(16), _MATRIX, u(0, 8)),
                box('mdia', full('mdhd', 0, 0, u(0, 8), u(1000, 4), u(t.duration, 4), u(0x55c4, 2), u(0, 2)),
                    full('hdlr', 0, 0, u(0, 4), b'meta', bytes(12), _s('MPEG-I SD')),
                    box('minf', full('nmhd', 0, 0), box('dinf', full('dref', 0, 0, u(1, 4), full('url ', 0, 1))), stbl))))
        moov = b''
        if tracks:
            longest = max(t.duration for t in tracks)
            moov = box('moov', full('mvhd', 0, 0, u(0, 8), u(1000, 4), u(longest, 4), u(0x10000, 4), u(0x100, 2), bytes(10), _MATRIX, bytes(24), u(len(tracks) + 1, 4)), *traks)
        meta = b''
        if items:
            places = []
            for k, item in enumerate(items):
                data = item[2]
                places.append(u(101 + k, 2) + u(0, 2) + u(0, 2) + u(1, 2) + u(at, 4) + u(len(data), 4))
                at += len(data)
            meta = full(
                'meta', 0, 0, full('hdlr', 0, 0, u(0, 4), b'gltf', bytes(12), _s('')), full('pitm', 0, 0, u(101, 2)),
                full('iloc', 1, 0, u(0x4400, 2), u(len(items), 2), *places),
                full('iinf', 0, 0, u(len(items), 2), *[full('infe', 0, 0, u(101 + k, 2), u(0, 2), _s(name), _s(kind), _s(encoding)) for k, (name, kind, _, encoding) in enumerate(items)]))
        return ftyp + moov + meta

    size = len(head(0))
    return head(size + 8) + box('mdat', payload)


def avc_codec(path):
    """RFC 6381 name of the H.264 track, with its size, or None if the file has no such track."""
    with open(path, 'rb') as f:
        data = f.read()
    for name in (b'avc1', b'avc3'):
        at = data.find(name, 0)
        while at >= 0:
            conf = data.find(b'avcC', at, at + 400)
            if conf > 0:
                w, h = struct.unpack('>HH', data[at + 28:at + 32])
                return '%s.%s' % (name.decode(), data[conf + 5:conf + 8].hex().upper()), w, h
            at = data.find(name, at + 4)
    return None
