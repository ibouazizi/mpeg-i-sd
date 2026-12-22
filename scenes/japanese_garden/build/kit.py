"""Small modelling kit: every part is a triangle/quad soup with its own normals, UVs and vertex colours, merged per material."""
import math
import numpy as np

rng = np.random.default_rng(7)
V3 = lambda *a: np.array(a, float)


# ---------------------------------------------------------------- noise
_P = np.random.default_rng(3).permutation(4096)
_G = np.random.default_rng(5).normal(size=(4096, 3))
_G /= np.linalg.norm(_G, axis=1, keepdims=True)


def _hash(i, j, k):
    return _P[(_P[(_P[i & 4095] + j) & 4095] + k) & 4095]


def noise(p, period=None):
    """Gradient noise in about -1..1 at points of shape (..., 3). `period` makes it repeat."""
    p = np.asarray(p, float)
    i = np.floor(p).astype(int)
    f = p - i
    u = f * f * f * (f * (f * 6 - 15) + 10)
    out = 0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                q = i + (a, b, c)
                if period is not None:
                    q = q % np.asarray(period)
                g = _G[_hash(q[..., 0], q[..., 1], q[..., 2])]
                w = np.where(a, u[..., 0], 1 - u[..., 0]) * np.where(b, u[..., 1], 1 - u[..., 1]) * np.where(c, u[..., 2], 1 - u[..., 2])
                out = out + w * np.einsum('...k,...k', g, f - (a, b, c))
    return out * 1.6


def fbm(p, octaves=4, gain=0.5, period=None):
    p = np.asarray(p, float)
    s, a, t = 0, 1, 0
    for o in range(octaves):
        s = s + a * noise(p * 2 ** o + 17.3 * o * (period is None), None if period is None else np.asarray(period) * 2 ** o)
        t += a
        a *= gain
    return s / t


def smooth(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    return a + (b - a) * t


# ---------------------------------------------------------------- transforms
def T(x=0, y=0, z=0):
    m = np.eye(4)
    m[:3, 3] = x, y, z
    return m


def S(x, y=None, z=None):
    return np.diag([x, x if y is None else y, x if z is None else z, 1.0])


def R(axis, deg):
    a = math.radians(deg)
    c, s = math.cos(a), math.sin(a)
    m = np.eye(4)
    i, j = {'x': (1, 2), 'y': (2, 0), 'z': (0, 1)}[axis]
    m[i, i] = m[j, j] = c
    m[i, j], m[j, i] = -s, s
    return m


def frame(o, x, y, z):
    m = np.eye(4)
    m[:3, 0], m[:3, 1], m[:3, 2], m[:3, 3] = x, y, z, o
    return m


def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def srgb(h, k=1.0):
    """Hex colour to linear."""
    c = np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)])
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4) * k


# ---------------------------------------------------------------- parts
class Part:
    __slots__ = ('v', 'n', 'uv', 'c', 'f')

    def __init__(self, v, f, n=None, uv=None, c=(1, 1, 1)):
        self.v = np.asarray(v, float).reshape(-1, 3)
        f = np.asarray(f, int)
        self.f = np.column_stack([f, -np.ones(len(f), int)]) if f.shape[1] == 3 else f
        self.n = normals(self.v, self.f) if n is None else np.asarray(n, float).reshape(-1, 3)
        self.uv = np.zeros((len(self.v), 2)) if uv is None else np.asarray(uv, float).reshape(-1, 2)
        self.c = np.broadcast_to(np.asarray(c, float), (len(self.v), 3)).copy()

    def at(self, m):
        m = np.asarray(m)
        a = m[:3, :3]
        it = np.linalg.inv(a).T
        p = Part.__new__(Part)
        p.v = self.v @ a.T + m[:3, 3]
        p.n = unit(self.n @ it.T)
        p.uv, p.c = self.uv, self.c
        p.f = self.f if np.linalg.det(a) > 0 else flip(self.f)
        return p

    def tint(self, c):
        p = Part.__new__(Part)
        p.v, p.n, p.uv, p.f = self.v, self.n, self.uv, self.f
        p.c = self.c * np.asarray(c, float)
        return p

    @property
    def tris(self):
        return int((self.f[:, 3] >= 0).sum() + len(self.f))


def flip(f):
    q = f[:, 3] >= 0
    g = f.copy()
    g[q] = f[q][:, ::-1]
    g[~q, :3] = f[~q][:, 2::-1]
    return g


def normals(v, f):
    a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    q = f[:, 3] >= 0
    n = np.cross(b - a, c - a)
    if q.any():
        n[q] = np.cross(v[f[q, 2]] - a[q], v[f[q, 3]] - b[q])
    out = np.zeros_like(v)
    for k in range(3):
        np.add.at(out, f[:, k], n)
    np.add.at(out, f[q, 3], n[q])
    return unit(out)


def join(*parts):
    parts = [p for x in parts for p in (x if isinstance(x, (list, tuple)) else [x])]
    o = np.cumsum([0] + [len(p.v) for p in parts])
    q = Part.__new__(Part)
    q.v, q.n, q.uv, q.c = (np.concatenate([getattr(p, k) for p in parts]) for k in ('v', 'n', 'uv', 'c'))
    q.f = np.concatenate([np.where(p.f >= 0, p.f + s, -1) for p, s in zip(parts, o)])
    return q


def flat(v, f, uv=None, c=(1, 1, 1)):
    """Faces that do not share vertices, for hard edges."""
    f = np.asarray(f, int)
    v = np.asarray(v, float)
    k = f.shape[1]
    vv = v[f.reshape(-1)]
    ff = np.arange(len(vv)).reshape(-1, k)
    cc = np.asarray(c, float)
    return Part(vv, ff, None, None if uv is None else np.asarray(uv)[f.reshape(-1)], cc[f.reshape(-1)] if cc.ndim == 2 else c)


_AX = [(0, 1, 2), (1, 2, 0), (2, 0, 1)]


def box(size, bevel=0.0, c=(1, 1, 1), grain=None, tile=1.0, offset=None):
    """Box around the origin. The UVs run in metres with u along the grain, which defaults to the longest side."""
    s = np.asarray(size, float) / 2
    g = int(np.argmax(s)) if grain is None else grain
    b = min(bevel, s.min() * 0.9)
    v, n, uv = [], [], []
    o = rng.random(2) * 7 if offset is None else np.asarray(offset)
    for a, p, q in _AX:
        for d in (1, -1):
            for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                w = np.zeros(3)
                w[a], w[p], w[q] = d * s[a], x * (s[p] - b), y * (s[q] - b)
                v.append(w)
                m = np.zeros(3)
                m[a] = d
                n.append(m)
                uv.append((w[p], w[q]) if p == g else (w[q], w[p]) if q == g else (w[p], w[q]))
    f = [[4 * i + (k if i % 2 == 0 else 3 - k) for k in range(4)] for i in range(6)]
    if b > 0:
        v = np.array(v)
        near = lambda i, sx: None
        # vertex index by face and corner signs
        idx = {}
        for i in range(24):
            a, p, q = _AX[i // 8]
            d = 1 if (i // 4) % 2 == 0 else -1
            sg = np.zeros(3, int)
            sg[a], sg[p], sg[q] = d, np.sign(v[i][p]) or 1, np.sign(v[i][q]) or 1
            idx[(a, tuple(sg))] = i
        for a, p, q in _AX:  # edges along axis a, between faces p and q
            for dp in (1, -1):
                for dq in (1, -1):
                    def key(x):
                        r = [0, 0, 0]
                        r[a], r[p], r[q] = x, dp, dq
                        return tuple(r)
                    e = [idx[(p, key(-1))], idx[(p, key(1))], idx[(q, key(1))], idx[(q, key(-1))]]
                    f.append(e if dp * dq < 0 else e[::-1])
        for sx in (1, -1):
            for sy in (1, -1):
                for sz in (1, -1):
                    k = (sx, sy, sz)
                    e = [idx[(0, k)], idx[(1, k)], idx[(2, k)], -1]
                    f.append(e if sx * sy * sz > 0 else [e[2], e[1], e[0], -1])
    return Part(v, f, n, np.array(uv) / tile + o, c)


def beam(a, b, w, h=None, bevel=0.0, c=(1, 1, 1), up=(0, 0, 1), tile=1.0):
    """Box from a to b with width w and height h."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = b - a
    l = np.linalg.norm(d)
    x = d / l
    up = np.asarray(up, float)
    if abs(x @ up) > 0.999:
        up = V3(0, 1, 0)
    y = unit(np.cross(up, x))
    return box((l, w, h or w), bevel, c, 0, tile).at(frame((a + b) / 2, x, y, np.cross(x, y)))


def tube(path, radius, seg=8, caps=True, c=(1, 1, 1), tile=1.0, twist=0.0, closed=False, squash=1.0):
    """Tube along a path. The radius may vary, and `c` may hold one colour per point."""
    p = np.asarray(path, float)
    m = len(p)
    r = np.broadcast_to(np.asarray(radius, float), (m,))
    t = unit(np.gradient(p, axis=0)) if not closed else unit(np.roll(p, -1, 0) - np.roll(p, 1, 0))
    ref = V3(0, 0, 1) if abs(t[0][2]) < 0.9 else V3(1, 0, 0)
    x = unit(np.cross(ref, t[0]))
    xs = [x]
    for i in range(1, m):
        x = unit(x - t[i] * (x @ t[i]))
        xs.append(x)
    xs = np.array(xs)
    ys = np.cross(t, xs)
    a = np.linspace(0, 2 * np.pi, seg + 1)
    ang = a[None] + np.arange(m)[:, None] * twist
    dirs = xs[:, None] * np.cos(ang)[..., None] + ys[:, None] * np.sin(ang)[..., None] * squash
    v = p[:, None] + dirs * r[:, None, None]
    slope = np.gradient(r) / np.maximum(np.linalg.norm(np.gradient(p, axis=0), axis=1), 1e-9)
    n = unit(dirs - t[:, None] * slope[:, None, None])
    l = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    uv = np.stack(np.broadcast_arrays(l[:, None] / tile, a[None] / (2 * np.pi) * max(1, round(2 * np.pi * r.mean() / tile * 2)) * 0.5), -1)
    col = np.asarray(c, float)
    col = np.repeat(col[:, None], seg + 1, 1) if col.ndim == 2 else np.broadcast_to(col, (m, seg + 1, 3))
    q = _grid(m, seg + 1)
    if closed:
        k = np.arange(seg)
        b0 = (m - 1) * (seg + 1)
        q = np.concatenate([q, np.stack([b0 + k, b0 + k + 1, k + 1, k], 1)[:, ::-1][:, ::-1]])
    out = [Part(v, q, n, uv, col.reshape(-1, 3))]
    if caps and not closed:
        for i, s in ((0, -1), (m - 1, 1)):
            if r[i] < 1e-4:
                continue
            ring = v[i, :-1]
            f = [[0, k + 1, (k + 1) % seg + 1] for k in range(seg)]
            f = np.array(f) if s > 0 else np.array(f)[:, ::-1]
            out.append(Part(np.vstack([p[i], ring]), f, np.tile(t[i] * s, (seg + 1, 1)), np.vstack([[0, 0], dirs[i, :-1] @ np.stack([xs[i], ys[i]], 1) * r[i] / tile]), col[i, 0]))
    return join(out)


def _grid(m, n):
    i, j = np.meshgrid(np.arange(m - 1), np.arange(n - 1), indexing='ij')
    a = (i * n + j).reshape(-1)
    return np.stack([a, a + 1, a + n + 1, a + n], 1)[:, ::-1][:, [3, 2, 1, 0]]


def grid(v, uv=None, c=(1, 1, 1), n=None):
    """Smooth surface from points of shape (m, n, 3)."""
    v = np.asarray(v, float)
    m, k = v.shape[:2]
    col = np.asarray(c, float)
    return Part(v, _grid(m, k), n, uv, col.reshape(-1, 3) if col.ndim == 3 else c)


def pole(r, h, seg=9, c=(1, 1, 1), z=0.0, top=None):
    """Upright round post with the grain along it."""
    return tube([(0, 0, z), (0, 0, h)], [r, r if top is None else top], seg, True, c)


def lathe(profile, seg=16, c=(1, 1, 1), tile=1.0, crease=35, start=0.0, sides=None):
    """Turned shape from (radius, height) pairs going up. `sides` makes flat facets, such as a hexagon."""
    p = np.asarray(profile, float)
    k = sides or seg
    parts = []
    # split where the profile bends sharply
    d = np.diff(p, axis=0)
    a = np.degrees(np.arctan2(d[:, 1], d[:, 0]))
    cuts = [0] + [i + 1 for i in range(len(a) - 1) if abs((a[i + 1] - a[i] + 180) % 360 - 180) > crease] + [len(p) - 1]
    ang = np.linspace(0, 2 * np.pi, k + 1) + start
    ln = np.concatenate([[0], np.cumsum(np.linalg.norm(d, axis=1))])
    for s, e in zip(cuts[:-1], cuts[1:]):
        q = p[s:e + 1]
        g = np.gradient(q, axis=0) if len(q) > 2 else np.tile(q[1] - q[0], (2, 1))
        nr = unit(np.stack([g[:, 1], -g[:, 0]], 1))
        v = np.stack([q[:, 0:1] * np.cos(ang), q[:, 0:1] * np.sin(ang), np.repeat(q[:, 1:2], k + 1, 1)], -1)
        n = np.stack([nr[:, 0:1] * np.cos(ang), nr[:, 0:1] * np.sin(ang), np.repeat(nr[:, 1:2], k + 1, 1)], -1)
        uv = np.stack(np.broadcast_arrays(ang[None] / (2 * np.pi) * max(1, round(2 * np.pi * p[:, 0].max() / tile)), ln[s:e + 1, None] / tile), -1)
        f = _grid(e - s + 1, k + 1)
        if sides:
            for j in range(k):
                vv = v[:, j:j + 2]
                parts.append(Part(vv, _grid(e - s + 1, 2), None, uv[:, j:j + 2], c))
        else:
            parts.append(Part(v, f, n, uv, c))
    return join(parts)


def extrude(poly, depth, c=(1, 1, 1), tile=1.0, holes=()):
    """Polygon in the xy plane, pushed along z from -depth/2 to depth/2."""
    from mathutils import Vector
    from mathutils.geometry import tessellate_polygon
    loops = [np.asarray(poly, float)] + [np.asarray(h, float) for h in holes]
    if area(loops[0]) < 0:
        loops[0] = loops[0][::-1]
    pts = np.concatenate(loops)
    tri = np.array(tessellate_polygon([[Vector((x, y, 0)) for x, y in l] for l in loops]))
    a = pts[tri]
    s = (a[:, 1, 0] - a[:, 0, 0]) * (a[:, 2, 1] - a[:, 0, 1]) - (a[:, 1, 1] - a[:, 0, 1]) * (a[:, 2, 0] - a[:, 0, 0])
    tri[s < 0] = tri[s < 0][:, ::-1]
    z = depth / 2
    top = Part(np.column_stack([pts, np.full(len(pts), z)]), tri, np.tile((0, 0, 1.), (len(pts), 1)), pts / tile, c)
    bot = Part(np.column_stack([pts, np.full(len(pts), -z)]), tri[:, ::-1], np.tile((0, 0, -1.), (len(pts), 1)), pts / tile, c)
    side = []
    for k, l in enumerate(loops):
        if k and area(l) > 0:
            l = l[::-1]
        nxt = np.roll(l, -1, 0)
        m = len(l)
        d = unit(nxt - l)
        nn = np.stack([d[:, 1], -d[:, 0]], 1)
        # soften gentle corners
        prev = np.roll(nn, 1, 0)
        n0 = np.where((nn * prev).sum(1, keepdims=True) > 0.8, unit(nn + prev), nn)
        n1 = np.roll(np.where((nn * prev).sum(1, keepdims=True) > 0.8, unit(nn + prev), prev), -1, 0)
        ln = np.concatenate([[0], np.cumsum(np.linalg.norm(nxt - l, axis=1))])
        v = np.concatenate([np.column_stack([l, np.full(m, -z)]), np.column_stack([nxt, np.full(m, -z)]), np.column_stack([nxt, np.full(m, z)]), np.column_stack([l, np.full(m, z)])])
        nrm = np.concatenate([np.column_stack([q, np.zeros(m)]) for q in (n0, n1, n1, n0)])
        uv = np.concatenate([np.column_stack([ln[:-1], np.zeros(m)]), np.column_stack([ln[1:], np.zeros(m)]), np.column_stack([ln[1:], np.full(m, depth)]), np.column_stack([ln[:-1], np.full(m, depth)])]) / tile
        i = np.arange(m)
        side.append(Part(v, np.stack([i, i + m, i + 2 * m, i + 3 * m], 1), nrm, uv, c))
    return join(top, bot, side)


def area(p):
    x, y = p[:, 0], p[:, 1]
    return 0.5 * np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y)


_ICO = {}


def icosphere(sub):
    if sub in _ICO:
        return _ICO[sub]
    t = (1 + 5 ** 0.5) / 2
    v = [(-1, t, 0), (1, t, 0), (-1, -t, 0), (1, -t, 0), (0, -1, t), (0, 1, t), (0, -1, -t), (0, 1, -t), (t, 0, -1), (t, 0, 1), (-t, 0, -1), (-t, 0, 1)]
    f = [(0, 11, 5), (0, 5, 1), (0, 1, 7), (0, 7, 10), (0, 10, 11), (1, 5, 9), (5, 11, 4), (11, 10, 2), (10, 7, 6), (7, 1, 8),
         (3, 9, 4), (3, 4, 2), (3, 2, 6), (3, 6, 8), (3, 8, 9), (4, 9, 5), (2, 4, 11), (6, 2, 10), (8, 6, 7), (9, 8, 1)]
    v = [unit(np.array(x, float)) for x in v]
    for _ in range(sub):
        mid, g = {}, []

        def m(a, b):
            k = (min(a, b), max(a, b))
            if k not in mid:
                mid[k] = len(v)
                v.append(unit(v[a] + v[b]))
            return mid[k]
        for a, b, c in f:
            x, y, z = m(a, b), m(b, c), m(c, a)
            g += [(a, x, z), (b, y, x), (c, z, y), (x, y, z)]
        f = g
    _ICO[sub] = np.array(v), np.array(f)
    return _ICO[sub]


def boxuv(v, n, tile=1.0):
    a = np.abs(n).argmax(1)
    uv = np.where((a == 0)[:, None], v[:, [1, 2]], np.where((a == 1)[:, None], v[:, [0, 2]], v[:, [0, 1]]))
    return uv / tile


def rock(size, seed, sub=3, cuts=7, rough=0.16, c=(1, 1, 1), moss=0.0, tile=1.6, mosscol=(0.30, 0.42, 0.13)):
    """Boulder: a sphere cut by planes and broken up with noise. Moss grows where it looks up."""
    r = np.random.default_rng(seed)
    d, f = icosphere(sub)
    rad = np.full(len(d), 1.0)
    for _ in range(cuts * 2):
        n = unit(r.normal(size=3) * (1, 1, 1.25))
        h = r.uniform(0.60, 0.86)
        k = d @ n
        rad = np.minimum(rad, np.where(k > 1e-3, h / np.maximum(k, 1e-3), 9))
    o = r.random(3) * 50
    rad *= 1 + rough * 0.75 * fbm(d * 1.7 + o, 3) + 0.05 * (1 - 2 * np.abs(fbm(d * 3.4 + o, 2)))
    v = d * rad[:, None] * np.asarray(size, float) / 2
    n = normals(v, np.column_stack([f, -np.ones(len(f), int)]))
    col = np.asarray(c, float) * (1 + 0.22 * fbm(d * 2.3 + o, 3))[:, None]
    if moss:
        w = smooth(0.35, 0.8, n[:, 2] + 0.55 * fbm(d * 2.6 + o + 9, 3)) * moss
        col = mix(col, np.asarray(mosscol) * (1 + 0.5 * fbm(d * 9 + o, 2))[:, None], w[:, None])
    # box projection needs seams, so split by dominant axis of each face
    fn = n[f].mean(1)
    ax = np.abs(fn).argmax(1)
    parts = []
    for a in range(3):
        g = f[ax == a]
        if not len(g):
            continue
        used, inv = np.unique(g, return_inverse=True)
        p, q = [(1, 2), (0, 2), (0, 1)][a]
        parts.append(Part(v[used], inv.reshape(-1, 3), n[used], np.stack([v[used][:, p], v[used][:, q]], 1) / tile + r.random(2), np.clip(col[used], 0, 4)))
    return join(parts)


# ---------------------------------------------------------------- collecting parts and making Blender meshes
class Group:
    """Parts sorted by material, which become one object."""

    def __init__(self, name):
        self.name = name
        self.parts = {}

    def add(self, mat, *parts, m=None, c=None):
        for p in parts:
            for q in (p if isinstance(p, (list, tuple)) else [p]):
                if m is not None:
                    q = q.at(m)
                if c is not None:
                    q = q.tint(c)
                self.parts.setdefault(mat, []).append(q)
        return self

    def merge(self, other, m=None):
        for k, l in other.parts.items():
            self.add(k, l, m=m)
        return self

    @property
    def tris(self):
        return sum(p.tris for l in self.parts.values() for p in l)

    def object(self, materials, collection=None, origin=None):
        import bpy
        mats = list(self.parts)
        whole = [join(self.parts[k]) for k in mats]
        me = bpy.data.meshes.new(self.name)
        fill(me, whole, origin)
        for k in mats:
            me.materials.append(materials(k) if callable(materials) else materials[k])
        ob = bpy.data.objects.new(self.name, me)
        if origin is not None:
            ob.location = origin
        (collection or bpy.context.scene.collection).objects.link(ob)
        return ob


def fill(me, parts, origin=None):
    all_ = join(parts)
    v = all_.v - (0 if origin is None else np.asarray(origin))
    f = all_.f
    quad = f[:, 3] >= 0
    size = np.where(quad, 4, 3)
    start = np.concatenate([[0], np.cumsum(size)[:-1]])
    loops = f.reshape(-1)[f.reshape(-1) >= 0]
    me.vertices.add(len(v))
    me.vertices.foreach_set('co', v.astype(np.float32).reshape(-1))
    me.loops.add(len(loops))
    me.loops.foreach_set('vertex_index', loops.astype(np.int32))
    me.polygons.add(len(f))
    me.polygons.foreach_set('loop_start', start.astype(np.int32))
    me.polygons.foreach_set('material_index', np.repeat(np.arange(len(parts)), [len(p.f) for p in parts]).astype(np.int32))
    me.polygons.foreach_set('use_smooth', np.ones(len(f), bool))
    uv = me.uv_layers.new(name='UVMap')
    uv.uv.foreach_set('vector', all_.uv[loops].astype(np.float32).reshape(-1))
    col = me.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
    col.data.foreach_set('color', np.column_stack([np.clip(all_.c, 0, 1), np.ones(len(v))]).astype(np.float32).reshape(-1))
    me.update(calc_edges=True)
    me.normals_split_custom_set_from_vertices(all_.n.astype(np.float32))
    return me


def text(string, size, depth=0.01, font=None, c=(1, 1, 1), vertical=False):
    """Raised lettering in the xy plane, centred on the origin."""
    import bpy
    cu = bpy.data.curves.new('t', 'FONT')
    if font:
        cu.font = bpy.data.fonts.load(font, check_existing=True)
    cu.body = '\n'.join(string) if vertical else string
    cu.size = size
    cu.extrude = depth / 2
    cu.align_x = 'CENTER'
    cu.space_line = 0.92 if vertical else 1
    cu.resolution_u = 3
    ob = bpy.data.objects.new('t', cu)
    me = bpy.data.meshes.new_from_object(ob)
    v = np.zeros(len(me.vertices) * 3)
    me.vertices.foreach_get('co', v)
    v = v.reshape(-1, 3)
    me.calc_loop_triangles()
    f = np.zeros(len(me.loop_triangles) * 3, int)
    me.loop_triangles.foreach_get('vertices', f)
    v = v - (v.max(0) + v.min(0)) / 2
    p = flat(v, f.reshape(-1, 3), c=c)
    bpy.data.objects.remove(ob)
    bpy.data.curves.remove(cu)
    bpy.data.meshes.remove(me)
    return p
