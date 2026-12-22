# SPDX-License-Identifier: GPL-3.0-or-later
"""Saves the scene. Blender's glTF exporter writes the geometry, materials and animations. This module then adds the MPEG extensions."""
import gzip
import json
import math
import mimetypes
import os
import re
import shutil
import struct
import tempfile

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

from . import bake, isobmff
from . import props as P

LABELS = 'urn:websd:labels'
TAG = 'mpeg_sd_name'
BONE = '{}\x1f{}'  # armature and bone, for the nodes of joints
HELPER = 'mpeg_sd materials'
FLOAT, UBYTE, BYTE, USHORT, UINT = 5126, 5121, 5120, 5123, 5125
WIDTH = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}
SIZE = {FLOAT: 4, UBYTE: 1, BYTE: 1, USHORT: 2, UINT: 4}
MM = 2.0 ** -13  # an eighth of a millimetre, the precision of positions in compact files


def rounded(values, step):
    return np.round(np.asarray(values, np.float64) / step) * step


class Hooks:
    """Called by Blender's glTF exporter. Names the nodes and materials, so that they can be found again in the file."""
    active = False

    def gather_node_hook(self, node, obj, settings):
        if Hooks.active and obj is not None and hasattr(obj, 'mpeg_sd'):
            node.extras = {**(node.extras or {}), TAG: obj.name}

    def gather_joint_hook(self, node, bone, settings):
        if Hooks.active:
            node.extras = {**(node.extras or {}), TAG: BONE.format(bone.id_data.name, bone.name)}

    def gather_material_hook(self, material, blender_material, settings):
        if Hooks.active:
            material.extras = {**(material.extras or {}), TAG: blender_material.name}

    def gather_node_mesh_hook(self, choice, obj, settings):
        if Hooks.active and obj is not None and hasattr(obj, 'mpeg_sd') and (obj.mpeg_sd.splats or obj.mpeg_sd.timed):
            choice.export_mesh = False


class ExportError(Exception):
    pass


class Document:
    """glTF JSON with its files. New arrays are appended to the first buffer."""

    def __init__(self, folder, name):
        self.folder, self.name = folder, name
        with open(os.path.join(folder, name + '.gltf'), encoding='utf-8') as f:
            self.json = json.load(f)
        path = os.path.join(folder, name + '.bin')
        self.bin = bytearray(open(path, 'rb').read()) if os.path.exists(path) else bytearray()
        self.warnings, self.media, self.copies = [], {}, {}
        if not self.json.get('buffers'):
            self.json['buffers'] = [{'uri': name + '.bin', 'byteLength': 0}]
        self.nodes, self.materials = {}, {}
        self.compact = self.quantized = False

    def index(self):
        for kind, table in (('nodes', self.nodes), ('materials', self.materials)):
            for i, item in enumerate(self.json.get(kind, [])):
                name = item.get('extras', {}).pop(TAG, None)
                if name is not None:
                    table.setdefault(name, i)
                    if not item['extras']:
                        del item['extras']

    def warn(self, text):
        if text not in self.warnings:
            self.warnings.append(text)

    def push(self, kind, item):
        items = self.json.setdefault(kind, [])
        items.append(item)
        return len(items) - 1

    def extension(self, name, owner=None):
        return (self.json if owner is None else owner).setdefault('extensions', {}).setdefault(name, {})

    @property
    def scene(self):
        return self.json['scenes'][self.json.get('scene', 0)]

    def node(self, obj, what='this object'):
        """Index of the node of an object, or None with a warning."""
        if obj is None:
            return None
        i = self.nodes.get(obj.name)
        if i is None:
            self.warn(f'{obj.name} is not in the saved scene, because it is excluded from renders. {what} ignores it')
        return i

    def view(self, data):
        self.bin += bytes(-len(self.bin) % 4)
        at = len(self.bin)
        self.bin += data
        return self.push('bufferViews', {'buffer': 0, 'byteOffset': at, 'byteLength': len(data)})

    def accessor(self, values, kind, component=FLOAT, bounds=False, normalized=False):
        a = np.ascontiguousarray(values, {FLOAT: '<f4', UBYTE: 'u1', USHORT: '<u2', UINT: '<u4'}[component]).reshape(-1, WIDTH[kind])
        item = {'bufferView': self.view(a.tobytes()), 'componentType': component, 'type': kind, 'count': len(a)}
        if normalized:
            item['normalized'] = True
        if bounds:
            item['min'], item['max'] = a.min(0).tolist(), a.max(0).tolist()
        return self.push('accessors', item)

    def timed(self, media, layout, count=5, tracks=None):
        """Circular buffer (5.2.3) with an accessor for each (type, component type, count, normalized) of the layout."""
        ext = {'count': count, 'media': media}
        if tracks is not None:
            ext['tracks'] = tracks
        buffer = self.push('buffers', {'byteLength': 0, 'extensions': {'MPEG_buffer_circular': ext}})
        out, offset = [], 0
        for kind, component, n, normalized in layout:
            size = SIZE[component] * WIDTH[kind] * n
            view = self.push('bufferViews', {'buffer': buffer, 'byteOffset': offset, 'byteLength': size})
            offset += size + -size % 4
            item = {'bufferView': view, 'componentType': component, 'type': kind, 'count': n, 'extensions': {'MPEG_accessor_timed': {'immutable': True}}}
            if normalized:
                item['normalized'] = True
            out.append(self.push('accessors', item))
        self.json['buffers'][buffer]['byteLength'] = offset
        return out

    def add_media(self, item):
        items = self.extension('MPEG_media').setdefault('media', [])
        items.append(item)
        return len(items) - 1

    def track_file(self, name, tracks, loop=True):
        """Writes metadata tracks and returns the index of their media item."""
        file = f'{self.name}_{name}.mp4'
        with open(os.path.join(self.folder, file), 'wb') as f:
            f.write(isobmff.write(['isom', 'iso8', 'mp42'], tracks))
        alternative = {'uri': file, 'mimeType': 'application/mp4'}
        if len(tracks) > 1:
            alternative['tracks'] = [{'track': f'#track_ID={k + 1}', 'codecs': t.entry[4:8].decode()} for k, t in enumerate(tracks)]
        return self.add_media({'name': name, 'autoplay': True, 'loop': loop, 'alternatives': [alternative]})

    def image(self, image):
        """Texture index of a Blender image, saved as it is if its file can be used in glTF."""
        path = bpy.path.abspath(image.filepath, library=image.library) if image.filepath else ''
        kind = os.path.splitext(path)[1].lower()
        name = bpy.path.clean_name(os.path.splitext(image.name)[0])
        if image.packed_file is None and not image.is_dirty and kind in ('.png', '.jpg', '.jpeg') and os.path.isfile(path):
            uri = name + kind
            shutil.copyfile(path, os.path.join(self.folder, uri))
        else:
            uri = name + '.png'
            w, h = image.size
            px = np.empty(w * h * image.channels, np.float32)
            image.pixels.foreach_get(px)
            px = np.flipud(px.reshape(h, w, image.channels))
            full = np.ones((h, w, 4), np.float32)
            full[:, :, :image.channels] = px[:, :, :4]
            if image.is_float:
                full[:, :, :3] = bake.srgb(full[:, :, :3])
            bake.save_png(full, os.path.join(self.folder, uri))
        return self.texture(uri)

    def texture(self, uri):
        for i, t in enumerate(self.json.get('textures', [])):
            if 'source' in t and self.json['images'][t['source']].get('uri') == uri:
                return i
        if not hasattr(self, '_sampler'):
            self._sampler = self.push('samplers', {'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497})
        return self.push('textures', {'source': self.push('images', {'uri': uri}), 'sampler': self._sampler})

    def world(self, i):
        """World matrix of a node, from the values in the file."""
        parents = {c: p for p, n in enumerate(self.json['nodes']) for c in n.get('children', [])}
        m = Matrix.Identity(4)
        while i is not None:
            m = self.local(i) @ m
            i = parents.get(i)
        return m

    def local(self, i):
        n = self.json['nodes'][i]
        if 'matrix' in n:
            return Matrix([n['matrix'][r::4] for r in range(4)])
        x, y, z, w = n.get('rotation', (0, 0, 0, 1))
        return Matrix.LocRotScale(Vector(n.get('translation', (0, 0, 0))), Quaternion((w, x, y, z)), Vector(n.get('scale', (1, 1, 1))))

    def parent(self, i):
        return next((p for p, n in enumerate(self.json['nodes']) if i in n.get('children', [])), None)

    def detach(self, i):
        """Takes a node out of the scene and leaves it in the file."""
        for n in [self.scene, *self.json['nodes']]:
            key = 'nodes' if n is self.scene else 'children'
            if i in n.get(key, []):
                n[key].remove(i)
                if not n[key] and key == 'children':
                    del n[key]

    def remove_node(self, i):
        """Deletes a node that nothing refers to."""
        self.detach(i)
        del self.json['nodes'][i]
        move = lambda k: k - (k > i)
        for s in self.json['scenes']:
            s['nodes'] = [move(k) for k in s.get('nodes', [])]
        for n in self.json['nodes']:
            if 'children' in n:
                n['children'] = [move(k) for k in n['children']]
        for s in self.json.get('skins', []):
            s['joints'] = [move(k) for k in s['joints']]
            if 'skeleton' in s:
                s['skeleton'] = move(s['skeleton'])
        for a in self.json.get('animations', []):
            for c in a['channels']:
                if 'node' in c['target']:
                    c['target']['node'] = move(c['target']['node'])

    def drop_channels(self, nodes, path=None):
        """Removes the animation of nodes whose movement, or the given property, is in a track instead."""
        for a in self.json.get('animations', []):
            a['channels'] = [c for c in a['channels'] if c['target'].get('node') not in nodes or path not in (None, c['target']['path'])]
            used = sorted({c['sampler'] for c in a['channels']})
            a['samplers'] = [a['samplers'][i] for i in used]
            for c in a['channels']:
                c['sampler'] = used.index(c['sampler'])
        left = [a for a in self.json.get('animations', []) if a['channels']]
        if left:
            self.json['animations'] = left
        else:
            self.json.pop('animations', None)

    def shrink(self):
        """Compact files: normals with 8 bits (KHR_mesh_quantization), and other values without the digits that nobody sees, so that they compress well."""
        accessors, views, change = self.json['accessors'], self.json['bufferViews'], {}
        shared = [a.get('bufferView') for a in accessors]

        def visit(i, step, normal=False):
            a = accessors[i]
            v = a.get('bufferView')
            if v is None or v in change or 'sparse' in a or a.get('byteOffset') or views[v]['buffer'] or 'byteStride' in views[v] or shared.count(v) > 1:
                return
            at, n = views[v].get('byteOffset', 0), WIDTH[a['type']]
            if a['componentType'] == USHORT and step == 'color':
                c = np.frombuffer(self.bin, '<u2', a['count'] * n, at)
                change[v] = (c >> 6 << 6 | c >> 10).tobytes()
            elif a['componentType'] == FLOAT and normal:
                d = np.zeros((a['count'], 4), np.int8)
                d[:, :3] = np.round(np.frombuffer(self.bin, '<f4', a['count'] * 3, at).reshape(-1, 3).clip(-1, 1) * 127)
                change[v] = d.tobytes()
                a.update(componentType=BYTE, normalized=True)
                a.pop('min', None), a.pop('max', None)
                views[v]['byteStride'] = 4
                self.quantized = True
            elif a['componentType'] == FLOAT and step != 'color':
                d = rounded(np.frombuffer(self.bin, '<f4', a['count'] * n, at), step).astype('<f4')
                change[v] = d.tobytes()
                if 'min' in a:
                    a['min'], a['max'] = d.reshape(-1, n).min(0).tolist(), d.reshape(-1, n).max(0).tolist()

        for mesh in self.json.get('meshes', []):
            for p in mesh['primitives']:
                for name, i in p['attributes'].items():
                    kind = name.split(':')[-1].split('_')[0]
                    step = {'POSITION': MM, 'NORMAL': 1, 'TEXCOORD': 2.0 ** -14, 'COLOR': 'color', 'ROTATION': 2.0 ** -11, 'SCALE': 2.0 ** -10}.get(kind)
                    if step:
                        visit(i, step, kind == 'NORMAL')
                for target in p.get('targets', []):
                    for name, i in target.items():
                        visit(i, MM if name == 'POSITION' else 2.0 ** -8)
        for animation in self.json.get('animations', []):
            for s in animation['samplers']:
                visit(s['output'], 2.0 ** -14)
        old, self.bin = self.bin, bytearray()
        for k, v in enumerate(views):
            if not v['buffer']:
                at = v.get('byteOffset', 0)
                data = change.get(k) or old[at:at + v['byteLength']]
                self.bin += bytes(-len(self.bin) % 4)
                v.update(byteOffset=len(self.bin), byteLength=len(data))
                self.bin += data

    def finish(self, container):
        used = set()
        if self.compact and self.json.get('accessors'):
            self.shrink()

        def scan(x):
            if isinstance(x, dict):
                for k, v in x.items():
                    if k == 'extensions' and isinstance(v, dict):
                        used.update(v)
                    scan(v)
            elif isinstance(x, list):
                for v in x:
                    scan(v)
        scan(self.json)
        if self.quantized:
            used.add('KHR_mesh_quantization')
            self.json['extensionsRequired'] = sorted({*self.json.get('extensionsRequired', []), 'KHR_mesh_quantization'})
        self.json['extensionsUsed'] = sorted(used)
        self.json['asset']['generator'] = 'MPEG-I SD for Blender 1.0.0, ' + self.json['asset'].get('generator', 'glTF-Blender-IO')
        if not used:
            del self.json['extensionsUsed']
        self.bin += bytes(-len(self.bin) % 4) or (bytes(4) if not self.bin else b'')
        self.json['buffers'][0]['byteLength'] = len(self.bin)
        files = {f: os.path.join(self.folder, f) for f in os.listdir(self.folder) if f not in (self.name + '.gltf', self.name + '.bin')}
        if container == 'GLB':
            del self.json['buffers'][0]['uri']
            for image in self.json.get('images', []):
                path = files.pop(image.get('uri'), None)
                if path:
                    with open(path, 'rb') as f:
                        image['bufferView'] = self.view(f.read())
                    image['mimeType'] = mimetypes.guess_type(path)[0]
                    del image['uri']
            self.bin += bytes(-len(self.bin) % 4)
            self.json['buffers'][0]['byteLength'] = len(self.bin)
            text = json.dumps(self.json, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
            text += b' ' * (-len(text) % 4)
            data = struct.pack('<III', 0x46546C67, 2, 28 + len(text) + len(self.bin)) + struct.pack('<II', len(text), 0x4E4F534A) + text + struct.pack('<II', len(self.bin), 0x004E4942) + self.bin
            return {self.name + '.glb': bytes(data)}, files
        text = json.dumps(self.json, ensure_ascii=False, indent=1).encode('utf-8')
        out = {self.name + '.gltf': text, self.name + '.bin': bytes(self.bin)}
        if container == 'ISOBMFF':
            for name, path in {**self.copies, **files}.items():
                with open(path, 'rb') as f:
                    out[name] = f.read()
            kinds = {'.gltf': 'model/gltf+json', '.bin': 'application/octet-stream'}
            items = [(n, kinds.get(os.path.splitext(n)[1]) or mimetypes.guess_type(n)[0] or 'application/octet-stream', d, '') for n, d in out.items()]
            if self.compact:  # 7.3.2 allows the content encodings of HTTP
                for k, (n, kind, d, _) in enumerate(items):
                    z = gzip.compress(d, 9, mtime=0)
                    if len(z) < 0.95 * len(d):
                        items[k] = (n, kind, z, 'gzip')
            self.copies = {}
            return {self.name + '.mp4': isobmff.write(['isom', 'iso8', 'gltf'], (), items)}, {}
        return out, files


def find(items, name, doc, what):
    """Position of the item with this name in a list of the scene, or None with a warning."""
    if not name:
        return None
    i = items.find(name)
    if i < 0:
        doc.warn(f'{what} refers to "{name}", which does not exist')
        return None
    return i


def save(context, path, container='GLTF'):
    """Writes the scene to `path`. Returns the warnings."""
    folder, file = os.path.split(bpy.path.abspath(path))
    name = os.path.splitext(file)[0]
    if not name:
        raise ExportError('Give the file a name')
    os.makedirs(folder, exist_ok=True)
    scene, frame = context.scene, context.scene.frame_current
    if context.object and context.object.mode != 'OBJECT':
        bpy.ops.object.mode_set(mode='OBJECT')
    with tempfile.TemporaryDirectory(prefix='mpeg_sd_') as work:
        helper = _helper(scene)
        try:
            scene.frame_set(scene.frame_start)
            Hooks.active = True
            result = bpy.ops.export_scene.gltf(
                filepath=os.path.join(work, name + '.gltf'), export_format='GLTF_SEPARATE', use_renderable=True, use_active_scene=True, export_apply=True, export_yup=True, export_lights=True,
                export_cameras=True, export_animations=True, export_animation_mode='ACTIONS', export_merge_animation='ACTION', export_anim_slide_to_zero=True, export_current_frame=True,
                export_shared_accessors=True, export_import_convert_lighting_mode='COMPAT', export_vertex_color='MATERIAL', export_extras=False)
            if 'FINISHED' not in result:
                raise ExportError("Blender's glTF exporter did not finish")
            Hooks.active = False
            doc = Document(work, name)
            doc.compact = scene.mpeg_sd.compact
            doc.index()
            i = doc.nodes.pop(HELPER, None)
            if i is not None:
                doc.remove_node(i)
                doc.nodes = {k: v - (v > i) for k, v in doc.nodes.items()}
            Extensions(context, doc).run()
            data, files = doc.finish(container)
            for n, d in data.items():
                with open(os.path.join(folder, n), 'wb') as f:
                    f.write(d)
            for n, source in {**doc.copies, **files}.items():
                target = os.path.join(folder, n)
                if not (os.path.exists(target) and os.path.samefile(source, target)):
                    shutil.copyfile(source, target)
        finally:
            Hooks.active = False
            if helper:
                mesh = helper.data
                bpy.data.objects.remove(helper)
                bpy.data.meshes.remove(mesh)
            scene.frame_set(frame)
    return doc.warnings


def _helper(scene):
    """Materials that only actions, updates or timed meshes use are not exported by themselves. A small mesh carries them."""
    data = scene.mpeg_sd
    mats = [a.material for a in data.actions if a.type == 'SET_MATERIAL'] + [u.material for u in data.updates if u.type == 'MATERIAL']
    mats += [s.material for o in scene.objects if o.type in ('MESH', 'CURVE', 'SURFACE', 'FONT') and o.mpeg_sd.timed for s in o.material_slots]
    mats = list(dict.fromkeys(m for m in mats if m))
    if not mats:
        return None
    me = bpy.data.meshes.new(HELPER)
    me.from_pydata([(k, y, z) for k in range(len(mats)) for y, z in ((0, 0), (1e-3, 0), (0, 1e-3))], [], [(3 * k, 3 * k + 1, 3 * k + 2) for k in range(len(mats))])
    for m in mats:
        me.materials.append(m)
    me.polygons.foreach_set('material_index', range(len(mats)))
    me.uv_layers.new(name='UVMap')
    obj = bpy.data.objects.new(HELPER, me)
    scene.collection.objects.link(obj)
    return obj


class Extensions:
    def __init__(self, context, doc):
        self.context, self.scene, self.doc, self.data = context, context.scene, doc, context.scene.mpeg_sd
        self.fps = self.scene.render.fps / self.scene.render.fps_base
        self.objects = [o for o in self.scene.objects if o.name in doc.nodes]
        self.samplers = {}

    def run(self):
        # Extensions that change the nodes or animations come before those that refer to them.
        self.media()
        self.tracks()
        self.linking()
        self.splats()
        self.materials()
        self.environment()
        self.audio()
        self.avatars()
        self.labels()
        self.interactivity()
        self.anchors()
        self.timing()
        self.updates()
        self.first_camera()
        for key, value in (('title', self.data.title), ('description', self.data.text)):
            if value:
                self.doc.scene.setdefault('extras', {})[key] = value

    def json_node(self, obj):
        return self.doc.json['nodes'][self.doc.nodes[obj.name]]

    def world(self, i):
        """Where a node is in the saved scene."""
        nodes, m = self.doc.json['nodes'], Matrix()
        parents = {c: k for k, n in enumerate(nodes) for c in n.get('children', [])}
        while i is not None:
            n = nodes[i]
            if 'matrix' in n:
                own = Matrix([n['matrix'][r::4] for r in range(4)])
            else:
                x, y, z, w = n.get('rotation', (0, 0, 0, 1))
                own = Matrix.LocRotScale(Vector(n.get('translation', (0, 0, 0))), Quaternion((w, x, y, z)), Vector(n.get('scale', (1, 1, 1))))
            m, i = own @ m, parents.get(i)
        return m

    # ------------------------------------------------------------------ clause 5
    def media(self):
        for m in self.data.media:
            path = bpy.path.abspath(m.filepath)
            if not os.path.isfile(path):
                self.doc.warn(f'Media "{m.name}": the file {m.filepath or "(none)"} does not exist')
                continue
            file = os.path.basename(path)
            mime = m.mime or mimetypes.guess_type(file)[0] or 'application/octet-stream'
            mime = {'audio/x-wav': 'audio/wav', 'audio/vnd.wave': 'audio/wav', 'audio/x-m4a': 'audio/mp4', 'audio/m4a': 'audio/mp4', 'audio/mp4a-latm': 'audio/mp4'}.get(mime, mime)
            alternative, size = {'uri': file, 'mimeType': mime}, None
            if mime.startswith('video/mp4'):
                avc = isobmff.avc_codec(path)
                if avc:
                    codec, *size = avc
                    alternative.update(mimeType=mime if 'codecs' in mime else f'video/mp4;codecs="{codec}"', tracks=[{'track': '#track_ID=1', 'codecs': codec}])
            item = {'name': m.name, 'autoplay': m.autoplay, 'loop': m.loop, 'controls': m.controls, 'alternatives': [alternative]}
            if m.start:
                item['startTime'] = m.start
            if m.trim_start:
                item['startTimeOffset'] = m.trim_start
            if m.trim_end:
                item['endTimeOffset'] = m.trim_end
            if m.group >= 0:
                item['autoplayGroup'] = m.group
            self.doc.copies[file] = path
            self.doc.media[m.name] = {'index': self.doc.add_media(item), 'path': path, 'size': size}

    def find_media(self, name, what):
        m = self.doc.media.get(name)
        if m is None and name and name not in self.data.media:
            self.doc.warn(f'{what} refers to the media item "{name}", which does not exist')
        return m

    def durations(self, count, step):
        ms = 1000 * step / self.fps
        return [round((i + 1) * ms) - round(i * ms) for i in range(count)]

    def write_floats(self, name, rows, step):
        step_of = lambda a: rounded(a, 2.0 ** -16) if self.doc.compact else a
        data = [np.concatenate([np.asarray(step_of(a), '<f4').reshape(-1) for a in row]).tobytes() for row in rows]
        return self.doc.track_file(bpy.path.clean_name(name), [isobmff.Track(isobmff.mett(), list(zip(data, self.durations(len(data), step))))])

    def tracks(self):
        """Samples everything that changes over time in one pass over the frames."""
        jobs = []
        world = self.scene.world
        for o in self.objects:
            d = o.mpeg_sd
            if d.timed and o.type in ('MESH', 'CURVE', 'SURFACE', 'FONT', 'META'):
                s = self.samplers[o.name] = bake.MeshSampler(o)
                jobs.append((range(d.timed_start, d.timed_end, d.timed_step), s.sample))
            if o.type == 'CAMERA' and d.recommended:
                d_rows = []
                jobs.append((range(d.track_start, d.track_end, d.track_step), lambda dg, o=o, r=d_rows: r.append([*bake.pose(o.evaluated_get(dg).matrix_world), bake.camera_values(o.evaluated_get(dg), self.scene)])))
                self.samplers[o.name] = d_rows
            if o.type == 'LIGHT' and d.timed_light:
                l_rows = []
                jobs.append((range(d.track_start, d.track_end, d.track_step), lambda dg, o=o, r=l_rows: r.append(bake.light_values(o.evaluated_get(dg)))))
                self.samplers[o.name] = l_rows
        self.sky = []
        if world and world.mpeg_sd.enabled and world.mpeg_sd.timed:
            d = world.mpeg_sd
            jobs.append((range(d.track_start, d.track_end, d.track_step), lambda dg: self.sky.append((d.rotation, d.intensity))))
        for frame in sorted({f for r, _ in jobs for f in r}):
            self.scene.frame_set(frame)
            dg = self.context.evaluated_depsgraph_get()
            for r, sample in jobs:
                if frame in r:
                    sample(dg)
        if jobs:
            self.scene.frame_set(self.scene.frame_start)
        self.timed_meshes()
        self.viewports()
        self.lights()

    def timed_meshes(self):
        for o in self.objects:
            s = self.samplers.get(o.name)
            if not isinstance(s, bake.MeshSampler) or not s.frames:
                continue
            count = len(s.pick)
            if self.doc.compact:
                s.frames = [(rounded(p, MM * 4), rounded(n, 2.0 ** -7)) for p, n in s.frames]
            data = list(zip([np.concatenate([p.reshape(-1), n.reshape(-1)]).astype('<f4').tobytes() for p, n in s.frames], self.durations(len(s.frames), o.mpeg_sd.timed_step)))
            tracks = [isobmff.Track(isobmff.mett(), data)]
            mesh = {'name': o.data.name, 'primitives': []}
            s.linked = self.link(o, s, tracks, mesh)
            media = self.doc.track_file(bpy.path.clean_name(o.name), tracks)
            position, normal = self.doc.timed(media, [('VEC3', FLOAT, count, False)] * 2, tracks=[0] if s.linked else None)
            attributes = {'POSITION': position, 'NORMAL': normal}
            if s.uv is not None:
                attributes['TEXCOORD_0'] = self.doc.accessor(s.uv, 'VEC2')
            if s.color is not None:
                attributes['COLOR_0'] = self.doc.accessor(s.color, 'VEC4', USHORT, normalized=True)
            for slot, indices in s.parts:
                part = {'attributes': attributes, 'indices': self.doc.accessor(indices, 'SCALAR', UINT if count > 65535 else USHORT)}
                material = o.material_slots[slot].material if slot < len(o.material_slots) else None
                if material and material.name in self.doc.materials:
                    part['material'] = self.doc.materials[material.name]
                mesh['primitives'].append(part)
            if s.linked:
                shadow, joints = s.linked
                correspondence, = self.doc.timed(media, [('SCALAR', USHORT, count, False)], tracks=[1])
                matrices, = self.doc.timed(media, [('MAT4', FLOAT, joints, False)], tracks=[2])
                mesh['extensions'] = {'MPEG_mesh_linking': {'correspondence': correspondence, 'mesh': shadow, 'pose': matrices}}
            self.json_node(o)['mesh'] = self.doc.push('meshes', mesh)
            self.json_node(o).pop('weights', None)
            self.doc.drop_channels([self.doc.nodes[o.name]], 'weights')

    def link(self, o, s, tracks, mesh):
        """Annex E: tracks that tie a timed mesh to its shadow mesh."""
        shadow = o.mpeg_sd.shadow
        i = self.doc.node(shadow, f'{o.name} (moves with)')
        if i is None:
            return None
        node = self.doc.json['nodes'][i]
        if 'skin' not in node:
            self.doc.warn(f'{o.name}: the mesh it moves with, {shadow.name}, needs an armature')
            return None
        skin = self.doc.json['skins'][node['skin']]
        part = self.doc.json['meshes'][node['mesh']]['primitives'][0]
        # The coarse mesh is saved in world space. Seen from the fine one, it has to be where it is in the scene.
        place = self.world(self.doc.nodes[o.name])
        points = s.frames[0][0] @ np.array(place.to_3x3()).T + np.array(place.translation)
        faces, _, _ = bake.nearest_faces(points, self.read(part['attributes']['POSITION']), self.read(part['indices']).reshape(-1, 3).astype(int))
        if len(self.doc.json['meshes'][node['mesh']]['primitives']) > 1:
            self.doc.warn(f'{shadow.name}: a mesh that moves another one should have a single material')
        rest = [bake.flat(place.inverted() @ Matrix([m[r::4] for r in range(4)]).inverted()) for m in self.read(skin['inverseBindMatrices']).reshape(-1, 16).tolist()]
        n, d = len(s.frames), [t for _, t in tracks[0].samples]
        tracks.append(isobmff.Track(isobmff.vcor(2), list(zip([isobmff.vcor_sample(faces.tolist(), 2)] * n, d))))
        tracks.append(isobmff.Track(isobmff.post(skin['joints']), list(zip([isobmff.post_sample(rest)] * n, d))))
        return node['mesh'], len(rest)

    def read(self, accessor):
        a = self.doc.json['accessors'][accessor]
        v = self.doc.json['bufferViews'][a['bufferView']]
        kind = {FLOAT: '<f4', UBYTE: 'u1', USHORT: '<u2', UINT: '<u4'}[a['componentType']]
        n = WIDTH[a['type']]
        return np.frombuffer(self.doc.bin, kind, a['count'] * n, v.get('byteOffset', 0) + a.get('byteOffset', 0)).reshape(-1, n).copy()

    def linking(self):
        """The shadow meshes only move other meshes, so they are taken out of the scene."""
        for o in self.objects:
            if getattr(self.samplers.get(o.name), 'linked', None):
                self.doc.detach(self.doc.nodes[o.mpeg_sd.shadow.name])

    def viewports(self):
        views = []
        for o in self.objects:
            rows = self.samplers.get(o.name)
            if o.type != 'CAMERA' or not o.mpeg_sd.recommended or not rows:
                continue
            media = self.write_floats(o.name, rows, o.mpeg_sd.track_step)
            t, r, p = self.doc.timed(media, [('VEC3', FLOAT, 1, False), ('VEC4', FLOAT, 1, False), ('VEC4', FLOAT, 1, False)])
            views.append({'name': o.name, 'type': 'orthographic' if o.data.type == 'ORTHO' else 'perspective', 'translation': t, 'rotation': r, 'parameters': p})
            self.doc.drop_channels([self.doc.nodes[o.name]])
            if o is not self.scene.camera:
                self.json_node(o).pop('camera', None)
        if views:
            self.doc.extension('MPEG_viewport_recommended', self.doc.scene)['viewports'] = views

    def lights(self):
        groups, items, done = {}, [], set()
        for o in self.objects:
            light = self.json_node(o).get('extensions', {}).get('KHR_lights_punctual', {}).get('light') if o.type == 'LIGHT' else None
            if light is None or light in done:
                continue
            d = o.mpeg_sd
            if d.timed_light and self.samplers.get(o.name):
                groups.setdefault((d.track_start, d.track_end, d.track_step), []).append((o, light))
                done.add(light)
            elif d.nature != 'VIRTUAL':
                items.append({'light': light, 'nature': d.nature})
                done.add(light)
        # Lights with the same range share a track.
        for k, ((_, _, step), lamps) in enumerate(groups.items()):
            rows = [[v for o, _ in lamps for c, i in [self.samplers[o.name][f]] for v in (c, [i])] for f in range(len(self.samplers[lamps[0][0].name]))]
            media = self.write_floats('lights' if not k else f'lights_{k}', rows, step)
            acc = self.doc.timed(media, [('VEC3', FLOAT, 1, False), ('SCALAR', FLOAT, 1, False)] * len(lamps))
            items += [{'light': light, 'nature': o.mpeg_sd.nature, 'color_accessor': acc[2 * i], 'intensity_accessor': acc[2 * i + 1]} for i, (o, light) in enumerate(lamps)]
        if items:
            self.doc.extension('MPEG_lights_punctual')['lights'] = items

    # ------------------------------------------------------------------ Annex G
    def splats(self):
        for o in self.objects:
            d = o.mpeg_sd
            if not d.splats or o.type != 'MESH' or not len(o.data.vertices):
                continue
            into, node, target = None, self.json_node(o), None
            if d.stitch:
                target = self.doc.node(d.stitch, f'{o.name} (stitch to)')
                if target is not None:
                    into = d.stitch.matrix_world.inverted() @ o.matrix_world
            s = bake.splats(o, into)
            A = 'KHR_gaussian_splatting:'
            attributes = {
                'POSITION': self.doc.accessor(s['position'], 'VEC3', bounds=True), A + 'ROTATION': self.doc.accessor(s['rotation'], 'VEC4'),
                A + 'SCALE': self.doc.accessor(s['scale'], 'VEC3'), A + 'OPACITY': self.doc.accessor(s['opacity'], 'SCALAR'),
            }
            if s['sh1'] is None:
                attributes['COLOR_0'] = self.doc.accessor(np.concatenate([s['color'], np.ones((len(s['color']), 1), np.float32)], 1), 'VEC4')
                transport = {'shEncoding': {'layout': 'khrPacked', 'maxDegree': 0, 'dcFromColor0': True}}
            else:
                attributes[A + 'SH_DEGREE_0_COEF_0'] = self.doc.accessor((s['color'] - 0.5) / 0.28209479177387814, 'VEC3')
                first = self.doc.accessor(s['sh1'], 'SCALAR')
                transport = {'shEncoding': {'layout': 'mpegProgressive', 'maxDegree': 1, 'dcFromColor0': False, 'mpegProgressive': {'first': first}}, 'progressive': {'stages': [{'accessors': list(attributes.values())}, {'accessors': [first]}]}}
            if target is not None:
                transport['stitching'] = self.stitch(d.stitch, target, s['position'])
                i = self.doc.nodes[o.name]
                self.doc.detach(i)
                for k in ('translation', 'rotation', 'scale', 'matrix'):
                    node.pop(k, None)
                self.doc.json['nodes'][target].setdefault('children', []).append(i)
            node['mesh'] = self.doc.push('meshes', {'name': o.data.name, 'primitives': [{'mode': 0, 'attributes': attributes, 'extensions': {'KHR_gaussian_splatting': {
                'kernel': 'ellipse', 'colorSpace': 'srgb_rec709_display', 'sortingMethod': 'cameraDistance', 'projection': 'perspective', 'extensions': {'MPEG_gaussian_splatting_transport': transport}}}}]})

    def stitch(self, obj, node, points):
        mesh = self.doc.json['nodes'][node]['mesh']
        s = self.samplers.get(obj.name)
        if isinstance(s, bake.MeshSampler):
            positions, triangles = s.frames[0][0], s.triangles.astype(int)
        else:
            part = self.doc.json['meshes'][mesh]['primitives'][0]
            positions, triangles = self.read(part['attributes']['POSITION']), self.read(part['indices']).reshape(-1, 3).astype(int)
        faces, weights, distances = bake.nearest_faces(points, positions, triangles)
        return {'mesh': mesh, 'primitive': 0, 'faces': self.doc.accessor(faces, 'SCALAR', UINT), 'weights': self.doc.accessor(weights, 'VEC3'), 'distances': self.doc.accessor(distances, 'SCALAR')}

    def materials(self):
        for name, i in self.doc.materials.items():
            source, item = bpy.data.materials[name], self.doc.json['materials'][i]
            d = source.mpeg_sd
            if d.video:
                m = self.find_media(d.video, f'Material {name}')
                if m and m['size']:
                    self.video(item, d, m)
                elif m:
                    self.doc.warn(f'Material {name}: {os.path.basename(m["path"])} is not an MP4 file with H.264 video')
            if d.stereo_left and d.stereo_right:
                left, right = self.doc.image(d.stereo_left), self.doc.image(d.stereo_right)
                if 'KHR_materials_unlit' not in item.get('extensions', {}) and 'emissiveTexture' in item:
                    item['emissiveTexture'] = {'index': left}
                else:
                    item.setdefault('pbrMetallicRoughness', {})['baseColorTexture'] = {'index': left}
                self.doc.extension('MPEG_material_stereo', item)['layers'] = [{'primaryReference': True, 'texture': left, 'eyeChannel': 0}, {'primaryReference': False, 'texture': right, 'eyeChannel': 1}]

    def video(self, item, d, m):
        w, h = m['size']
        sampler = {'magFilter': 9729, 'minFilter': 9987, 'wrapS': 33071, 'wrapT': 33071}
        if d.ycbcr:
            accessor, = self.doc.timed(m['index'], [('SCALAR', UBYTE, w * h * 3 // 2, False)], count=4)
            sampler['extensions'] = {'MPEG_sampler_YCbCr': {'ycbcrModel': 2, 'ycbcrRange': 1, 'chromaFilter': 1}}
            kind = 'VK_FORMAT_G8_B8R8_2PLANE_420_UNORM'
        else:
            accessor, = self.doc.timed(m['index'], [('VEC4', UBYTE, w * h, True)], count=4)
            kind = 'RGBA'
        texture = self.doc.push('textures', {'sampler': self.doc.push('samplers', sampler), 'extensions': {'MPEG_texture_video': {'accessor': accessor, 'width': w, 'height': h, 'format': kind}}})
        if d.video_slot == 'EMISSION':
            item['emissiveTexture'] = {'index': texture}
            if not any(item.get('emissiveFactor', [])):
                item['emissiveFactor'] = [1, 1, 1]
        else:
            item.setdefault('pbrMetallicRoughness', {})['baseColorTexture'] = {'index': texture}

    # ------------------------------------------------------------------ clause 8.4
    def environment(self):
        world = self.scene.world
        if not world or not world.mpeg_sd.enabled:
            return
        d = world.mpeg_sd
        image = d.image or next((n.image for n in (world.node_tree.nodes if world.use_nodes else []) if n.type == 'TEX_ENVIRONMENT' and n.image), None)
        if not image:
            self.doc.warn('The world has no picture for the environment light')
            return
        pixels, peak, irradiance = bake.environment(image)
        file = f'{self.doc.name}_environment.png'
        bake.save_png(pixels, os.path.join(self.doc.folder, file))
        rows = [[irradiance, [0, math.sin(a / 2), 0, math.cos(a / 2)], [k * peak]] for a, k in (self.sky or [(d.rotation, d.intensity)])]
        media = self.write_floats('environment', rows, d.track_step if self.sky else max(1, round(self.fps)))
        sh, rotation, intensity = self.doc.timed(media, [('VEC3', FLOAT, 9, False), ('VEC4', FLOAT, 1, False), ('SCALAR', FLOAT, 1, False)])
        self.doc.extension('MPEG_lights_texture_based')['lights'] = [{
            'name': world.name, 'nature': d.nature, 'projection': 'EQUIRECTANGULAR', 'irradianceAccessor': sh, 'rotationAccessor': rotation, 'intensityAccessor': intensity, 'specularImages': [self.doc.texture(file)]}]
        self.doc.extension('MPEG_lights_texture_based', self.doc.scene)['light'] = 0

    # ------------------------------------------------------------------ audio
    def audio(self):
        import aud
        number = 0

        def source(media, channels):
            nonlocal number
            try:
                rate, available = aud.Sound.file(media['path']).specs
            except Exception as e:
                self.doc.warn(f'{os.path.basename(media["path"])} cannot be read as sound: {e}')
                return None
            if available < channels:
                self.doc.warn(f'{os.path.basename(media["path"])} has {available} channels, and {channels} are needed')
                return None
            number += 1
            return {'id': number, 'targetSampleRate': int(rate), 'accessors': self.doc.timed(media['index'], [('SCALAR', FLOAT, 1024, False)] * channels)}
        reverbs = set()
        for o in self.objects:
            d = o.mpeg_sd
            if d.sound:
                m = self.find_media(d.sound, o.name)
                if o.type == 'MESH' and any(min(c[i] for c in o.bound_box) - 0.5 > 0 or max(c[i] for c in o.bound_box) + 0.5 < 0 for i in range(3)):
                    self.doc.warn(f'{o.name}: the sound comes from the origin of the object, which lies outside of its mesh. Move the origin, or give the sound to an empty')
                s = m and source(m, 1)
                if s:
                    s.update(type='Object', pregain=round(d.gain, 3), playbackSpeed=round(d.speed, 4), attenuation=d.attenuation, referenceDistance=round(d.distance_reference, 4))
                    if d.attenuation != 'noAttenuation':
                        s['attenuationParameters'] = [round(d.distance_max, 4), round(d.rolloff, 4)]
                    r = find(self.data.reverbs, d.reverb, self.doc, o.name)
                    if r is not None:
                        reverbs.add(r)
                        s.update(reverbFeed=[r], reverbFeedGain=[round(d.reverb_gain, 3)])
                    self.doc.extension('MPEG_audio_spatial', self.json_node(o)).setdefault('sources', []).append(s)
            if o.type == 'CAMERA' and d.listener:
                self.doc.extension('MPEG_audio_spatial', self.json_node(o))['listener'] = {'id': 0}
        m = self.find_media(self.data.ambient, 'The surround sound')
        s = m and source(m, 4)
        if s:
            s.update(type='HOA', pregain=round(self.data.ambient_gain, 3))
            self.doc.extension('MPEG_audio_spatial', self.doc.scene)['sources'] = [s]
        if reverbs:
            self.doc.extension('MPEG_audio_spatial', self.doc.scene)['reverbs'] = [
                {'id': i, 'predelay': round(r.predelay, 4), 'properties': [{'frequency': f, 'RT60': round(r.rt60[k], 3), 'DSR': round(r.dsr[k], 3)} for k, f in enumerate((250, 1500, 6000))]} for i, r in enumerate(self.data.reverbs)]

    # ------------------------------------------------------------------ avatar and node mapping
    def avatars(self):
        for o in self.objects:
            if not o.mpeg_sd.avatar:
                continue
            family = (o, *o.children_recursive)
            parts = [(c.mpeg_sd.avatar_path, c.name) for c in family if c.mpeg_sd.avatar_path]
            parts += [(b.mpeg_sd.avatar_path, BONE.format(c.name, b.name)) for c in family if c.type == 'ARMATURE' for b in c.data.bones if b.mpeg_sd.avatar_path]
            parts = [{'path': path, 'node': self.doc.nodes[name]} for path, name in parts if name in self.doc.nodes]
            if not parts:
                self.doc.warn(f'Avatar {o.name}: none of its objects or bones is a body part')
            self.doc.extension('MPEG_node_avatar', self.json_node(o)).update(isAvatar=True, type='urn:mpeg:sd:2023:avatar', mappings=parts)

    def labels(self):
        named = [o for o in self.objects if o.mpeg_sd.label]
        if not named:
            return
        file = f'{self.doc.name}_labels.json'
        with open(os.path.join(self.doc.folder, file), 'w', encoding='utf-8') as f:
            json.dump({i + 1: o.mpeg_sd.label for i, o in enumerate(named)}, f, ensure_ascii=False, indent=1)
        media = self.doc.add_media({'name': 'labels', 'autoplay': True, 'loop': True, 'alternatives': [{'uri': file, 'mimeType': 'application/vnd.websd.labels+json'}]})
        for i, o in enumerate(named):
            offset = bake.Y_UP @ Matrix.Translation(o.mpeg_sd.label_offset) @ bake.Z_UP
            self.doc.extension('MPEG_node_mapping', self.json_node(o))['mappings'] = [{'component': LABELS, 'source': media, 'referenceId': i + 1, 'transform': bake.flat(offset), 'updateRecommendation': {'synchronizationOccurrences': [2], 'frameNumber': 2}}]

    # ------------------------------------------------------------------ clause 8.2
    def targets(self, refs, what):
        return [i for i in (self.doc.node(r.object, what) for r in refs) if i is not None]

    def interactivity(self):
        json_triggers, json_actions, places = [], [], {}
        near, seen = set(), set()
        for t in self.data.triggers:
            json_triggers.append(self.trigger(t))
            (near if t.type == 'PROXIMITY' else seen if t.type == 'VISIBILITY' else set()).update(r.object for r in t.targets if r.object)
        for a in self.data.actions:
            items = self.action(a)
            places[a.name] = list(range(len(json_actions), len(json_actions) + len(items)))
            json_actions += items
        behaviors = []
        for b in self.data.behaviors:
            what = f'Behavior "{b.name}"'
            own = [i if i is not None and json_triggers[i] else None for i in (find(self.data.triggers, r.name, self.doc, what) for r in b.triggers)]
            triggers = [i for i in own if i is not None]
            actions = [i for r in b.actions if find(self.data.actions, r.name, self.doc, what) is not None for i in places[r.name]]
            if not triggers or not actions:
                self.doc.warn(f'{what} needs a trigger and an action. It was left out')
                continue
            # The panel counts the triggers of this behavior, the file counts all triggers of the scene.
            formula, used = b.combination.strip(), [int(n) for n in re.findall(r'#(\d+)', b.combination)]
            if any(n >= len(own) or own[n] is None for n in used):
                self.doc.warn(f'{what}: the condition "{formula}" uses a number without a trigger. Any trigger starts it now')
                formula = ''
            formula = re.sub(r'#(\d+)', lambda m: f'#{own[int(m[1])]}', formula).replace(' ', '') or '|'.join(f'#{i}' for i in triggers)
            item = {'name': b.name, 'triggers': triggers, 'actions': actions, 'triggersCombinationControl': formula, 'triggersActivationControl': P.index(P.ACTIVATIONS, b.activation), 'actionsControl': P.index(P.CONTROLS, b.order), 'priority': b.priority}
            if b.interrupt and find(self.data.actions, b.interrupt, self.doc, what) is not None and places[b.interrupt]:
                item['interruptAction'] = places[b.interrupt][0]
            behaviors.append(item)
        # Triggers that could not be saved are removed, and the indices follow.
        kept = [i for i, t in enumerate(json_triggers) if t]
        for b in behaviors:
            b['triggers'] = [kept.index(i) for i in b['triggers']]
            b['triggersCombinationControl'] = re.sub(r'#(\d+)', lambda m: f'#{kept.index(int(m[1]))}', b['triggersCombinationControl'])
        self.places = places
        bodies = [o for o in self.objects if o.mpeg_sd.collider]
        if behaviors or places or bodies:
            d = self.data
            self.doc.extension('MPEG_scene_interactivity', self.doc.scene).update(
                physics={'gravity': -round(d.gravity, 4), 'recommendedPhysicsFrameRate': d.physics_rate, 'recommendedPhysicsHighPrecision': d.precise}, triggers=[json_triggers[i] for i in kept], actions=json_actions, behaviors=behaviors)
        for o in self.objects:
            d, items = o.mpeg_sd, []
            if d.collider:
                item = self.body(o)
                if item:
                    items.append(item)
            if o in near and not d.occlusion:
                items.append({'type': 1, 'allowOcclusion': False})
            if o in seen and not d.partial:
                items.append({'type': 3, 'allowsPartialOcclusion': False})
            if items:
                self.doc.extension('MPEG_node_interactivity', self.json_node(o))['triggers'] = items

    def body(self, o):
        d, r = o.mpeg_sd, lambda v: round(v, 5)
        if d.collider_mesh and d.collider_mesh is not o:
            positions, indices = bake.collider(d.collider_mesh, o)
            mesh = self.doc.push('meshes', {'name': d.collider_mesh.data.name + ' (collider)', 'primitives': [{'attributes': {'POSITION': self.doc.accessor(positions, 'VEC3', bounds=True)}, 'indices': self.doc.accessor(indices, 'SCALAR', UINT)}]})
        else:
            mesh = self.json_node(o).get('mesh')
        if mesh is None:
            self.doc.warn(f'{o.name} has no mesh for its collisions')
            return None
        return {'type': 0, 'collider': mesh, 'isStatic': not d.dynamic, 'physics': {
            'useGravity': d.dynamic and d.use_gravity, 'mass': r(d.mass) if d.dynamic else 0, 'restitution': r(d.restitution), 'staticFriction': r(d.static_friction), 'dynamicFriction': r(d.dynamic_friction),
            'linearDamping': r(d.linear_damping), 'angularDamping': r(d.angular_damping), 'needPreciseCollisionDetection': d.precise}}

    def region(self, o):
        size, d = o.empty_display_size, o.mpeg_sd
        m = bake.matrix(o.matrix_world)
        if d.region == 'PLANE':
            m = m @ Matrix.Rotation(-math.pi / 2, 4, 'X')
        shape = {
            'CUBOID': {'width': 2 * size, 'height': 2 * size, 'length': 2 * size, 'centroid': [0, 0, 0]}, 'PLANE': {'width': 2 * size, 'height': 2 * size, 'centroid': [0, 0]},
            'CYLINDER': {'radius': size, 'length': 2 * size, 'centroid': [0, 0, 0]}, 'CAPSULE': {'radius': size / 2, 'baseCentroid': [0, -size / 2, 0], 'topCentroid': [0, size / 2, 0]}, 'SPHEROID': {'radius': size, 'centroid': [0, 0, 0]},
        }[d.region]
        return {'type': P.index(P.REGIONS, d.region), 'boundary': round(d.region_boundary, 5), 'transformationMatrix': bake.flat(m), **{k: ([round(x, 5) for x in v] if isinstance(v, list) else round(v, 5)) for k, v in shape.items()}}

    def trigger(self, t):
        what = f'Trigger "{t.name}"'
        out = {'type': P.index(P.TRIGGERS, t.type)}
        nodes = self.targets(t.targets, what)
        if t.type != 'USER_INPUT' and not nodes:
            self.doc.warn(f'{what} has no objects. It was left out')
            return None
        if nodes:
            out['nodes'] = nodes
        if t.type == 'COLLISION' and len(t.regions):
            out['primitives'] = [self.region(r.object) for r in t.regions if r.object]
        elif t.type == 'PROXIMITY':
            out.update(distanceLowerLimit=round(t.lower, 5), distanceUpperLimit=round(t.upper, 5))
            reference = self.doc.node(t.reference, what)
            if reference is not None:
                out['referenceNode'] = reference
        elif t.type == 'USER_INPUT':
            out['userInputDescription'] = t.custom_input if t.input == 'CUSTOM' else t.input
        elif t.type == 'VISIBILITY':
            camera = self.doc.node(t.camera or self.scene.camera, what)
            if camera is None:
                self.doc.warn(f'{what} needs a camera. It was left out')
                return None
            out['cameraNode'] = camera
        if t.multi_user:
            out['extras'] = {'multiUsers': {'multiCondition': ['ALL', 'ONLY_N', 'AT_LEAST_N'].index(t.multi_condition), 'number': t.multi_number, 'duration': round(t.multi_duration, 4)}}
        return out

    def action(self, a):
        what = f'Action "{a.name}"'
        base = {'type': P.index(P.ACTIONS, a.type)}
        if a.delay:
            base['delay'] = round(a.delay, 4)
        if a.type == 'ANIMATION':
            i = self.animation(a.animation, what)
            return [] if i is None else [{**base, 'animation': i, 'animationControl': P.index(P.PLAY, a.control)}]
        if a.type == 'MEDIA':
            m = self.find_media(a.media, what)
            return [{**base, 'media': m['index'], 'mediaControl': P.index(P.PLAY, a.control)}] if m else []
        nodes = self.targets(a.targets, what)
        if not nodes:
            self.doc.warn(f'{what} has no objects. It was left out')
            return []
        if a.type == 'TRANSFORM':
            out = []
            for i in nodes:
                local = self.doc.local(i)
                if a.pose:
                    parent = self.doc.parent(i)
                    local = (self.doc.world(parent).inverted() if parent is not None else Matrix.Identity(4)) @ bake.matrix(a.pose.matrix_world)
                out.append({**base, 'nodes': [i], 'transform': bake.flat(local)})
            return out
        extra = {}
        if a.type == 'ACTIVATE':
            extra = {'activationStatus': 0 if a.enable == 'SHOW' else 1}
        elif a.type == 'MANIPULATE':
            extra = {'manipulateActionType': P.index(P.MANIPULATIONS, a.manipulation), 'userInputDescription': a.custom_input if a.input == 'CUSTOM' else a.input}
            if a.manipulation in ('SLIDE', 'ROTATE'):
                extra['axis'] = [round(v, 5) for v in (bake.Y_UP.to_3x3() @ Vector(a.axis)).normalized()]
        elif a.type == 'SET_MATERIAL':
            i = self.doc.materials.get(a.material.name) if a.material else None
            if i is None:
                self.doc.warn(f'{what} has no material. It was left out')
                return []
            extra = {'material': i}
        elif a.type == 'SET_AVATAR':
            extra = {'avatarAction': a.gesture}
        return [{**base, 'nodes': nodes, **extra}]

    def animation(self, name, what):
        i = next((i for i, a in enumerate(self.doc.json.get('animations', [])) if a.get('name') == name), None)
        if i is None:
            self.doc.warn(f'{what}: no saved animation is called "{name}"')
        return i

    # ------------------------------------------------------------------ clause 8.1
    def anchors(self):
        used = sorted({i for i in (find(self.data.anchors, o.mpeg_sd.anchor, self.doc, o.name) for o in self.objects) if i is not None})
        if not used:
            return
        trackables, anchors, number = [], [], {}
        for i in used:
            a = self.data.anchors[i]
            what = f'Anchor "{a.name}"'
            t = find(self.data.trackables, a.trackable, self.doc, what)
            if t is None:
                self.doc.warn(f'{what} is attached to nothing. It was left out')
                continue
            if t not in number:
                number[t] = len(trackables)
                trackables.append(self.trackable(self.data.trackables[t]))
            item = {'trackable': number[t], 'requiresAnchoring': a.required}
            if any(a.space):
                item['minimumRequiredSpace'] = [round(v, 4) for v in (a.space[0], a.space[2], a.space[1])]
            if a.aligned != 'NOT_USED':
                item['aligned'] = P.index(P.ALIGNMENTS, a.aligned)
            actions = [k for r in a.actions if find(self.data.actions, r.name, self.doc, what) is not None for k in self.places[r.name]]
            if actions:
                item['actions'] = actions
            if a.light and 'MPEG_lights_texture_based' in self.doc.json.get('extensions', {}):
                item['light'] = 0
            for o in self.objects:
                if o.mpeg_sd.anchor == a.name:
                    self.doc.extension('MPEG_anchor', self.json_node(o))['anchor'] = len(anchors)
            anchors.append(item)
        if anchors:
            self.doc.extension('MPEG_anchor').update(trackables=trackables, anchors=anchors)

    def trackable(self, t):
        out = {'type': P.index(P.TRACKABLES, t.type)}
        if t.type == 'CONTROLLER':
            out['path'] = t.path
        elif t.type == 'PLANE':
            out['geometricConstraint'] = P.index(P.CONSTRAINTS, t.constraint)
        elif t.type in ('MARKER_2D', 'MARKER_3D'):
            node = self.doc.node(t.marker, f'Trackable "{t.name}"')
            if node is None:
                self.doc.warn(f'Trackable "{t.name}" needs a marker object')
            else:
                out['markerNode'] = node
        elif t.type == 'MARKER_GEO':
            out['coordinates'] = [round(v, 7) for v in t.coordinates]
        elif t.type == 'APPLICATION':
            out['trackableId'] = t.trackable_id
        return out

    # ------------------------------------------------------------------ timed changes
    def steps(self, items, loop, name):
        """Groups the items by time, and gives each group the time until the next one."""
        times = sorted({round(i.time * 1000) for i in items} | {0})
        end = max(round(loop * 1000), times[-1] + 1) if loop else times[-1] + 1000
        if loop and round(loop * 1000) <= times[-1]:
            self.doc.warn(f'{name}: the last change comes after the time at which it starts again')
        return [([i for i in items if round(i.time * 1000) == t], b - t) for t, b in zip(times, times[1:] + [end])]

    def timing(self):
        items = [t for t in self.data.timings]
        if not items:
            return
        rows = []
        for group, duration in self.steps(items, self.data.timing_loop, 'Animation timing'):
            events = []
            for t in group:
                i = self.animation(t.animation, f'Timing at {t.time:.1f} s')
                if i is None:
                    continue
                e = {'index': i, 'speed': t.speed, 'state': P.index(P.TIMING_STATES, t.state)}
                if t.state == 'LOOP':
                    anim = self.doc.json['animations'][i]
                    last = max(self.doc.json['accessors'][s['input']]['count'] for s in anim['samplers']) - 1
                    e.update(start_frame=t.start_frame, end_frame=t.end_frame or last)
                events.append(e)
            rows.append((isobmff.glat_sample(events), duration))
        media = self.doc.track_file('timing', [isobmff.Track(isobmff.glat(), rows)], loop=self.data.timing_loop > 0)
        accessor, = self.doc.timed(media, [('SCALAR', BYTE, max(len(d) for d, _ in rows), False)])
        self.doc.extension('MPEG_animation_timing', self.doc.scene)['accessor'] = accessor

    def updates(self):
        items = [u for u in self.data.updates if u.type == 'PATCH' or self.doc.node(u.target, 'A scene update') is not None]
        if not items:
            return
        nodes, lists = self.doc.json['nodes'], {}
        where = {}
        for u in items:
            if u.type in ('SHOW', 'HIDE'):
                i = self.doc.nodes[u.target.name]
                where[i] = self.doc.parent(i)
        first = {}
        for u in sorted(items, key=lambda u: u.time):
            if u.type in ('SHOW', 'HIDE'):
                first.setdefault(self.doc.nodes[u.target.name], u.type)
        for i, kind in first.items():
            if kind == 'SHOW':
                self.doc.detach(i)
        for p in set(where.values()):
            lists[p] = list(self.doc.scene['nodes'] if p is None else nodes[p].get('children', []))

        def attach(i, on):
            p = where[i]
            path, items = (f'/scenes/{self.doc.json.get("scene", 0)}/nodes' if p is None else f'/nodes/{p}/children'), lists[p]
            if on == (i in items):
                return []
            if on:
                items.append(i)
                return [{'op': 'add', 'path': path, 'value': [i]}] if len(items) == 1 and p is not None else [{'op': 'add', 'path': path + '/-', 'value': i}]
            k = items.index(i)
            items.remove(i)
            return [{'op': 'remove', 'path': path}] if not items and p is not None else [{'op': 'remove', 'path': f'{path}/{k}'}]
        rows = []
        for group, duration in self.steps(items, self.data.update_loop, 'Scene updates'):
            ops = []
            for u in group:
                if u.type == 'PATCH':
                    try:
                        ops += json.loads(u.patch)
                    except ValueError as e:
                        self.doc.warn(f'Scene update at {u.time:.1f} s: the JSON Patch cannot be read ({e})')
                    continue
                i = self.doc.nodes[u.target.name]
                if u.type in ('SHOW', 'HIDE'):
                    ops += attach(i, u.type == 'SHOW')
                elif u.type == 'MATERIAL' and u.material and u.material.name in self.doc.materials and 'mesh' in nodes[i]:
                    mesh = nodes[i]['mesh']
                    ops += [{'op': 'add', 'path': f'/meshes/{mesh}/primitives/{k}/material', 'value': self.doc.materials[u.material.name]} for k in range(len(self.doc.json['meshes'][mesh]['primitives']))]
                elif u.type == 'MOVE' and u.pose:
                    parent = self.doc.parent(i)
                    t, r, s = ((self.doc.world(parent).inverted() if parent is not None else Matrix.Identity(4)) @ bake.matrix(u.pose.matrix_world)).decompose()
                    ops += [{'op': 'add', 'path': f'/nodes/{i}/{k}', 'value': [round(x, 6) for x in v]} for k, v in (('translation', t), ('rotation', (r.x, r.y, r.z, r.w)), ('scale', s))]
            rows.append((isobmff.json_sample(ops), duration))
        media = self.doc.track_file('updates', [isobmff.Track(isobmff.mett('model/gltf+json', 0), rows, sync=False)], loop=self.data.update_loop > 0)
        self.doc.extension('MPEG_scene_dynamic', self.doc.scene)['media'] = media

    def first_camera(self):
        """Viewers start with the first camera of the scene, so the active camera comes first."""
        camera = self.scene.camera
        i = self.doc.nodes.get(camera.name) if camera else None
        roots = self.doc.scene.get('nodes', [])
        if i in roots and 'MPEG_scene_dynamic' not in self.doc.scene.get('extensions', {}):
            roots.remove(i)
            roots.insert(0, i)
