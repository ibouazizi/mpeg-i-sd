"""The plot: outline, heights, water, paths, and the painted ground texture. Blender axes: x right, y back, z up, metres."""
import os
import numpy as np
from kit import *
import tex

W, D, CORNER = 26.0, 20.0, 2.2
BOTTOM = -2.3
WATER = -0.32


def spline(pts, n=12):
    """Closed Catmull-Rom curve."""
    p = np.asarray(pts, float)
    t = np.linspace(0, 1, n, endpoint=False)[:, None]
    out = []
    for i in range(len(p)):
        a, b, c, d = p[i - 1], p[i], p[(i + 1) % len(p)], p[(i + 2) % len(p)]
        out.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t ** 2 + (3 * b - a - 3 * c + d) * t ** 3))
    return np.concatenate(out)


def openspline(pts, n=16):
    p = np.asarray(pts, float)
    p = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    t = np.linspace(0, 1, n, endpoint=False)[:, None]
    out = [0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t ** 2 + (3 * b - a - 3 * c + d) * t ** 3) for a, b, c, d in zip(p[:-3], p[1:-2], p[2:-1], p[3:])]
    return np.vstack(out + [p[-2:-1]])


def sdf(poly, x, y):
    """Signed distance to a closed polygon, negative inside."""
    poly = np.asarray(poly, float)
    x, y = np.asarray(x, float), np.asarray(y, float)
    best = np.full(x.shape, 1e9)
    inside = np.zeros(x.shape, bool)
    for a, b in zip(poly, np.roll(poly, -1, 0)):
        d = b - a
        t = np.clip(((x - a[0]) * d[0] + (y - a[1]) * d[1]) / max(d @ d, 1e-12), 0, 1)
        best = np.minimum(best, (x - a[0] - t * d[0]) ** 2 + (y - a[1] - t * d[1]) ** 2)
        c = (a[1] > y) != (b[1] > y)
        if c.any():
            inside ^= c & (x < a[0] + (y - a[1]) * d[0] / np.where(d[1] == 0, 1e-12, d[1]))
    return np.sqrt(best) * np.where(inside, -1, 1)


def linedist(line, x, y):
    line = np.asarray(line, float)
    best = np.full(np.shape(x), 1e9)
    for a, b in zip(line[:-1], line[1:]):
        d = b - a
        t = np.clip(((x - a[0]) * d[0] + (y - a[1]) * d[1]) / max(d @ d, 1e-12), 0, 1)
        best = np.minimum(best, (x - a[0] - t * d[0]) ** 2 + (y - a[1] - t * d[1]) ** 2)
    return np.sqrt(best)


POND = spline([(-10.3, -13), (-10.5, -8), (-10.0, -5.0), (-8.4, -3.2), (-6.2, -2.7), (-4.4, -1.5), (-3.7, 0.3), (-3.2, 2.0), (-2.5, 3.2), (-2.3, 4.4), (-3.2, 5.6), (-3.1, 6.7), (-1.9, 6.9),
               (-0.7, 5.9), (0.15, 4.6), (-0.2, 3.2), (-0.35, 1.8), (0.2, 0.2), (0.8, -1.7), (1.7, -3.6), (1.6, -6.0), (0.4, -8.0), (0.0, -13)])
HILL = spline([(-16, 2.9), (-11.5, 2.7), (-9.4, 3.0), (-8.4, 3.6), (-6.8, 3.6), (-5.8, 3.4), (-4.6, 4.2), (-3.7, 5.3), (-3.5, 6.6), (-2.9, 7.4), (-1.6, 8.3), (-1.1, 9.6), (-1.0, 13), (-16, 13)], 8)
YARD = spline([(1.6, -1.2), (1.9, 1.2), (2.6, 2.6), (6, 3.2), (10.2, 2.9), (12.0, 1.4), (12.2, -1.6), (10.6, -3.0), (7.0, -3.2), (4.2, -2.9), (2.6, -2.4)], 8)
PLAZA = spline([(-4.9, -0.9), (-4.6, 1.0), (-6.0, 2.0), (-8.9, 2.1), (-9.8, 0.6), (-9.0, -1.3), (-7.0, -1.7)], 8)
ZEN = (7.6, -6.3, 4.3, 2.55)
PAVED = [openspline([(1.0, 0.0), (2.4, 0.05), (3.9, 0.35), (5.2, 0.9), (6.2, 1.5)]), openspline([(-4.7, 0.05), (-6.0, 0.35), (-7.2, 1.0), (-7.6, 1.9)]), openspline([(-7.6, 4.2), (-7.7, 5.0), (-8.0, 5.6)])]
HILLTOP = 2.2
STAIRS = (-7.6, 1.75, 4.35, 1.7)  # x, y at the foot, y at the top, width
CHERRIES = [(3.4, -4.7), (-11.3, 0.9), (1.5, 8.6)]


def zen(x, y):
    """Distance inside the rock garden, negative inside."""
    k = np.sqrt(((x - ZEN[0]) / ZEN[2]) ** 2 + ((y - ZEN[1]) / ZEN[3]) ** 2)
    a = np.abs((x - ZEN[0]) / ZEN[2]) ** 3 + np.abs((y - ZEN[1]) / ZEN[3]) ** 3
    return (a ** (1 / 3) - 1) * 2.8


ZEN_ROCKS = [(5.9, -5.7, 1.0), (9.4, -6.9, 1.25), (8.4, -5.2, 0.62)]


def height(x, y, detail=True):
    x, y = np.asarray(x, float), np.asarray(y, float)
    pond, hill = sdf(POND, x, y), sdf(HILL, x, y)
    paved = np.minimum.reduce([sdf(YARD, x, y), sdf(PLAZA, x, y), zen(x, y)] + [linedist(l, x, y) - 0.7 for l in PAVED])
    p = np.stack([x, y, np.zeros_like(x)], -1)
    soft = smooth(0.0, 0.8, paved)
    z = 0.10 * soft * (0.6 + fbm(p * 0.35 + 5, 3)) + (0.035 * fbm(p * 1.9, 3) * soft if detail else 0)
    steep = np.interp(x, [-9, -4.2, -3.2], [1.5, 1.2, 0.5])
    lift = smooth(0.05, -steep, hill)
    z = z * (1 - 0.5 * lift) + HILLTOP * lift + (0.10 * fbm(p * 0.9 + 3, 3) * lift * smooth(0, 0.6, np.abs(x - STAIRS[0]) - 0.6) if detail else 0)
    # a low mound under the cherry tree by the pond and in the front corners
    for cx, cy, h, r in ((3.5, -4.8, 0.34, 1.7), (-11.6, -6.5, 0.45, 2.4), (11.4, -7.9, 0.42, 1.9), (1.4, 8.6, 0.3, 1.8), (-11.4, 0.9, 0.22, 1.5)):
        z = z + h * np.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (r * r)) * soft
    # level ground between the top step and the pagoda
    z = mix(z, HILLTOP - 0.05, smooth(1.35, 0.95, np.abs(x - STAIRS[0])) * smooth(STAIRS[2] - 0.3, STAIRS[2] - 0.05, y) * smooth(5.6, 5.1, y))
    bed = -1.25 + 0.12 * fbm(p * 0.8 + 11, 3)
    cut = smooth(0.12, -1.25, pond)
    z = mix(z, bed, cut)
    # rim of the rock garden lies a little lower
    z = np.where(zen(x, y) < 0, -0.05, z)
    return z


def warp(x, y):
    """Rounds the corners of a rectangular grid."""
    cx, cy = W / 2 - CORNER, D / 2 - CORNER
    qx, qy = np.abs(x) - cx, np.abs(y) - cy
    m = (qx > 0) & (qy > 0)
    l = np.hypot(qx, qy)
    k = np.where(m, np.maximum(qx, qy) / np.maximum(l, 1e-9), 1)
    return np.where(m, np.sign(x) * (cx + qx * k), x), np.where(m, np.sign(y) * (cy + qy * k), y)


def lattice(step):
    nx, ny = int(round(W / step)) + 1, int(round(D / step)) + 1
    y, x = np.meshgrid(np.linspace(-D / 2, D / 2, ny), np.linspace(-W / 2, W / 2, nx), indexing='ij')
    return warp(x, y)


def ground(step=0.16):
    x, y = lattice(step)
    z = height(x, y)
    v = np.stack([x, y, z], -1)
    uv = np.stack([x / W + 0.5, y / D + 0.5], -1)
    return grid(v, uv.reshape(-1, 2))


def outline(step=0.16):
    """Points along the rim of the plot, counter-clockwise seen from above, starting at the front left."""
    x, y = lattice(step)
    e = [np.stack([a, b], -1) for a, b in ((x[0], y[0]), (x[1:, -1], y[1:, -1]), (x[-1, -2::-1], y[-1, -2::-1]), (x[-2:0:-1, 0], y[-2:0:-1, 0]))]
    return np.concatenate(e)


def sides(step=0.16):
    p = outline(step)
    p = np.vstack([p, p[:1]])
    top = height(p[:, 0], p[:, 1])
    l = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    k = 9
    t = np.linspace(0, 1, k)
    d = unit(np.gradient(p, axis=0))
    out = np.stack([d[:, 1], -d[:, 0]], 1)
    n3 = np.column_stack([out, np.zeros(len(p))])
    rows = []
    for j in t:
        z = mix(BOTTOM, top, j)
        q = np.column_stack([p, z])
        bulge = 0.10 * fbm(q * (0.9, 0.9, 1.6), 4) * np.sin(np.pi * min(1, j * 1.02)) + 0.05 * (1 - j)
        rows.append(q + n3 * (bulge - 0.03)[:, None])
    v = np.stack(rows)
    uv = np.stack(np.broadcast_arrays(l[None] / 4.6, (v[..., 2] - BOTTOM) / (0.15 - BOTTOM)), -1)
    uv[..., 1] = np.where(top[None] > 0.3, (v[..., 2] - BOTTOM) / (top[None] - BOTTOM), uv[..., 1])
    return grid(v[:, ::-1][:, ::-1], uv.reshape(-1, 2))


def grass_mask(x, y):
    """How much a point is lawn or moss, for scattering plants."""
    pond = sdf(POND, x, y)
    paved = np.minimum.reduce([sdf(YARD, x, y), sdf(PLAZA, x, y), zen(x, y) - 0.25] + [linedist(l, x, y) - 0.62 for l in PAVED])
    stair = np.maximum(np.abs(x - STAIRS[0]) - STAIRS[3] / 2 - 0.1, np.maximum(STAIRS[1] - y, y - STAIRS[2]))
    return np.minimum(np.minimum(pond, paved), stair)


# ---------------------------------------------------------------- painted ground
def rep(a, h, w, scale=1.0, shift=(0, 0)):
    """Repeats a square tile over the picture. `scale` tiles fit in 1024 texels."""
    n = a.shape[0]
    iy = ((np.arange(h) * scale + shift[0]) % n).astype(int)
    ix = ((np.arange(w) * scale + shift[1]) % n).astype(int)
    return a[np.ix_(iy, ix)]


def cells(x, y, size, seed, jitter=0.85):
    """Voronoi cells: distance to the border, cell id noise, and distance to the point."""
    gx, gy = x / size, y / size
    ix, iy = np.floor(gx).astype(int), np.floor(gy).astype(int)
    f1 = np.full(x.shape, 1e9)
    f2 = f1.copy()
    cid = np.zeros(x.shape)
    r = np.random.default_rng(seed)
    tab = r.random((64, 64, 3))
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            t = tab[(ix + dx) % 64, (iy + dy) % 64]
            d = np.hypot(ix + dx + 0.5 + (t[..., 0] - 0.5) * jitter - gx, iy + dy + 0.5 + (t[..., 1] - 0.5) * jitter - gy)
            near = d < f1
            f2 = np.where(near, f1, np.minimum(f2, d))
            cid = np.where(near, t[..., 2], cid)
            f1 = np.where(near, d, f1)
    return f2 - f1, cid, f1


def paint_ground(w=4096):
    h = int(w * D / W)
    k = w / W  # texels per metre
    X = ((np.arange(w) + 0.5) / w - 0.5) * W
    Y = (0.5 - (np.arange(h) + 0.5) / h) * D

    def field(f, q=8):
        """Smooth functions are worked out on a coarse grid."""
        cw, ch = w // q + 2, h // q + 2
        cx, cy = (np.arange(cw) * q - q / 2 + 0.5) / w, (np.arange(ch) * q - q / 2 + 0.5) / h
        xx, yy = np.meshgrid((cx - 0.5) * W, (0.5 - cy) * D)
        a = f(xx, yy).astype(np.float32)
        fx, fy = (np.arange(w) + q / 2) / q, (np.arange(h) + q / 2) / q
        i, j = fx.astype(int), fy.astype(int)
        u, v = (fx - i).astype(np.float32), (fy - j).astype(np.float32)[:, None]
        i, j = np.minimum(i, cw - 2), np.minimum(j, ch - 2)
        a0, a1 = a[j], a[j + 1]
        return (a0[:, i] * (1 - u) + a0[:, i + 1] * u) * (1 - v) + (a1[:, i] * (1 - u) + a1[:, i + 1] * u) * v

    f32 = lambda a: np.asarray(a, np.float32)
    n1, n2, n3 = (f32(tex.pn(1024, p, octaves=o, z=z, gain=g)) for p, o, z, g in ((8, 6, 1, 0.55), (64, 4, 2, 0.6), (3, 5, 3, 0.5)))
    s = 4096 / w
    big = rep(n3, h, w, 0.37 * s)
    mid = rep(n1, h, w, 0.61 * s, (100, 300))
    fine = rep(n2, h, w, 1.0 * s) * 0.6 + rep(n2, h, w, 1.73 * s, (411, 97)) * 0.4
    xx, yy = np.meshgrid(f32(X), f32(Y))
    col = np.zeros((h, w, 3), np.float32)
    hgt = np.zeros((h, w), np.float32)
    rough = np.full((h, w), 0.95, np.float32)

    # moss and grass
    a, b, c, d = (f32(srgb(q)) for q in ('3a4f1c', '66812c', '8a8f3e', '2b3d18'))
    g = mix(a, b, smooth(-0.35, 0.45, mid + 0.4 * big)[..., None])
    g = mix(g, c, (smooth(0.15, 0.6, big + 0.3 * mid) * 0.65)[..., None])
    g = mix(g, d, smooth(0.1, 0.6, -mid + 0.4 * fine)[..., None] * 0.7)
    col[:] = g * (1 + 0.55 * fine)[..., None]
    hgt[:] = fine * 2.6 + mid * 2

    def lay(mask, colour, height, r=None):
        m = mask[..., None]
        col[:] = col * (1 - m) + colour * m
        hgt[:] = hgt * (1 - mask) + height * mask
        if r is not None:
            rough[:] = rough * (1 - mask) + r * mask

    # bare earth: yard, plaza, edges of the paths
    earth = field(lambda x, y: np.minimum.reduce([sdf(YARD, x, y), sdf(PLAZA, x, y)] + [linedist(l, x, y) - 0.95 for l in PAVED] + [np.hypot(x - q[0], y - q[1]) - 0.75 for q in CHERRIES]))
    e = smooth(0.12, -0.16, earth + 0.22 * mid + 0.10 * fine)
    peb, pid, _ = cells(xx, yy, 0.055, 4)
    ec = mix(f32(srgb('a48a66')), f32(srgb('c2ab84')), smooth(-0.4, 0.4, mid + 0.4 * big)[..., None]) * (1 + 0.28 * fine)[..., None]
    stones = smooth(0.62, 0.78, pid) * smooth(0.05, 0.25, peb)
    ec = mix(ec, f32(srgb('b9b2a4')) * (0.65 + 0.6 * ((pid * 37) % 1))[..., None], (stones * 0.8)[..., None])
    lay(e, ec, fine * 1.2 + 3.0 * stones)

    # paved path of fitted flagstones
    path = field(lambda x, y: np.minimum.reduce([linedist(l, x, y) for l in PAVED]))
    gap, cid, _ = cells(xx + 0.05 * mid, yy + 0.05 * big, 0.46, 9)
    inside = smooth(0.80, 0.70, path + 0.10 * mid + 0.16 * (cid - 0.5))
    slab = smooth(0.05, 0.13, gap) * inside
    sc = mix(f32(srgb('8b8a84')), f32(srgb('b8b0a0')), ((cid * 13) % 1)[..., None]) * (0.88 + 0.22 * ((cid * 57) % 1) + 0.24 * fine + 0.12 * mid)[..., None]
    joint = inside * (1 - slab)
    lay(joint * 0.8, f32(srgb('4b5a26')) * (1 + 0.5 * fine)[..., None], fine * 1.5)
    lay(slab, sc, 9 * smooth(0.04, 0.2, gap) + fine * 0.9 + 1.4 * mid, 0.82)

    # raked gravel
    z = field(zen, 4)
    zm = smooth(0.02, -0.03, z)
    ring = np.full((h, w), 1e9, np.float32)
    for cx, cy, r in ZEN_ROCKS:
        ring = np.minimum(ring, np.hypot((xx - cx) / 1.25, yy - cy) - r * 0.72)
    phase = np.where(ring < 0.62, ring, yy + 0.18 * np.sin((xx - 3.2) * 0.9)) / 0.105
    rake = 0.5 + 0.5 * np.cos(2 * np.pi * phase)
    border = smooth(-0.22, -0.30, z)
    rake = rake * border
    gc = f32(srgb('d9d3c4')) * (0.80 + 0.20 * rake + 0.22 * fine)[..., None]
    lay(zm, gc, rake * 9 + fine * 2.0, 0.93)

    # shore and pond bed
    pond = field(lambda x, y: sdf(POND, x, y), 4) + 0.10 * mid
    lay(smooth(0.42, 0.05, pond) * 0.8, f32(srgb('57492f')) * (1 + 0.4 * fine)[..., None], fine * 2)
    big_p, bid, _ = cells(xx, yy, 0.17, 12)
    pm = smooth(0.03, 0.16, big_p)
    pc = mix(f32(srgb('5d6250')), f32(srgb('a3a083')), ((bid * 7) % 1)[..., None]) * (0.75 + 0.3 * fine + 0.2 * mid)[..., None]
    pc = mix(f32(srgb('3a3a26')), pc, pm[..., None])
    deep = field(lambda x, y: np.clip((WATER - height(x, y)) / 0.8, 0, 2), 4)[..., None]
    pc = pc * np.exp(-np.maximum(deep, 0) * f32([3.0, 1.9, 2.0])) * mix(1.0, 0.7, np.clip(deep * 12, 0, 1))
    lay(smooth(0.06, -0.10, pond), pc, 8 * np.sqrt(pm) + fine, 0.7)

    # damp dark ground on the slope, dry leaves
    hill = field(lambda x, y: sdf(HILL, x, y))
    slope = np.exp(-((hill + 0.65) / 0.6) ** 2) * smooth(-0.1, 0.4, mid + 0.3 * fine)
    lay(slope * 0.45, f32(srgb('54432a')) * (1 + 0.5 * fine)[..., None], fine * 2.5)

    # contact darkening at the feet of the garden rocks
    # fallen petals
    r = np.random.default_rng(8)
    pts = []
    for cx, cy in CHERRIES:
        q = r.normal(size=(5200, 2)) * (2.1, 1.9) + (cx, cy)
        pts.append(q)
    pts.append(r.uniform((-13, -10), (13, 10), (3600, 2)))
    pts = np.concatenate(pts)
    hd = sdf(HILL, pts[:, 0], pts[:, 1])
    keep = (sdf(POND, pts[:, 0], pts[:, 1]) > 0.1) & ((hd > 0.0) | (hd < -1.5))
    for px, py in pts[keep]:
        a = r.uniform(0, 3.14)
        l, b = r.uniform(0.016, 0.026) * k, r.uniform(0.010, 0.016) * k
        cx, cy = (px / W + 0.5) * w, (0.5 - py / D) * h
        x0, y0 = int(cx - l - 1), int(cy - l - 1)
        n = int(2 * l + 4)
        if x0 < 0 or y0 < 0 or x0 + n > w or y0 + n > h:
            continue
        v, u = np.mgrid[y0:y0 + n, x0:x0 + n] + 0.5
        d1, d2 = (u - cx) * np.cos(a) + (v - cy) * np.sin(a), -(u - cx) * np.sin(a) + (v - cy) * np.cos(a)
        m = np.clip((1 - (d1 / l) ** 2 - (d2 / b) ** 2) * 2, 0, 1)
        tone = mix(np.array([0.90, 0.52, 0.62]), np.array([1.0, 0.86, 0.89]), r.random()) * r.uniform(0.8, 1)
        reg = (slice(y0, y0 + n), slice(x0, x0 + n))
        col[reg] = mix(col[reg], tone, m[..., None])
        hgt[reg] += m * 1.5
    tex.save('ground_base', tex.encode(col), 80)
    tex.save('ground_n', tex.normal(hgt, 0.55 * w / 4096), 74)
    small = rough[::2, ::2]
    tex.save('ground_orm', np.stack([np.ones_like(small), small, np.zeros_like(small)], -1), 80)


# ---------------------------------------------------------------- water
def water_cells(step):
    x, y = lattice(step)
    d = sdf(POND, x, y)
    keep = (d[:-1, :-1] < 0.35) | (d[1:, :-1] < 0.35) | (d[:-1, 1:] < 0.35) | (d[1:, 1:] < 0.35)
    q = _quads(x.shape)[keep.reshape(-1)]
    used, inv = np.unique(q, return_inverse=True)
    return x.reshape(-1)[used], y.reshape(-1)[used], inv.reshape(-1, 4)


def _quads(shape):
    m, n = shape
    i, j = np.meshgrid(np.arange(m - 1), np.arange(n - 1), indexing='ij')
    a = (i * n + j).reshape(-1)
    return np.stack([a, a + 1, a + n + 1, a + n], 1)


if __name__ == '__main__':
    import sys
    paint_ground(int(sys.argv[-1]) if sys.argv[-1].isdigit() else 4096)
