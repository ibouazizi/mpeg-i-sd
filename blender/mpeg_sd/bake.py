# SPDX-License-Identifier: GPL-3.0-or-later
"""Turns evaluated Blender data into the arrays of glTF accessors. glTF is y up: (x, y, z) in Blender is (x, z, -y) in glTF."""
import math

import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

Y_UP = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))
Z_UP = Y_UP.inverted()


def y_up(a):
    a = np.asarray(a, np.float32).reshape(-1, 3)
    return np.stack([a[:, 0], a[:, 2], -a[:, 1]], 1)


def matrix(m):
    """Transform of an object, converted to glTF axes."""
    return Y_UP @ m @ Z_UP


def flat(m):
    return [round(m[r][c], 7) for c in range(4) for r in range(4)]


def pose(m):
    """Translation and rotation (x, y, z, w) of a camera or light, whose own axes are the same in both systems."""
    t, r, _ = (Y_UP @ m).decompose()
    return [*t], [r.x, r.y, r.z, r.w]


def _get(items, name, width, kind=np.float32):
    a = np.empty(len(items) * width, kind)
    items.foreach_get(name, a)
    return a.reshape(-1, width) if width > 1 else a


def _uses_paint(obj):
    """Whether a material of the object shows the colour attribute."""
    nodes = [n for s in obj.material_slots if s.material and s.material.use_nodes for n in s.material.node_tree.nodes]
    return any(n.type in ('VERTEX_COLOR', 'ATTRIBUTE') for n in nodes)


class MeshSampler:
    """Reads the deformed mesh of an object, frame by frame, with the vertices always in the order of the first frame."""

    def __init__(self, obj):
        self.obj, self.pick, self.frames = obj, None, []

    def sample(self, depsgraph):
        ev = self.obj.evaluated_get(depsgraph)
        me = ev.to_mesh()
        try:
            vert = _get(me.loops, 'vertex_index', 1, np.int32)
            normal = _get(me.corner_normals, 'vector', 3)
            if self.pick is None:
                self._layout(me, vert, normal)
            if len(vert) != self.loops or len(me.vertices) != self.verts:
                raise ValueError(f'{self.obj.name}: the number of vertices changes over time, which a timed mesh does not allow')
            self.frames.append((y_up(_get(me.vertices, 'co', 3)[vert[self.pick]]), y_up(normal[self.pick])))
        finally:
            ev.to_mesh_clear()

    def _layout(self, me, vert, normal):
        me.calc_loop_triangles()
        self.loops, self.verts = len(vert), len(me.vertices)
        layer = me.uv_layers.active
        uv = _get(layer.uv, 'vector', 2) if layer else None
        paint = me.color_attributes.active_color if _uses_paint(self.obj) else None
        color = None
        if paint:
            color = _get(paint.data, 'color', 4)
            color = color[vert] if paint.domain == 'POINT' else color
        key = [vert[:, None], np.round(normal * 50).astype(np.int32)] + ([np.round(uv * 1e5).astype(np.int32)] if layer else []) + ([np.round(color * 255).astype(np.int32)] if paint else [])
        _, self.pick, inverse = np.unique(np.concatenate(key, 1), axis=0, return_index=True, return_inverse=True)
        self.color = None if color is None else np.round(np.clip(color[self.pick], 0, 1) * 65535).astype(np.uint16)
        self.uv = None if uv is None else np.stack([uv[self.pick, 0], 1 - uv[self.pick, 1]], 1)
        loops, slot = _get(me.loop_triangles, 'loops', 3, np.int32), _get(me.loop_triangles, 'material_index', 1, np.int32)
        self.parts = [(int(m), inverse.reshape(-1)[loops[slot == m]].reshape(-1).astype(np.uint32)) for m in np.unique(slot)]

    @property
    def triangles(self):
        return self.parts[0][1].reshape(-1, 3)


def collider(source, target):
    """Positions and indices of a mesh, in the space of the target object."""
    me = source.data
    me.calc_loop_triangles()
    co = _get(me.vertices, 'co', 3)
    m = np.array(target.matrix_world.inverted() @ source.matrix_world)
    return y_up(co @ m[:3, :3].T + m[:3, 3]), _get(me.loop_triangles, 'vertices', 3, np.int32).reshape(-1).astype(np.uint32)


def nearest_faces(points, positions, triangles):
    """Face, barycentric weights and signed distance of the closest point on a mesh."""
    verts = [Vector(p) for p in positions.tolist()]
    tree = BVHTree.FromPolygons(verts, triangles.tolist())
    faces, weights, distances = [], [], []
    for p in points.tolist():
        at, normal, f, _ = tree.find_nearest(Vector(p))
        a, b, c = (verts[i] for i in triangles[f])
        n = (b - a).cross(c - a)
        d = max(n.length_squared, 1e-20)
        u, v = (at - a).cross(c - a).dot(n) / d, (b - a).cross(at - a).dot(n) / d
        faces.append(f)
        weights.append((1 - u - v, u, v))
        distances.append((Vector(p) - at).dot(n.normalized()))
    return np.array(faces, np.uint32), np.array(weights, np.float32), np.array(distances, np.float32)


def srgb(c):
    c = np.clip(c, 0, None)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1 / 2.4) - 0.055)


def splats(obj, into=None):
    """Splat arrays of a point mesh. `into` is a matrix that moves them to another space."""
    me = obj.data
    n = len(me.vertices)

    def read(name, width, default, prop='vector'):
        a = me.attributes.get(name)
        if a is None or a.domain != 'POINT':
            return np.tile(np.array(default, np.float32), (n, 1))
        return _get(a.data, {'QUATERNION': 'value', 'FLOAT': 'value', 'FLOAT_COLOR': 'color', 'BYTE_COLOR': 'color'}.get(a.data_type, prop), width).reshape(n, width)

    position, rotation, scale = _get(me.vertices, 'co', 3), read('splat_rotation', 4, (1, 0, 0, 0)), read('splat_scale', 3, (0.02,) * 3)
    if into is not None:
        t, r, s = into.decompose()
        m = np.array(into)
        position = position @ m[:3, :3].T + m[:3, 3]
        w, x, y, z = r
        q = rotation.T
        rotation = np.stack([w * q[0] - x * q[1] - y * q[2] - z * q[3], w * q[1] + x * q[0] + y * q[3] - z * q[2], w * q[2] - x * q[3] + y * q[0] + z * q[1], w * q[3] + x * q[2] - y * q[1] + z * q[0]], 1)
        scale = scale * (abs(s.x * s.y * s.z) ** (1 / 3))
    rotation = rotation / np.maximum(np.linalg.norm(rotation, axis=1, keepdims=True), 1e-9)
    harmonics = None
    if me.attributes.get('splat_sh1_0'):
        b = [read(f'splat_sh1_{i}', 3, (0, 0, 0)) for i in range(3)]
        harmonics = np.stack([-b[1], b[0], b[2]], 1).astype(np.float32)
    return {
        'position': y_up(position),
        'rotation': np.stack([rotation[:, 1], rotation[:, 3], -rotation[:, 2], rotation[:, 0]], 1).astype(np.float32),
        'scale': np.log(np.maximum(np.stack([scale[:, 0], scale[:, 2], scale[:, 1]], 1), 1e-6)).astype(np.float32),
        'opacity': np.clip(read('splat_opacity', 1, (1,)), 0, 1).reshape(-1), 'color': srgb(read('splat_color', 4, (0.5, 0.5, 0.5, 1))[:, :3]).astype(np.float32), 'sh1': harmonics,
    }


def light_values(obj):
    """Colour and intensity in the units that the glTF exporter writes with "Unitless" lighting."""
    lamp = obj.data
    return [*lamp.color], lamp.energy if lamp.type == 'SUN' else lamp.energy / (4 * math.pi)


def camera_values(obj, scene):
    cam, r = obj.data, scene.render
    w, h = r.resolution_x * r.pixel_aspect_x, r.resolution_y * r.pixel_aspect_y
    if cam.type == 'ORTHO':
        k = cam.ortho_scale / 2
        return [k if w >= h else k * w / h, k * h / w if w >= h else k, cam.clip_end, cam.clip_start]
    half = math.tan(cam.angle / 2)
    return [w / h, 2 * math.atan(half * h / w if w >= h else half), cam.clip_end, cam.clip_start]


def environment(image, width=2048):
    """8-bit equirectangular picture for glTF, the factor that restores its brightness, and its irradiance coefficients."""
    w, h = image.size
    if not w:
        raise ValueError(f'{image.name}: the picture has no pixels')
    px = np.empty(w * h * image.channels, np.float32)
    image.pixels.foreach_get(px)
    px = np.flipud(px.reshape(h, w, image.channels))[:, :, :3]
    if not image.is_float and image.colorspace_settings.name == 'sRGB':
        px = np.where(px <= 0.04045, px / 12.92, np.power((px + 0.055) / 1.055, 2.4))
    k = max(1, w // width)
    if k > 1:
        px = px[:h // k * k, :w // k * k].reshape(h // k, k, w // k, k, 3).mean((1, 3))
    h, w = px.shape[:2]
    # The middle of the picture is +x in Blender and -z (Blender's +y) in glTF.
    px = np.roll(px, w // 4, 1)
    peak = float(max(1, np.percentile(px, 99.9)))
    v, u = np.meshgrid((np.arange(h) + 0.5) / h * np.pi, ((np.arange(w) + 0.5) / w - 0.5) * 2 * np.pi, indexing='ij')
    x, y, z = np.sin(u) * np.sin(v), np.cos(v), -np.cos(u) * np.sin(v)
    basis = [0.282095 + 0 * x, 0.488603 * y, 0.488603 * z, 0.488603 * x, 1.092548 * x * y, 1.092548 * y * z, 0.315392 * (3 * z * z - 1), 1.092548 * x * z, 0.546274 * (x * x - y * y)]
    area = np.sin(v) * (2 * np.pi / w) * (np.pi / h)
    kernel = [np.pi] + [2.094395] * 3 + [0.785398] * 5
    capped = np.minimum(px, peak)
    irradiance = np.array([[(capped[:, :, c] * b * area).sum() * k for c in range(3)] for b, k in zip(basis, kernel)], np.float32) / peak
    out = np.ones((h, w, 4), np.float32)
    out[:, :, :3] = srgb(capped / peak)
    return out, peak, irradiance


def save_png(pixels, path):
    """Writes display-referred RGBA values, the first row at the top."""
    h, w = pixels.shape[:2]
    image = bpy.data.images.new('mpeg_sd export', w, h, alpha=True)
    try:
        image.colorspace_settings.name = 'Non-Color'
        image.pixels.foreach_set(np.flipud(pixels).astype(np.float32).reshape(-1))
        image.filepath_raw, image.file_format = path, 'PNG'
        image.save()
    finally:
        bpy.data.images.remove(image)
