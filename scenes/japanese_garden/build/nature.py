"""Trees, plants and rocks."""
import math
import numpy as np
from kit import *
import land
from arch import STONE, land3, jit

SUN = unit(V3(-0.75, -0.59, 0.29))
AVOID = [(1.4, 1.3, 10.5, 8.3), (-0.3, 3.2, 2.6, 6.3), (9.6, -2.3, 12.4, 0.5), (-10.7, 4.5, -5.9, 9.4)]


def free(x, y, margin=0.0):
    m = land.grass_mask(x, y) > margin
    for x0, y0, x1, y1 in AVOID:
        m &= ~((x > x0) & (x < x1) & (y > y0) & (y < y1))
    return m & (np.abs(x) < 12.85) & (np.abs(y) < 9.85)


# ---------------------------------------------------------------- branching
def grow(start, trunk, crown, seed, step=0.16, reach=1.1, kill=0.32, n=700, lean=(0, 0, 0.0), steps=140):
    """Space colonisation: branches grow towards points scattered in the crown. Returns nodes and parents."""
    r = np.random.default_rng(seed)
    pts = []
    for c, s in crown:
        q = r.normal(size=(n, 3))
        q = unit(q) * (r.random((n, 1)) ** 0.45)
        pts.append(np.asarray(c) + q * np.asarray(s))
    pts = np.concatenate(pts)
    nodes = [np.asarray(start, float)]
    par = [-1]
    for p in land3(np.vstack([start, trunk]), 7)[1:]:
        nodes.append(np.asarray(p, float))
        par.append(len(nodes) - 2)
    alive = np.ones(len(pts), bool)
    for _ in range(steps):
        if not alive.any():
            break
        P = np.array(nodes)
        a = pts[alive]
        d = np.linalg.norm(a[:, None] - P[None], axis=2)
        near = d.argmin(1)
        dist = d[np.arange(len(a)), near]
        ok = dist < reach * (1 + 2 * (_ < 12))
        if not ok.any():
            break
        for i in np.unique(near[ok]):
            v = unit((a[ok & (near == i)] - P[i])).sum(0)
            v = unit(unit(v) + r.normal(size=3) * 0.22 + np.asarray(lean))
            q = P[i] + v * step
            if min(np.linalg.norm(np.array(nodes) - q, axis=1)) < step * 0.45:
                continue
            nodes.append(q)
            par.append(int(i))
        P = np.array(nodes)
        idx = np.where(alive)[0]
        for k in range(0, len(idx), 400):
            j = idx[k:k + 400]
            alive[j] = np.linalg.norm(pts[j][:, None] - P[None], axis=2).min(1) > kill
    return np.array(nodes), np.array(par)


def limbs(g, nodes, par, tip=0.007, power=2.35, base=None, c=srgb('5e4638'), mat='bark', least=0.0, flare=0.0):
    """Tubes along the branches, thick enough to carry what is above them."""
    n = len(nodes)
    kids = [[] for _ in range(n)]
    for i, p in enumerate(par):
        if p >= 0:
            kids[p].append(i)
    w = np.zeros(n)
    for i in range(n - 1, -1, -1):
        w[i] = tip ** power + sum(w[k] for k in kids[i])
    rad = w ** (1 / power)
    if base:
        rad *= 1 + (base / rad[0] - 1) * smooth(rad[0] * 0.05, rad[0], rad)
    seen = []
    stack = [(0, None)]
    while stack:
        i, before = stack.pop()
        chain = [i] if before is None else [before, i]
        while kids[i]:
            k = max(kids[i], key=lambda q: w[q])
            for q in kids[i]:
                if q != k:
                    stack.append((q, i))
            i = k
            chain.append(i)
        seen.append(chain)
    for ch in seen:
        if len(ch) < 2:
            continue
        p, r = nodes[ch].copy(), rad[ch].copy()
        if ch[0] != 0:
            r[0] = min(r[0], r[1] * 1.15)
        if r.max() < least:
            continue
        r[-1] *= 0.4
        if ch[0] == 0 and flare:
            r *= 1 + flare * np.exp(-np.linalg.norm(p - p[0], axis=1) / 0.22)
        if len(p) > 4 and r.max() < 0.05:
            keep = np.unique(np.r_[0:len(p):2, len(p) - 1])
            p, r = p[keep], r[keep]
        seg = 12 if r.max() > 0.09 else 7 if r.max() > 0.03 else 4
        if seg == 12:
            p = p + 0.018 * np.stack([noise(p * 3 + k) for k in (1, 20, 40)], 1) * np.minimum(1, np.arange(len(p)) / 2)[:, None]
        g.add(mat, tube(p, r, seg, seg > 4, c, tile=0.9))
    return rad


def cards(g, mat, p, size, center=None, cells=None, seed=0, up=0.0, col=None, spread=1.0, axis=None):
    """Crossed at random: leaf pictures with normals that follow the shape of the crown."""
    r = np.random.default_rng(seed)
    p = np.asarray(p, float)
    n = len(p)
    out = unit(p - np.asarray(center)) if center is not None else np.tile((0, 0, 1.), (n, 1))
    z = unit(out * (1 - spread) + r.normal(size=(n, 3)) * spread + (0, 0, up))
    x = unit(np.cross(z, r.normal(size=(n, 3))))
    if axis is not None:  # keep the picture upright
        a = np.broadcast_to(np.asarray(axis, float), (n, 3))
        x = unit(np.cross(a, z))
    y = np.cross(z, x)
    s = np.broadcast_to(np.asarray(size, float), (n,))[:, None] / 2
    v = np.stack([p - x * s - y * s, p + x * s - y * s, p + x * s + y * s, p - x * s + y * s], 1)
    uv = np.broadcast_to(np.array([(0, 0), (1, 0), (1, 1), (0, 1)], float), (n, 4, 2)).copy()
    if cells:
        k = r.integers(0, 4, n)
        uv = uv / 2 + 0.5 * np.stack([k % 2, k // 2], 1)[:, None]
    nn = np.repeat(unit(out + (0, 0, 0.45))[:, None], 4, 1)
    c = np.ones((n, 3)) if col is None else np.asarray(col, float)
    c = np.repeat(np.broadcast_to(c, (n, 3))[:, None], 4, 1)
    g.add(mat, Part(v, np.arange(4 * n).reshape(n, 4), nn, uv, c.reshape(-1, 3)))


# ---------------------------------------------------------------- cherry trees
def shade(p, dens=0.55, cell=0.16):
    """Light that reaches points inside a crown: sun through the blossoms, and sky."""
    lo = p.min(0) - 1.2
    q = ((p - lo) / cell).astype(int)
    dim = q.max(0) + 10
    grid_ = np.zeros(dim, np.float32)
    np.add.at(grid_, tuple(q.T), 1.0)
    grid_ = np.minimum(grid_ / max(1.0, np.percentile(grid_[grid_ > 0], 70)), 1.5)

    def ray(d, steps=9):
        a = 0
        for i in range(1, steps + 1):
            j = np.clip(((p + d * cell * 1.3 * i - lo) / cell).astype(int), 0, np.array(dim) - 1)
            a = a + grid_[tuple(j.T)]
        return np.exp(-dens * a)
    sky = sum(ray(unit(V3(*d))) for d in ((0, 0, 1), (0.8, 0, 0.6), (-0.8, 0, 0.6), (0, 0.8, 0.6), (0, -0.8, 0.6))) / 5
    return ray(SUN), sky


def cherry(g, x, y, seed, h=4.6, crown=1.9, lean=(0.0, 0.0), cloud=11000, count=1500, base=0.17):
    """Trunk and branches, flower sprites, and points for a cloud of Gaussian splats."""
    r = np.random.default_rng(seed)
    z0 = float(land.height(x, y)) - 0.12
    o = V3(x, y, z0)
    t1 = o + (lean[0] * 0.35 + r.uniform(-0.1, 0.1), lean[1] * 0.35 + r.uniform(-0.1, 0.1), h * 0.20)
    t2 = o + (lean[0] * 0.55 + r.uniform(-0.2, 0.2), lean[1] * 0.55 + r.uniform(-0.15, 0.15), h * 0.38)
    c = o + (lean[0], lean[1], h * 0.70)
    lobes = [(c, (crown, crown * 0.95, crown * 0.52))]
    for k in range(3):
        a = r.uniform(0, 6.28)
        lobes.append((c + (np.cos(a) * crown * 0.75, np.sin(a) * crown * 0.72, r.uniform(-0.35, 0.4)), np.array([1, 1, 0.6]) * crown * r.uniform(0.5, 0.65)))
    nodes, par = grow(o, [t1, t2], lobes, seed, n=300, lean=(0, 0, 0.02))
    rad = limbs(g, nodes, par, base=base, flare=0.7)
    tips = nodes[(rad < 0.022) & (nodes[:, 2] > z0 + h * 0.36)]
    pick = r.integers(0, len(tips), count)
    p = tips[pick] + r.normal(size=(count, 3)) * 0.10
    sun_, sky = shade(p, 0.5)
    k = 0.42 + 0.58 * sky
    warm = mix(np.array([0.93, 0.66, 0.76]), np.array([1.0, 0.93, 0.92]), smooth(0.1, 0.8, sky)[:, None])
    cards(g, 'blossom', p, r.uniform(0.26, 0.42, count), c - (0, 0, crown * 0.5), True, seed, 0.15, warm * k[:, None])
    # splats: loose petals round the same twigs
    q = tips[r.integers(0, len(tips), cloud)] + r.normal(size=(cloud, 3)) * r.choice([0.07, 0.13, 0.20], cloud, p=[0.5, 0.35, 0.15])[:, None]
    return q, c, crown


def petals_cloud(q, seed):
    """Position, rotation, scale, opacity and colour of petal-shaped splats."""
    r = np.random.default_rng(seed)
    n = len(q)
    sun_, sky = shade(q, 0.45)
    a = r.random(n)
    base = np.where(a[:, None] < 0.12, srgb('c9476f'), np.where(a[:, None] < 0.5, srgb('f3a7bd'), srgb('fde3e8')))
    light = sky[:, None] * np.array([0.52, 0.56, 0.80]) * 0.95 + sun_[:, None] * np.array([1.5, 0.92, 0.56]) * 0.95 + np.array([0.12, 0.07, 0.08])
    col = np.clip(base * light, 0, 1)
    rot = unit(r.normal(size=(n, 4)))
    s = r.uniform(0.015, 0.026, n)
    scale = np.stack([s * r.uniform(0.9, 1.25, n), s * r.uniform(0.65, 0.95, n), s * 0.22], 1)
    return q, rot, scale, r.uniform(0.75, 0.98, n), col


# ---------------------------------------------------------------- other trees
def pine(g, x, y, s=1.0, seed=3):
    """Garden pine with clipped cushions of needles."""
    r = np.random.default_rng(seed)
    o = V3(x, y, float(land.height(x, y)) - 0.1)
    tr = land3(np.array([(0, 0, 0), (0.22, 0.05, 0.5), (-0.10, 0.12, 1.05), (0.30, -0.05, 1.6), (0.12, 0.05, 2.2), (0.3, 0.0, 2.7)]) * s, 7)
    rad = np.linspace(0.15, 0.045, len(tr)) * s * (1 + 0.6 * np.exp(-np.arange(len(tr)) / 2.5))
    g.add('bark', tube(tr + o, rad, 11, True, srgb('6b4a3a'), tile=0.8))
    pads = [(0.3, 0.0, 2.85, 0.62), (0.95, 0.1, 2.25, 0.55), (-0.55, 0.2, 2.15, 0.60), (0.25, -0.75, 1.95, 0.5), (0.35, 0.85, 1.9, 0.52), (-0.95, -0.25, 1.5, 0.62), (1.15, -0.45, 1.45, 0.58), (-0.2, 0.95, 1.25, 0.5), (0.2, -1.1, 1.05, 0.48)]
    for i, (a, b, c, q) in enumerate(pads):
        p = V3(a, b, c) * s
        j = np.argmin(np.abs(tr[:, 2] - (c - 0.32) * s))
        k = land3([tr[j], mix(tr[j], p, 0.55) + (0, 0, -0.05), p - (0, 0, 0.05)], 5)
        g.add('bark', tube(k + o, np.linspace(0.05, 0.02, len(k)) * s, 6, False, srgb('6b4a3a'), tile=0.8))
        v, f = icosphere(2)
        sz = np.array([q, q, q * 0.33]) * s
        sz[2] *= 1.0
        w = v * sz * (1 + 0.12 * fbm(v * 2 + i, 2))[:, None]
        w[:, 2] = np.where(w[:, 2] < 0, w[:, 2] * 0.45, w[:, 2])
        g.add('leaf', Part(w * 0.86 + p + o, f, None, None, srgb('1f3316')))
        n = int(150 * q / 0.55)
        d = unit(r.normal(size=(n, 3)) + (0, 0, 0.5))
        d[:, 2] = np.abs(d[:, 2]) * 0.9 + 0.02
        e = d * sz + p + o
        col = mix(srgb('6f8f4e') * 1.6, srgb('b9c777') * 1.7, smooth(0, 0.8, d[:, 2])[:, None]) * r.uniform(0.75, 1.1, (n, 1))
        cards(g, 'pine', e, r.uniform(0.26, 0.36, n) * s, p + o - (0, 0, 0.35 * s), None, seed + i, 0, col, 0.9, axis=unit(d + (0, 0, 0.7)))


def maple(g, x, y, h=2.9, seed=9):
    r = np.random.default_rng(seed)
    o = V3(x, y, float(land.height(x, y)) - 0.1)
    c = o + (0.1, -0.25, h * 0.72)
    nodes, par = grow(o, [o + (0.1, 0, h * 0.2), o + (0.05, -0.12, h * 0.36)], [(c, (h * 0.42, h * 0.40, h * 0.24)), (c + (0.5, -0.4, -0.35), (h * 0.24, h * 0.24, h * 0.13))], seed, 0.13, 0.9, 0.26, 260)
    rad = limbs(g, nodes, par, 0.006, base=0.085, flare=0.5, c=srgb('6d5a4a'))
    tips = nodes[(rad < 0.018) & (nodes[:, 2] > o[2] + h * 0.42)]
    n = 620
    p = tips[r.integers(0, len(tips), n)] + r.normal(size=(n, 3)) * 0.09
    _, sky = shade(p, 0.4)
    col = mix(np.array([0.55, 0.35, 0.35]), np.array([1.25, 1.1, 0.95]), sky[:, None])
    cards(g, 'maple', p, r.uniform(0.26, 0.4, n), c - (0, 0, 0.6), None, seed, 0.5, np.clip(col, 0, 1), 0.7)


def bamboo_clump(seed, n, spread):
    """Culms around the origin, for objects that sway."""
    g = Group('bamboo')
    r = np.random.default_rng(seed)
    for i in range(n):
        x, y = r.normal(size=2) * spread
        h = r.uniform(4.3, 6.4)
        lean = r.normal(size=2) * 0.10 * h
        t = np.linspace(0, 1, 19)
        p = np.stack([x + lean[0] * t ** 2.2, y + lean[1] * t ** 2.2, h * t * (1 - 0.02 * t)], 1)
        rr = 0.043 * r.uniform(0.75, 1.1)
        c = mix(srgb('5d8a2c'), srgb('a7ad4a'), r.random())
        q, rad, col = [], [], []
        for k in range(len(p) - 1):  # knots
            a, b = p[k], p[k + 1]
            m = 1 - 0.75 * t[k]
            for f, w, cc in ((0.0, 1.0, 0.75), (0.03, 1.14, 1.15), (0.07, 0.98, 1.0), (0.9, 0.96, 1.0)):
                q.append(mix(a, b, f))
                rad.append(rr * m * w)
                col.append(c * cc)
        g.add('leaf', tube(np.array(q), np.array(rad), 7, True, np.array(col)))
        leaves = []
        for k in range(7, 18):
            for s in range(r.integers(1, 3)):
                a = r.uniform(0, 6.28)
                l = r.uniform(0.35, 0.75) * (1.2 - 0.5 * t[k])
                e = p[k] + (np.cos(a) * l, np.sin(a) * l, l * 0.35)
                g.add('leaf', tube([p[k], mix(p[k], e, 0.5) + (0, 0, 0.05), e], [0.007, 0.005, 0.002], 3, False, c * 0.9))
                leaves += [mix(p[k], e, u) + r.normal(size=3) * 0.05 for u in (0.55, 0.85, 1.05)]
        leaves = np.array(leaves)
        m = len(leaves)
        cards(g, 'bamboo', leaves, r.uniform(0.34, 0.52, m), p[12], None, seed * 50 + i, 0, mix(0.75, 1.15, smooth(1, 6, leaves[:, 2]))[:, None] * r.uniform(0.8, 1.1, (m, 1)), 0.95, axis=(0, 0, -1.0) + r.normal(size=(m, 3)) * 0.4)
    return g


# ---------------------------------------------------------------- ground plants
def shrub(g, x, y, s, seed, flower=None, z=None):
    """Clipped azalea: dark core, leaf sprays, sometimes flowers."""
    r = np.random.default_rng(seed)
    o = V3(x, y, (float(land.height(x, y)) if z is None else z) + s * 0.18)
    v, f = icosphere(2)
    sz = np.array([s * 0.5, s * 0.5 * r.uniform(0.85, 1.1), s * 0.38])
    g.add('leaf', Part(v * sz * (0.88 + 0.12 * fbm(v * 2 + seed, 2))[:, None] + o, f, None, None, srgb('1e3012')))
    n = int(105 * s ** 1.3 + 25)
    d = unit(r.normal(size=(n, 3)) + (0, 0, 0.35))
    p = d * sz * 1.0 + o
    col = mix(srgb('a9b98a') * 0.9, V3(1.25, 1.25, 0.9), smooth(-0.3, 0.9, d[:, 2])[:, None]) * r.uniform(0.75, 1.05, (n, 1))
    cards(g, 'shrub', p, r.uniform(0.22, 0.34, n) * min(1.2, s + 0.35), o - (0, 0, s * 0.2), None, seed, 0, np.clip(col, 0, 1.3), 0.45)
    if flower is not None:
        m = int(60 * s)
        d = unit(r.normal(size=(m, 3)) + (0, 0, 0.6))
        cards(g, 'blossom', d * sz * 1.1 + o, r.uniform(0.10, 0.17, m), o, True, seed + 1, 0, np.tile(flower, (m, 1)), 0.25)


def tufts(g, p, h, seed, tones=('2f4a16', '86a03c'), blades=6, width=0.012, bend=0.5):
    """Bent blades of grass."""
    r = np.random.default_rng(seed)
    p = np.asarray(p, float)
    n = len(p) * blades
    b = np.repeat(p, blades, 0) + np.column_stack([r.normal(size=(n, 2)) * 0.035, np.zeros(n)])
    hh = np.repeat(np.broadcast_to(np.asarray(h, float), (len(p),)), blades) * r.uniform(0.55, 1.15, n)
    a = r.uniform(0, 6.28, n)
    d = np.stack([np.cos(a), np.sin(a), 0 * a], 1)
    s = np.stack([-np.sin(a), np.cos(a), 0 * a], 1)
    k = bend * r.uniform(0.3, 1.2, n)[:, None] * hh[:, None]
    w = width * r.uniform(0.7, 1.3, n)[:, None]
    up = np.array([0, 0, 1.0])
    m = b + d * k * 0.28 + up * hh[:, None] * 0.6
    t = b + d * k + up * hh[:, None] * (1 - 0.18 * bend)
    v = np.stack([b - s * w, b + s * w, m + s * w * 0.8, m - s * w * 0.8, t], 1)
    i = np.arange(n)[:, None] * 5
    f = np.concatenate([i + [0, 1, 2, 3], np.column_stack([i + [3, 2, 4], -np.ones(n, int)])])
    c0, c1 = srgb(tones[0]), srgb(tones[1])
    tone = r.uniform(0.7, 1.15, (n, 1))
    c = np.stack([c0 * tone, c0 * tone, mix(c0, c1, 0.6) * tone, mix(c0, c1, 0.6) * tone, c1 * tone], 1)
    nn = np.repeat(unit(up + d * 0.35)[:, None], 5, 1)
    g.add('leaf', Part(v, f, nn, None, c.reshape(-1, 3)))


def scatter(n, seed, margin=0.05, near=None, box_=(-12.8, -9.8, 12.8, 9.8)):
    r = np.random.default_rng(seed)
    p = r.uniform(box_[:2], box_[2:], (n, 2))
    m = free(p[:, 0], p[:, 1], margin)
    if near:
        m &= near(p[:, 0], p[:, 1])
    p = p[m]
    return np.column_stack([p, land.height(p[:, 0], p[:, 1]) - 0.01])


def iris(g, p, seed):
    r = np.random.default_rng(seed)
    for q in p:
        h = r.uniform(0.45, 0.7)
        a = r.uniform(0, 6.28)
        t = q + (np.cos(a) * 0.05, np.sin(a) * 0.05, h)
        g.add('leaf', tube([q, mix(q, t, 0.5) + (0.01, 0, 0), t], [0.006, 0.005, 0.004], 4, False, srgb('4f7a2a')))
        c = srgb(r.choice(['5b3fa8', '7a55c4', '4a3a9a', 'e7e0f2']))
        for k in range(6):
            b = a + k * np.pi / 3
            out = V3(np.cos(b), np.sin(b), 0)
            side = V3(-np.sin(b), np.cos(b), 0)
            drop = k % 2
            pts = [t, t + out * 0.035 + (0, 0, 0.03), t + out * 0.075 + (0, 0, -0.01 if drop else 0.075)]
            w = (0.006, 0.026, 0.010)
            v = np.array([[pts[i] - side * w[i], pts[i], pts[i] + side * w[i]] for i in range(3)])
            col = np.array([[srgb('f1c644'), srgb('f1c644'), srgb('f1c644')], [c, c * 1.2, c], [c, c, c]])
            g.add('leaf', grid(v, None, np.clip(col, 0, 1)))


def stones(g):
    """Boulders at the waterfall, round the pond and in the gardens."""
    r = np.random.default_rng(31)
    R_ = lambda x, y, z, s, seed, moss=0.9, c=1.0, sub=3: g.add('stone', rock(s, seed, sub, 8, 0.15, STONE * 0.92 * c, moss), m=T(x, y, z) @ R('z', seed * 37 % 360))
    # cliff on both sides of the fall and behind it
    for x, y, z, s, k in ((-3.75, 6.35, 0.5, (1.5, 1.4, 2.3), 1), (-3.55, 7.3, 1.45, (1.5, 1.4, 1.9), 2), (-1.35, 7.05, 0.35, (1.5, 1.4, 1.9), 3), (-0.75, 6.35, -0.1, (1.1, 1.0, 1.1), 4), (-1.6, 7.9, 1.1, (1.5, 1.2, 1.9), 5),
                          (-2.6, 7.75, 0.75, (1.7, 1.0, 2.4), 6), (-3.9, 5.5, 0.0, (1.0, 1.0, 1.3), 7), (-2.0, 8.7, 1.7, (1.1, 0.9, 1.1), 8), (-3.3, 8.4, 2.25, (1.0, 0.8, 0.8), 9), (-4.4, 7.1, 2.0, (1.0, 0.9, 1.0), 10), (-2.9, 6.1, -0.45, (0.7, 0.6, 0.6), 11), (-1.7, 5.9, -0.5, (0.6, 0.5, 0.5), 12)):
        R_(x, y, z, s, 500 + k)
    # shore stones follow the outline of the pond
    q = land.POND
    keep = (q[:, 1] > -9.7) & (q[:, 1] < 5.4)
    q = q[keep]
    l = np.r_[0, np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))]
    t = 0
    k = 0
    while t < l[-1]:
        x, y = np.interp(t, l, q[:, 0]), np.interp(t, l, q[:, 1])
        s = r.choice([0.32, 0.5, 0.78], p=[0.45, 0.4, 0.15]) * r.uniform(0.85, 1.2)
        under = abs(y) < 0.95 and (x < -3.2 or x > -0.8)
        wheel = -0.6 < x < 0.7 and 3.2 < y < 5.6
        if not under and not wheel:
            R_(x + r.uniform(-0.12, 0.12), y + r.uniform(-0.12, 0.12), -0.16 + s * 0.08, (s * 1.25, s, s * 0.8), 600 + k, 0.8, r.uniform(0.75, 1.05), 2 if s < 0.6 else 3)
        t += s * r.uniform(0.95, 1.7)
        k += 1
    # raked garden: three groups and a kerb of flat stones
    for i, (x, y, s) in enumerate(land.ZEN_ROCKS):
        R_(x, y, 0.16 * s, (0.95 * s, 0.75 * s, 1.15 * s), 700 + i, 0.75, 0.95)
        R_(x + 0.52 * s, y - 0.22 * s, 0.02, (0.6 * s, 0.5 * s, 0.45 * s), 710 + i, 0.8, 0.9)
        R_(x - 0.42 * s, y + 0.30 * s, 0.0, (0.45 * s, 0.4 * s, 0.3 * s), 720 + i, 0.8, 1.0, 2)
    a = np.linspace(0, 2 * np.pi, 59)[:-1]
    for i, b in enumerate(a):
        d = np.array([np.cos(b), np.sin(b)])
        k = 1 / (abs(d[0]) ** 3 + abs(d[1]) ** 3) ** (1 / 3)
        x, y = land.ZEN[0] + d[0] * k * land.ZEN[2] * 1.02, land.ZEN[1] + d[1] * k * land.ZEN[3] * 1.03
        R_(x, y, -0.02, (0.5 * r.uniform(0.8, 1.1), 0.34, 0.26), 800 + i, 0.35, r.uniform(0.8, 1.05), 2)
    # stepping stones through the grass, from the yard to the raked garden and along the pond
    for i, (x, y) in enumerate(((3.2, -3.2), (2.9, -3.9), (3.0, -5.6), (2.75, -6.4), (2.85, -7.2), (2.4, -7.95), (4.6, -3.45), (5.4, -3.6), (-9.9, 0.2), (-10.2, -0.7), (-10.6, -1.6), (-10.9, -2.5))):
        g.add('stone', rock((0.62, 0.5, 0.18), 900 + i, 2, 7, 0.06, STONE * 0.95, 0.15), m=T(x, y, float(land.height(x, y)) + 0.0) @ R('z', i * 77))
    # odd stones on the lawns and on the slope of the hill
    for i, p in enumerate(scatter(210, 5, 0.35)[:34]):
        s = r.uniform(0.15, 0.42)
        R_(p[0], p[1], p[2] + s * 0.1, (s * 1.2, s, s * 0.8), 1000 + i, 0.9, r.uniform(0.75, 1.0), 2)
    e = scatter(4000, 6, 0.3, lambda x, y: np.abs(land.sdf(land.HILL, x, y) + 0.55) < 0.5)
    for i, p in enumerate(e[:30]):
        s = r.uniform(0.3, 0.8)
        R_(p[0], p[1], p[2] - 0.05, (s * 1.2, s, s * 0.95), 1100 + i, 1.0, r.uniform(0.75, 1.0), 2 if s < 0.55 else 3)


def plants(g):
    r = np.random.default_rng(12)
    pinkish = lambda: mix(srgb('f0508c'), srgb('ffb3cf'), r.random()) * 1.1
    k = 0
    # shrubs on the slope of the hill, by the house, round the pond
    for p in scatter(5000, 7, 0.3, lambda x, y: (np.abs(land.sdf(land.HILL, x, y) + 0.4) < 0.45) & (np.abs(x + 7.6) > 1.7))[:26]:
        shrub(g, p[0], p[1], r.uniform(0.55, 1.15), 40 + k, np.clip(pinkish(), 0, 1) if r.random() < 0.6 else None)
        k += 1
    for x, y, s, f in ((1.0, 2.6, 0.8, 1), (10.9, 2.0, 0.9, 0), (11.3, 3.1, 1.1, 1), (4.0, -8.9, 1.0, 1), (12.1, -5.6, 0.8, 1), (11.8, -3.2, 0.9, 0), (12.3, 1.4, 0.8, 1), (2.2, -2.9, 0.7, 1), (2.0, -9.2, 0.9, 0),
                       (-11.9, -4.6, 1.0, 1), (-12.1, -8.8, 1.2, 0), (-11.2, -7.6, 0.8, 1), (-12.2, -2.2, 0.9, 1), (-4.7, 2.9, 0.75, 1), (-9.6, 2.5, 0.7, 0), (0.6, 7.2, 0.9, 0), (3.0, 9.1, 0.9, 1), (5.6, 9.2, 1.0, 0), (8.4, 9.1, 0.9, 1), (-0.2, 9.0, 0.9, 1), (5.2, -9.4, 0.7, 0), (10.0, -9.3, 0.9, 1), (12.0, -9.0, 0.8, 0)):
        shrub(g, x, y, s, 90 + k, np.clip(pinkish(), 0, 1) if f else None)
        k += 1
    # grass: everywhere thin, dense along edges
    p = scatter(5200, 21, 0.04)
    tufts(g, p, r.uniform(0.05, 0.13, len(p)), 1, blades=5)
    p = scatter(30000, 22, 0.02, lambda x, y: (land.grass_mask(x, y) < 0.16))[:1900]
    tufts(g, p, r.uniform(0.09, 0.22, len(p)), 2, blades=5)
    e = 0.35
    p = scatter(16000, 23, 0.03, lambda x, y: (np.abs(x) > 13 - e) | (np.abs(y) > 10 - e))[:900]
    tufts(g, p, r.uniform(0.1, 0.26, len(p)), 3, bend=0.8)
    # reeds and irises at the water
    shore = lambda x, y: (land.sdf(land.POND, x, y) < 0.35) & (np.abs(y) > 1.2) & ((x < -8) | (y < -6.5) | (y > 1.3))
    p = scatter(60000, 24, 0.0, shore)[:150]
    tufts(g, p, r.uniform(0.35, 0.75, len(p)), 4, ('2c4f1c', '7da043'), 8, 0.014, 0.35)
    iris(g, p[:70] + (0, 0, 0.0), 5)
    # ferns at the fall and under the trees
    f = scatter(9000, 25, 0.1, lambda x, y: ((np.hypot(x + 2.6, y - 7) < 2.4) | (np.hypot(x + 4.4, y - 3.6) < 1.3) | (np.hypot(x - 1.0, y - 7.4) < 1.6)))[:46]
    for i, q in enumerate(f):
        for j in range(6):
            a = j * 60 + r.uniform(-15, 15)
            l = r.uniform(0.28, 0.5)
            v = np.array([[(-0.11 * l * 2, y, 0), (0.11 * l * 2, y, 0)] for y in (0, 1)], float)
            t = np.linspace(0, 1, 4)
            pts = np.array([[(s * 0.32 * l, u * l * 0.92, l * (0.95 * u - 0.75 * u * u)) for s in (-1, 1)] for u in t])
            uv = np.array([[(0.5 + s * 0.17, u) for s in (-1, 1)] for u in t])
            g.add('fern', grid(pts, uv.reshape(-1, 2), 1.0 * r.uniform(0.7, 1.1) * V3(1, 1, 1)), m=T(*q) @ R('z', a))


def fence(g):
    """Bamboo fence behind the house and at the right side."""
    line = np.array([(-0.5, 9.62), (11.6, 9.62), (12.62, 8.4), (12.62, 2.6)])
    for a, b in zip(line[:-1], line[1:]):
        l = np.linalg.norm(b - a)
        n = int(l / 0.075)
        d = (b - a) / l
        for i in range(n):
            p = a + d * (i + 0.5) * l / n
            z = float(land.height(*p, False)) - 0.1
            h = 1.45 + rng.uniform(-0.03, 0.03)
            c = mix(srgb('9c8a4c'), srgb('c9b876'), rng.random()) * rng.uniform(0.8, 1.05)
            g.add('leaf', tube([(p[0], p[1], z), (p[0], p[1], z + h)], 0.034, 6, True, c))
        for zz in (0.35, 0.85, 1.32):
            off = np.array([-d[1], d[0]]) * 0.045
            for s in (-1, 1):
                q0, q1 = a + off * s, b + off * s
                g.add('leaf', tube([(q0[0], q0[1], zz), (q1[0], q1[1], zz)], 0.026, 6, True, srgb('8a7a40')))
        for i in range(int(l / 1.5) + 1):
            p = a + d * min(l, i * 1.5)
            g.add('wood', pole(0.06, 1.6, 8, srgb('4a3626'), -0.1), m=T(p[0], p[1], 0))
            for zz in (0.35, 0.85, 1.32):
                g.add('cloth', lathe([(0.075, -0.02), (0.08, 0), (0.075, 0.02)], 8, srgb('2a2420')), m=T(p[0], p[1], zz))
