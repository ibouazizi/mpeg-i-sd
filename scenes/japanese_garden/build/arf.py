"""Reads an ARF container (.arfz, ISO/IEC 23090-39) into Blender: skeleton, skinned meshes, a few face shapes."""
import hashlib
import json
import os
import struct
import zipfile
import zlib
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.kdtree import KDTree
from tex import OUT

C = np.array([[1, 0, 0, 0], [0, 0, -1, 0], [0, 1, 0, 0], [0, 0, 0, 1]], float)  # glTF axes to Blender axes
SHAPES = ('eyeBlinkLeft', 'eyeBlinkRight', 'jawOpen', 'mouthSmileLeft', 'mouthSmileRight', 'browInnerUp')
TYPES = {5120: 'i1', 5121: 'u1', 5122: '<i2', 5123: '<u2', 5125: '<u4', 5126: '<f4'}
WIDTH = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}


class Glb:
    def __init__(self, data):
        n = struct.unpack('<I', data[12:16])[0]
        self.json = json.loads(data[20:20 + n])
        self.bin = data[28 + n:]

    def view(self, i):
        v = self.json['bufferViews'][i]
        o = v.get('byteOffset', 0)
        return self.bin[o:o + v['byteLength']], v.get('byteStride')

    def array(self, i):
        a = self.json['accessors'][i]
        data, stride = self.view(a['bufferView'])
        t, w = np.dtype(TYPES[a['componentType']]), WIDTH[a['type']]
        o = a.get('byteOffset', 0)
        s = stride or t.itemsize * w
        raw = np.frombuffer(data, np.uint8)
        idx = o + np.arange(a['count'])[:, None] * s + np.arange(t.itemsize * w)[None]
        out = np.frombuffer(raw[idx].tobytes(), t).reshape(a['count'], w)
        if a.get('normalized'):
            out = out / np.iinfo(t).max
        return out.astype(float) if t.kind == 'f' or a.get('normalized') else out

    def matrix(self):
        """World matrix of the first node with a mesh."""
        nodes = self.json['nodes']
        parent = {c: i for i, n in enumerate(nodes) for c in n.get('children', [])}

        def local(n):
            if 'matrix' in n:
                return np.array(n['matrix'], float).reshape(4, 4).T
            m = np.eye(4)
            x, y, z, w = n.get('rotation', (0, 0, 0, 1))
            m[:3, :3] = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]) * np.array(n.get('scale', (1, 1, 1)))
            m[:3, 3] = n.get('translation', (0, 0, 0))
            return m
        i = next(k for k, n in enumerate(nodes) if 'mesh' in n)
        m = np.eye(4)
        while i is not None:
            m = local(nodes[i]) @ m
            i = parent.get(i)
        return m


def shapekey(b, base):
    """Positions of a face shape. Stored: size of a JSON header, the header, then compressed data with a 4x4 matrix, the
    changed vertices as differences of their indices, and their floats XORed with those of the base mesh."""
    n = struct.unpack_from('<I', b)[0]
    head = json.loads(b[4:4 + n])
    if head['encoding'] != 'float32_xor' or head['num_vertices'] != len(base):
        raise ValueError('unknown kind of face shape')
    q = zlib.decompress(b[4 + n:])
    k = struct.unpack_from('<I', q, 68)[0]
    r = np.frombuffer(q, '<u4', offset=72)
    out = np.ascontiguousarray(base).copy()
    out.view('<u4')[np.cumsum(r[:k].astype(np.int64))] ^= r[k:].reshape(k, 3)
    if hashlib.sha256(out.tobytes()).hexdigest() != head['target_sha256']:
        raise ValueError('face shape does not match its checksum')
    return out.astype(float)


def tensor(b):
    n = struct.unpack_from('<i', b, 0)[0]
    dims = struct.unpack_from(f'<{n}i', b, 4)
    t = struct.unpack_from('<i', b, 4 + 4 * n)[0]
    return np.frombuffer(b, TYPES[t], offset=8 + 4 * n).reshape(dims)


class Arf:
    def __init__(self, path):
        self.zip = zipfile.ZipFile(path)
        self.json = json.loads(self.zip.read('arf.json'))
        self.c = self.json['components']
        self.data = {d['id']: d for d in self.json['data']}
        self.nodes = {n['id']: n for n in self.c['nodes']}
        self.skeleton = self.c['skeletons'][0]
        self.joints = [j['node'] if isinstance(j, dict) else j for j in self.skeleton['joints']]
        self.rest = {}

    def read(self, i):
        u = self.data[i]['uri']
        if u.startswith('/') or '..' in u:
            raise ValueError('unexpected path in the container')
        return self.zip.read(u)

    def world(self, i):
        if i not in self.rest:
            n = self.nodes[i]
            m = np.array(n['transform'], float).reshape(4, 4) if 'transform' in n else np.eye(4)
            self.rest[i] = m if n.get('parent') is None else self.world(n['parent']) @ m
        return self.rest[i]


def picture(name, data, size):
    """Stores a texture of the avatar as a JPEG of the given size."""
    tmp = os.path.join(OUT, name + '.src')
    with open(tmp, 'wb') as f:
        f.write(data)
    im = bpy.data.images.load(tmp)
    im.scale(size, size)
    out = os.path.join(OUT, name + '.jpg')
    im.filepath_raw = out
    im.file_format = 'JPEG'
    im.save(quality=90)
    bpy.data.images.remove(im)
    os.remove(tmp)
    return out


def armature(arf, name, collection):
    data = bpy.data.armatures.new(name)
    ob = bpy.data.objects.new(name, data)
    collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode='EDIT')
    rest = {i: C @ arf.world(i) for i in arf.joints}
    kids = {i: [j for j in arf.joints if arf.nodes[j].get('parent') == i] for i in arf.joints}
    for i in arf.joints:
        n = arf.nodes[i]
        b = data.edit_bones.new(n['name'])
        l = max([np.linalg.norm(rest[k][:3, 3] - rest[i][:3, 3]) for k in kids[i]] + [0.02]) if kids[i] else 0.03
        b.head, b.tail = (0, 0, 0), (0, max(l, 0.015), 0)
        m = rest[i].copy()
        m[:3, :3] /= np.linalg.norm(m[:3, :3], axis=0)
        b.matrix = Matrix(m.tolist())
        p = n.get('parent')
        if p in rest:
            b.parent = data.edit_bones[arf.nodes[p]['name']]
    bpy.ops.object.mode_set(mode='OBJECT')
    return ob


def weld(v, f, extra):
    """Joins vertices at the same place."""
    k = np.round(v / 2e-6).astype(np.int64)
    _, first, inv = np.unique(k, axis=0, return_index=True, return_inverse=True)
    inv = inv.reshape(-1)
    g = inv[f]
    ok = (g[:, 0] != g[:, 1]) & (g[:, 1] != g[:, 2]) & (g[:, 0] != g[:, 2])
    return v[first], g[ok], [e[first] for e in extra], ok


# name in the container: (material, texture size, triangles to keep)
PARTS = {
    'CC_Body_prim2_Std_Skin_Body_prim0': ('skin_body', 256, None), 'CC_Body_prim3_Std_Skin_Arm_prim0': ('skin_arm', 1024, None), 'CC_Body_prim4_Std_Skin_Leg_prim0': ('skin_leg', 256, None),
    'CC_Body_prim5_Std_Nails_prim0': ('nails', 128, None), 'Canvas_shoes_prim0': ('shoes', 512, None), 'Layered_sweater_prim0': ('sweater', 1024, None), 'Slim_Jeans_prim0': ('jeans', 1024, None),
}
HEAD = {'low_resolution_scan_head': ('head', 2048, 20000), 'neck_transition': ('neck', 1024, 5000), 'mouth_interior': ('mouth', 0, None),
        'CC_Body_prim7_Std_Upper_Teeth_prim0': ('teeth', 0, None), 'CC_Body_prim8_Std_Lower_Teeth_prim0': ('teeth', 0, None), 'CC_Body_prim0_Std_Tongue_prim0': ('tongue', 0, None)}
FLAT = {'mouth': ((0.05, 0.012, 0.01), 0.9), 'teeth': ((0.72, 0.68, 0.6), 0.35), 'tongue': ((0.42, 0.12, 0.10), 0.5)}


def material(name, tex, rough=0.62):
    m = bpy.data.materials.new('avatar_' + name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Metallic'].default_value = 0
    if tex:
        t = m.node_tree.nodes.new('ShaderNodeTexImage')
        t.image = bpy.data.images.load(tex)
        m.node_tree.links.new(t.outputs['Color'], b.inputs['Base Color'])
        b.inputs['Roughness'].default_value = {'shoes': 0.85, 'sweater': 0.92, 'jeans': 0.88}.get(name, 0.55)
    else:
        c, r = FLAT[name]
        b.inputs['Base Color'].default_value = (*c, 1)
        b.inputs['Roughness'].default_value = r
    m.use_backface_culling = name not in ('sweater', 'jeans')
    return m


def piece(arf, mesh, spec, names):
    """One mesh of the container as arrays: positions, triangles, UVs, weights, shape offsets."""
    mat, size, keep = spec
    glb = Glb(arf.read(mesh['data'][0]))
    m = C @ glb.matrix()
    prim = next(p for p in glb.json['meshes'][0]['primitives'] if p.get('mode', 4) == 4)
    raw = glb.array(prim['attributes']['POSITION']).astype('<f4')
    v = raw @ m[:3, :3].T + m[:3, 3]
    f = glb.array(prim['indices']).reshape(-1, 3).astype(int)
    if np.linalg.det(m[:3, :3]) < 0:
        f = f[:, ::-1]
    uv = glb.array(prim['attributes']['TEXCOORD_0']) if 'TEXCOORD_0' in prim['attributes'] else np.zeros((len(v), 2))
    uv = np.column_stack([uv[:, 0], 1 - uv[:, 1]])[f]
    skin = next(s for s in arf.c['skins'] if s['mesh'] == mesh['id'])
    w = tensor(arf.read(skin['weights'])).astype(float)
    shapes = {}
    for b in arf.c['blendshapeSets']:
        if b.get('baseMesh') == mesh['id']:
            for s in b['shapes']:
                if s['name'] in SHAPES:
                    shapes[s['name']] = shapekey(arf.read(s['shape']), raw) @ m[:3, :3].T + m[:3, 3] - v
    tex = None
    if size:
        gm = glb.json['materials'][prim.get('material', 0)]
        im = glb.json['images'][glb.json['textures'][gm['pbrMetallicRoughness']['baseColorTexture']['index']]['source']]
        if 'uri' in im:
            base = os.path.dirname(arf.data[mesh['data'][0]]['uri'])
            data = arf.zip.read(os.path.normpath(os.path.join(base, im['uri'])).replace('\\', '/'))
        else:
            data = glb.view(im['bufferView'])[0]
        tex = picture('avatar_' + mat, data, size)
    v, f, (w, *d), ok = weld(v, f, [w] + list(shapes.values()))
    uv = uv[ok]
    shapes = dict(zip(shapes, d))
    if keep and len(f) > keep:
        v, f, uv, w, shapes = reduce(v, f, uv, w, shapes, keep)
    return mat, tex, v, f, uv, w, shapes


def reduce(v, f, uv, w, shapes, keep):
    """Collapses edges, then looks weights and shapes up on the original surface."""
    me = bpy.data.meshes.new('t')
    me.from_pydata(v.tolist(), [], f.tolist())
    me.uv_layers.new(name='UVMap').uv.foreach_set('vector', uv.reshape(-1).astype(np.float32))
    ob = bpy.data.objects.new('t', me)
    bpy.context.scene.collection.objects.link(ob)
    mod = ob.modifiers.new('d', 'DECIMATE')
    mod.ratio = keep / len(f)
    mod.use_collapse_triangulate = True
    ev = ob.evaluated_get(bpy.context.evaluated_depsgraph_get())
    m2 = bpy.data.meshes.new_from_object(ev)
    nv = np.empty(len(m2.vertices) * 3)
    m2.vertices.foreach_get('co', nv)
    nv = nv.reshape(-1, 3)
    nf = np.empty(len(m2.polygons) * 3, int)
    m2.loops.foreach_get('vertex_index', nf)
    nuv = np.empty(len(m2.loops) * 2, np.float32)
    m2.uv_layers[0].uv.foreach_get('vector', nuv)
    kd = KDTree(len(v))
    for i, p in enumerate(v):
        kd.insert(p, i)
    kd.balance()
    idx, wt = np.zeros((len(nv), 4), int), np.zeros((len(nv), 4))
    for i, p in enumerate(nv):
        for k, (_, j, d) in enumerate(kd.find_n(p, 4)):
            idx[i, k], wt[i, k] = j, 1 / (d + 1e-5)
    wt /= wt.sum(1, keepdims=True)
    look = lambda a: np.einsum('ij,ijk->ik', wt, a[idx])
    bpy.data.objects.remove(ob)
    bpy.data.meshes.remove(me)
    bpy.data.meshes.remove(m2)
    return nv, nf.reshape(-1, 3), nuv.reshape(-1, 3, 2), look(w), {k: look(d) for k, d in shapes.items()}


def assemble(arf, table, name, arm, collection):
    by = {n: m for m in arf.c['meshes'] for n in (m['name'], m['name'].split('_', 1)[-1])}  # the scanned parts start with the name of the person
    names = [arf.nodes[j]['name'] for j in arf.joints]
    pieces = [piece(arf, by[k], s, names) for k, s in table.items()]
    off = np.cumsum([0] + [len(p[2]) for p in pieces])
    v = np.concatenate([p[2] for p in pieces])
    f = np.concatenate([p[3] + o for p, o in zip(pieces, off)])
    uv = np.concatenate([p[4] for p in pieces])
    w = np.concatenate([p[5] for p in pieces])
    me = bpy.data.meshes.new(name)
    me.from_pydata(v.tolist(), [], f.tolist())
    me.uv_layers.new(name='UVMap').uv.foreach_set('vector', uv.reshape(-1).astype(np.float32))
    mats, slot = {}, []
    for p in pieces:
        if p[0] not in mats:
            mats[p[0]] = len(mats)
            me.materials.append(material(p[0], p[1]))
        slot += [mats[p[0]]] * len(p[3])
    me.polygons.foreach_set('material_index', slot)
    me.polygons.foreach_set('use_smooth', np.ones(len(f), bool))
    me.validate(clean_customdata=False)
    me.update()
    ob = bpy.data.objects.new(name, me)
    collection.objects.link(ob)
    # four strongest joints per vertex
    order = np.argsort(-w, 1)[:, :4]
    val = np.take_along_axis(w, order, 1)
    val[val < 0.004] = 0
    val /= np.maximum(val.sum(1, keepdims=True), 1e-9)
    for j, n in enumerate(names):
        g = ob.vertex_groups.new(name=n)
        r, c = np.nonzero((order == j) & (val > 0))
        for q in np.unique(np.round(val[r, c], 3)):
            g.add(r[np.round(val[r, c], 3) == q].tolist(), float(q), 'REPLACE')
    if any(p[6] for p in pieces):
        ob.shape_key_add(name='Basis')
        for s in SHAPES:
            d = np.concatenate([p[6].get(s, np.zeros_like(p[2])) for p in pieces])
            k = ob.shape_key_add(name=s, from_mix=False)
            k.data.foreach_set('co', (v + d).reshape(-1).astype(np.float32))
            k.value = 0
    ob.parent = arm
    ob.modifiers.new('Armature', 'ARMATURE').object = arm
    return ob


def load(path, name='Visitor', collection=None):
    arf = Arf(path)
    collection = collection or bpy.context.scene.collection
    arm = armature(arf, name, collection)
    body = assemble(arf, PARTS, name + ' body', arm, collection)
    head = assemble(arf, HEAD, name + ' head', arm, collection)
    paths = {n['name']: n.get('mapping') for n in arf.nodes.values()}
    return arm, body, head, paths
