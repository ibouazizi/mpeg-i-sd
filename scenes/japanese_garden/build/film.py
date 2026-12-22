"""Videos of the waterfall and of the shadows on the paper screen, and the painted scroll for both eyes: blender -b --python film.py -- <folder>"""
import math
import os
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
import bpy
import numpy as np
from kit import fbm, noise, smooth, srgb
from tex import OUT


def picture(path, rgb, fmt='PNG'):
    """rgb: rows from top to bottom, values as they are shown on a screen."""
    h, w = rgb.shape[:2]
    im = bpy.data.images.new('frame', w, h)
    im.colorspace_settings.name = 'Non-Color'
    px = np.ones((h, w, 4), np.float32)
    px[..., :3] = np.clip(rgb[::-1], 0, 1)
    im.pixels.foreach_set(px.reshape(-1))
    im.filepath_raw, im.file_format = path, fmt
    im.save()
    bpy.data.images.remove(im)


def movie(path, frames, fps, quality='HIGH'):
    """H.264 in MP4, with the encoder that comes with Blender."""
    h, w = frames[0].shape[:2]
    with tempfile.TemporaryDirectory() as d:
        for i, f in enumerate(frames):
            picture(os.path.join(d, f'{i:04}.png'), f)
        s = bpy.data.scenes.new('film')
        s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = w, h, 100
        s.render.fps, s.frame_start, s.frame_end = fps, 1, len(frames)
        s.view_settings.view_transform = 'Standard'
        r = s.render
        r.image_settings.file_format = 'FFMPEG'
        r.ffmpeg.format, r.ffmpeg.codec, r.ffmpeg.audio_codec = 'MPEG4', 'H264', 'NONE'
        r.ffmpeg.constant_rate_factor, r.ffmpeg.gopsize, r.ffmpeg.use_max_b_frames, r.ffmpeg.max_b_frames = quality, 24, True, 0
        r.use_file_extension = False
        r.filepath = path = os.path.abspath(path)
        e = s.sequence_editor_create()
        strip = e.strips.new_image('film', os.path.join(d, '0000.png'), 1, 1)
        for i in range(1, len(frames)):
            strip.elements.append(f'{i:04}.png')
        strip.frame_final_duration = len(frames)
        bpy.ops.render.render(animation=True, scene=s.name)
        bpy.data.scenes.remove(s)
    print(os.path.basename(path), w, h, len(frames), os.path.getsize(path))


def each(frame, n):
    with ThreadPoolExecutor(8) as pool:
        return list(pool.map(frame, range(n)))


def waterfall(w=288, h=640, n=72):
    """Threads of water that get faster as they fall."""
    v, u = np.meshgrid((np.arange(h) + 0.5) / h, (np.arange(w) + 0.5) / w, indexing='ij')
    fall = np.sqrt(v + 0.05)  # time since a drop left the edge
    fall = (fall - fall.min()) / (fall.max() - fall.min())

    def threads(x, y, per, seed):
        # A ring in the noise makes the loop seamless.
        a = 2 * np.pi * y / per
        r = per / (2 * np.pi)
        return noise(np.stack([x + seed * 7.7, np.cos(a) * r + 50, np.sin(a) * r + 50 + seed * 3], -1))
    edge = smooth(0, 0.10, u) * smooth(1, 0.90, u)
    def frame(i):
        q = i / n
        a = threads(u * 13 + 0.8 * np.sin(u * 9 + 1), fall * 5 - q * 6, 6, 1)
        b = threads(u * 27, fall * 9 - q * 12, 12, 2)
        c = threads(u * 60, fall * 16 - q * 20, 20, 3)
        k = 0.52 + 0.55 * a + 0.34 * b + 0.22 * c
        k = smooth(0.05, 1.05, k + 0.35 * smooth(0.55, 1, v) + 0.25 * smooth(0.10, 0, v))
        k = k * (0.55 + 0.45 * edge)
        rgb = np.array([0.36, 0.50, 0.60]) * (1 - k)[..., None] + np.array([0.96, 0.98, 1.0]) * k[..., None]
        return rgb
    return each(frame, n)


# ---------------------------------------------------------------- shadows
def capsule(p, a, b, ra, rb):
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = b - a
    t = np.clip(((p - a) @ d) / (d @ d), 0, 1)
    return np.linalg.norm(p - a - t[..., None] * d, axis=-1) - (ra + (rb - ra) * t)


def ellipse(p, c, r, turn=0.0):
    q = p - np.asarray(c, float)
    k, s = math.cos(turn), math.sin(turn)
    q = np.stack([q[..., 0] * k + q[..., 1] * s, -q[..., 0] * s + q[..., 1] * k], -1) / np.asarray(r, float)
    return (np.linalg.norm(q, axis=-1) - 1) * min(r)


def polygon(p, pts):
    pts = np.asarray(pts, float)
    d = np.full(p.shape[:2], 1e9)
    inside = np.zeros(p.shape[:2], bool)
    for a, b in zip(pts, np.roll(pts, -1, 0)):
        d = np.minimum(d, capsule(p, a, b, 0, 0))
        hit = ((a[1] > p[..., 1]) != (b[1] > p[..., 1])) & (p[..., 0] < (b[0] - a[0]) * (p[..., 1] - a[1]) / (b[1] - a[1] + 1e-12) + a[0])
        inside ^= hit
    return np.where(inside, -d, d)


def union(*d):
    k = 60.0  # soft joints
    return -np.log(sum(np.exp(-k * np.clip(x, -0.5, 0.5)) for x in d)) / k


def shadows(w=288, h=520, n=120):
    """A woman dances with a fan, and a cat watches."""
    H = h / w
    y, x = np.meshgrid((h - 0.5 - np.arange(h)) / w, (np.arange(w) + 0.5) / w, indexing='ij')
    p = np.stack([x, y], -1)
    grain = fbm(np.stack([x * 26, y * 26, 0 * x], -1), 3)
    glow = np.exp(-(((x - 0.62) / 0.75) ** 2 + ((y - 0.75) / 0.95) ** 2))
    paper = (0.62 + 0.38 * glow + 0.03 * grain)[..., None] * np.array([1.0, 0.86, 0.62])
    dark = np.array([0.24, 0.09, 0.05])
    def frame(i):
        a = 2 * np.pi * i / n
        sw = math.sin(a)
        lean = 0.030 * sw
        hip, chest = np.array([0.50 - 0.02 * sw, 0.55]), np.array([0.50 + lean, 0.93])
        neck = chest + (0.012 + 0.2 * lean, 0.115)
        head = neck + (0.018 + 0.25 * lean, 0.095)
        robe = polygon(p, [(0.33, 0.10), (0.30, 0.055), (0.74, 0.055), (0.67, 0.12), hip + (0.105, 0.05), chest + (0.095, -0.05), chest + (0.05, 0.06), chest + (-0.06, 0.06), chest + (-0.105, -0.06), hip + (-0.10, 0.05)])
        obi = ellipse(p, (chest + hip) / 2 + (-0.115, 0.02), (0.055, 0.10), 0.1)
        nape = capsule(p, chest + (0, 0.05), neck, 0.035, 0.028)
        face = ellipse(p, head, (0.058, 0.076), -0.12 + lean)
        hair = union(ellipse(p, head + (-0.028, 0.040), (0.082, 0.068), 0.25), ellipse(p, head + (-0.085, 0.075), (0.048, 0.044)))
        pin = union(capsule(p, head + (-0.15, 0.135), head + (0.0, 0.085), 0.005, 0.005), capsule(p, head + (0.035, 0.09), head + (0.052 + 0.012 * math.sin(2 * a), 0.02), 0.004, 0.007))
        # raised arm with the fan
        up = 0.55 + 0.30 * math.sin(a + 0.6)
        sh = chest + (0.055, 0.03)
        el = sh + 0.155 * np.array([math.cos(up), math.sin(up)])
        fo = up + 0.55 + 0.35 * math.sin(a - 0.5)
        ha = el + 0.135 * np.array([math.cos(fo), math.sin(fo)])
        arm = union(capsule(p, sh, el, 0.042, 0.034), capsule(p, el, ha, 0.030, 0.016))
        swing = 0.03 * math.sin(a - 1.1)
        sleeve = polygon(p, [sh + (0.0, 0.02), el + (0.01, 0.02), ha + (-0.035, 0.0), ha + (-0.05 + swing, -0.23), el + (-0.03 + swing * 0.7, -0.24)])
        t = fo + 0.35 + 0.5 * math.sin(a * 2 + 0.4)
        spread = 1.05 + 0.15 * math.sin(a)
        ribs = [ha + 0.175 * np.array([math.cos(t + q), math.sin(t + q)]) for q in np.linspace(-spread, spread, 12)]
        fan = polygon(p, [ha, *ribs])
        # other arm, held low
        lo = -2.0 + 0.14 * math.sin(a + 2)
        s2 = chest + (-0.06, 0.02)
        e2 = s2 + 0.15 * np.array([math.cos(lo), math.sin(lo)])
        h2 = e2 + 0.12 * np.array([math.cos(lo - 0.5), math.sin(lo - 0.5)])
        arm2 = union(capsule(p, s2, e2, 0.042, 0.034), capsule(p, e2, h2, 0.03, 0.014))
        sleeve2 = polygon(p, [s2, h2 + (0.02, 0.02), h2 + (0.03 - swing, -0.17), e2 + (0.075 - swing, -0.20)])
        # cat
        nod = 0.006 * math.sin(2 * a)
        cat = union(ellipse(p, (0.175, 0.105), (0.066, 0.085)), ellipse(p, (0.185, 0.215 + nod), (0.048, 0.042)))
        ears = union(polygon(p, [(0.147, 0.235 + nod), (0.150, 0.288 + nod), (0.180, 0.250 + nod)]), polygon(p, [(0.192, 0.250 + nod), (0.220, 0.288 + nod), (0.224, 0.235 + nod)]))
        tail = [(0.125, 0.045)]
        for k in range(1, 9):
            g = 2.9 - k * 0.22 + 0.5 * math.sin(2 * a - k * 0.5) * k / 8
            tail.append((tail[-1][0] + 0.024 * math.cos(g), tail[-1][1] + 0.024 * math.sin(g)))
        tail = union(*[capsule(p, a_, b_, 0.012, 0.012) for a_, b_ in zip(tail[:-1], tail[1:])])
        d = np.minimum.reduce([union(robe, obi, nape), union(face, hair), pin, arm, sleeve, arm2, sleeve2, cat, ears, tail])
        soft = 0.010
        k = smooth(soft, -soft, d) * 0.93
        kf = smooth(0.012, -0.012, fan) * 0.62 * (1 - k)
        m = np.clip(k + kf, 0, 1) * (0.94 + 0.06 * grain)
        flick = 1 + 0.02 * math.sin(3 * a) + 0.012 * math.sin(7 * a + 1)
        return (paper * (1 - m)[..., None] + dark * m[..., None]) * flick
    return each(frame, n)


# ---------------------------------------------------------------- hanging scroll
def scroll(eye, w=480, h=960):
    """Ink painting in layers of depth. eye: -1 left, 1 right. What is near shifts against what is far."""
    y, x0 = np.meshgrid(1 - (np.arange(h) + 0.5) / h, (np.arange(w) + 0.5) / w, indexing='ij')
    y = y * 2  # width 1, height 2
    at = lambda z: x0 + eye * 0.5 * z  # z: how far a layer is in front of the paper
    grain = fbm(np.stack([x0 * 40, y * 40, 0 * y], -1), 3)
    rgb = (np.array([0.93, 0.87, 0.74]) + 0.02 * grain[..., None]) * (0.93 + 0.07 * y[..., None] / 2)
    ink = lambda c, k: rgb * (1 - np.clip(k, 0, 1)[..., None]) + np.array(c) * np.clip(k, 0, 1)[..., None]
    x = at(-0.06)
    rgb = ink((0.80, 0.16, 0.10), smooth(0.128, 0.122, np.hypot(x - 0.66, y - 1.48)) * (0.92 + 0.10 * grain))
    x = at(-0.045)  # the mountain
    peak = 1.20 - 0.80 * np.abs(x - 0.40) ** 0.9 + 0.02 * fbm(np.stack([x * 14, 0 * x, 0 * x + 3], -1), 3)
    peak = np.minimum(peak, 1.13 + 0.012 * np.sin(x * 60))
    m = smooth(-0.004, 0.004, peak - y)
    snow = smooth(0.0, 0.03, y - (0.98 + 0.05 * np.abs(((x * 11) % 1) - 0.5) + 0.05 * fbm(np.stack([x * 9, 0 * x, 0 * x + 9], -1), 3)))
    rgb = ink((0.32, 0.39, 0.50), m * (1 - snow) * smooth(0.50, 0.85, y))
    rgb = ink((0.97, 0.96, 0.94), m * snow)
    for z, base, c, seed in ((-0.03, 0.62, (0.52, 0.56, 0.60), 1), (-0.015, 0.46, (0.36, 0.42, 0.45), 2), (0.0, 0.30, (0.22, 0.28, 0.30), 3)):
        x = at(z)
        top = base + 0.10 * fbm(np.stack([x * 3 + seed * 5, 0 * x, 0 * x + seed], -1), 4) + 0.05 * np.sin(x * 5 + seed * 2)
        rgb = ink(c, smooth(-0.003, 0.003, top - y) * smooth(top - 0.24, top, y) * 0.9)
    p = np.stack([at(0.03), y], -1)  # cranes
    for cx, cy, s in ((0.30, 1.52, 1.0), (0.46, 1.66, 0.75), (0.20, 1.70, 0.6)):
        c = np.array([cx, cy])
        q = lambda a, b: c + np.array([a, b]) * s * 0.1
        wing = np.minimum(polygon(p, [q(-0.1, 0), q(-1.0, 0.85), q(-1.35, 0.72), q(-0.55, -0.05)]), polygon(p, [q(-0.1, 0), q(0.55, 1.0), q(0.95, 1.05), q(0.35, -0.02)]))
        body = np.minimum(ellipse(p, c, (0.045 * s, 0.013 * s), 0.1), capsule(p, q(0.35, 0.03), q(1.0, 0.22), 0.006 * s, 0.004 * s))
        rgb = ink((0.98, 0.97, 0.95), smooth(0.003, -0.003, np.minimum(wing, body)))
        rgb = ink((0.12, 0.12, 0.13), np.maximum(smooth(0.004, -0.002, np.abs(wing + 0.004) - 0.001) * 0.7, smooth(0.003, -0.002, np.minimum(capsule(p, q(-1.35, 0.72), q(-0.95, 0.62), 0.004 * s, 0.006 * s), capsule(p, q(-0.45, 0), q(-1.0, -0.14), 0.003 * s, 0.002 * s)))))
        rgb = ink((0.80, 0.12, 0.08), smooth(0.003, -0.001, np.linalg.norm(p - q(1.0, 0.24), axis=-1) - 0.005 * s))
    p = np.stack([at(0.055), y], -1)  # a branch of cherry in front
    r = np.random.default_rng(5)
    tw = [((1.05, 0.62), (0.80, 0.56), 0.022, 0.016), ((0.80, 0.56), (0.58, 0.62), 0.016, 0.011), ((0.58, 0.62), (0.36, 0.55), 0.011, 0.006), ((0.80, 0.56), (0.70, 0.40), 0.011, 0.006), ((0.70, 0.40), (0.55, 0.30), 0.006, 0.003), ((0.58, 0.62), (0.50, 0.76), 0.007, 0.003), ((0.36, 0.55), (0.24, 0.60), 0.005, 0.002)]
    wob = 0.012 * fbm(np.stack([p[..., 0] * 12, p[..., 1] * 12, 0 * y], -1), 3)
    rgb = ink((0.16, 0.12, 0.11), smooth(0.003, -0.003, np.minimum.reduce([capsule(p, *t) for t in tw]) + wob))
    for a, b, *_ in tw[1:]:
        for _ in range(5):
            c = np.array(a) + (np.array(b) - a) * r.random() + r.normal(size=2) * 0.028
            t0, s = r.uniform(0, 6), r.uniform(0.020, 0.032)
            ang = np.arctan2(p[..., 1] - c[1], p[..., 0] - c[0]) - t0
            d = np.linalg.norm(p - c, axis=-1) - s * (0.62 + 0.38 * np.abs(np.cos(2.5 * ang)) ** 0.7)
            rgb = ink((0.97, 0.72, 0.76), smooth(0.003, -0.002, d) * 0.95)
            rgb = ink((0.78, 0.22, 0.32), smooth(0.35 * s, 0.1 * s, np.linalg.norm(p - c, axis=-1)) * 0.8)
    p = np.stack([at(0.0), y], -1)  # seal of the painter
    rgb = ink((0.78, 0.12, 0.08), smooth(0.002, -0.002, np.abs(p - (0.13, 0.13)).max(-1) - 0.035))
    rgb = ink((0.95, 0.88, 0.76), smooth(0.002, -0.002, np.minimum(np.abs(np.abs(p - (0.13, 0.13)).max(-1) - 0.022) - 0.003, np.maximum(np.abs(p[..., 0] - 0.13) - 0.003, np.abs(p[..., 1] - 0.13) - 0.022))))
    return rgb


if __name__ == '__main__':
    a = sys.argv[sys.argv.index('--') + 1:]
    os.makedirs(a[0], exist_ok=True)
    what = a[1].split(',') if len(a) > 1 else ('fall', 'shadows', 'scroll')
    if 'scroll' in what:
        for eye, name in ((-1, 'scroll_base'), (1, 'scroll_right')):
            picture(os.path.join(OUT, name + '.jpg'), scroll(eye), 'JPEG')
    if 'fall' in what:
        movie(os.path.join(a[0], 'waterfall.mp4'), waterfall(), 24)
    if 'shadows' in what:
        movie(os.path.join(a[0], 'shadows.mp4'), shadows(), 15, 'MEDIUM')
