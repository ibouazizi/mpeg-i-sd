"""Buildings: tiled roofs, tea house, pagoda, gates, bridge, lanterns, bell tower."""
import math
import numpy as np
from kit import *
import land

# colours over the neutral textures
DARK = srgb('5a3b26') * 1.15
MID = srgb('8d6240') * 1.15
LIGHT = srgb('d0a571') * 1.15
CHAR = srgb('352b26') * 1.2
RED = srgb('d8361a') * 1.1
BLACK = srgb('26221f')
TILE = srgb('5d6670')
STONE = srgb('a7a59d') * 1.25
GOLD = srgb('e0ab45')
GREEN = srgb('2f6b4d')
WHITE = V3(1, 1, 1)


def jit(c, a=0.12):
    return np.asarray(c) * (1 + rng.uniform(-a, a)) * (1 + rng.uniform(-a, a, 3) * 0.25)


def timber(g, a, b, w, h=None, c=DARK, bevel=0.008, mat='wood'):
    g.add(mat, beam(a, b, w, h, bevel, jit(c)))


# ---------------------------------------------------------------- roofs
def slope(g, m, half, dmax, z, lift, pitch=0.23, course=0.27, r=0.055, c=TILE, caps=True, soffit=None, rafters=0.0, wood=DARK):
    """One side of a roof. s runs along the eave, d goes in towards the ridge."""
    n = max(3, int(round(2 * half / pitch)))
    p = 2 * half / n
    s0 = -half + p * (np.arange(n) + 0.5)
    cs = np.array([-p / 2, -r, 0, r, p / 2])
    ch = np.array([0.0, 0.004, r * 1.05, 0.004, 0.0])
    cn = np.array([(-0.15, 1), (-0.75, 0.66), (0, 1), (0.75, 0.66), (0.15, 1)])
    for s in s0:
        dm = dmax(abs(s))
        if dm < 0.06:
            continue
        k = max(1, int(round(dm / course)))
        e = np.linspace(0, dm, k + 1)
        v, nn, f, col, uv = [], [], [], [], []
        for i in range(k):
            tone = c * (1 + rng.uniform(-0.17, 0.17))
            base = len(v) * 1
            for d, up in ((e[i], 0.022), (min(e[i + 1] + 0.02, dm), 0.0)):
                dz = (z(d + 0.02) - z(max(d - 0.02, 0))) / (0.04 if d >= 0.02 else d + 0.02)
                for a, b, q in zip(cs, ch, cn):
                    ss = s + a
                    v.append((ss, d, z(d) + lift(ss, d) + b + up))
                    nn.append(unit(np.array([q[0], -dz * q[1], q[1]])))
                    col.append(tone)
                    uv.append((d * 1.3 + s, ss * 1.3))
            f += [(base + j, base + j + 1, base + j + 6, base + j + 5) for j in range(4)]
            b2 = len(v)
            for a, b in zip(cs, ch):  # front lip
                ss = s + a
                for up in (0.022, -0.012):
                    v.append((ss, e[i], z(e[i]) + lift(ss, e[i]) + b + up))
                    nn.append((0, -1, 0.1))
                    col.append(tone * 0.8)
                    uv.append((ss, up * 3))
            f += [(b2 + 2 * j + 1, b2 + 2 * j + 3, b2 + 2 * j + 2, b2 + 2 * j) for j in range(4)]
        g.add('tile', Part(v, f, unit(np.array(nn, float)), uv, np.array(col)), m=m)
        if caps:
            a = np.linspace(0, 2 * np.pi, 11)[:-1]
            o = np.array([s, -0.012, z(0) + lift(s, 0) + 0.012])
            ring = np.stack([o[0] + np.cos(a) * r * 1.15, np.full(10, o[1]), o[2] + np.sin(a) * r * 1.15], 1)
            g.add('tile', Part(np.vstack([o - (0, 0.012, 0), ring]), [[0, i + 1, (i + 1) % 10 + 1] for i in range(10)], np.tile((0, -1., 0), (11, 1)), np.vstack([[0, 0], ring[:, [0, 2]]]), np.vstack([[c * 1.5], np.tile(c, (10, 1))])), m=m)
    if soffit is not None:
        ds = np.linspace(0, soffit, 7)
        ss = np.linspace(-1, 1, 25)
        v = np.array([[(a * (half - d * 1.0), d, z(d) + lift(a * (half - d), d) - 0.055) for a in ss] for d in ds])
        uv = np.stack([v[..., 1], v[..., 0]], -1)
        g.add('wood', Part(v, _flipgrid(len(ds), len(ss)), None, uv.reshape(-1, 2), wood * 0.9), m=m)
        # fascia
        v = np.array([[(a * half, 0.02 + 0.0 * q, z(0) + lift(a * half, 0) - 0.01 - 0.075 * q) for a in ss] for q in (0, 1)])
        fp = grid(v, np.stack([v[..., 0], v[..., 2]], -1).reshape(-1, 2), wood)
        fp.n[:] = (0, -1, 0)
        g.add('wood', fp if True else fp, m=m)
    if rafters:
        k = int(2 * half / rafters)
        for s in np.linspace(-half + 0.1, half - 0.1, k):
            e = min(soffit, max(0.0, half - abs(s)))
            if e < 0.15:
                continue
            q = [(s, d, z(d) + lift(s, d) - 0.10) for d in (0.05, e)]
            g.add('wood', beam(q[0], q[1], 0.05, 0.07, 0, jit(wood)), m=m)


def _flipgrid(m, n):
    from kit import _grid
    return _grid(m, n)[:, ::-1]


def ridge(g, pts, w=0.17, h=0.2, c=TILE, ends=True, scale=1.0):
    pts = np.asarray(pts, float)
    for a, b in zip(pts[:-1], pts[1:]):
        x = unit(b - a) * 0.01
        g.add('tile', beam(a - x + (0, 0, h * 0.25), b + x + (0, 0, h * 0.25), w * 1.25, h * 0.5, 0.01, jit(c * 0.95, 0.06)))
        g.add('tile', beam(a - x + (0, 0, h * 0.62), b + x + (0, 0, h * 0.62), w, h * 0.3, 0.01, jit(c * 1.12, 0.06)))
    g.add('tile', tube(pts + (0, 0, h * 0.8), w * 0.42, 8, True, c * 1.05))


def oni(g, m, s=1.0, c=TILE):
    """Ornament that closes the end of a ridge, in the xz plane facing -y."""
    p = [(-0.2, 0), (0.2, 0), (0.27, 0.10), (0.21, 0.19), (0.24, 0.30), (0.13, 0.30), (0.10, 0.42), (0, 0.36), (-0.10, 0.42), (-0.13, 0.30), (-0.24, 0.30), (-0.21, 0.19), (-0.27, 0.10)]
    q = extrude(np.array(p) * s, 0.07 * s, c * 1.1).at(R('x', 90))
    d = lathe([(0.0001, 0.05 * s), (0.055 * s, 0.045 * s), (0.075 * s, 0.0)], 12, c * 1.6).at(T(0, -0.03 * s, 0.17 * s) @ R('x', 90))
    g.add('tile', q, d, m=m)


def curve(rise, run, c=0.38):
    return lambda d: rise * ((1 - c) * (d / run) + c * (d / run) ** 2)


def hiproof(g, o, hx, hy, run, rise, lift, soffit, wood=DARK, ridge_r=0.06, rafters=0.3, tip=0.16, **k):
    """Four tiled slopes up to a wall; o is the centre at eave height."""
    z = curve(rise, run)
    for a, half in ((0, hx), (180, hx), (90, hy), (270, hy)):
        depth = hy if a in (0, 180) else hx
        m = T(*o) @ R('z', a) @ T(0, -depth, 0)
        lf = lambda s, d, half=half: lift * (min(1, abs(s) / half) ** 4) * max(0, 1 - d / run) ** 2
        slope(g, m, half, lambda s, half=half: min(run, half - s), z, lf, soffit=soffit, rafters=rafters, wood=wood, **k)
    for sx in (1, -1):
        for sy in (1, -1):
            d = np.linspace(run, -0.06, 9)
            pts = np.array([(sx * (hx - e), sy * (hy - e), z(max(e, 0)) + lift * max(0, 1 - max(e, 0) / run) ** 2 + 0.05) for e in d]) + o
            pts[-1, 2] += tip * 0.4
            g.add('tile', tube(pts, [ridge_r] * 8 + [ridge_r * 0.75], 7, True, TILE * 1.0))
            g.add('tile', tube([pts[-2], pts[-1], pts[-1] + (sx * 0.08, sy * 0.08, tip * 0.8)], [ridge_r * 0.9, ridge_r * 0.7, 0.012], 7, True, TILE * 1.1))


def irimoya(g, o, hx, hy, run, rise, lift, soffit, wood=DARK):
    """Hip-and-gable roof with its ridge along x."""
    full = hy
    z = curve(rise, full, 0.30)
    gx = hx - run  # gable position
    lf = lambda half: (lambda s, d: lift * (min(1, abs(s) / half) ** 4) * max(0, 1 - d / run) ** 2)
    for a in (0, 180):
        slope(g, T(*o) @ R('z', a) @ T(0, -hy, 0), hx, lambda s: full if s < gx + 0.30 else hx - s, z, lf(hx), soffit=soffit, rafters=0.3, wood=wood)
    for a in (90, 270):
        slope(g, T(*o) @ R('z', a) @ T(0, -hx, 0), hy, lambda s: min(run, hy - s), z, lf(hy), soffit=soffit, rafters=0.3, wood=wood)
    top = z(full)
    ridge(g, np.array([(x, 0, top - 0.03 + 0.10 * (abs(x) / gx) ** 4) for x in np.linspace(-gx - 0.34, gx + 0.34, 9)]) + o, 0.2, 0.30)
    for sx in (1, -1):
        oni(g, T(*o) @ T(sx * (gx + 0.36), 0, top + 0.05) @ R('z', 90 * sx), 1.15)
        # gable wall, barge boards and pendant
        d = np.linspace(run, full, 8)
        pts = [(-(hy - e), z(e) - 0.05) for e in d]
        poly = np.array(pts + [(-y, h) for y, h in pts[::-1]][1:])
        g.add('plaster', extrude(poly, 0.05, WHITE * 0.92).at(T(*o) @ T(sx * (gx - 0.05), 0, 0) @ frame((0, 0, 0), (0, 1, 0), (0, 0, 1), (1, 0, 0))))
        for y in np.linspace(-0.8, 0.8, 7) * (hy - run) * 0.95:
            g.add('wood', beam(np.array(o) + (sx * (gx + 0.0), y, z(run) - 0.02), np.array(o) + (sx * (gx + 0.0), y, z(hy - abs(y)) - 0.12), 0.045, 0.05, 0, jit(wood)))
        for sy in (1, -1):
            q = np.array([(sx * (gx + 0.33), sy * (hy - e), z(e) + 0.0) for e in np.linspace(run - 0.15, full, 7)]) + o
            for a, b in zip(q[:-1], q[1:]):
                g.add('wood', beam(a, b, 0.05, 0.17, 0.008, wood * 1.1))
            q2 = q + (sx * 0.02, 0, 0.12)
            g.add('tile', tube(q2, 0.06, 7, True, TILE))
            # hips
            e = np.linspace(run, -0.06, 9)
            pts = np.array([(sx * (hx - k), sy * (hy - k), z(max(k, 0)) + lift * max(0, 1 - max(k, 0) / run) ** 2 + 0.05) for k in e]) + o
            g.add('tile', tube(pts, 0.065, 7, True, TILE))
            g.add('tile', tube([pts[-2], pts[-1], pts[-1] + (sx * 0.1, sy * 0.1, 0.16)], [0.06, 0.05, 0.012], 7, True, TILE * 1.1))
        peg = extrude([(0, 0.18), (-0.09, 0.1), (-0.13, -0.02), (-0.05, -0.1), (0, -0.2), (0.05, -0.1), (0.13, -0.02), (0.09, 0.1)], 0.05, wood * 1.3).at(T(*o) @ T(sx * (gx + 0.36), 0, top - 0.32) @ frame((0, 0, 0), (0, 1, 0), (0, 0, 1), (1, 0, 0)))
        g.add('wood', peg)


# ---------------------------------------------------------------- joinery
def shoji(g, w, h, m, paper='shoji', cols=4, rows=6, board=0.32, frame_c=MID, thick=0.035):
    """Sliding paper door in the xz plane, centred in x, standing on z = 0, seen from -y."""
    p = []
    f = 0.045
    p += [box((f, thick, h), 0.004, jit(frame_c)).at(T(s * (w - f) / 2, 0, h / 2)) for s in (-1, 1)]
    p += [box((w - 2 * f, thick, f), 0.004, jit(frame_c)).at(T(0, 0, z)) for z in (f / 2, h - f / 2, board + f / 2)]
    if board:
        p += [box((w - 2 * f, thick * 0.4, board - f), 0, jit(frame_c * 0.85)).at(T(0, 0, (board + f) / 2))]
    z0, z1 = board + f, h - f
    b = 0.012
    for i in range(1, cols):
        p.append(box((b, thick * 0.7, z1 - z0), 0, jit(frame_c)).at(T(-w / 2 + f + (w - 2 * f) * i / cols, 0, (z0 + z1) / 2)))
    for i in range(1, rows):
        p.append(box((w - 2 * f, thick * 0.6, b), 0, jit(frame_c)).at(T(0, 0, z0 + (z1 - z0) * i / rows)))
    g.add('wood', p, m=m)
    if paper:
        ww, hh = w - 2 * f, z1 - z0
        v = [(-ww / 2, 0.006, z0), (ww / 2, 0.006, z0), (ww / 2, 0.006, z1), (-ww / 2, 0.006, z1)]
        g.add(paper, Part(v, [[0, 1, 2, 3]], np.tile((0, -1., 0), (4, 1)), [(0, 0), (1, 0), (1, 1), (0, 1)] if paper != 'shoji' else np.array([(0, 0), (ww, 0), (ww, hh), (0, hh)]) + rng.random(2)), m=m)
        g.add('paper', Part(np.array(v) + (0, 0.004, 0), [[3, 2, 1, 0]], np.tile((0, 1., 0), (4, 1)), np.array(v)[:, [0, 2]]), m=m)


def lattice(g, w, h, m, n=12, c=DARK, glow='glow'):
    """Window with close vertical bars in front of lit paper."""
    p = [box((0.05, 0.07, h), 0.004, jit(c)).at(T(s * (w - 0.05) / 2, 0, h / 2)) for s in (-1, 1)]
    p += [box((w, 0.08, 0.055), 0.004, jit(c)).at(T(0, 0, z)) for z in (0.0275, h - 0.0275)]
    p += [box((w - 0.1, 0.02, 0.022), 0, jit(c)).at(T(0, 0.012, h * q)) for q in (0.36, 0.68)]
    p += [box((0.022, 0.035, h - 0.1), 0, jit(c)).at(T(-w / 2 + 0.05 + (w - 0.1) * (i + 0.5) / n, 0, h / 2)) for i in range(n)]
    g.add('wood', p, m=m)
    if glow:
        v = [(-w / 2 + 0.05, 0.03, 0.05), (w / 2 - 0.05, 0.03, 0.05), (w / 2 - 0.05, 0.03, h - 0.05), (-w / 2 + 0.05, 0.03, h - 0.05)]
        g.add(glow, Part(v, [[0, 1, 2, 3]], np.tile((0, -1., 0), (4, 1)), np.array(v)[:, [0, 2]]), m=m)


def boards(g, w, h, m, c=CHAR, step=0.15, batten=True):
    """Vertical boarding in the xz plane, facing -y."""
    n = max(1, int(round(w / step)))
    s = w / n
    for i in range(n):
        g.add('wood', box((s - 0.006, 0.02, h), 0, jit(c, 0.2)).at(T(-w / 2 + s * (i + 0.5), rng.uniform(-0.002, 0.002), h / 2)), m=m)
        if batten and i:
            g.add('wood', box((0.022, 0.018, h), 0, jit(c, 0.2)).at(T(-w / 2 + s * i, -0.016, h / 2)), m=m)


def wall(g, w, h, m, c=WHITE):
    v = [(-w / 2, 0, 0), (w / 2, 0, 0), (w / 2, 0, h), (-w / 2, 0, h)]
    g.add('plaster', Part(v, [[0, 1, 2, 3]], np.tile((0, -1., 0), (4, 1)), np.array(v)[:, [0, 2]] / 1.5 + rng.random(2), c), m=m)


def railing(g, a, b, h=0.72, c=DARK, post=0.9, mat='wood', w=0.06):
    a, b = np.asarray(a, float), np.asarray(b, float)
    n = max(1, int(round(np.linalg.norm(b - a) / post)))
    for i in range(n + 1):
        p = mix(a, b, i / n)
        g.add(mat, box((w, w, h), 0.005, jit(c)).at(T(*p) @ T(0, 0, h / 2)))
    for z, t in ((h, 1.15), (h * 0.62, 0.7), (h * 0.18, 0.7)):
        g.add(mat, beam(a + (0, 0, z), b + (0, 0, z), w * t, w * t * 0.8, 0.004, jit(c)))


def lantern(g, m, r=0.17, h=0.42, c='e33b22', kanji=None, glow='chochin'):
    """Paper lantern with ribs, hanging from its top at the origin."""
    n = 11
    pr = []
    for i in range(n * 2 + 1):
        t = i / (n * 2)
        a = r * (0.52 + 0.48 * np.sin(np.pi * t) ** 0.55) * (1 - 0.035 * (i % 2))
        pr.append((a, -0.05 - h + h * t))
    p = lathe(pr, 16, srgb(c), crease=400)
    g.add(glow, p, m=m)
    for z, k in ((-0.05, 1), (-0.05 - h, -1)):
        g.add('paint', lathe([(r * 0.40, -0.028), (r * 0.56, -0.026), (r * 0.56, 0.026), (r * 0.40, 0.028)], 16, BLACK).at(T(0, 0, z)), m=m)
    g.add('paint', tube([(0, 0, 0.0), (0, 0, -0.05)], 0.006, 4, False, BLACK), m=m)
    g.add('paint', tube([(0, 0, -0.07 - h), (0, 0, -0.2 - h)], [0.006, 0.022], 6, True, srgb('b3202a')), m=m)
    if kanji:
        t = text(kanji, r * 0.9, 0.004, c=BLACK, vertical=True)
        v = t.v
        for a in (0, 180):
            q = Part.__new__(Part)
            q.uv, q.c, q.f = t.uv, t.c, t.f
            ang = v[:, 0] / r
            zz = v[:, 1]
            rr = r * (0.52 + 0.48 * np.sin(np.pi * np.clip(0.5 + zz / h, 0.02, 0.98)) ** 0.55) + 0.004 + v[:, 2] * 0.5
            q.v = np.stack([np.sin(ang) * rr, -np.cos(ang) * rr, zz - 0.05 - h / 2], 1)
            q.n = unit(np.stack([np.sin(ang), -np.cos(ang), 0 * ang], 1))
            g.add('ink', q, m=m @ R('z', a))


# ---------------------------------------------------------------- tea house
HOUSE = T(6.2, 5.2, 0)


SCROLL = (-1.05, 0.395, 1.66)  # centre of the painting, in the house


def house(g):
    H = HOUSE
    F, C = 0.5, 2.95
    X, Y = 3.6, 2.7
    tb = lambda a, b, w, h=None, c=DARK, bevel=0.008: g.add('wood', beam(a, b, w, h, bevel, jit(c)), m=H)
    # footing stones, posts, frame
    for x in (-3.6, -1.8, 0, 1.8, 3.6):
        for y in (-2.7, -0.9, 0.9, 2.7):
            g.add('stone', rock((0.42, 0.42, 0.3), int(100 + x * 10 + y), 1, 4, 0.08, STONE * 0.8), m=H @ T(x, y, 0.06))
            if abs(x) == 3.6 or abs(y) == 2.7:
                tb((x, y, 0.1), (x, y, C), 0.13)
    for y in (-2.7, 2.7):
        for z, h in ((F - 0.07, 0.17), (2.42, 0.13), (C, 0.2)):
            tb((-X - 0.12, y, z), (X + 0.12, y, z), 0.12, h)
    for x in (-3.6, 3.6):
        for z, h in ((F - 0.07, 0.17), (2.42, 0.11), (C, 0.2)):
            tb((x, -Y - 0.12, z), (x, Y + 0.12, z), 0.12, h)
    # dark space below the floor
    g.add('paint', box((7.0, 5.2, 0.3), 0, srgb('0c0907')).at(T(0, 0, 0.22)), m=H)
    # tatami with cloth borders
    for i, (x, y, w, d) in enumerate([(-2.7, -1.8, 1.8, 0.9), (-2.7, -0.9, 1.8, 0.9), (-0.9, -1.8, 1.8, 0.9), (-0.9, -0.9, 1.8, 0.9), (0.9, -1.8, 1.8, 0.9), (0.9, -0.9, 1.8, 0.9), (-2.7, 0, 1.8, 0.9), (-0.9, 0, 1.8, 0.9), (0.9, 0, 1.8, 0.9)]):
        g.add('tatami', box((w - 0.01, d - 0.01, 0.06), 0, jit(srgb('c9c07e') * 1.2, 0.06)).at(T(x, y - 0.45, F + 0.0)), m=H)
        for s in (-1, 1):
            g.add('cloth', box((w - 0.01, 0.045, 0.062), 0, srgb('23402f')).at(T(x, y - 0.45 + s * (d / 2 - 0.03), F + 0.001)), m=H)
    # back wall of the room with an alcove
    wall(g, 5.4, 2.2, H @ T(-0.9, 0.45, F + 0.03), srgb('cdb88f') * 1.15)
    for x in (-3.55, -1.8, 0.0, 1.8):
        tb((x, 0.42, F), (x, 0.42, C), 0.1, None, MID)
    tb((-3.6, 0.42, 2.42), (1.8, 0.42, 2.42), 0.09, 0.11, MID)
    g.add('wood', box((1.7, 0.5, 0.12), 0.01, MID * 0.8).at(T(-0.9, 0.18, F + 0.09)), m=H)
    # partition between room and shop
    wall(g, 3.1, 2.3, H @ T(1.8, -1.15, F) @ R('z', 90), srgb('cdb88f') * 1.1)
    wall(g, 3.1, 2.3, H @ T(1.8, -1.15, F) @ R('z', -90), srgb('cdb88f') * 1.1)
    # ceiling
    g.add('wood', box((7.1, 5.2, 0.03), 0, MID * 0.7).at(T(0, 0, C - 0.12)), m=H)
    # low table with tea things and cushions
    t = T(-0.95, -1.35, F + 0.03)
    g.add('wood', box((1.1, 0.7, 0.045), 0.01, srgb('7a3b1e')).at(T(0, 0, 0.32)), m=H @ t)
    for x in (-0.47, 0.47):
        for y in (-0.27, 0.27):
            g.add('wood', box((0.06, 0.06, 0.3), 0.005, srgb('7a3b1e')).at(T(x, y, 0.15)), m=H @ t)
    pot = lathe([(0.03, 0), (0.09, 0.01), (0.115, 0.06), (0.10, 0.12), (0.05, 0.145), (0.04, 0.15)], 14, srgb('2f4a48'))
    g.add('glaze', pot, lathe([(0.052, 0.146), (0.045, 0.16), (0.012, 0.168), (0.014, 0.185), (0.0001, 0.19)], 12, srgb('2f4a48')), tube([(0.09, 0, 0.07), (0.15, 0, 0.1), (0.175, 0, 0.14)], [0.018, 0.013, 0.01], 7, False, srgb('2f4a48')), m=H @ t @ T(0.1, 0.05, 0.345))
    for x, y in ((-0.28, -0.14), (0.32, -0.16), (-0.25, 0.17)):
        cup(g, H @ t @ T(x, y, 0.343))
    for x, y, c in ((-0.95, -2.05, 'b0341f'), (-0.95, -0.7, '2c4a7c'), (-1.95, -1.35, 'c98a1f')):
        cushion(g, H @ T(x, y, F + 0.03), srgb(c))
    andon(g, H @ T(-3.05, -0.1, F + 0.03))
    vase(g, H @ T(-0.45, 0.2, F + 0.15))
    # mounting of the hanging scroll. The painting is an object of its own
    m = H @ T(*SCROLL)
    g.add('cloth', box((0.60, 0.012, 1.42), 0, srgb('4a3426')).at(T(0, 0.012, 0)), box((0.52, 0.014, 1.10), 0, srgb('b08a4a')).at(T(0, 0.010, 0)), m=m)
    g.add('wood', *[tube([(-0.35, 0, z), (0.35, 0, z)], r, 10, True, srgb('2a1610')) for z, r in ((0.71, 0.012), (-0.71, 0.022))], tube([(-0.2, 0, 0.715), (0, 0.01, 0.83), (0.2, 0, 0.715)], 0.004, 4, False, srgb('b08a4a')), m=m)
    # front bays: two lit screens, the open room, a half-open screen, the shop
    for x in (-3.16, -2.27):
        shoji(g, 0.90, 1.88, H @ T(x, -2.70 - 0.02 * (x < -3), F + 0.02), 'screen' if x < -3 else 'screen2')
    shoji(g, 0.90, 1.88, H @ T(1.32, -2.70, F + 0.02))
    shoji(g, 0.90, 1.88, H @ T(1.20, -2.66, F + 0.02), None)
    for x in (-2.7, -0.9, 0.9):
        n = 8
        for i in range(n):
            g.add('wood', box((0.014, 0.02, 0.4), 0, jit(MID)).at(T(x - 0.8 + 1.6 * i / (n - 1), -2.7, 2.66)), m=H)
        g.add('wood', box((1.66, 0.02, 0.014), 0, jit(MID)).at(T(x, -2.7, 2.62)), m=H)
        g.add('shoji', Part([(x - 0.83, -2.685, 2.48), (x + 0.83, -2.685, 2.48), (x + 0.83, -2.685, 2.86), (x - 0.83, -2.685, 2.86)], [[0, 1, 2, 3]], np.tile((0, -1., 0), (4, 1)), [(0, 0), (1.6, 0), (1.6, 0.4), (0, 0.4)]), m=H)
    # side and back walls
    for sx in (-1, 1):
        for y in (-1.8, 0, 1.8):
            q = H @ T(sx * 3.6, y, 0) @ R('z', 90 * sx)
            if sx < 0 and y == -1.8 or sx > 0 and y == 0:
                wall(g, 1.68, 0.75, q @ T(0, 0, F))
                lattice(g, 1.6, 1.1, q @ T(0, -0.03, F + 0.76))
                wall(g, 1.68, 0.4, q @ T(0, 0, 2.48))
            else:
                boards(g, 1.68, 1.05, q @ T(0, -0.02, F))
                wall(g, 1.68, 1.4, q @ T(0, 0, F + 1.05))
                g.add('wood', box((1.7, 0.05, 0.05), 0, jit(DARK)).at(T(0, -0.03, F + 1.07)), m=q)
    for x in (-2.7, -0.9, 0.9, 2.7):
        q = H @ T(x, 2.7, 0) @ R('z', 180)
        boards(g, 1.68, 1.05, q @ T(0, -0.02, F))
        wall(g, 1.68, 1.4, q @ T(0, 0, F + 1.05))
        g.add('wood', box((1.7, 0.05, 0.05), 0, jit(DARK)).at(T(0, -0.03, F + 1.07)), m=q)
    # veranda along the front and the left side
    for i in range(7):
        g.add('wood', box((5.55, 0.118, 0.035), 0.004, jit(LIGHT * 0.8, 0.1)).at(T(-0.93, -3.58 + 0.122 * i, F - 0.03)), m=H)
        g.add('wood', box((0.118, 5.6, 0.035), 0.004, jit(LIGHT * 0.8, 0.1)).at(T(-4.48 + 0.122 * i, -0.86, F - 0.03)), m=H)
    tb((-4.55, -3.62, F - 0.1), (1.86, -3.62, F - 0.1), 0.08, 0.1)
    tb((-4.55, -3.66, F - 0.1), (-4.55, 1.96, F - 0.1), 0.08, 0.1)
    for x in np.linspace(-4.5, 1.8, 6):
        g.add('stone', rock((0.3, 0.3, 0.2), int(200 + x * 9), 1, 4, 0.08, STONE * 0.75), m=H @ T(x, -3.58, 0.04))
        tb((x, -3.58, 0.05), (x, -3.58, F - 0.1), 0.09)
    for y in (-2.2, -0.8, 0.6, 1.9):
        g.add('stone', rock((0.3, 0.3, 0.2), int(300 + y * 9), 1, 4, 0.08, STONE * 0.75), m=H @ T(-4.5, y, 0.04))
        tb((-4.5, y, 0.05), (-4.5, y, F - 0.1), 0.09)
    # posts that carry the lower roof
    for x in (-4.45, -2.25, 1.85):
        tb((x, -3.52, F), (x, -3.52, 2.72), 0.1)
    tb((-4.6, -3.52, 2.74), (4.5, -3.52, 2.74), 0.1, 0.13)
    tb((-4.45, -3.6, 2.74), (-4.45, 2.0, 2.74), 0.1, 0.13)
    tb((-4.45, 1.9, F), (-4.45, 1.9, 2.72), 0.1)
    # stepping stone in front of the veranda
    g.add('stone', rock((1.5, 0.62, 0.5), 77, 3, 5, 0.06, STONE), m=H @ T(-0.9, -4.05, 0.02))
    g.add('stone', rock((0.9, 0.5, 0.26), 78, 2, 5, 0.06, STONE * 0.95), m=H @ T(-0.75, -4.62, 0.0))
    # lower roof, upper storey, main roof
    hiproof(g, V3(6.2 - 0.0, 5.2 - 0.12, 2.80), 4.95, 4.1, 2.25, 0.88, 0.16, 1.35)
    U = 3.35
    ux, uy0, uy1 = 2.7, -1.75, 1.6
    for x in (-ux, -0.9, 0.9, ux):
        for y in (uy0, uy1):
            tb((x, y, U - 0.4), (x, y, 5.2), 0.12)
    for z, h in ((U + 0.12, 0.12), (4.75, 0.1), (5.15, 0.16)):
        for y in (uy0, uy1):
            tb((-ux - 0.1, y, z), (ux + 0.1, y, z), 0.11, h)
        for x in (-ux, ux):
            tb((x, uy0 - 0.1, z), (x, uy1 + 0.1, z), 0.11, h)
    for x in (-1.8, 0, 1.8):
        lattice(g, 1.66, 1.28, H @ T(x, uy0 - 0.02, U + 0.18), 15)
        wall(g, 1.7, 0.4, H @ T(x, uy0, 4.75))
        q = H @ T(x, uy1, 0) @ R('z', 180)
        boards(g, 1.7, 0.8, q @ T(0, -0.02, U))
        wall(g, 1.7, 1.2, q @ T(0, 0, U + 0.8))
    for sx in (-1, 1):
        q = H @ T(sx * ux, (uy0 + uy1) / 2, 0) @ R('z', 90 * sx)
        wall(g, 3.3, 1.9, q @ T(0, 0, U - 0.05))
        lattice(g, 1.2, 0.95, q @ T(0, -0.03, U + 0.45), 11)
        for w in (-0.95, 0.95):
            g.add('wood', box((0.08, 0.05, 1.8), 0, jit(DARK)).at(T(w, -0.02, U + 0.9)), m=q)
    # balcony
    for i in range(4):
        g.add('wood', box((5.7, 0.13, 0.035), 0.004, jit(MID)).at(T(0, uy0 - 0.12 - 0.135 * i, U + 0.13)), m=H)
    for x in np.linspace(-2.7, 2.7, 7):
        tb((x, uy0, U + 0.07), (x, uy0 - 0.62, U + 0.07), 0.06, 0.09)
    q = Group('r')
    railing(q, (-2.85, uy0 - 0.58, U + 0.15), (2.85, uy0 - 0.58, U + 0.15), 0.6, RED * 0.8, 0.8)
    for s in (-1, 1):
        railing(q, (s * 2.85, uy0 - 0.58, U + 0.15), (s * 2.85, uy0, U + 0.15), 0.6, RED * 0.8, 0.8)
    g.merge(q, H)
    irimoya(g, V3(6.2, 5.2 - 0.075, 5.18), 3.75, 2.75, 1.05, 1.95, 0.22, 1.05)
    shop(g, H, F)
    # sign
    s = H @ T(-0.9, -4.12, 2.62) @ R('x', 8)
    g.add('wood', box((2.3, 0.06, 0.5), 0.015, srgb('5a3219') * 1.1), m=s)
    for z in (-0.25, 0.25):
        g.add('wood', box((2.38, 0.09, 0.05), 0.01, BLACK * 1.5).at(T(0, 0, z)), m=s)
    for x in (-1.15, 1.15):
        g.add('wood', box((0.05, 0.09, 0.52), 0.01, BLACK * 1.5).at(T(x, 0, 0)), m=s)
    g.add('gold', text('さくら茶屋', 0.36, 0.03, FONT, GOLD), m=s @ T(0, -0.045, 0) @ R('x', 90))


FONT = 'C:/Windows/Fonts/YuGothB.ttc'


def cup(g, m, c='d8d2c0', s=1.0):
    g.add('glaze', lathe([(0.018 * s, 0), (0.03 * s, 0.004 * s), (0.036 * s, 0.04 * s), (0.038 * s, 0.062 * s), (0.034 * s, 0.062 * s), (0.03 * s, 0.02 * s), (0.0001, 0.012 * s)], 10, srgb(c)), m=m)


def cushion(g, m, c, s=0.52, h=0.09):
    k = np.linspace(-1, 1, 9)
    y, x = np.meshgrid(k, k, indexing='ij')
    e = np.clip((1 - x ** 6) * (1 - y ** 6), 0, 1) ** 0.4
    sx, sy = x * s / 2 * (1 - 0.06 * (1 - y ** 2)), y * s / 2 * (1 - 0.06 * (1 - x ** 2))
    dent = 0.25 * np.exp(-(x ** 2 + y ** 2) / 0.06)
    top = np.stack([sx, sy, h / 2 + h / 2 * e * (1 - dent)], -1)
    bot = np.stack([sx, sy, h / 2 - h / 2 * e], -1)
    uv = np.stack([sx, sy], -1).reshape(-1, 2) * 2
    g.add('cloth', grid(top, uv, c), Part(bot, _flipgrid(9, 9), None, uv, c), m=m)


def andon(g, m, h=0.62, w=0.26, glow='glow'):
    """Floor lamp with a paper shade."""
    for x in (-1, 1):
        for y in (-1, 1):
            g.add('wood', box((0.02, 0.02, h), 0, BLACK * 1.6).at(T(x * w / 2, y * w / 2, h / 2)), m=m)
    for z in (0.02, 0.14, h - 0.01):
        g.add('wood', box((w + 0.03, w + 0.03, 0.02), 0, BLACK * 1.6).at(T(0, 0, z)), m=m)
    for a in range(4):
        v = [(-w / 2, -w / 2 + 0.004, 0.15), (w / 2, -w / 2 + 0.004, 0.15), (w / 2, -w / 2 + 0.004, h - 0.02), (-w / 2, -w / 2 + 0.004, h - 0.02)]
        g.add(glow, Part(v, [[0, 1, 2, 3]], np.tile((0, -1., 0), (4, 1)), np.array(v)[:, [0, 2]] * 2), m=m @ R('z', 90 * a))


def vase(g, m):
    g.add('glaze', lathe([(0.05, 0), (0.07, 0.02), (0.085, 0.10), (0.06, 0.2), (0.03, 0.27), (0.04, 0.3), (0.03, 0.3), (0.02, 0.26)], 14, srgb('31526e')), m=m)
    r = np.random.default_rng(3)
    for k in range(3):
        a = r.uniform(0, 6)
        q = np.array([(0, 0, 0.28), (0.06 * np.cos(a), 0.06 * np.sin(a), 0.45), (0.2 * np.cos(a), 0.16 * np.sin(a), 0.62 + 0.08 * k)])
        g.add('bark', tube(land3(q), 0.006, 5, False, srgb('5a4030')), m=m)
        for t in range(5):
            p = q[2] * (0.6 + 0.1 * t) + (0, 0, 0.12)
            card(g, 'blossom', m @ T(*p) @ R('z', r.uniform(0, 360)) @ R('x', r.uniform(30, 90)), 0.16, r.integers(4))


def land3(p, n=8):
    p = np.asarray(p, float)
    q = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    t = np.linspace(0, 1, n, endpoint=False)[:, None]
    out = [0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t ** 2 + (3 * b - a - 3 * c + d) * t ** 3) for a, b, c, d in zip(q[:-3], q[1:-2], q[2:-1], q[3:])]
    return np.vstack(out + [q[-2:-1]])


def card(g, mat, m, s, cell=None, c=(1, 1, 1)):
    uv = np.array([(0, 0), (1, 0), (1, 1), (0, 1)], float)
    if cell is not None:
        uv = uv / 2 + (0.5 * (cell % 2), 0.5 * (cell // 2))
    v = np.array([(-0.5, -0.5, 0), (0.5, -0.5, 0), (0.5, 0.5, 0), (-0.5, 0.5, 0)]) * s
    g.add(mat, Part(v, [[0, 1, 2, 3]], np.tile((0, 0, 1.), (4, 1)), uv, c), m=m)


def shop(g, H, F):
    """The bay at the right: counter, shelves and goods."""
    c = T(2.7, -2.75, 0)
    boards(g, 1.68, 0.82, H @ c @ T(0, -0.02, 0.12), DARK, 0.14)
    g.add('wood', box((1.8, 0.62, 0.05), 0.01, LIGHT).at(T(0, 0.12, 0.98)), m=H @ c)
    wall(g, 1.75, 2.3, H @ T(2.7, -1.0, F), srgb('b08a5c'))
    for z in (1.35, 1.72, 2.08):
        g.add('wood', box((1.65, 0.26, 0.03), 0, MID).at(T(2.7, -1.15, z)), m=H)
        x = 2.0
        while x < 3.42:
            k = rng.random()
            w = rng.uniform(0.07, 0.13)
            t = H @ T(x + w / 2, -1.15, z + 0.015)
            col = srgb(rng.choice(['c4392b', '2c5a8c', 'd9a53a', '3b7a4e', 'e9dcc0', '7a4a8c', '23272d']))
            if k < 0.45:
                g.add('paint', lathe([(0.0001, 0), (w * 0.45, 0), (w * 0.45, 0.17), (w * 0.4, 0.18), (0.0001, 0.182)], 10, col), m=t)
                g.add('paper', lathe([(w * 0.455, 0.05), (w * 0.455, 0.12)], 10, WHITE * 0.95), m=t)
            elif k < 0.75:
                g.add('paint', box((w * 0.9, 0.12, rng.uniform(0.1, 0.2)), 0.004, col).at(T(0, 0, 0.08)), m=t)
            else:
                g.add('glaze', lathe([(0.02, 0), (w * 0.42, 0.02), (w * 0.45, 0.09), (w * 0.2, 0.15), (w * 0.18, 0.2), (w * 0.24, 0.205)], 10, col), m=t)
            x += w + rng.uniform(0.015, 0.05)
    # skewers of dango on a plate, buns in a steamer, tea tray
    top = H @ c @ T(0, 0.05, 1.005)
    g.add('glaze', lathe([(0.0001, 0.004), (0.12, 0.004), (0.17, 0.025), (0.165, 0.028), (0.11, 0.01), (0.0001, 0.009)], 18, srgb('e8e4da')), m=top @ T(-0.55, -0.05, 0))
    for i in range(5):
        q = top @ T(-0.62 + i * 0.035, -0.05, 0.035)
        g.add('wood', tube([(0, -0.13, 0), (0, 0.13, 0.01)], 0.003, 4, True, LIGHT), m=q)
        for j, cc in enumerate(('f2a7b5', 'f5f0e2', '9cbf6a')):
            v, f = icosphere(1)
            g.add('glaze', Part(v * 0.019, f, v, v[:, :2], srgb(cc)), m=q @ T(0, -0.05 + 0.038 * j, 0.004))
    for k in range(2):
        g.add('wood', lathe([(0.0001, 0.0), (0.17, 0.0), (0.17, 0.09), (0.155, 0.09), (0.155, 0.03), (0.0001, 0.03)], 20, LIGHT * 0.9), m=top @ T(0.02, 0.0, 0.09 * k))
    for a in range(7):
        v, f = icosphere(2)
        r_ = 0.10 if a else 0
        g.add('glaze', Part(v * (0.05, 0.05, 0.034), f, unit(v / (1, 1, 0.7)), v[:, :2], srgb('f6efe0')), m=top @ T(0.02 + r_ * np.cos(a * 1.047), r_ * np.sin(a * 1.047), 0.15))
    g.add('paint', lathe([(0.0001, 0.0), (0.15, 0.0), (0.16, 0.02), (0.152, 0.02), (0.145, 0.008), (0.0001, 0.008)], 20, srgb('7c1712')), m=top @ T(0.52, -0.02, 0))
    for a in range(3):
        cup(g, top @ T(0.52 + 0.07 * np.cos(a * 2.1), -0.02 + 0.07 * np.sin(a * 2.1), 0.01), 'c9d3c0')
    cat(g, H @ T(3.28, -2.62, 1.005) @ R('z', 12))
    # side post lantern row under the eave
    for i, x in enumerate((1.98, 2.55, 3.12, 3.69, 4.26)):
        lantern(g, H @ T(x, -3.62, 2.62), 0.15, 0.36, 'e23a20' if i % 2 == 0 else 'f1e2c4', '茶' if i % 2 == 0 else '桜', 'chochin' if i % 2 == 0 else 'chochin2')


def cat(g, m):
    """Beckoning cat of glazed china."""
    v, f = icosphere(3)
    w = srgb('f4efe6')
    ell = lambda s, o, c=w, r=np.eye(4): Part(v * s, f, unit(v / np.asarray(s)), v[:, :2], c).at(T(*o) @ r)
    g.add('glaze', ell((0.075, 0.065, 0.085), (0, 0, 0.08)), ell((0.068, 0.058, 0.056), (0, -0.008, 0.20)), m=m)
    for s in (-1, 1):
        g.add('glaze', lathe([(0.026, 0), (0.016, 0.022), (0.0001, 0.042)], 8, w).at(T(s * 0.038, -0.004, 0.238) @ R('y', s * 18)), m=m)
        g.add('glaze', lathe([(0.015, 0), (0.0001, 0.026)], 6, srgb('e0483c')).at(T(s * 0.038, -0.018, 0.243) @ R('y', s * 18)), m=m)
        g.add('glaze', ell((0.03, 0.045, 0.022), (s * 0.045, -0.04, 0.02)), m=m)
        g.add('ink', ell((0.0065, 0.004, 0.009), (s * 0.024, -0.060, 0.207), BLACK), m=m)
    g.add('glaze', ell((0.006, 0.004, 0.005), (0, -0.066, 0.192), srgb('d8483c')), m=m)
    g.add('glaze', tube(land3([(-0.06, -0.02, 0.12), (-0.092, -0.04, 0.17), (-0.082, -0.055, 0.235)], 5), [0.022] * 8 + [0.024] * 3, 9, True, w), m=m)
    g.add('glaze', ell((0.026, 0.026, 0.026), (-0.08, -0.056, 0.245)), m=m)
    g.add('paint', lathe([(0.052, -0.008), (0.06, 0), (0.052, 0.008)], 16, srgb('c8201c')).at(T(0, -0.004, 0.158)), m=m)
    g.add('gold', ell((0.013, 0.011, 0.013), (0, -0.063, 0.148), GOLD), ell((0.028, 0.012, 0.042), (0.035, -0.066, 0.085), GOLD), m=m)


# ---------------------------------------------------------------- pagoda
PAGODA = (-8.3, 7.0, land.HILLTOP)


def pagoda(g):
    ox, oy, oz = PAGODA
    O = T(ox, oy, oz)
    # stone platform with steps
    for i, (s, h) in enumerate(((4.5, 0.16), (4.1, 0.16))):
        g.add('stone', box((s, s, h + 0.25), 0.03, STONE * (0.9 + 0.06 * i), tile=1.3).at(T(0, 0, 0.16 * i + h / 2 - 0.12)), m=O)
    z = 0.32
    sizes = [(1.42, 1.75, 2.55), (1.18, 1.35, 2.2), (0.95, 1.25, 1.88)]
    for t, (b, h, e) in enumerate(sizes):
        q = O @ T(0, 0, z)
        if t:
            # gallery with a railing
            k = b + 0.42
            g.add('wood', box((2 * k, 2 * k, 0.07), 0.01, RED * 0.75).at(T(0, 0, 0.02)), m=q)
            r = Group('r')
            for (x0, y0), (x1, y1) in zip([(-k, -k), (k, -k), (k, k), (-k, k)], [(k, -k), (k, k), (-k, k), (-k, -k)]):
                railing(r, (x0 * 0.95, y0 * 0.95, 0.05), (x1 * 0.95, y1 * 0.95, 0.05), 0.34, RED, 0.55, 'paint', 0.04)
            g.merge(r, q)
        for a in range(4):
            s = q @ R('z', 90 * a) @ T(0, -b, 0)
            wall(g, 2 * b, h, s)
            for x in (-1, -0.36, 0.36, 1):
                g.add('paint', lathe([(0.075, 0), (0.075, h)], 10, RED), m=s @ T(x * b, -0.01, 0))
            for zz, hh in ((0.05, 0.11), (h * 0.72, 0.08), (h - 0.05, 0.12)):
                g.add('paint', box((2 * b + 0.2, 0.09, hh), 0.006, RED).at(T(0, -0.02, zz)), m=s)
            # door and green slatted windows
            w = 0.62 * b
            g.add('paint', box((w, 0.05, h * 0.64), 0.008, RED * 0.62).at(T(0, -0.02, h * 0.36)), m=s)
            for x in (-0.25, 0.25):
                g.add('gold', box((w * 0.44, 0.02, h * 0.045), 0, GOLD).at(T(x * w, -0.055, h * 0.36)), m=s)
                g.add('gold', box((w * 0.44, 0.02, h * 0.045), 0, GOLD).at(T(x * w, -0.055, h * 0.6)), m=s)
                for bx in (-0.32, 0, 0.32):
                    g.add('gold', lathe([(0.018, 0), (0.0001, 0.014)], 6, GOLD).at(T(x * w + bx * w * 0.5, -0.066, h * 0.36) @ R('x', 90)), m=s)
            g.add('wood', box((0.012, 0.06, h * 0.64), 0, BLACK).at(T(0, -0.025, h * 0.36)), m=s)
            for sx in (-1, 1):
                x0, x1 = 0.42 * b, 0.93 * b
                g.add('ink', box((x1 - x0, 0.02, h * 0.34), 0, BLACK * 0.6).at(T(sx * (x0 + x1) / 2, -0.005, h * 0.5)), m=s)
                n = 7
                for i in range(n):
                    g.add('paint', box((0.022, 0.05, h * 0.34), 0, GREEN).at(T(sx * mix(x0 + 0.03, x1 - 0.03, i / (n - 1)), -0.03, h * 0.5)), m=s)
                g.add('paint', box((x1 - x0 + 0.04, 0.06, 0.04), 0, GREEN * 0.8).at(T(sx * (x0 + x1) / 2, -0.03, h * 0.67)), box((x1 - x0 + 0.04, 0.06, 0.04), 0, GREEN * 0.8).at(T(sx * (x0 + x1) / 2, -0.03, h * 0.33)), m=s)
            # brackets below the eaves
            for x in np.linspace(-1, 1, 5):
                for j, (l, up) in enumerate(((0.22, 0.0), (0.36, 0.09), (0.5, 0.18))):
                    g.add('paint', box((0.075, l * 2, 0.06), 0.006, RED * (0.9 + 0.1 * j)).at(T(x * b, -0.02, h + up)), m=s)
                    g.add('paint', box((0.2 + 0.05 * j, 0.075, 0.05), 0.006, WHITE * 0.9 if j == 1 else RED).at(T(x * b, -l, h + up + 0.045)), m=s)
        top = z + h + 0.18
        run = e - (sizes[t + 1][0] if t < 2 else 0.0) + (0.12 if t < 2 else 0)
        run = min(run, e - 0.02)
        rise = 0.62 if t < 2 else 1.15
        hiproof(g, V3(ox, oy, oz + top), e, e, run, rise, 0.24, 1.0, RED * 0.8, 0.055, 0.22, pitch=0.21, course=0.30)
        z = top + rise - (0.08 if t < 2 else 0)
    # finial
    s = O @ T(0, 0, z - 0.08)
    g.add('bronze', box((0.34, 0.34, 0.2), 0.02, GOLD * 0.8).at(T(0, 0, 0.1)), lathe([(0.2, 0.2), (0.17, 0.27), (0.06, 0.33), (0.13, 0.38), (0.05, 0.42)], 14, GOLD), m=s)
    g.add('gold', lathe([(0.026, 0.3), (0.018, 2.3)], 8, GOLD), m=s)
    for i in range(8):
        g.add('gold', lathe([(0.16 - 0.011 * i, -0.012), (0.18 - 0.011 * i, 0), (0.16 - 0.011 * i, 0.012), (0.13 - 0.011 * i, 0.0), (0.16 - 0.011 * i, -0.012)], 14, GOLD, crease=400), m=s @ T(0, 0, 0.56 + 0.155 * i))
    for a in range(4):
        g.add('gold', extrude([(0.02, 0), (0.15, 0.08), (0.06, 0.14), (0.17, 0.24), (0.05, 0.28), (0.02, 0.36)], 0.012, GOLD).at(R('z', 90 * a) @ R('x', 90)), m=s @ T(0, 0, 1.82))
    v, f = icosphere(2)
    g.add('gold', Part(v * 0.055, f, v, None, GOLD), Part(v * (0.045, 0.045, 0.07), f, v, None, GOLD).at(T(0, 0, 0.13)), m=s @ T(0, 0, 2.3))
    return [(ox + sx * (e + 0.02), oy + sy * (e + 0.02), oz + zt) for (b, h, e), zt in zip(sizes, _tops(sizes)) for sx in (-1, 1) for sy in (-1, 1)]


def _tops(sizes):
    z, out = 0.32, []
    for t, (b, h, e) in enumerate(sizes):
        top = z + h + 0.18
        out.append(top + 0.2)
        z = top + (0.62 if t < 2 else 1.15) - 0.08
    return out


# ---------------------------------------------------------------- gates
def torii(g, m, w=3.0, h=3.6, r=0.17, tablet='櫻宮', rope=True, sides=16, base=True, c=RED):
    """Gate in the xz plane with its middle at the origin. w is the distance between the pillars."""
    lean = 0.035
    for s in (-1, 1):
        a, b = V3(s * (w / 2 + h * lean), 0, -0.6 if base else 0), V3(s * w / 2, 0, h)
        g.add('paint', tube([a, mix(a, b, 0.5), b], [r * 1.08, r * 1.02, r * 0.94], sides, True, c), m=m)
        if base:
            k = tube([mix(a, b, 0.0), mix(a, b, 0.25)], [r * 1.24, r * 1.2], sides, True, BLACK * 1.4)
            g.add('paint', k, m=m)
        g.add('paint', lathe([(r * 1.25, -0.06), (r * 1.3, 0), (r * 1.25, 0.06)], sides, BLACK * 1.4).at(T(s * (w / 2 + 0.0), 0, h - 0.05)), m=m)
    over = w * 0.27 + 0.25
    xs = np.linspace(-1, 1, 17)
    L = w / 2 + over
    up = lambda x: 0.055 * h * np.abs(x) ** 2.6
    # shimaki and kasagi with rising ends, black cap
    a0, a1, a2 = h + r * 1.05, h + r * 2.35, h + r * 2.8
    for y0, y1, d, col, l in ((h, a0, r * 1.55, c, L * 0.965), (a0, a1, r * 2.0, c, L), (a1, a2, r * 2.35, BLACK * 1.5, L * 1.01)):
        lo = np.stack([xs * l, y0 + up(xs)], 1)
        hi = np.stack([xs * l * (1.0 + 0.02), y1 + up(xs)], 1)
        g.add('paint', extrude(np.vstack([lo, hi[::-1]]), d, col).at(R('x', 90)), m=m)
    zn = h * 0.80
    g.add('paint', box((w + 0.9 * over, r * 0.95, r * 1.5), 0.012, c).at(T(0, 0, zn)), m=m)
    for s in (-1, 1):
        for q in (-1, 1):
            g.add('paint', box((r * 0.5, r * 1.1, r * 0.4), 0.004, BLACK * 1.6).at(T(s * (w / 2 + h * lean * 0.2 + q * r * 1.35), 0, zn + r * 0.88) @ R('y', q * 9)), m=m)
    zc = (zn + r * 0.75 + h) / 2
    if tablet:
        hh = h - zn - r * 0.75
        g.add('paint', box((r * 0.9, r * 0.8, hh), 0.006, c).at(T(0, 0, zc)), m=m)
        for y in (-1, 1):
            q = m @ T(0, y * r * 0.75, zc) @ (R('z', 0) if y < 0 else R('z', 180))
            g.add('paint', box((hh * 0.62, 0.05, hh * 0.98), 0.012, BLACK * 1.4), m=q)
            g.add('gold', box((hh * 0.68, 0.03, hh * 1.05), 0.01, GOLD), m=q @ T(0, 0.012, 0))
            g.add('gold', text(tablet, hh * 0.40, 0.012, FONT, GOLD, True), m=q @ T(0, -0.03, 0) @ R('x', 90))
    if rope:
        shimenawa(g, m, w * 0.94, zn - r * 1.0, r * 0.55)


def shimenawa(g, m, w, z, r):
    """Twisted straw rope with paper streamers."""
    x = np.linspace(-w / 2, w / 2, 60)
    sag = lambda x: z - 0.10 * w * (1 - (2 * x / w) ** 2)
    thick = lambda x: r * (0.55 + 0.55 * (1 - (2 * x / w) ** 2))
    for k in range(3):
        a = x * 9.0 / (r / 0.09) + k * 2 * np.pi / 3
        t = thick(x)
        p = np.stack([x, np.cos(a) * t * 0.5, sag(x) + np.sin(a) * t * 0.5], 1)
        g.add('cloth', tube(p, t * 0.62, 7, True, srgb('cfa95f') * (0.92 + 0.08 * k)), m=m)
    for i in range(4):
        x0 = (-0.375 + 0.25 * i) * w * 0.86
        shide(g, m @ T(x0, -0.0, sag(x0) - thick(x0) * 0.9), 0.36 * min(1, w / 2.6))
    for i in range(3):
        x0 = (-0.25 + 0.25 * i) * w * 0.86
        for j in range(9):
            a = rng.uniform(0, 6.28)
            q = V3(x0, 0, sag(x0) - thick(x0) * 0.7)
            g.add('cloth', tube([q, q + (np.cos(a) * 0.03, np.sin(a) * 0.03, -0.3 * min(1, w / 2.6))], [0.012, 0.004], 4, False, srgb('d8b36a') * rng.uniform(0.8, 1.1)), m=m)


def shide(g, m, h):
    """Zigzag paper streamer."""
    w, s = h * 0.24, h / 4
    x = 0
    for i in range(4):
        v = np.array([(x - w / 2, 0, 0), (x + w / 2, 0, 0), (x + w / 2 + 0.01, -0.02, -s * 1.12), (x - w / 2 + 0.01, -0.02, -s * 1.12)]) + (0, (-0.012) * i, -s * i)
        n = np.tile((0, -1., 0.1), (4, 1))
        g.add('paper2', Part(v, [[3, 2, 1, 0]], unit(n), v[:, [0, 2]] * 2, WHITE), m=m)
        x += w * 0.42


def stairs(g):
    x, y0, y1, w = land.STAIRS
    n = 12
    for i in range(n):
        t = (i + 0.5) / n
        y = mix(y0, y1, t)
        z = land.HILLTOP * (i + 1) / n
        g.add('stone', box((w + rng.uniform(-0.05, 0.05), (y1 - y0) / n + 0.09, 0.26), 0.022, jit(STONE, 0.1), tile=1.2).at(T(x + rng.uniform(-0.02, 0.02), y, z - 0.13) @ R('z', rng.uniform(-0.8, 0.8))))
    # landing in front of the pagoda
    for i, (a, b, c) in enumerate(((-0.86, -0.3, 0.97), (-0.29, 0.38, 1.05), (0.39, 0.86, 0.93))):
        g.add('stone', box((b - a, 0.42, 0.24), 0.018, STONE * c, tile=1.2).at(T(x + (a + b) / 2, y1 + 0.265, land.HILLTOP - 0.12)))
    for s in (-1, 1):
        for i in range(5):
            t = (i + 0.5) / 5
            q = (x + s * (w / 2 + 0.16), mix(y0, y1, t), land.HILLTOP * t + 0.06)
            g.add('stone', rock((0.45, 0.72, 0.5), 400 + i * 2 + (s > 0), 2, 6, 0.12, STONE * 0.9, 0.8), m=T(*q))
    # row of small gates over the steps
    for i in range(6):
        t = 0.02 + i / 5 * 0.99
        y, z = mix(y0, y1, t), land.HILLTOP * np.clip(t, 0, 1)
        torii(g, T(x, y, z), 1.66, 2.85, 0.08, None, False, 10, False, RED * (0.94 + 0.03 * i))


# ---------------------------------------------------------------- bridge
BRIDGE = (-4.95, 1.35, 0.0, 1.55, 1.05)  # x from, x to, y, width, rise


def deck(x):
    x0, x1, _, _, rise = BRIDGE
    t = np.clip((np.asarray(x, float) - x0) / (x1 - x0), 0, 1)
    return 0.05 + rise * np.sin(np.pi * t) ** 1.15


def bridge(g):
    x0, x1, y, w, rise = BRIDGE
    n = 44
    xs = np.linspace(x0, x1, n + 1)
    for a, b in zip(xs[:-1], xs[1:]):
        p, q = V3(a, y, deck(a)), V3(b, y, deck(b))
        d = unit(q - p)
        g.add('wood', box((np.linalg.norm(q - p) - 0.008, w, 0.05), 0.006, jit(srgb('9a5a38') * 1.2, 0.14), 1).at(frame((p + q) / 2 - (0, 0, 0.025), d, (0, 1, 0), np.cross(d, (0, 1, 0)))))
    fine = np.linspace(x0, x1, 23)
    for s in (-1, 1):
        yy = y + s * (w / 2 + 0.03)
        for dz, ww, hh, c in ((-0.13, 0.10, 0.24, RED * 0.9), (0.02, 0.13, 0.07, RED)):
            for a, b in zip(fine[:-1], fine[1:]):
                g.add('paint', beam((a - 0.005, yy, deck(a) + dz), (b + 0.005, yy, deck(b) + dz), ww, hh, 0.008, c))
        for dz, r in ((0.72, 0.047), (0.45, 0.032), (0.2, 0.026)):
            g.add('paint', tube([(a, yy, deck(a) + dz) for a in fine], r, 9, True, RED))
        for a in np.linspace(x0 + 0.02, x1 - 0.02, 9):
            end = min(a - x0, x1 - a) < 0.1
            h = 0.98 if end else 0.86
            r = 0.085 if end else 0.06
            g.add('paint', lathe([(r, -0.25), (r, h)], 12, RED), m=T(a, yy, deck(a)))
            giboshi(g, T(a, yy, deck(a) + h), r * 1.12)
    # piers
    for a in (-3.2, -0.5):
        for s in (-1, 1):
            g.add('paint', lathe([(0.09, 0), (0.09, deck(a) + 1.1)], 10, RED * 0.8), m=T(a, y + s * 0.6, -1.2))
        g.add('paint', beam((a, y - 0.85, deck(a) - 0.32), (a, y + 0.85, deck(a) - 0.32), 0.13, 0.16, 0.01, RED * 0.85))
        g.add('paint', beam((a, y - 0.75, -0.02), (a, y + 0.75, -0.02), 0.08, 0.12, 0.01, RED * 0.85))


def giboshi(g, m, r):
    """Onion-shaped cap."""
    p = [(1.0, 0), (1.12, 0.2), (1.0, 0.4), (0.72, 0.6), (0.78, 0.8), (1.02, 1.15), (0.98, 1.55), (0.6, 1.95), (0.2, 2.25), (0.0001, 2.5)]
    g.add('gold', lathe(np.array(p) * r, 12, GOLD, crease=60), m=m)


# ---------------------------------------------------------------- stone lanterns
def kasuga(g, m, s=1.0, glow='glow'):
    """Tall stone lantern with six sides."""
    c = STONE
    st = lambda *a, **k: g.add('stone', lathe(np.array(a[0]) * s, sides=6, c=jit(c, 0.06), tile=1.0), m=m)
    st([(0.0001, 0.0), (0.38, 0.0), (0.38, 0.12), (0.27, 0.22), (0.17, 0.26)])
    g.add('stone', lathe(np.array([(0.15, 0.24), (0.125, 0.4), (0.12, 0.66)]) * s, 14, c), lathe(np.array([(0.12, 0.66), (0.15, 0.68), (0.15, 0.73), (0.12, 0.75), (0.125, 1.02), (0.14, 1.12)]) * s, 14, c), m=m)
    st([(0.14, 1.10), (0.32, 1.22), (0.34, 1.32), (0.0001, 1.32)])
    # fire box: corner posts, lit panes
    for a in range(6):
        q = m @ R('z', 60 * a)
        g.add('stone', box((0.055 * s, 0.055 * s, 0.32 * s), 0, c).at(T(0.215 * s, 0, 1.48 * s)), m=q)
        if a % 3 != 1:
            p = R('z', 30)
            v = np.array([(0.176, -0.095, 1.35), (0.176, 0.095, 1.35), (0.176, 0.095, 1.62), (0.176, -0.095, 1.62)]) * s
            g.add(glow, Part(v, [[0, 1, 2, 3]], np.tile((1., 0, 0), (4, 1)), v[:, 1:] * 2), m=q @ p)
        else:
            g.add('stone', box((0.03 * s, 0.2 * s, 0.32 * s), 0, c).at(R('z', 30) @ T(0.175 * s, 0, 1.48 * s)), m=q)
    st([(0.0001, 1.62), (0.40, 1.62), (0.46, 1.66), (0.44, 1.71), (0.24, 1.84), (0.12, 1.92), (0.0001, 1.93)])
    for a in range(6):
        g.add('stone', tube([(0.36 * s, 0, 1.72 * s), (0.45 * s, 0, 1.70 * s), (0.50 * s, 0, 1.76 * s), (0.47 * s, 0, 1.81 * s)], [0.035 * s, 0.035 * s, 0.03 * s, 0.012 * s], 6, True, c), m=m @ R('z', 60 * a))
    g.add('stone', lathe(np.array([(0.07, 1.90), (0.12, 1.94), (0.08, 1.99), (0.11, 2.05), (0.09, 2.13), (0.0001, 2.23)]) * s, 12, c), m=m)


def yukimi(g, m, s=1.0, glow='glow'):
    """Low lantern on spread legs, with a wide roof."""
    c = STONE
    for a in range(4):
        q = m @ R('z', 45 + 90 * a)
        p = land3([(0.40, 0, 0.0), (0.36, 0, 0.22), (0.22, 0, 0.38), (0.10, 0, 0.42)], 5) * s
        g.add('stone', tube(p, np.linspace(0.065, 0.085, len(p)) * s, 7, True, c), m=q)
    g.add('stone', lathe(np.array([(0.0001, 0.40), (0.26, 0.40), (0.31, 0.45), (0.31, 0.50), (0.0001, 0.50)]) * s, sides=6, c=c), m=m)
    for a in range(6):
        q = m @ R('z', 60 * a)
        g.add('stone', box((0.045 * s, 0.045 * s, 0.22 * s), 0, c).at(T(0.22 * s, 0, 0.61 * s)), m=q)
        v = np.array([(0.182, -0.10, 0.51), (0.182, 0.10, 0.51), (0.182, 0.10, 0.71), (0.182, -0.10, 0.71)]) * s
        g.add(glow, Part(v, [[0, 1, 2, 3]], np.tile((1., 0, 0), (4, 1)), v[:, 1:] * 2), m=q @ R('z', 30))
    g.add('stone', lathe(np.array([(0.0001, 0.71), (0.50, 0.71), (0.58, 0.74), (0.55, 0.79), (0.30, 0.91), (0.10, 0.97), (0.0001, 0.97)]) * s, sides=6, c=c), m=m)
    g.add('stone', lathe(np.array([(0.05, 0.96), (0.09, 1.0), (0.06, 1.03), (0.085, 1.08), (0.0001, 1.16)]) * s, 10, c), m=m)


# ---------------------------------------------------------------- bell tower
BELL = (11.0, -0.9)


def belfry(g):
    m = T(BELL[0], BELL[1], 0)
    for i, s in enumerate((2.5, 2.2)):
        g.add('stone', box((s, s, 0.2), 0.02, STONE * (0.88 + 0.08 * i), tile=1.2).at(T(0, 0, 0.05 + 0.17 * i)), m=m)
    f = Group('f')
    for sx in (-1, 1):
        for sy in (-1, 1):
            f.add('wood', beam((sx * 0.92, sy * 0.92, 0.3), (sx * 0.78, sy * 0.78, 2.62), 0.17, None, 0.012, jit(MID)))
            f.add('stone', box((0.3, 0.3, 0.12), 0.02, STONE).at(T(sx * 0.92, sy * 0.92, 0.33)))
    for z, k, h in ((2.35, 0.80, 0.14), (2.64, 0.78, 0.18)):
        for s in (-1, 1):
            f.add('wood', beam((-k - 0.3, s * k, z), (k + 0.3, s * k, z), 0.11, h, 0.01, jit(MID)), beam((s * k, -k - 0.3, z), (s * k, k + 0.3, z), 0.11, h, 0.01, jit(MID)))
    f.add('wood', beam((-0.9, 0, 2.66), (0.9, 0, 2.66), 0.16, 0.18, 0.01, jit(DARK)))
    f.add('wood', beam((-1.72, 0, 2.485), (-0.5, 0, 2.485), 0.09, 0.11, 0.01, jit(MID)))
    g.merge(f, m)
    hiproof(g, V3(BELL[0], BELL[1], 2.86), 1.62, 1.62, 1.6, 0.98, 0.2, 0.8, MID, 0.055, 0.24, pitch=0.21)
    g.add('tile', lathe([(0.17, 0), (0.2, 0.05), (0.1, 0.12), (0.14, 0.2), (0.12, 0.3), (0.0001, 0.42)], 12, TILE * 1.1), m=m @ T(0, 0, 3.80))
