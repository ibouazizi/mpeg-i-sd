"""Makes smaller versions of a scene for devices with little memory.

    python smaller.py scene.mp4                 writes scene-medium.mp4 and scene-light.mp4 next to it
    python smaller.py scene.mp4 --level light   writes only this one

The scene is an ISOBMFF file whose glTF document and files are items (ISO/IEC 23090-14, 7.3.2), as the add-on exports it. The versions
have the same nodes, shapes, media and behaviour. Only pictures and some vertex data take less space. The viewer websd chooses a version
by device when index.json lists them. Needs Pillow and NumPy.
"""
import argparse
import gzip
import importlib.util
import io
import json
import os
import struct

import numpy as np
from PIL import Image

_spec = importlib.util.spec_from_file_location('isobmff', os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'mpeg_sd', 'isobmff.py'))
isobmff = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(isobmff)

# Longest side of a picture, quality of JPEG files, type of vertex colours
LEVELS = {'medium': (1024, 86, np.uint16), 'light': (512, 82, np.uint8)}
FLOAT, SIZES = 5126, {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}
CODE = {np.dtype(np.uint8): 5121, np.dtype(np.uint16): 5123, np.dtype(np.uint32): 5125}


def boxes(data, at, end):
    while at + 8 <= end:
        size, kind, body = struct.unpack_from('>I', data, at)[0], data[at + 4:at + 8], at + 8
        if size == 1:
            size, body = struct.unpack_from('>Q', data, body)[0], at + 16
        yield kind, body, at + (size or end - at)
        at += size or end - at


def read(data):
    """Items of the file as (name, content type, data), the primary one first."""
    meta = next(((b, e) for k, b, e in boxes(data, 0, len(data)) if k == b'meta'), None)
    if not meta or any(k in (b'moov', b'moof') for k, _, _ in boxes(data, 0, len(data))):
        raise SystemExit('This is not a file whose scene and files are items')
    inside = {k: (b, e) for k, b, e in boxes(data, meta[0] + 4, meta[1])}
    at, places = inside[b'iloc'][0], {}

    def number(size):
        nonlocal at
        at += size
        return int.from_bytes(data[at - size:at], 'big')
    version = number(4) >> 24
    sizes, wide = number(2), 2 if version < 2 else 4
    for _ in range(number(wide)):
        item, method, _, base = number(wide), number(2) & 15 if version else 0, number(2), number(sizes >> 4 & 15)
        if method:
            raise SystemExit('Items inside the MetaBox are not supported')
        places[item] = [(number(sizes & 15 if version else 0), base + number(sizes >> 12), number(sizes >> 8 & 15))[1:] for _ in range(number(2))]
    at = inside[b'pitm'][0]
    primary = number(2 if number(4) >> 24 == 0 else 4)
    items, start = {}, inside[b'iinf'][0]
    for _, b, e in boxes(data, start + (8 if data[start] else 6), inside[b'iinf'][1]):
        at = b
        entry = number(4) >> 24
        item = number(4 if entry == 3 else 2)
        name, kind, encoding = (data[at + (6 if entry > 1 else 2):e].split(b'\0') + [b'', b''])[:3]
        content = b''.join(data[o:o + n] for o, n in places[item])
        items[item] = name.decode(), kind.decode(), gzip.decompress(content) if encoding == b'gzip' else content
    return [items.pop(primary), *items.values()]


def picture(data, side, quality):
    image = Image.open(io.BytesIO(data))
    kind, k = image.format, side / max(image.size)
    if k >= 1:
        return data
    # Averages of transparent pictures weigh colours by their opacity, so hidden colours do not shine through.
    image = image.resize([max(1, round(x * k)) for x in image.size], Image.LANCZOS)
    out = io.BytesIO()
    image.save(out, kind, **({'quality': quality, 'subsampling': 0, 'optimize': True} if kind == 'JPEG' else {'optimize': True}))
    return min(data, out.getvalue(), key=len)


def vertices(doc, data, colour):
    """Writes colours and texture coordinates between 0 and 1 as integers. The position of a vertex stays as it is."""
    accessors, views = doc['accessors'], doc['bufferViews']
    todo, shared = {}, {}
    for i, a in enumerate(accessors):
        shared.setdefault(a.get('bufferView'), []).append(i)
    for p in (p for m in doc['meshes'] for p in m['primitives'] if not p.get('extensions')):
        count = accessors[p['attributes']['POSITION']]['count']
        for name, a in p['attributes'].items():
            if name.startswith(('COLOR_', 'TEXCOORD_')):
                todo[a] = colour if name.startswith('COLOR_') else np.uint16
        if 'indices' in p and count < 65535:
            todo[p['indices']] = np.uint16
    new = {}
    for i, dtype in todo.items():
        a = accessors[i]
        v = a.get('bufferView')
        if v is None or a.get('sparse') or a.get('extensions') or len(shared[v]) > 1 or views[v]['buffer'] != 0:
            continue
        n, start, step = SIZES[a['type']], views[v].get('byteOffset', 0) + a.get('byteOffset', 0), views[v].get('byteStride')
        if a['type'] == 'SCALAR':
            if a['componentType'] != 5125:
                continue
            x = np.frombuffer(data, '<u4', a['count'], start).astype(np.uint16)
        else:
            if a['componentType'] != FLOAT or step not in (None, 4 * n):
                continue
            x = np.frombuffer(data, '<f4', a['count'] * n, start).reshape(-1, n)
            if x.min() < 0 or x.max() > 1:
                continue
            most = np.iinfo(dtype).max
            x = np.rint(x * float(most)).astype(dtype)
            if n == 3:  # Elements start at multiples of four bytes.
                x = np.hstack([x, np.full((len(x), 1), most, dtype)])
                a['type'] = 'VEC4'
            a['normalized'] = True
            a.pop('min', None), a.pop('max', None)
        a['componentType'] = CODE[x.dtype]
        a.pop('byteOffset', None)
        views[v].pop('byteStride', None)
        new[v] = x.astype(x.dtype.newbyteorder('<')).tobytes()
    out = bytearray()
    for i, v in enumerate(views):
        if v['buffer'] != 0:
            continue
        start = v.get('byteOffset', 0)
        piece = new.get(i) or data[start:start + v['byteLength']]
        out += bytes(-len(out) % 4)
        v['byteOffset'], v['byteLength'] = len(out), len(piece)
        out += piece
    out += bytes(-len(out) % 4)
    doc['buffers'][0]['byteLength'] = len(out)
    return bytes(out)


def smaller(items, level):
    side, quality, colour = LEVELS[level]
    name, kind, text = items[0]
    doc, files = json.loads(text), {n: (k, d) for n, k, d in items[1:]}
    # The size of these is part of the document.
    lights = doc.get('extensions', {}).get('EXT_lights_image_based', {}).get('lights', [])
    fixed = {doc['images'][i].get('uri') for x in lights for i in np.ravel(x['specularImages'])}
    for n, (k, d) in files.items():
        if k in ('image/jpeg', 'image/png') and n not in fixed:
            files[n] = k, picture(d, side, quality)
    main = doc['buffers'][0].get('uri')
    if main in files:
        files[main] = files[main][0], vertices(doc, files[main][1], colour)
    out = [(name, kind, json.dumps(doc, ensure_ascii=False, separators=(',', ':')).encode()), *((n, k, d) for n, (k, d) in files.items())]
    packed = []
    for n, k, d in out:
        z = gzip.compress(d, 9, mtime=0)
        packed.append((n, k, z, 'gzip') if len(z) < 0.95 * len(d) else (n, k, d, ''))
    return isobmff.write(['isom', 'iso8', 'gltf'], (), packed)


if __name__ == '__main__':
    p = argparse.ArgumentParser(description='Makes smaller versions of a scene for devices with little memory.')
    p.add_argument('scene')
    p.add_argument('--level', choices=LEVELS, action='append')
    args = p.parse_args()
    with open(args.scene, 'rb') as f:
        items = read(f.read())
    for level in args.level or LEVELS:
        path = f'-{level}'.join(os.path.splitext(args.scene))
        data = smaller(items, level)
        with open(path, 'wb') as f:
            f.write(data)
        print(f'{path}: {len(data) / 1e6:.1f} MB')
