"""Things that people left in the garden, and the parts that move."""
import math
import numpy as np
from kit import *
import land
from arch import *


def umbrella(g, m, r=1.35, h=2.15, c='c4231c'):
    """Big paper parasol."""
    n = 32
    a = np.linspace(0, 2 * np.pi, n + 1)
    t = np.linspace(0, 1, 6)
    v = np.array([[(np.cos(x) * r * u * (1 - 0.012 * (i % 2)), np.sin(x) * r * u * (1 - 0.012 * (i % 2)), h - 0.52 * u ** 1.25) for i, x in enumerate(a)] for u in t])
    col = np.array([[srgb(c) if not 0.55 < u < 0.75 else srgb('f0e4cf') for _ in a] for u in t])
    uv = np.stack([v[..., 0], v[..., 1]], -1).reshape(-1, 2)
    p = grid(v[:, ::-1], uv, col)
    if p.n[:, 2].mean() < 0:
        p = grid(v, uv, col)
    g.add('paper2', p, m=m)
    for i in range(n // 2):
        x = a[2 * i]
        g.add('wood', beam((0, 0, h - 0.04), (np.cos(x) * r * 0.99, np.sin(x) * r * 0.99, h - 0.545), 0.012, 0.016, 0, LIGHT * 0.8), m=m)
        g.add('wood', beam((0.03 * np.cos(x), 0.03 * np.sin(x), h - 0.62), (np.cos(x) * r * 0.55, np.sin(x) * r * 0.55, h - 0.29), 0.008, 0.01, 0, LIGHT * 0.7), m=m)
    g.add('wood', pole(0.028, h, 10, srgb('3a2418')), lathe([(0.05, h - 0.66), (0.05, h - 0.58)], 10, BLACK), m=m)
    g.add('paint', lathe([(0.07, h - 0.05), (0.05, h + 0.03), (0.02, h + 0.1), (0.0001, h + 0.12)], 10, BLACK), m=m)
    g.add('stone', lathe([(0.0001, 0.16), (0.2, 0.16), (0.26, 0.1), (0.27, 0.0)][::-1], 14, STONE), m=m)


def bench(g, m, w=1.7, d=0.78, h=0.42):
    """Low seat covered with red felt."""
    g.add('wood', box((w, d, 0.05), 0.008, MID).at(T(0, 0, h - 0.03)), m=m)
    for x in (-1, 1):
        for y in (-1, 1):
            g.add('wood', box((0.07, 0.07, h - 0.05), 0.006, MID).at(T(x * (w / 2 - 0.12), y * (d / 2 - 0.1), h / 2 - 0.03)), m=m)
        g.add('wood', box((0.05, d - 0.2, 0.06), 0.004, MID).at(T(x * (w / 2 - 0.12), 0, 0.13)), m=m)
    red = srgb('b3141b') * 1.2
    g.add('cloth', box((w * 0.86, d + 0.03, 0.02), 0.008, red).at(T(0, 0, h + 0.005)), m=m)
    for y in (-1, 1):
        k = 15
        xs = np.linspace(-w * 0.43, w * 0.43, k)
        v = np.array([[(x, y * (d / 2 + 0.016 + 0.012 * np.sin(i * 1.9) * q), h + 0.01 - 0.22 * q) for i, x in enumerate(xs)] for q in (0, 0.5, 1)])
        p = grid(v if y > 0 else v[:, ::-1], np.stack([v[..., 0], v[..., 2]], -1).reshape(-1, 2), red)
        g.add('cloth2', p, m=m)


def jizo(g, m, s=1.0, bib='c8231c'):
    """Small stone figure with a red bib and cap."""
    c = STONE * 0.95
    v, f = icosphere(3)
    g.add('stone', lathe(np.array([(0.0001, 0), (0.17, 0), (0.17, 0.07), (0.13, 0.1), (0.135, 0.3), (0.10, 0.42), (0.05, 0.46)]) * s, 16, c, crease=50), m=m)
    g.add('stone', Part(v * np.array([0.10, 0.095, 0.115]) * s + (0, 0, 0.55 * s), f, unit(v), v[:, :2] * 0.2, c), m=m)
    for x in (-1, 1):
        g.add('stone', Part(v * np.array([0.02, 0.025, 0.045]) * s + (x * 0.10 * s, 0, 0.54 * s), f, unit(v), v[:, :2] * 0.2, c), m=m)
        a = np.linspace(-0.9, 0.9, 6)
        g.add('ink', tube(np.stack([x * 0.036 + 0.017 * np.sin(a), -0.092 + 0 * a, 0.553 + 0.008 * np.cos(a) * 1.0], 1) * s, 0.0032 * s, 4, False, BLACK), m=m)
    a = np.linspace(-0.8, 0.8, 6)
    g.add('ink', tube(np.stack([0.018 * np.sin(a), -0.0925 + 0 * a, 0.517 - 0.007 * np.cos(a)], 1) * s, 0.003 * s, 4, False, srgb('7a3028')), m=m)
    # praying hands
    g.add('stone', Part(v * np.array([0.03, 0.035, 0.06]) * s + (0, -0.12 * s, 0.34 * s), f, unit(v), v[:, :2] * 0.2, c), m=m)
    b = srgb(bib)
    ang = np.linspace(-1.25, 1.25, 11)
    vv = np.array([[(np.sin(q) * (0.105 + 0.05 * u) * s, -np.cos(q) * (0.10 + 0.05 * u) * s, (0.455 - 0.17 * u * (1 - 0.25 * (q / 1.25) ** 2)) * s) for q in ang] for u in np.linspace(0, 1, 4)])
    p = grid(vv[::-1], None, b)
    g.add('cloth2', p, m=m)
    cap = v[v[:, 2] > -2]
    w = v * np.array([0.108, 0.103, 0.115]) * s + (0, 0.004 * s, 0.565 * s)
    keep = (v[f][:, :, 2].min(1) > 0.12)
    g.add('cloth', Part(w, f[keep], unit(v), v[:, :2] * 0.3, b * 0.9), m=m)


def sake_barrel(g, m, s=1.0, k=0):
    """Straw-wrapped cask with a painted label."""
    c = srgb('d9c08a')
    n = 26
    pr = [(0.0001, 0), (0.24, 0), (0.275, 0.05), (0.285, 0.27), (0.275, 0.49), (0.24, 0.54), (0.0001, 0.54)]
    g.add('cloth', lathe(np.array(pr) * s, n, c, crease=60), m=m)
    for z in (0.06, 0.48):
        for q in (-0.012, 0.012):
            g.add('cloth', tube([(np.cos(a) * 0.283 * s, np.sin(a) * 0.283 * s, (z + q) * s) for a in np.linspace(0, 2 * np.pi, 21)[:-1]], 0.011 * s, 5, False, srgb('b08a4a'), closed=True), m=m)
    a = np.linspace(-0.95, 0.95, 11)
    lab = ['c5281f', '1f4a86', 'e8dcc0', '2e6b3e'][k % 4]
    v = np.array([[(np.sin(q) * 0.2885 * s, -np.cos(q) * 0.2885 * s, z * s) for q in a] for z in (0.11, 0.43)])
    g.add('paint', grid(v[::-1][:, ::-1], None, srgb(lab)), m=m)
    t = text(['寿', '桜', '富士', '月'][k % 4], 0.21 * s, 0.004, FONT, srgb('f4ead2') if k % 4 != 2 else srgb('b0241c'))
    ang = t.v[:, 0] / (0.29 * s)
    r = 0.291 * s + t.v[:, 2]
    q = Part.__new__(Part)
    q.uv, q.c, q.f = t.uv, t.c, t.f
    q.v = np.stack([np.sin(ang) * r, -np.cos(ang) * r, t.v[:, 1] + 0.27 * s], 1)
    q.n = unit(np.stack([np.sin(ang), -np.cos(ang), 0 * ang], 1))
    g.add('ink', q, m=m)


def daruma(g, m, s=0.2, c='d02a1c'):
    v, f = icosphere(3)
    w = v * np.array([0.5, 0.48, 0.52])
    w[:, 2] = np.where(w[:, 2] < -0.38, -0.38 + (w[:, 2] + 0.38) * 0.15, w[:, 2]) + 0.40
    n = normals(w, np.column_stack([f, -np.ones(len(f), int)]))
    face = ((v[:, 0] / 0.60) ** 2 + ((v[:, 2] - 0.28) / 0.46) ** 2 < 1) & (v[:, 1] < 0)
    col = np.where(face[:, None], srgb('f3dcc0'), srgb(c))
    g.add('glaze', Part(w * s, f, n, None, col), m=m)
    e = lambda x, z, r, cc, d: g.add('ink', lathe([(0.0001, 0.02), (r, 0.0)], 12, cc).at(T(x * s, -d * s, z * s) @ S(s) @ R('x', 90)), m=m)
    for x in (-0.155, 0.155):
        e(x, 0.61, 0.098, srgb('fbfaf5'), 0.418)
        e(x, 0.61, 0.045, BLACK * 0.5, 0.437)
        g.add('ink', tube(np.array([(x - 0.12, -0.40, 0.70), (x, -0.425, 0.765), (x + 0.12, -0.40, 0.72)]) * s, np.array([0.012, 0.03, 0.012]) * s, 5, True, BLACK * 0.5), m=m)
        g.add('ink', tube(np.array([(x * 0.35, -0.455, 0.44), (x, -0.45, 0.42), (x * 1.75, -0.40, 0.47)]) * s, np.array([0.02, 0.022, 0.008]) * s, 5, True, BLACK * 0.5), m=m)
        g.add('gold', tube(np.array([(x * 1.5, -0.40, 0.16), (x * 2.2, -0.31, 0.24), (x * 2.3, -0.28, 0.36)]) * s, 0.014 * s, 5, True, GOLD), m=m)
    g.add('gold', text('福', 0.23 * s, 0.03 * s, FONT, GOLD).at(T(0, -0.455 * s, 0.20 * s) @ R('x', 78)), m=m)


def kokeshi(g, m, h=0.34, c='c33a2a', seed=0):
    """Wooden doll that also works as a skittle."""
    k = h / 0.34
    w = srgb('e8c79a')
    g.add('glaze', lathe(np.array([(0.0001, 0), (0.05, 0), (0.054, 0.02), (0.045, 0.12), (0.05, 0.19), (0.035, 0.215)]) * k, 16, w, crease=70), m=m)
    for z0, z1, r0, r1, cc in ((0.012, 0.035, 0.0545, 0.0545, c), (0.055, 0.115, 0.0505, 0.0465, c), (0.15, 0.158, 0.0475, 0.0485, '2f5a44'), (0.175, 0.186, 0.0505, 0.0508, '2b2b33')):
        g.add('glaze', lathe(np.array([(r0, z0), (r1, z1)]) * k * (1.02, 1), 16, srgb(cc)), m=m)
    v, f = icosphere(3)
    hair = (v[:, 2] > 0.42) | ((v[:, 1] > 0.25) & (v[:, 2] > -0.25)) | ((np.abs(v[:, 0]) > 0.80) & (v[:, 2] > -0.1))
    g.add('glaze', Part((v * (0.062, 0.060, 0.064) + (0, 0, 0.268)) * k, f, unit(v), None, np.where(hair[:, None], srgb('1d1a1c'), w)), m=m)
    for x in (-0.022, 0.022):
        g.add('ink', tube(np.array([(x - 0.010, -0.0565, 0.268), (x, -0.0595, 0.272), (x + 0.010, -0.0565, 0.268)]) * k, 0.0022 * k, 4, True, BLACK * 0.5), m=m)
    g.add('ink', tube(np.array([(-0.006, -0.0565, 0.243), (0, -0.0575, 0.2415), (0.006, -0.0565, 0.243)]) * k, 0.003 * k, 4, True, srgb('c22a2a')), m=m)
    g.add('ink', lathe([(0.0001, 0.003 * k), (0.012 * k, 0)], 8, srgb('c22a2a')).at(T(0, -0.0, 0.333 * k)), m=m)


def temari(g, m, r, seed):
    """Embroidered ball: coloured rosettes on a dark ground."""
    q = np.random.default_rng(seed)
    v, f = icosphere(4)
    pal = [srgb(x) for x in q.permutation(['c9242b', '1d3f8a', 'e2a92b', 'f1e9da', '2c7a53', '8a3d8f', 'e86f9a'])[:4]]
    az = np.arctan2(v[:, 1], v[:, 0])
    lat = np.arcsin(np.clip(v[:, 2], -1, 1))
    k = 8
    star = np.abs(((az * k / (2 * np.pi)) % 1) - 0.5) * 2
    band = np.abs(lat) / (np.pi / 2)
    rose = (1 - band) * 2.2 + star * 0.9
    col = np.where((rose < 1.35)[:, None], pal[1], pal[0])
    ringed = ((rose * 6) % 1 < 0.35) & (rose < 1.9)
    col = np.where(ringed[:, None], pal[3], col)
    col = np.where((band < 0.085)[:, None], pal[2], col)
    g.add('cloth', Part(v * r, f, v, np.stack([az * 2, lat * 3], 1), col), m=m)


def taiko(g, m, r=0.34, l=0.56):
    """Drum on its stand. The skins face front and back."""
    pr = [(r * 0.92, -l / 2), (r * 1.08, -l / 4), (r * 1.13, 0), (r * 1.08, l / 4), (r * 0.92, l / 2)]
    q = m @ T(0, 0, 0.78) @ R('x', 90)
    g.add('paint', lathe(pr, 28, srgb('7d1f14') * 1.2, crease=400), m=q)
    for s in (-1, 1):
        e = q @ (np.eye(4) if s > 0 else R('x', 180)) @ T(0, 0, l / 2)
        g.add('paper', lathe([(r * 0.96, -0.035), (r * 0.955, 0.0), (r * 0.9, 0.012), (0.0001, 0.014)], 28, srgb('ead9b4')), m=e)
        for i in range(28):
            a = i * 2 * np.pi / 28
            g.add('gold', lathe([(0.014, 0), (0.0001, 0.012)], 5, GOLD * 0.7), m=e @ T(np.cos(a) * r * 0.965, np.sin(a) * r * 0.965, -0.02) @ R('z', np.degrees(a)) @ R('y', 90))
        g.add('ink', lathe([(r * 0.42, 0.0145), (r * 0.52, 0.0145)][::-1], 28, BLACK), m=e)
        for i in range(3):
            a = i * 2.094
            v = [(r * 0.2 * np.cos(a + b) + r * 0.12 * np.cos(a), r * 0.2 * np.sin(a + b) + r * 0.12 * np.sin(a), 0.0148) for b in np.linspace(0, 5.6, 9)]
            g.add('ink', tube(v, np.linspace(0.028, 0.006, 9), 4, True, BLACK, squash=0.15), m=e)
    for s in (-1, 1):
        g.add('wood', box((0.07, l * 1.25, 0.08), 0.008, DARK).at(T(s * 0.30, 0, 0.04)), m=m)
        for y in (-0.2, 0.2):
            g.add('wood', beam((s * 0.30, y, 0.05), (s * 0.255, y, 0.62), 0.06, None, 0.006, DARK), m=m)
    for y in (-0.2, 0.2):
        g.add('wood', box((0.62, 0.06, 0.07), 0.006, DARK).at(T(0, y, 0.30)), m=m)


def wheel():
    """Water wheel around the origin, turning about x."""
    g = Group('Water wheel')
    r, w, n = 1.12, 0.46, 14
    for s in (-1, 1):
        for rr, d in ((r, 0.13), (r * 0.72, 0.07)):
            a = np.linspace(0, 2 * np.pi, 43)
            for i in range(42):
                b, c = a[i], a[i + 1]
                g.add('wood', beam((s * w / 2, np.cos(b) * rr, np.sin(b) * rr), (s * w / 2, np.cos(c) * rr, np.sin(c) * rr), 0.045, d, 0, jit(MID, 0.1) * (0.7 if i % 6 else 0.6), up=(0, np.cos((b + c) / 2), np.sin((b + c) / 2))))
        for i in range(7):
            b = i * 2 * np.pi / 7
            g.add('wood', beam((s * w / 2, 0, 0), (s * w / 2, np.cos(b) * r, np.sin(b) * r), 0.05, 0.07, 0.004, jit(DARK), up=(1, 0, 0)))
    for i in range(n * 1):
        b = i * 2 * np.pi / n
        c, s = np.cos(b), np.sin(b)
        g.add('wood', beam((-w / 2, c * (r - 0.02), s * (r - 0.02)), (w / 2, c * (r - 0.02), s * (r - 0.02)), 0.025, 0.26, 0, jit(MID, 0.15) * 0.85, up=(0, c * 0.9 - s * 0.45, s * 0.9 + c * 0.45)))
    g.add('wood', lathe([(0.0001, -0.8), (0.07, -0.8), (0.07, 0.8), (0.0001, 0.8)], 12, DARK).at(R('y', 90)))
    g.add('bronze', lathe([(0.11, -0.03), (0.11, 0.03)], 12, srgb('6b5a3a')).at(T(-w / 2 - 0.02, 0, 0) @ R('y', 90)), lathe([(0.11, -0.03), (0.11, 0.03)], 12, srgb('6b5a3a')).at(T(w / 2 + 0.02, 0, 0) @ R('y', 90)))
    return g


WHEEL = (-0.30, 4.35, 0.52)


def mill(g):
    """Shed that the wheel drives, leaning on the house."""
    x0, x1, y0, y1 = 0.35, 2.55, 3.45, 5.75
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    m = T(cx, cy, 0)
    w, d = x1 - x0, y1 - y0
    g.add('stone', box((w + 0.3, d + 0.3, 0.34), 0.03, STONE * 0.8, tile=1.1).at(T(0, 0, 0.08)), m=m)
    for a, l, k in ((0, w, d), (180, w, d), (90, d, w), (270, d, w)):
        q = m @ R('z', a) @ T(0, -k / 2, 0.24)
        boards(g, l, 1.9, q, srgb('4a372a') * 1.2, 0.16)
        for s in (-1, 1):
            g.add('wood', box((0.11, 0.11, 2.0), 0.008, jit(DARK)).at(T(s * l / 2, 0, 0.95)), m=q)
    q = m @ T(0, -d / 2 - 0.05, 0.75)
    lattice(g, 0.7, 0.6, q, 7)
    z = curve(0.62, d / 2 + 0.45, 0.1)
    for a in (0, 180):
        slope(g, T(cx, cy, 2.16) @ R('z', a) @ T(0, -d / 2 - 0.45, 0), w / 2 + 0.35, lambda s: d / 2 + 0.45, z, lambda s, e: 0 * s if not np.isscalar(s) else 0.0, soffit=d / 2 + 0.4, rafters=0)
    ridge(g, [(cx - w / 2 - 0.38, cy, 2.16 + 0.60), (cx + w / 2 + 0.38, cy, 2.76)], 0.15, 0.18)
    # bearing of the wheel on the far side of the stream
    g.add('stone', box((0.34, 0.6, 1.9), 0.03, STONE * 0.75, tile=1.1).at(T(WHEEL[0] - 0.62, WHEEL[1], -0.52)))
    g.add('wood', box((0.26, 0.34, 0.16), 0.01, DARK).at(T(WHEEL[0] - 0.62, WHEEL[1], 0.46)))
    # flume that feeds the wheel from the fall
    a, b = V3(-1.75, 6.45, 1.86), V3(-0.33, 4.75, 1.74)
    d_ = unit(b - a)
    side = unit(np.cross((0, 0, 1), d_))
    g.add('wood', beam(a, b, 0.34, 0.03, 0, MID * 0.7))
    for s in (-1, 1):
        g.add('wood', beam(a + side * s * 0.17 + (0, 0, 0.07), b + side * s * 0.17 + (0, 0, 0.07), 0.03, 0.17, 0, MID * 0.75))
    for t in (0.36, 0.86):
        p = mix(a, b, t)
        for s in (-1, 1):
            g.add('wood', beam(p + side * s * 0.2 + (0, 0, -0.03), p + side * s * 0.34 + (0, 0, -2.6), 0.07, None, 0.005, DARK))
        g.add('wood', beam(p - side * 0.3 + (0, 0, -0.06), p + side * 0.3 + (0, 0, -0.06), 0.06, None, 0.005, DARK))
    return a, b


SHISHI = (2.45, -1.75)


def shishi_static(g):
    x, y = SHISHI
    z = float(land.height(x, y))
    m = T(x, y, z)
    for s in (-1, 1):
        g.add('leaf', tube([(0, s * 0.13, -0.1), (0, s * 0.13, 0.62)], 0.032, 8, True, srgb('7d8a3c')), m=m)
    g.add('leaf', tube([(0.0, -0.2, 0.46), (0.0, 0.2, 0.46)], 0.014, 6, True, srgb('8c7a3c')), m=m)
    # feed pipe, basin and the stone that is struck
    g.add('leaf', tube([(-0.62, 0.02, 1.02), (-0.30, 0, 0.80)], 0.026, 8, False, srgb('94a04a')), tube([(-0.62, 0.02, -0.1), (-0.62, 0.02, 1.05)], 0.034, 8, True, srgb('7d8a3c')), m=m)
    g.add('stone', rock((0.42, 0.34, 0.36), 950, 3, 6, 0.1, STONE, 0.5).at(T(0.46, 0, 0.0)), m=m)
    basin = lathe([(0.0001, -0.12), (0.34, -0.12), (0.40, 0.12), (0.37, 0.24), (0.29, 0.24), (0.24, 0.10), (0.0001, 0.08)], 18, STONE * 0.9, crease=50)
    basin.v += 0.03 * np.stack([noise(basin.v * 5 + k) for k in (0, 9, 18)], 1)
    g.add('stone', basin, m=m @ T(-0.62, -0.02, 0.0) @ S(0.95))
    g.add('ink', lathe([(0.27, 0.17), (0.0001, 0.17)][::-1], 18, srgb('27454a')).at(T(-0.62, -0.02, 0)), m=m)
    for i in range(9):
        a = i * 0.7
        g.add('stone', rock((0.2, 0.17, 0.13), 960 + i, 1, 5, 0.1, STONE * 0.85, 0.7), m=m @ T(np.cos(a) * 0.62 - 0.15, np.sin(a) * 0.5, 0.0))


def shishi_moving():
    """Bamboo tube on its pivot, which is the origin. The mouth points to -x."""
    g = Group('Shishi-odoshi')
    c = srgb('8fa044')
    p = [(-0.40, 0, 0.0), (-0.20, 0, 0), (-0.19, 0, 0), (0.12, 0, 0), (0.13, 0, 0), (0.44, 0, 0)]
    g.add('leaf', tube(p, [0.047, 0.047, 0.052, 0.047, 0.052, 0.046], 10, True, np.array([c, c, c * 0.8, c, c * 0.8, c])))
    g.add('ink', lathe([(0.036, 0), (0.0001, 0.001)], 10, srgb('1a1a10')).at(T(-0.401, 0, 0) @ R('y', -90)))
    return g


def koi_pole(g, x=12.1, y=-3.6, h=7.4):
    m = T(x, y, float(land.height(x, y)))
    g.add('wood', pole(0.075, h, 10, srgb('b98d5a'), -0.2, 0.045), m=m)
    g.add('gold', lathe([(0.0001, 0), (0.10, 0.06), (0.13, 0.13), (0.10, 0.2), (0.0001, 0.26)], 12, GOLD), m=m @ T(0, 0, h))
    for a in range(8):
        g.add('gold', extrude([(0, -0.012), (0.24, -0.05), (0.27, 0), (0.24, 0.05), (0, 0.012)], 0.012, GOLD).at(R('z', 45 * a) @ T(0, 0, 0) @ R('x', 90)), m=m @ T(0, 0, h - 0.12))
    return m


def carp(length, c, seed=0, n=26, k=14):
    """Carp streamer along +x from its mouth: a tube of cloth with painted scales. Returns the surface as a grid."""
    t = np.linspace(0, 1, n)
    r = length * 0.115 * np.interp(t, [0, 0.06, 0.25, 0.6, 0.82, 0.90, 1], [0.86, 0.95, 1.0, 0.82, 0.5, 0.46, 0.85])
    a = np.linspace(0, 2 * np.pi, k + 1)
    v = np.stack([np.repeat((t * length)[:, None], k + 1, 1), r[:, None] * np.cos(a) * np.interp(t, [0, 0.8, 1], [1, 0.8, 0.12])[:, None], r[:, None] * np.sin(a)], -1)
    base = srgb(c)
    u, w = np.meshgrid(t, a, indexing='ij')
    scale = (np.floor(u * 22) + np.floor(w * k / (2 * np.pi))) % 2
    col = np.where(scale[..., None] > 0, base, mix(base, V3(1, 1, 1), 0.45))
    belly = np.sin(w) < -0.55
    col = np.where((belly & (u < 0.8))[..., None], srgb('f5efe2'), col)
    col = np.where((u < 0.17)[..., None], base * 0.7, col)
    col = np.where((u < 0.035)[..., None], srgb('f5efe2'), col)
    col = np.where((u > 0.86)[..., None], base * 0.85, col)
    return v, np.clip(col, 0, 1)


def boat(g):
    """Small flat boat."""
    n = 13
    t = np.linspace(-1, 1, n)
    L, W_ = 1.5, 0.42
    w = W_ * (1 - np.abs(t) ** 3.2 * 0.72)
    z = 0.10 * np.abs(t) ** 2.4
    c = MID * 0.8
    for s in (-1, 1):
        lo = np.stack([t * L, s * w * 0.78, z - 0.12], 1)
        hi = np.stack([t * L * 1.03, s * w, z + 0.22], 1)
        for a, b, off in ((lo, hi, 0), (lo * (1, 0.92, 1), hi * (1, 0.92, 1), 1)):
            v = np.stack([a, b])
            p = grid(v if (s > 0) != bool(off) else v[:, ::-1], np.stack([v[..., 0], v[..., 2]], -1).reshape(-1, 2), c)
            g.add('wood', p)
        g.add('wood', tube(hi, 0.022, 6, True, DARK))
    v = np.stack([np.stack([t * L, -w * 0.78, z - 0.12], 1), np.stack([t * L, w * 0.78, z - 0.12], 1)])
    g.add('wood', grid(v, np.stack([v[..., 0], v[..., 1]], -1).reshape(-1, 2), c * 0.9), grid(v[:, ::-1] - (0, 0, 0.02), np.stack([v[..., 0], v[..., 1]], -1).reshape(-1, 2), c * 0.7))
    f = np.linspace(-0.96, 0.96, 11)  # floor boards above the water line
    fw = W_ * (1 - np.abs(f) ** 3.2 * 0.72) * 0.875
    v = np.stack([np.stack([f * L, -fw, 0 * f + 0.042], 1), np.stack([f * L, fw, 0 * f + 0.042], 1)])
    g.add('wood', grid(v, np.stack([v[..., 0], v[..., 1]], -1).reshape(-1, 2), c * 0.95))
    for x in (-0.75, 0.0, 0.75):
        g.add('wood', box((0.16, 0.66, 0.03), 0.004, MID).at(T(x, 0, 0.12)))
    for s in (-1, 1):
        g.add('wood', box((0.04, W_ * 0.62, 0.34), 0.004, c).at(T(s * L, 0, 0.13)))
    lantern(g, T(1.28, 0, 0.98), 0.12, 0.3, 'f1e2c4', '桜', 'chochin2')
    g.add('wood', tube([(1.28, 0, 0.1), (1.42, 0, 0.7), (1.38, 0, 1.0), (1.28, 0, 1.0)], 0.014, 6, True, DARK))


def bonsai(g, m, seed=0):
    r = np.random.default_rng(seed)
    g.add('glaze', box((0.34, 0.24, 0.1), 0.012, srgb('2c4e66')).at(T(0, 0, 0.05)), m=m)
    g.add('leaf', box((0.30, 0.20, 0.02), 0.005, srgb('3d5a20')).at(T(0, 0, 0.105)), m=m)
    p = land3([(0, 0, 0.1), (0.05, 0, 0.18), (-0.02, 0.01, 0.26), (0.06, 0, 0.36)], 5)
    g.add('bark', tube(p, np.linspace(0.022, 0.008, len(p)), 7, True, srgb('6b4a3a'), tile=0.4), m=m)
    import nature
    for x, y, z, s in ((0.07, 0, 0.40, 0.13), (-0.09, 0.02, 0.29, 0.11), (0.14, -0.02, 0.27, 0.09)):
        v, f = icosphere(1)
        q = Group('q')
        q.add('leaf', Part(v * (s, s, s * 0.4) + (x, y, z), f, None, None, srgb('1f3316')))
        d = unit(r.normal(size=(18, 3)) + (0, 0, 0.7))
        nature.cards(q, 'pine', d * (s, s, s * 0.42) + (x, y, z), 0.10, (x, y, z - 0.1), None, seed, 0, np.tile(srgb('9fb26a') * 1.6, (18, 1)), 0.9, axis=(0, 0, 1.0))
        g.merge(q, m)


def noren():
    """Shop curtain in four strips: rest shape as grids, hanging from z = 0 in the xz plane."""
    out = []
    w, h = 0.42, 0.62
    for i in range(4):
        x0 = -0.86 + i * 0.43
        xs, zs = np.linspace(0, w, 6), np.linspace(0, -h, 8)
        v = np.array([[(x0 + x, 0.0, z) for x in xs] for z in zs])
        out.append(v)
    return out


FLAMES = []  # the lit panes of the stone lanterns, which get brighter when somebody comes near


def lit(g, kind, m, s=1.0):
    q = Group('lantern')
    kind(q, m, s, 'flame')
    f = Group(f'Lantern flame {len(FLAMES) + 1}')
    f.parts['flame'] = q.parts.pop('flame')
    v = np.concatenate([p.v for p in f.parts['flame']])
    FLAMES.append((f, (v.min(0) + v.max(0)) / 2))
    g.merge(q)


def yard(g):
    """Static props of the forecourt and the paths."""
    H = lambda x, y: float(land.height(x, y))
    umbrella(g, T(4.0, -1.55, 0))
    bench(g, T(4.15, -0.75, 0) @ R('z', 6))
    q = T(4.15, -0.75, 0.435) @ R('z', 6)
    g.add('paint', lathe([(0.0001, 0.0), (0.16, 0.0), (0.17, 0.02), (0.162, 0.02), (0.155, 0.008), (0.0001, 0.008)], 20, srgb('1d1512')), m=q @ T(0.42, 0.05, 0))
    cup(g, q @ T(0.36, 0.08, 0.01), '9fb08a', 1.2)
    cup(g, q @ T(0.48, 0.02, 0.01), 'c9b8a0', 1.2)
    lit(g, kasuga, T(2.35, 1.75, H(2.35, 1.75)))
    lit(g, kasuga, T(-9.35, 1.6, H(-9.35, 1.6)), 0.95)
    lit(g, kasuga, T(-10.5, 4.6, H(-10.5, 4.6)), 0.9)
    lit(g, kasuga, T(-5.7, 4.75, H(-5.7, 4.75)), 0.9)
    lit(g, yukimi, T(-10.9, -3.35, H(-10.9, -3.35)), 1.05)
    lit(g, yukimi, T(2.0, -4.35, H(2.0, -4.35)), 0.95)
    for i, (x, y) in enumerate(((-6.1, 2.35), (-5.72, 2.45), (-5.36, 2.62))):
        jizo(g, T(x, y, H(x, y) - 0.02) @ R('z', 15 - 6 * i), (0.95, 0.8, 0.88)[i], ('c8231c', 'd8a02a', 'c8231c')[i])
    # firewood against the shed, tub, broom, potted trees
    r = np.random.default_rng(6)
    for i in range(8):
        for j in range(5):
            p = V3(2.72 + 0.0, 3.55 + i * 0.13 + (j % 2) * 0.06, 0.12 + j * 0.115) if False else V3(10.15, 3.4 + i * 0.135 + (j % 2) * 0.065, 0.09 + j * 0.115)
            c = mix(srgb('8a5a36'), srgb('b98a5a'), r.random())
            g.add('bark', tube([p - (0.2, 0, 0), p + (0.2, 0, 0)], 0.062, 7, False, srgb('7a5a44'), tile=0.6))
            for s in (-1, 1):
                g.add('wood', lathe([(0.061, 0), (0.0001, 0.001)], 7, c * 1.2, tile=0.3).at(T(*(p + (s * 0.2, 0, 0))) @ R('y', 90 * s)))
    for x, y, s in ((10.35, 1.95, 1.0), (10.78, 2.35, 0.8)):
        g.add('glaze', lathe(np.array([(0.12, 0), (0.16, 0.05), (0.2, 0.26), (0.215, 0.28), (0.18, 0.28), (0.17, 0.2), (0.0001, 0.2)]) * s, 16, srgb('2f5a7a') if s == 1 else srgb('8a4a2c')), m=T(x, y, 0.02))
        import nature
        nature.shrub(g, x, y, 0.5 * s, 77 + int(x * 10), np.clip(srgb('ff7fa8'), 0, 1), 0.27 * s)
    g.add('wood', tube([(10.0, 2.42, 0.02), (9.93, 2.32 + 0.12, 1.35)], 0.014, 6, True, LIGHT * 0.8))
    for i in range(14):
        a = i * 0.45
        g.add('leaf', tube([(10.0, 2.42, 0.38), (10.0 + 0.09 * np.cos(a), 2.42 + 0.05 * np.sin(a), 0.02)], [0.01, 0.006], 4, False, srgb('9a7a3e')))
    # posts with a string of lanterns over the yard
    posts = [(1.95, -2.55), (6.6, -3.45), (11.7, -2.75)]
    for x, y in posts:
        g.add('wood', pole(0.05, 3.2, 9, DARK, -0.2, 0.042), m=T(x, y, H(x, y)))
    ropes = []
    for (a, b), n in zip(((posts[0], posts[1]), (posts[1], posts[2])), (6, 5)):
        t = np.linspace(0, 1, 25)
        p = np.stack([mix(a[0], b[0], t), mix(a[1], b[1], t), 3.12 - 0.42 * 4 * t * (1 - t)], 1)
        g.add('ink', tube(p, 0.008, 4, False, BLACK))
        ropes += [p[int(round((i + 0.7) / (n + 0.4) * 24))] for i in range(n)]
    return ropes
