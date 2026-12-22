"""Things that move: caches of vertex positions, key frames, koi, streamers, petals, water."""
import math
import os
import struct
import bpy
import numpy as np
from mathutils import Matrix, Quaternion
from kit import *
import land
import props
from arch import *

FPS = 24
CACHE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'cache')


def cache(ob, frames, step=1):
    """Plays vertex positions (frames, vertices, 3) on a mesh in a loop. The add-on saves them as a timed mesh."""
    os.makedirs(CACHE, exist_ok=True)
    frames = np.asarray(frames, '<f4')
    n, v = frames.shape[:2]
    assert v == len(ob.data.vertices), (ob.name, v, len(ob.data.vertices))
    path = os.path.join(CACHE, bpy.path.clean_name(ob.name) + '.pc2')
    with open(path, 'wb') as f:
        f.write(struct.pack('<12siiffi', b'POINTCACHE2\0', 1, v, 1.0, 1.0, n + 1))
        f.write(np.concatenate([frames, frames[:1]]).tobytes())
    a = ob.data.attributes.get('custom_normal')
    if a:
        ob.data.attributes.remove(a)
    ob.data.shade_smooth()
    m = ob.modifiers.new('Movement', 'MESH_CACHE')
    m.cache_format, m.filepath = 'PC2', path
    m.play_mode = 'CUSTOM'
    m.time_mode = 'FRAME'
    d = m.driver_add('eval_frame').driver
    d.type = 'SCRIPTED'
    d.expression = f'fmod(frame - 1, {n * step}) / {step}'
    d_ = ob.mpeg_sd
    d_.timed, d_.timed_start, d_.timed_end, d_.timed_step = True, 1, n * step + 1, step
    return m


def keys(ob, name, frames, bone=None, **values):
    """Key frames in a named action, which several objects can share."""
    act = bpy.data.actions.get(name) or bpy.data.actions.new(name)
    if not act.layers:
        act.layers.new('Layer').strips.new(type='KEYFRAME')
    slot = act.slots.new(id_type='OBJECT', name=ob.name)
    bag = act.layers[0].strips[0].channelbag(slot, ensure=True)
    for path, v in values.items():
        v = np.asarray(v, float)
        if path == 'rotation_quaternion':
            ob.rotation_mode = 'QUATERNION'
        if path == 'rotation_euler':
            ob.rotation_mode = 'XYZ'
        for i in range(v.shape[1]):
            fc = bag.fcurves.new(path, index=i)
            fc.keyframe_points.add(len(frames))
            co = np.empty(2 * len(frames), np.float32)
            co[0::2], co[1::2] = frames, v[:, i]
            fc.keyframe_points.foreach_set('co', co)
            fc.keyframe_points.foreach_set('interpolation', np.ones(len(frames), int))
            fc.update()
            fc.modifiers.new('CYCLES')
    ob.animation_data_create()
    ob.animation_data.action = act
    ob.animation_data.action_slot = slot
    return act


# ---------------------------------------------------------------- water
def water(material):
    """Surface of the pond with small waves that loop after four seconds."""
    x, y, q = land.water_cells(0.26)
    n = 48
    T_ = 2 * np.pi * np.arange(n) / n
    r = np.random.default_rng(3)
    base = np.stack([x, y, np.full_like(x, land.WATER)], 1)
    z = np.zeros((n, len(x)))
    for k in range(9):
        a = r.uniform(0, 2 * np.pi)
        l = r.uniform(0.9, 3.2)
        c = r.integers(1, 3) if l > 1.4 else r.integers(2, 4)
        ph = (x * np.cos(a) + y * np.sin(a)) * 2 * np.pi / l + r.uniform(0, 6.28)
        z += 0.0032 * l ** 0.8 * np.sin(ph[None] - T_[:, None] * c)
    for cx, cy, amp, l in ((-2.35, 6.0, 0.03, 0.62), (props.WHEEL[0], props.WHEEL[1] - 0.5, 0.016, 0.5)):  # rings where water falls
        d = np.hypot(x - cx, y - cy)
        z += amp * np.exp(-d / 1.5) * np.sin(d[None] * 2 * np.pi / l - 5 * T_[:, None])
    me = bpy.data.meshes.new('Pond')
    me.from_pydata(base.tolist(), [], q.tolist())
    uv = me.uv_layers.new(name='UVMap')
    li = np.empty(len(me.loops), int)
    me.loops.foreach_get('vertex_index', li)
    uv.uv.foreach_set('vector', (base[li][:, :2] / 2.6).astype(np.float32).reshape(-1))
    if me.polygons[0].normal.z < 0:
        me.flip_normals()
    me.materials.append(material)
    ob = bpy.data.objects.new('Pond', me)
    bpy.context.scene.collection.objects.link(ob)
    f = np.repeat(base[None], n, 0)
    f[:, :, 2] += z
    cache(ob, f, 2)
    return ob


def water_front(g):
    """Cut face of the pond at the front of the plot."""
    x = np.linspace(-12, 4, 129)
    y = np.full_like(x, -9.995)
    h = land.height(x, y)
    k = np.nonzero(h < land.WATER)[0]
    x = x[k[0]:k[-1] + 1]
    h = np.minimum(land.height(x, y[:len(x)]) + 0.0, land.WATER - 0.004)
    v = np.array([[(a, -10.045, b) for a, b in zip(x, h)], [(a, -10.045, mix(b, land.WATER, 0.5)) for a, b in zip(x, h)], [(a, -10.045, land.WATER + 0.004) for a in x]])
    c = np.array([[srgb('1c4a4a')] * len(x), [srgb('2b6a66')] * len(x), [srgb('6fb7ac')] * len(x)])
    g.add('waterside', grid(v, None, c))


def fall(g):
    """The falling water: a curtain from the cliff to the pool, and water in the flume."""
    t = np.linspace(0, 1, 15)
    top, s = V3(-2.42, 7.05, 1.72), 0.62
    prof = np.array([(-0.55, 1.80), (-0.18, 1.78), (0.0, 1.72), (0.10, 1.58), (0.17, 1.30), (0.22, 0.95), (0.27, 0.5), (0.31, 0.1), (0.34, -0.2), (0.36, -0.36)])
    p = land3(np.column_stack([prof[:, 0], 0 * prof[:, 0], prof[:, 1]]), 3)
    l = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
    u = np.linspace(-1, 1, 9)
    dirs = unit(V3(0.10, -1, 0))
    side = V3(-dirs[1], dirs[0], 0)
    v = np.array([[top * (1, 1, 0) + side * w * (0.40 + 0.10 * q / l[-1]) + dirs * (a[0] + 0.05 * (1 - w * w) + 0.03 * np.sin(w * 7 + q)) + (0, 0, a[2]) for w in u] for a, q in zip(p, l)])
    uv = np.array([[((w + 1) / 2, 1 - q / l[-1]) for w in u] for q in l])
    m = grid(v, uv.reshape(-1, 2))
    if m.n[len(m.n) // 2] @ dirs < 0:
        m = grid(v[:, ::-1], uv[:, ::-1].reshape(-1, 2))
    g.add('fall', m)


# ---------------------------------------------------------------- koi
def koi_grid(length=0.55, colors=('f4efe6', 'd9481f', '1f1c1c'), seed=0):
    """Body of a koi along +x (head first) as one mesh, and how far each vertex swings."""
    r = np.random.default_rng(seed)
    n, k = 16, 10
    t = np.linspace(0, 1, n)
    h = np.interp(t, [0, 0.05, 0.18, 0.4, 0.7, 0.86, 0.92, 1], [0.012, 0.05, 0.095, 0.115, 0.07, 0.035, 0.030, 0.02])
    w = np.interp(t, [0, 0.05, 0.18, 0.4, 0.7, 0.86, 0.92, 1], [0.014, 0.05, 0.085, 0.090, 0.05, 0.018, 0.012, 0.004])
    a = np.linspace(0, 2 * np.pi, k + 1)
    v = np.stack([np.repeat((0.5 - t)[:, None], k + 1, 1), w[:, None] * np.cos(a), h[:, None] * np.sin(a)], -1)
    g = Group('koi')
    c0, c1, c2 = (srgb(c) for c in colors)
    s = fbm(v * 5.5 + seed * 7.3, 2)
    s2 = fbm(v * 8 + 40 + seed * 3.1, 2)
    col = np.where((s > 0.05)[..., None], c1, c0)
    col = np.where((s2 > 0.30)[..., None], c2, col)
    col = np.where((v[..., 2] < -0.045)[..., None], c0, col)
    body = grid(v, None, col)
    if (body.n * (body.v - (0, 0, 0)) * (0, 1, 1)).sum() < 0:
        body = grid(v[:, ::-1], None, col[:, ::-1])
    parts = [body]

    def fin(pts, c):
        q = np.array(pts, float)
        i = grid(q, None, c)
        parts.append(i)
    lo, hi = c0 * 0.95, mix(c1, c0, 0.4)
    fin([[(-0.44, 0, 0.012), (-0.44, 0, -0.012)], [(-0.55, 0, 0.055), (-0.52, 0, -0.045)], [(-0.68, 0, 0.115), (-0.62, 0, -0.095)]], hi)
    fin([[(0.18, 0, 0.09), (0.18, 0, 0.09)], [(0.08, 0, 0.17), (0.08, 0, 0.10)], [(-0.10, 0, 0.13), (-0.10, 0, 0.09)], [(-0.18, 0, 0.09), (-0.16, 0, 0.075)]], hi)
    for s_ in (-1, 1):
        fin([[(0.28, s_ * 0.06, -0.045), (0.20, s_ * 0.07, -0.045)], [(0.22, s_ * 0.15, -0.075), (0.12, s_ * 0.14, -0.07)], [(0.14, s_ * 0.20, -0.09), (0.06, s_ * 0.165, -0.085)]], lo)
        fin([[(-0.02, s_ * 0.05, -0.07), (-0.08, s_ * 0.045, -0.065)], [(-0.10, s_ * 0.10, -0.10), (-0.14, s_ * 0.08, -0.095)]], lo)
    p = join(*parts)
    p.v = p.v * length
    return p


def swim(v, length, n=24, amp=0.11):
    """A wave that runs down the body once per loop."""
    s = np.clip(0.5 - v[:, 0] / length, 0, 1.3)
    k = amp * length * (0.10 + 0.9 * s ** 1.8)
    out = np.repeat(v[None], n, 0)
    for i in range(n):
        out[i, :, 1] += k * np.sin(2 * np.pi * (s * 0.95 - i / n))
    return out


KOI = [  # centre, size of the loop, seconds per loop, phase, direction, length, colours, depth
    ((-2.95, -5.2), (1.9, 1.5), 24, 0.0, 1, 0.62, ('f4efe6', 'd9481f', '1f1c1c'), 0.30),
    ((-6.6, -5.6), (0.8, 1.1), 24, 0.35, 1, 0.52, ('f4efe6', 'cf3a1c', 'cf3a1c'), 0.34),
    ((-3.8, -7.5), (2.0, 1.0), 24, 0.62, -1, 0.56, ('e8a020', 'f0b838', 'd98a14'), 0.28),
    ((-6.9, -8.1), (1.7, 0.8), 24, 0.15, -1, 0.48, ('26282e', '3a3d46', 'e9e4da'), 0.36),
    ((-1.5, -1.0), (0.45, 1.9), 24, 0.5, 1, 0.46, ('f4efe6', 'd9481f', 'f4efe6'), 0.32),
    ((-1.4, -4.0), (1.3, 0.9), 24, 0.4, 1, 0.50, ('f4efe6', '20222a', 'd9481f'), 0.42),
]


def koi_path(k, n):
    (cx, cy), (rx, ry), sec, ph, d, _, _, depth = KOI[k]
    q = 2 * np.pi * (d * np.arange(721) / 720 + ph)
    loop = lambda a: (cx + rx * np.cos(a) + 0.35 * rx * np.sin(2 * a + k), cy + ry * np.sin(a) + 0.25 * ry * np.cos(3 * a + k * 2) * 0.6)
    l = np.r_[0, np.cumsum(np.hypot(*(np.diff(c) for c in loop(q))))] / 720  # an even pace, a little faster where the loop is wide
    l = 0.85 * l / l[-1] + 0.15 * np.arange(721) / 720
    a = np.interp(np.arange(n + 1) / n, l, q)
    x, y = loop(a)
    z = land.WATER - depth - 0.02 * np.sin(3 * a)
    dx, dy = np.gradient(x), np.gradient(y)
    dx[0] = dx[-1] = (x[1] - x[-2]) / 2
    dy[0] = dy[-1] = (y[1] - y[-2]) / 2
    yaw = np.unwrap(np.arctan2(dy, dx))
    return np.stack([x, y, z], 1), np.stack([0 * yaw, 0 * yaw, yaw], 1)


def guide(fish, collection, spec):
    """A coarse body with four bones that swims a round and bends into the curves. The fine fish follows it (MPEG_mesh_linking)."""
    l = spec[5]
    data = bpy.data.armatures.new('Koi bones')
    arm = bpy.data.objects.new('Koi bones', data)
    collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='EDIT')
    ends, last = np.array([0.30, 0.08, -0.14, -0.36, -0.60]) * l, None
    for i in range(4):
        b = data.edit_bones.new(f'koi {i + 1}')
        b.head, b.tail, b.parent = (ends[i], 0, 0), (ends[i + 1], 0, 0), last
        b.align_roll((0, 0, 1))
        last = b
    bpy.ops.object.mode_set(mode='OBJECT')
    t = np.linspace(0, 1, 12)
    a = np.linspace(0, 2 * np.pi, 9)
    x = (0.52 - 1.25 * t) * l
    h = np.interp(t, [0, 0.15, 0.4, 0.7, 1], [0.03, 0.10, 0.14, 0.10, 0.12]) * l
    w = np.interp(t, [0, 0.15, 0.4, 0.7, 1], [0.03, 0.09, 0.12, 0.05, 0.01]) * l
    g = Group('Koi guide')
    g.add('koi', grid(np.stack([np.repeat(x[:, None], 9, 1), w[:, None] * np.cos(a), h[:, None] * np.sin(a)], -1)))
    import mats
    o = g.object(mats.get, collection)
    o.parent = arm
    o.modifiers.new('Bones', 'ARMATURE').object = arm
    v = np.array([q.co.x for q in o.data.vertices])
    mid = (ends[:-1] + ends[1:]) / 2
    for i in range(4):
        q = o.vertex_groups.new(name=f'koi {i + 1}')
        k = np.interp(v, mid[::-1], np.eye(4)[i][::-1])
        for j in np.nonzero(k > 0.001)[0]:
            q.add([int(j)], float(k[j]), 'REPLACE')
    f = np.arange(0, spec[2] * 24 + 1, 6)
    p, r = koi_path(0, len(f) - 1)
    act = keys(arm, 'koi', f + 1, location=p, rotation_euler=r)
    bag = act.layers[0].strips[0].channelbag(arm.animation_data.action_slot)
    bend = np.gradient(r[:, 2]) * 2.2  # radians per bone
    bend[0] = bend[-1] = (bend[1] + bend[-2]) / 2
    for i in range(2, 5):
        arm.pose.bones[f'koi {i}'].rotation_mode = 'XYZ'
        fc = bag.fcurves.new(f'pose.bones["koi {i}"].rotation_euler', index=2)
        for q, e in zip(f + 1, bend):
            fc.keyframe_points.insert(int(q), float(-e), options={'FAST'}).interpolation = 'LINEAR'
        fc.update()
        fc.modifiers.new('CYCLES')
    return o


# ---------------------------------------------------------------- cloth in the wind
def streamers(g, m, h, n=48):
    """Black, red and blue carp on their pole. Returns all frames."""
    rest, frames = [], []
    lines = [(3.0, '23262d', 0.30), (2.5, 'c62a22', 1.15), (2.0, '2352a0', 1.95), (1.5, '2d7d4f', 2.65)]
    d = unit(V3(0.55, 0.62, 0))
    side = V3(-d[1], d[0], 0)
    for i, (l, c, drop) in enumerate(lines):
        v, col = props.carp(l, c, i)
        p = grid(v, None, col)
        s = p.v[:, 0] / l
        rest.append((p, l, s, drop, i))
        g.add('leaf', p)
    o = (m @ np.array([0, 0, h, 1]))[:3]
    for f in range(n):
        a = 2 * np.pi * f / n
        out = []
        for p, l, s, drop, i in rest:
            q = p.v
            w = np.clip(s, 0, 1)
            sag = -0.10 * l * w ** 1.3 * (1 + 0.25 * np.sin(a + i))
            up = 0.055 * l * w * np.sin(2 * np.pi * 1.1 * s - 2 * a + i * 1.3)
            lat = 0.085 * l * w * np.sin(2 * np.pi * 0.9 * s - a * 2 + i * 2.1) + 0.03 * l * w * np.sin(2 * np.pi * 2.1 * s - 3 * a + i)
            breathe = 1 + 0.05 * np.sin(2 * np.pi * 1.5 * s - 3 * a + i)
            y, z = q[:, 1] * breathe + lat, q[:, 2] * breathe + sag + up
            out.append(o - (0, 0, drop) + d * (q[:, 0:1] + 0.09) + side * y[:, None] + V3(0, 0, 1) * z[:, None])
        frames.append(np.concatenate(out))
    return np.array(frames)


def curtain(g, m, n=48):
    """Shop curtain. Returns all frames."""
    rest = []
    for i, v in enumerate(props.noren()):
        c = srgb('1f3f73')
        k = np.broadcast_to(c, v.shape).copy()
        # white cherry blossom on each strip
        cx, cz = v[0, :, 0].mean(), -0.33
        u = v.reshape(-1, 3)
        p = grid(v[::-1], None, k)
        rest.append((p, i))
        g.add('cloth2', p)
    frames = []
    for f in range(n):
        a = 2 * np.pi * f / n
        out = []
        for p, i in rest:
            q = p.v.copy()
            w = np.clip(-q[:, 2] / 0.62, 0, 1)
            q[:, 1] += w ** 1.4 * (0.05 * np.sin(a + i * 0.8 + q[:, 0] * 2) + 0.022 * np.sin(2 * a - w * 3 + i * 1.7) - 0.03)
            q[:, 2] += 0.012 * w * np.abs(np.sin(a + i))
            out.append(q @ m[:3, :3].T + m[:3, 3])
        frames.append(np.concatenate(out))
    return np.array(frames)


# ---------------------------------------------------------------- petals and fireflies in the air
def petals(g, clouds, count=170, n=240, seed=5):
    """Petals that fall from the crowns, drift with the wind and land after ten seconds."""
    r = np.random.default_rng(seed)
    a = []
    for i in range(count):
        q = clouds[r.integers(0, len(clouds))]
        a.append(q[r.integers(0, len(q))])
    a = np.array(a)
    low = np.maximum(land.height(a[:, 0] + 1.7, a[:, 1] + 0.5), land.WATER)
    fallh = a[:, 2] - low
    ph = r.random(count)
    size = r.uniform(0.020, 0.034, count)
    ax = unit(r.normal(size=(count, 3)))
    b = unit(np.cross(ax, r.normal(size=(count, 3))))
    om = r.integers(2, 6, count) * r.choice([-1, 1], count)
    corner = np.array([(-1, -0.7), (1, -0.7), (0.8, 0.8), (-0.8, 0.8)])
    frames = []
    for f in range(n):
        t = (f / n + ph) % 1
        s = np.minimum(1, t * 1.12)
        drift = 1.9 * s
        p = np.column_stack([a[:, 0] + drift + 0.22 * np.sin(2 * np.pi * (2 * t + ph * 7)), a[:, 1] + 0.6 * s + 0.22 * np.cos(2 * np.pi * (2 * t + ph * 3)), a[:, 2] - fallh * s + 0.012])
        w = 2 * np.pi * om * t * (s < 1) + (s >= 1) * 0
        c, sn = np.cos(w)[:, None], np.sin(w)[:, None]
        n_ = np.cross(ax, b)
        e = b * c + n_ * sn
        k = np.minimum(1, np.minimum(t * 18, (1 - t) * 18))
        out = p[:, None] + (ax[:, None] * corner[None, :, :1] + e[:, None] * corner[None, :, 1:]) * (size * k)[:, None, None]
        frames.append(out.reshape(-1, 3))
    c = np.repeat(mix(srgb('f6b9cb'), srgb('fff0f3'), r.random((count, 1))), 4, 0)
    g.add('leaf', Part(frames[0], np.arange(4 * count).reshape(count, 4), np.tile((0, 0, 1.0), (4 * count, 1)), None, c))
    return np.array(frames)


def fireflies(g, n=240, count=34, seed=8):
    r = np.random.default_rng(seed)
    v = np.array([(1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)], float) * 0.014
    f = np.array([(0, 2, 4), (2, 1, 4), (1, 3, 4), (3, 0, 4), (2, 0, 5), (1, 2, 5), (3, 1, 5), (0, 3, 5)])
    places = [(-9.4, -5.0, 1.6), (0.3, -5.5, 1.3), (-3.0, 4.6, 1.2), (-10.3, 3.4, 1.4), (1.6, -8.2, 1.2), (-5.4, 3.0, 1.0)]
    o = np.array([V3(*places[i % len(places)][:2], 0) + (*(r.normal(size=2) * places[i % len(places)][2]), r.uniform(0.35, 1.6)) for i in range(count)])
    o[:, 2] += np.maximum(land.height(o[:, 0], o[:, 1]), land.WATER)
    w = r.integers(1, 4, (count, 3))
    ph = r.uniform(0, 6.28, (count, 3))
    amp = r.uniform(0.25, 0.7, (count, 3)) * (1, 1, 0.45)
    bl = r.integers(2, 5, count)
    frames = []
    for i in range(n):
        a = 2 * np.pi * i / n
        p = o + amp * np.sin(a * w + ph)
        k = smooth(-0.35, 0.5, np.sin(a * bl + ph[:, 0]))
        frames.append((p[:, None] + v[None] * k[:, None, None]).reshape(-1, 3))
    q = join(*[Part(frames[0][i * 6:i * 6 + 6], f, unit(v), None, (1, 1, 1)) for i in range(count)])
    g.add('firefly', q)
    return np.array(frames)
