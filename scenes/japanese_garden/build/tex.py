"""Procedural PBR textures, made with numpy. All of them repeat."""
import os
import numpy as np
from kit import fbm, noise, smooth, mix, srgb, unit

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), 'textures')


def encode(x):
    x = np.clip(x, 0, 1)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * x ** (1 / 2.4) - 0.055)


def save(name, rgb, quality=90, alpha=None, folder=None, fmt=None):
    """Writes stored values (already encoded) with row 0 at the top."""
    import bpy
    h, w = rgb.shape[:2]
    if rgb.ndim == 2:
        rgb = np.repeat(rgb[..., None], 3, 2)
    px = np.ones((h, w, 4), np.float32)
    px[..., :3] = np.clip(rgb, 0, 1)
    if alpha is not None:
        px[..., 3] = np.clip(alpha, 0, 1)
    im = bpy.data.images.new('tmp', w, h, alpha=alpha is not None)
    im.colorspace_settings.name = 'Non-Color'
    im.alpha_mode = 'CHANNEL_PACKED'
    im.pixels.foreach_set(px[::-1].reshape(-1))
    ext = fmt or ('png' if alpha is not None else 'jpg')
    path = os.path.join(folder or OUT, f'{name}.{ext}')
    im.filepath_raw = path
    im.file_format = {'png': 'PNG', 'jpg': 'JPEG', 'webp': 'WEBP'}[ext]
    im.save(quality=quality)
    bpy.data.images.remove(im)
    return path


def normal(h, strength):
    """Tangent-space normal map from a height map in units of texels. Green points up the image."""
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / 2 * strength
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / 2 * strength
    n = unit(np.stack([-dx, dy, np.ones_like(h)], -1))
    return n * 0.5 + 0.5


def coords(n, a, b=None, z=0.0):
    """Noise coordinates over the tile, with a x b periods."""
    b = b or a
    u = (np.arange(n) + 0.5) / n
    y, x = np.meshgrid(u, u, indexing='ij')
    return np.stack([x * a, y * b, np.full_like(x, z)], -1), (a, b, 4096)


def pn(n, a, b=None, octaves=4, z=0.0, gain=0.5):
    p, per = coords(n, a, b, z)
    return fbm(p, octaves, gain, per)


def write(name, base, rough, height, strength, metal=0.0, q=88):
    save(name + '_base', encode(base), q)
    orm = np.stack([np.ones_like(rough), rough, np.broadcast_to(metal, rough.shape)], -1)
    save(name + '_orm', orm, q)
    save(name + '_n', normal(height, strength), 92)


def wood(n=1024):
    u = (np.arange(n) + 0.5) / n
    y, x = np.meshgrid(u, u, indexing='ij')
    warp = pn(n, 1, 3, 3, 3.3)
    ring = 0.5 + 0.5 * np.sin(2 * np.pi * (y * 9 + 1.6 * warp))
    fine = pn(n, 2, 90, 3, 8.1)
    pores = smooth(0.25, 0.7, pn(n, 6, 220, 2, 5.5))
    blot = pn(n, 2, 4, 4, 1.7)
    h = 0.45 * ring + 0.6 * fine - 0.9 * pores
    k = 0.72 + 0.13 * (ring - 0.5) + 0.16 * fine - 0.25 * pores + 0.12 * blot
    base = k[..., None] * np.array([1.0, 0.93, 0.84])
    write('wood', base, np.clip(0.66 - 0.1 * ring + 0.12 * pores + 0.08 * blot, 0, 1), h, 2.2)


def plaster(n=512):
    a, b, c = pn(n, 3, octaves=5), pn(n, 24, octaves=3, z=4), pn(n, 2, 1, 4, 9)
    base = (0.86 + 0.05 * a + 0.03 * b - 0.07 * smooth(0.1, 0.8, c))[..., None] * np.array([1, 0.985, 0.95])
    write('plaster', base, 0.86 + 0.06 * b, a * 0.8 + b * 0.8, 1.4)


def stone(n=1024):
    a, b = pn(n, 4, octaves=6, gain=0.6), pn(n, 90, octaves=2, z=2)
    speck = smooth(0.35, 0.6, pn(n, 140, octaves=1, z=7)) - smooth(0.4, 0.65, pn(n, 120, octaves=1, z=11))
    base = (0.66 + 0.2 * a + 0.1 * b + 0.14 * speck)[..., None] * np.array([1, 0.985, 0.95])
    lichen = smooth(0.32, 0.5, pn(n, 7, octaves=4, z=20))[..., None]
    base = mix(base, np.array([0.74, 0.75, 0.6]), lichen * 0.45)
    write('stone', base, 0.84 + 0.08 * a, a * 2.4 + b * 0.9 + speck * 0.5, 2.0)


def tile(n=512):
    a, b = pn(n, 5, octaves=5), pn(n, 60, octaves=2, z=3)
    streak = pn(n, 14, 2, 4, 6)
    base = (0.72 + 0.16 * a + 0.05 * b + 0.12 * streak)[..., None] * np.array([0.97, 1.0, 1.04])
    write('tile', base, np.clip(0.46 + 0.12 * a + 0.08 * streak, 0.2, 0.9), a + 0.6 * b, 1.1)


def paint(n=512):
    """Lacquer: even colour, slight dust and wear."""
    a, b = pn(n, 3, octaves=5, z=2), pn(n, 3, 40, 3, 5)
    wear = smooth(0.42, 0.62, pn(n, 9, 14, 5, 13))
    base = (0.88 + 0.06 * a + 0.05 * b - 0.32 * wear)[..., None] * np.ones(3)
    write('paint', base, np.clip(0.36 + 0.1 * a + 0.3 * wear, 0.1, 1), 0.7 * b - 1.0 * wear, 1.0)


def bark(n=1024):
    warp = pn(n, 4, 4, 3, 2)
    p, per = coords(n, 5, 16, 4.0)
    p[..., 1] += 0.9 * warp
    ridge = 1 - np.abs(fbm(p, 4, 0.55, per)) * 2.2
    fine = pn(n, 40, 60, 3, 9)
    band = smooth(0.2, 0.6, pn(n, 26, 3, 3, 15))
    base = (0.5 + 0.24 * ridge + 0.1 * fine + 0.08 * band)[..., None] * np.array([1, 0.93, 0.87])
    write('bark', np.clip(base, 0.05, 1), 0.88 + 0.05 * fine, ridge * 5 + fine, 1.6)


def tatami(n=512):
    u = np.arange(n) / n
    y, x = np.meshgrid(u, u, indexing='ij')
    rib = np.abs(np.sin(np.pi * 40 * y))
    weave = 0.5 + 0.5 * np.sin(2 * np.pi * 64 * x + np.pi * np.floor(40 * y))
    base = (0.62 + 0.18 * rib + 0.1 * weave + 0.08 * pn(n, 30, 6, 3, 1))[..., None] * np.array([1, 0.95, 0.62])
    write('tatami', base, 0.8 + 0.1 * weave, 2 * rib + weave, 0.8)


def cloth(n=512):
    u = np.arange(n) / n
    y, x = np.meshgrid(u, u, indexing='ij')
    a = np.sin(2 * np.pi * 96 * x) * np.sin(2 * np.pi * 96 * y)
    b = pn(n, 6, octaves=4)
    base = (0.86 + 0.08 * a + 0.08 * b)[..., None] * np.ones(3)
    write('cloth', base, 0.9 + 0 * a, 0.8 * a + b, 0.9)


def paper(n=512):
    """Washi: long fibres in a translucent sheet."""
    f = np.zeros((n, n))
    r = np.random.default_rng(4)
    for _ in range(420):
        x, y, a = r.random(3) * (n, n, np.pi)
        k = r.uniform(-0.02, 0.02)
        for _ in range(r.integers(30, 120)):
            f[int(y) % n, int(x) % n] += 0.5
            a += k
            x += np.cos(a)
            y += np.sin(a)
    f = np.clip((f + np.roll(f, 1, 0) + np.roll(f, 1, 1)) / 1.5, 0, 1)
    b = pn(n, 5, octaves=5, z=3)
    base = (0.9 + 0.05 * b - 0.1 * f)[..., None] * np.array([1, 0.97, 0.9])
    write('paper', base, 0.8 + 0 * b, f + b, 0.6)


def strata(n=1024):
    """The cut earth at the sides of the diorama: v goes from the bottom to the top."""
    p, per = coords(n, 4, 1, 1.0)
    u = (np.arange(n) + 0.5) / n
    y = 1 - np.repeat(u[:, None], n, 1)
    wob = 0.05 * pn(n, 3, 1, 4, 2)
    z = y + wob
    fine, grit = pn(n, 12, 12, 5, 5), pn(n, 80, 80, 2, 6)
    cols = [(0.0, '4a3a2e'), (0.18, '5d4735'), (0.30, '7a5b3e'), (0.42, '6a4a33'), (0.55, '8a6a48'), (0.66, '6d4c33'), (0.80, '4f3626'), (0.93, '33261a'), (1.1, '2b2316')]
    zz = np.array([c[0] for c in cols])
    cc = np.array([srgb(c[1]) for c in cols])
    base = np.stack([np.interp(z + 0.03 * fine, zz, cc[:, k]) for k in range(3)], -1)
    line = np.exp(-((np.modf((z + 0.02 * fine) * 14)[0] - 0.5) / 0.09) ** 2)
    base = base * (1 + 0.5 * fine + 0.35 * grit - 0.25 * line)[..., None]
    h = fine * 3 + grit * 1.2 - line * 0.8
    # stones
    r = np.random.default_rng(11)
    yy, xx = np.meshgrid(np.arange(n), np.arange(n), indexing='ij')
    for _ in range(150):
        cx, cy = r.random(2) * (n, n * 0.8) + (0, n * 0.17)
        a, b, t = r.uniform(8, 34) * (0.6 + 0.8 * cy / n), 0, r.uniform(-0.5, 0.5)
        b = a * r.uniform(0.45, 0.8)
        dx = (xx - cx + n / 2) % n - n / 2
        dy = yy - cy
        q = ((dx * np.cos(t) + dy * np.sin(t)) / a) ** 2 + ((-dx * np.sin(t) + dy * np.cos(t)) / b) ** 2 + 0.25 * fine
        m = smooth(1.0, 0.85, q)
        g = r.uniform(0.10, 0.34) * np.array([1, r.uniform(0.92, 1), r.uniform(0.82, 0.98)])
        base = mix(base, g * (1 + 0.5 * fine + 0.3 * grit)[..., None], m[..., None])
        h = mix(h, 7 * np.sqrt(np.clip(1.05 - q, 0, 1)) + grit, m)
        base *= (1 - 0.5 * smooth(1.35, 1.0, q) * (1 - m))[..., None]
    write('strata', np.clip(base, 0.01, 1), 0.92 + 0.04 * fine, h, 1.5)


# ---------------------------------------------------------------- cut-out sprites
def disk(xx, yy, cx, cy, r):
    return (xx - cx) ** 2 + (yy - cy) ** 2 < r * r


def petal(xx, yy, cx, cy, a, l, w, notch=0.12):
    """Distance-like value of a cherry petal: > 0 inside."""
    dx, dy = xx - cx, yy - cy
    s = (dx * np.cos(a) + dy * np.sin(a)) / l
    t = (-dx * np.sin(a) + dy * np.cos(a)) / w
    width = np.sqrt(np.clip(s, 0, 1)) * np.sqrt(np.clip(1.02 - s ** 3, 0, 2))
    tip = 1 - notch * np.exp(-(t / 0.16) ** 2)
    return np.minimum(width - np.abs(t), (tip - s) * 3), s, t


def blossoms(n=1024):
    """2 x 2 clusters of cherry flowers, with alpha."""
    r = np.random.default_rng(21)
    yy, xx = np.meshgrid(np.arange(n) + 0.5, np.arange(n) + 0.5, indexing='ij')
    col = np.zeros((n, n, 3))
    al = np.zeros((n, n))
    hgt = np.zeros((n, n))
    h = n / 2
    for cell in range(4):
        ox, oy = (cell % 2) * h, (cell // 2) * h
        flowers = []
        for k in range(15):
            a, d = r.uniform(0, 2 * np.pi), h * 0.33 * np.sqrt(r.random())
            flowers.append((ox + h / 2 + d * np.cos(a), oy + h / 2 + d * np.sin(a), r.uniform(0.10, 0.145) * h, r.uniform(0, 6.3), r.uniform(0.45, 1), k / 15))
        for cx, cy, rad, rot, squash, depth in flowers:
            tone = mix(np.array([0.80, 0.36, 0.50]), np.array([1.0, 0.80, 0.86]), 0.35 + 0.65 * depth) * r.uniform(0.92, 1.04)
            x0, x1, y0, y1 = (int(np.clip(v, 0, n)) for v in (cx - rad * 1.3, cx + rad * 1.3, cy - rad * 1.3, cy + rad * 1.3))
            X, Y = xx[y0:y1, x0:x1], (yy[y0:y1, x0:x1] - cy) / squash + cy
            for p in range(5):
                q, s, t = petal(X, Y, cx, cy, rot + p * 2 * np.pi / 5, rad, rad * 0.46)
                m = np.clip(q * rad * 0.35 + 0.5, 0, 1) * (s > 0)
                shade = 0.70 + 0.30 * smooth(0, 0.7, s) - 0.10 * np.abs(t) + 0.04 * np.sin(t * 26)
                pc = tone * shade[..., None] * mix(np.array([0.86, 0.42, 0.56]), np.ones(3), smooth(0.02, 0.45, s)[..., None])
                region = (slice(y0, y1), slice(x0, x1))
                col[region] = mix(col[region], pc, m[..., None])
                al[region] = np.maximum(al[region], m)
            for _ in range(9):
                a, d = r.uniform(0, 6.3), rad * r.uniform(0.12, 0.34)
                m = disk(xx, yy, cx + d * np.cos(a), cy + d * np.sin(a) * squash, max(1.3, rad * 0.045))
                col[m] = srgb('f2c84b')
                m = disk(xx, yy, cx, cy, rad * 0.10)
                col[m] = srgb('b3345c')
    cutout('blossom', col, al)


def cutout(name, col, al, q=None):
    """Spreads the colour under the transparent texels, so that mipmaps have no dark rims."""
    w = (al > 0.5).astype(float)
    c = col * w[..., None]
    for _ in range(6):
        for ax in (0, 1):
            for d in (1, -1, 3, -3):
                k = np.roll(w, d, ax)
                e = (w == 0) & (k > 0)
                c[e] = np.roll(c, d, ax)[e]
                w[e] = 1
    c[w == 0] = col[al > 0.5].mean(0)
    save(name, encode(c), alpha=al)


def leafshape(xx, yy, cx, cy, a, l, w, power=1.0):
    dx, dy = xx - cx, yy - cy
    s = (dx * np.cos(a) + dy * np.sin(a)) / l
    t = (-dx * np.sin(a) + dy * np.cos(a)) / w
    return np.sin(np.pi * np.clip(s, 0, 1) ** power) - np.abs(t), s, t


def maple(n=512):
    r = np.random.default_rng(5)
    yy, xx = np.meshgrid(np.arange(n) + 0.5, np.arange(n) + 0.5, indexing='ij')
    col, al = np.zeros((n, n, 3)), np.zeros((n, n))
    for k in range(26):
        cx, cy = n / 2 + r.normal(0, n * 0.17), n / 2 + r.normal(0, n * 0.17)
        rot, l = r.uniform(0, 6.3), n * r.uniform(0.11, 0.16)
        tone = mix(srgb('8e1b10'), srgb('ef6a22'), r.random() ** 1.3) * (0.55 + 0.45 * k / 26)
        for d, s_ in ((0, 1), (0.75, 0.9), (-0.75, 0.9), (1.5, 0.66), (-1.5, 0.66), (2.3, 0.36), (-2.3, 0.36)):
            q, s, t = leafshape(xx, yy, cx, cy, rot + d, l * s_, l * s_ * 0.20, 0.62)
            m = np.clip(q * l * 0.12 + 0.3, 0, 1) * (s > 0) * (s < 1)
            pc = tone * (0.82 + 0.25 * s - 0.15 * np.exp(-(t / 0.1) ** 2))[..., None]
            col = mix(col, pc, m[..., None])
            al = np.maximum(al, m)
    cutout('maple', col, al)


def blades(name, n, count, spread, length, width, tones, seed, up=True):
    r = np.random.default_rng(seed)
    yy, xx = np.meshgrid(np.arange(n) + 0.5, np.arange(n) + 0.5, indexing='ij')
    col, al = np.zeros((n, n, 3)), np.zeros((n, n))
    for k in range(count):
        t0 = k / count
        cx, cy, a = spread(r, n)
        l, w = n * r.uniform(*length), n * r.uniform(*width)
        q, s, t = leafshape(xx, yy, cx, cy, a, l, w, 0.7)
        m = np.clip(q * w * 0.6 + 0.35, 0, 1) * (s > 0) * (s < 1)
        tone = mix(srgb(tones[0]), srgb(tones[1]), r.random()) * (0.45 + 0.55 * t0)
        pc = tone * (0.75 + 0.35 * s - 0.12 * np.exp(-(t / 0.12) ** 2))[..., None]
        col = mix(col, pc, m[..., None])
        al = np.maximum(al, m)
    cutout(name, col, al)


def foliage():
    # pine needles: a fan seen from the side; bamboo and shrub leaves: loose sprays
    blades('pine', 512, 150, lambda r, n: (n * r.uniform(0.2, 0.8), n * r.uniform(0.55, 0.92), r.uniform(-2.75, -0.4)), (0.28, 0.5), (0.0035, 0.006), ('1d3d1c', '5b8234'), 3)
    blades('bamboo', 512, 46, lambda r, n: (n * r.uniform(0.2, 0.8), n * r.uniform(0.05, 0.6), r.uniform(0.7, 2.4)), (0.2, 0.36), (0.014, 0.024), ('4d7a22', 'a9c04c'), 4)
    blades('shrub', 512, 210, lambda r, n: (n / 2 + r.normal(0, n * 0.16), n / 2 + r.normal(0, n * 0.16), r.uniform(0, 6.3)), (0.07, 0.12), (0.014, 0.022), ('23431a', '6d9336'), 5)
    blades('fern', 512, 170, fern_spread, (0.08, 0.17), (0.008, 0.013), ('2d5a1f', '7fa53c'), 6)


def fern_spread(r, n):
    k = r.random()
    side = r.choice((-1, 1))
    return n * 0.5, n * (0.97 - 0.9 * k), -np.pi / 2 + side * r.uniform(0.9, 1.25)


def ripple(n=512):
    """Small waves that repeat, as a normal map only."""
    r = np.random.default_rng(4)
    u = np.arange(n) / n * 2 * np.pi
    y, x = np.meshgrid(u, u, indexing='ij')
    h = np.zeros((n, n))
    for _ in range(90):
        k = r.integers(-15, 16, 2)
        l = np.hypot(*k)
        if l < 3:
            continue
        h += np.sin(k[0] * x + k[1] * y + r.uniform(0, 6.28)) / l ** 1.35
    save('ripple_n', normal(h, 2.2), 90)


ALL = (ripple, wood, plaster, stone, tile, paint, bark, tatami, cloth, paper, strata, blossoms, maple, foliage)


def all_(names=()):
    os.makedirs(OUT, exist_ok=True)
    for f in ALL:
        if not names or f.__name__ in names:
            f()


if __name__ == '__main__':
    import sys
    all_(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else ())
