"""The sky at dusk: the sun low behind the viewer, a rising moon and Mount Fuji above a sea of clouds. python sky.py -- [preview]"""
import os
import sys
import numpy as np
from kit import fbm, mix, noise, smooth, srgb, unit
from tex import OUT

SUN = (-52, 17)     # azimuth from the front (-y) and height, as in stage.sun
FUJI = -11.0         # degrees to the right of straight back (+y)
MOON = (21.0, 19.0)


def paint(w=2048):
    h = w // 2
    # Blender's equirectangular layout: the middle is +x, u grows clockwise seen from above
    u, v = np.meshgrid(((np.arange(w) + 0.5) / w - 0.5) * 2 * np.pi, (0.5 - (np.arange(h) + 0.5) / h) * np.pi)
    d = np.stack([np.cos(v) * np.cos(u), -np.cos(v) * np.sin(u), np.sin(v)], -1)
    el = np.degrees(v)
    az = np.degrees(np.arctan2(d[..., 0], d[..., 1]))  # 0 = straight back, positive to the right
    a, e = np.radians(SUN[0]), np.radians(SUN[1])
    sun = np.array([np.sin(a) * np.cos(e), -np.cos(a) * np.cos(e), np.sin(e)])
    cs = d @ sun
    flat = unit(sun[:2])
    side = 0.5 + 0.5 * (d[..., 0] * flat[0] + d[..., 1] * flat[1]) / np.maximum(np.hypot(d[..., 0], d[..., 1]), 1e-6)  # 1 towards the sun
    C = lambda *q: np.array(q, float)

    def ramp(x, stops):
        out = np.empty((*x.shape, 3))
        for c in range(3):
            out[..., c] = np.interp(x, [s[0] for s in stops], [s[1][c] for s in stops])
        return out
    away = ramp(el, [(0, C(.50, .40, .58)), (3, C(.62, .44, .60)), (8, C(.86, .50, .56)), (15, C(.74, .46, .60)), (28, C(.38, .33, .62)), (50, C(.17, .20, .50)), (90, C(.09, .12, .36))])
    near = ramp(el, [(0, C(1.5, .70, .32)), (6, C(1.7, .82, .38)), (15, C(1.35, .74, .46)), (30, C(.72, .50, .52)), (52, C(.26, .27, .50)), (90, C(.09, .12, .36))])
    col = mix(away, near, (side ** 1.6)[..., None])
    g = np.maximum(cs, 0)
    col += C(1.6, .80, .32) * (g ** 24)[..., None] * 0.9 + C(3.0, 1.7, .8) * (g ** 180)[..., None] * 1.3
    # stars high up, away from the sun
    r = np.random.default_rng(12)
    n = 900
    p = unit(r.normal(size=(n, 3)) + (0.3, 0.9, 0.9))
    p = p[p[:, 2] > 0.36]
    uu, vv = np.arctan2(-p[:, 1], p[:, 0]), np.arcsin(p[:, 2])
    x, y = ((uu / (2 * np.pi) + 0.5) * w).astype(int) % w, ((0.5 - vv / np.pi) * h).astype(int)
    b = r.uniform(0.15, 1.0, len(p)) ** 3 * 2.2 * smooth(18, 45, np.degrees(vv)) * smooth(0.8, 0.45, side[y, x])
    for dx in (0, 1):
        for dy in (0, 1):
            col[y + dy, (x + dx) % w] += b[:, None] * C(.9, .95, 1.1)

    # moon
    ma, me = np.radians(MOON[0]), np.radians(MOON[1])
    m = np.array([np.sin(ma) * np.cos(me), np.cos(ma) * np.cos(me), np.sin(me)])
    ang = np.degrees(np.arccos(np.clip(d @ m, -1, 1)))
    right = unit(np.cross(m, (0, 0, 1.0)))
    up = np.cross(right, m)
    q = np.stack([d @ right, d @ up, 0 * ang], -1) * 38
    face = 1.0 - 0.30 * smooth(-0.05, 0.45, fbm(q + 4.2, 4)) - 0.10 * fbm(q * 3, 3)
    disc = smooth(1.62, 1.52, ang)
    col = mix(col, C(1.75, 1.55, 1.30) * face[..., None], disc[..., None])
    col += C(.55, .42, .42) * (np.exp(-ang / 2.6) * (1 - disc) * 0.55 + np.exp(-ang / 9) * 0.22)[..., None]

    # high thin clouds and banks, lit from below
    z = np.maximum(d[..., 2], 0.03)
    c1 = np.stack([d[..., 0] / z * 0.55, d[..., 1] / z * 0.9, 0 * z], -1)
    lim = smooth(2.5, 13, el) * smooth(75, 40, el)
    f = fbm(c1 * 0.9 + 0.35 * fbm(c1 * 0.7 + 9, 2)[..., None] + 3, 6, 0.55)
    f2 = fbm((c1 * 0.9 + 3) + (-0.10 * flat[0], -0.10 * flat[1], 0), 4, 0.5)
    k = smooth(0.02, 0.42, f) * lim
    warm = mix(C(.98, .50, .50), C(2.0, .95, .50), side[..., None])
    cool = mix(C(.42, .32, .52), C(.80, .46, .42), side[..., None])
    lit = smooth(-0.25, 0.35, f - f2 + 0.12)
    col = mix(col, mix(cool, warm, lit[..., None]), (0.75 * k)[..., None])
    # flat streaks near the horizon
    s = np.stack([np.cos(np.radians(az)) * 2.2, np.sin(np.radians(az)) * 2.2, el * 0.42], -1)
    st = fbm(s + 31, 5, 0.55)
    ks = smooth(0.05, 0.38, st) * smooth(1.5, 5, el) * smooth(20, 8, el)
    col = mix(col, mix(C(.95, .56, .60), C(2.0, 1.05, .55), side[..., None]), (0.6 * ks)[..., None])

    # mountains far away, one ridge behind the other
    def ridge(height, rough, seed, colour, haze, base=0.0):
        nonlocal col
        t = np.radians(az)
        line = base + height * (0.62 + 0.75 * fbm(np.stack([np.cos(t) * rough, np.sin(t) * rough, 0 * t + seed], -1)[:1], 5, 0.5)[0])
        m = smooth(-0.04, 0.04, line[None] - el)
        c = mix(colour, haze, smooth(line[None], -0.6, el)[..., None] ** 0.8)
        col = mix(col, c, (m * (el > -3))[..., None])
    hazeA, hazeB = C(.72, .50, .64), C(1.25, .74, .55)
    haze = mix(hazeA, hazeB, side[..., None])
    ridge(2.6, 5, 2.2, mix(C(.50, .38, .60), C(.95, .56, .50), side[..., None]), haze)
    # Fuji: concave slopes, snow in the last light
    x = (az - FUJI + 180) % 360 - 180
    top, foot = 14.6, 40.0
    t = np.abs(x) / foot
    prof = top * np.where(t < 1, (1 - np.clip(t, 0, 1)) ** 1.0 * np.exp(-1.55 * np.clip(t, 0, 1)), 0)
    crater = 0.96 * top - 0.18 + 0.12 * np.sin(x * 3.2) + 0.08 * np.sin(x * 7 + 1)
    prof = np.minimum(prof, crater) + 0.10 * noise(np.stack([x * 0.9, 0 * x, 0 * x + 5], -1)) * (t > 0.06)
    body = smooth(-0.16, 0.16, prof - el)
    # ribs run down the slope
    k = np.clip(x / np.maximum((top - el) + 1.2, 0.4), -6, 6)
    ribs = fbm(np.stack([k * 5.5, el * 0.10, 0 * k + 2], -1), 5, 0.6)
    light = np.clip(0.52 - 0.34 * np.tanh(x / 5.0) + 0.55 * ribs, 0, 1)
    snowline = 7.2 + 2.9 * fbm(np.stack([k * 7, 0 * k, 0 * k + 8], -1), 4, 0.6) + 1.1 * ribs
    snow = smooth(-0.35, 0.35, el - snowline)
    rock_c = mix(C(.20, .19, .36), C(.52, .33, .44), light[..., None])
    snow_c = mix(C(.52, .46, .74), C(1.55, .92, .88), light[..., None])
    fc = mix(rock_c, snow_c, snow[..., None])
    fc = mix(fc, haze * 0.98, (smooth(6.0, 0.0, el) * 0.92 + 0.10)[..., None])
    col = mix(col, fc, body[..., None])
    ridge(1.7, 7, 5.1, mix(C(.36, .30, .52), C(.85, .48, .44), side[..., None]), haze)
    ridge(0.95, 11, 7.7, mix(C(.27, .24, .45), C(.72, .40, .38), side[..., None]), haze)

    # sea of clouds below
    dn = np.maximum(-d[..., 2], 0.012)
    s = np.stack([d[..., 0] / dn, d[..., 1] / dn, 0 * dn], -1) * 0.62
    far = smooth(-1.0, -9, el)
    big = fbm(s * 0.55 + 2.7, 3, 0.5)
    hgt = np.abs(fbm(s + 0.5 * big[..., None] + 11, 6, 0.55))
    step = np.array([flat[0], flat[1], 0]) * 0.10
    hs = np.abs(fbm(s + step + 0.5 * big[..., None] + 11, 6, 0.55))
    puff = 1 - np.minimum(1, hgt * 2.3)
    shade = np.clip(0.5 + (hgt - hs) * -4.2 + 0.45 * (puff - 0.5) + 0.5 * big, 0, 1)
    low = mix(C(.20, .19, .38), C(.34, .23, .38), side[..., None])
    high = mix(C(.80, .52, .68), C(1.55, .84, .58), side[..., None])
    sea = mix(low, high, shade[..., None] ** 1.2)
    sea = mix(haze, sea, (far * 0.95)[..., None])
    sea = mix(sea, C(.40, .32, .50), (smooth(-25, -85, el) * 0.55)[..., None])
    col = mix(sea, col, smooth(-0.5, 0.25, el + 0.35 * noise(np.stack([az * 0.5, 0 * az, 0 * az], -1)))[..., None])
    # mist that rises over the horizon
    mist = np.exp(-np.maximum(el, 0) / 1.5) * (el > -0.5) * (0.55 + 0.45 * fbm(np.stack([np.cos(np.radians(az)) * 6, np.sin(np.radians(az)) * 6, el * 0.5], -1), 3))
    col = mix(col, haze, np.clip(mist, 0, 0.9)[..., None])
    return np.maximum(col, 0).astype(np.float32)


def write_hdr(path, a):
    """Radiance picture without compression."""
    m = a.max(-1)
    e = np.where(m > 1e-9, np.ceil(np.log2(np.maximum(m, 1e-9)) + 1e-6), 0)
    q = np.empty((*a.shape[:2], 4), np.uint8)
    q[..., :3] = np.clip(a * (256 / 2.0 ** e)[..., None], 0, 255)
    q[..., 3] = np.where(m > 1e-9, e + 128, 0)
    with open(path, 'wb') as f:
        f.write(f'#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y {a.shape[0]} +X {a.shape[1]}\n'.encode())
        f.write(q.tobytes())


if __name__ == '__main__':
    small = 'preview' in sys.argv
    a = paint(1024 if small else 2048)
    write_hdr(os.path.join(OUT, 'sky.hdr' if not small else 'sky_preview.hdr'), a)
    if small:
        import tex
        b = np.roll(a, 1024 // 4, 1)[150:760]
        b = b * 0.8
        b = b / (1 + b * 0.35)
        tex.save('sky_preview', tex.encode(np.clip(b, 0, 1)), 90, folder=sys.argv[-1])
