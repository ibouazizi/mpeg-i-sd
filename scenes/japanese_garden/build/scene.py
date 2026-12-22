"""Puts the garden together: python scene.py -- <file.blend>. Lighting and MPEG-I features follow in bake.py and author.py."""
import math
import os
import sys
import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

if __name__ == '__main__':
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.preferences.addon_enable(module='bl_ext.user_default.mpeg_sd')
import arch
import land
import light
import mats
import move
import nature
import props
import stage
from arch import *
from kit import *

scene = bpy.context.scene
scene.render.fps = 24
FIXED, LOOSE, MOVING, HIDDEN, LAMPS = (bpy.data.collections.new(n) for n in ('Garden', 'Toys', 'Moving', 'Shapes for collisions', 'Lamps'))
for c in (FIXED, LOOSE, MOVING, HIDDEN, LAMPS):
    scene.collection.children.link(c)
H = lambda x, y: float(land.height(x, y))
PLAIN = {}


def put(g, coll=FIXED, origin=None):
    o = g.object(mats.get, coll, None if origin is None else V3(*origin))
    print(f'{g.name}: {g.tris}')
    return o


# ---------------------------------------------------------------- what stands still
def fixed():
    g = Group('Ground'); g.add('ground', land.ground()); put(g)
    g = Group('Cut earth'); g.add('strata', land.sides()); put(g)
    g = Group('Tea house'); arch.house(g); props.mill(g); put(g)
    g = Group('Pagoda'); corners = arch.pagoda(g); arch.stairs(g); put(g)
    g = Group('Water gate'); arch.torii(g, T(-6.6, -6.0, -0.2), 3.0, 3.7, .19); put(g)
    g = Group('Bridge'); arch.bridge(g); put(g)
    g = Group('Bell tower'); arch.belfry(g); put(g)
    g = Group('Stones'); nature.stones(g); put(g)
    g = Group('Hanging scroll')
    v = np.array([(-0.24, 0, -0.48), (0.24, 0, -0.48), (0.24, 0, 0.48), (-0.24, 0, 0.48)])
    g.add('scroll', Part(v, [[0, 1, 2, 3]], np.tile((0, -1.0, 0), (4, 1)), [(0, 0), (1, 0), (1, 1), (0, 1)]), m=arch.HOUSE @ T(*arch.SCROLL)); put(g)
    g = Group('Bonsai'); props.bonsai(g, np.eye(4), 1)
    o = put(g); o.location, o.rotation_euler = (4.35, 1.6, 0.52), (0, 0, math.radians(10))
    g = Group('Yard'); ropes = props.yard(g); props.shishi_static(g); props.koi_pole(g)
    for i, p in enumerate(ropes):
        arch.lantern(g, T(*p), .16, .38, 'e23a20' if i % 2 else 'f1e2c4', '祭' if i % 2 else '桜', 'chochin' if i % 2 else 'chochin2')
    put(g)
    g = Group('Drum'); props.taiko(g, T(2.95, 1.30, 0) @ R('z', 28)); put(g, FIXED, (2.95, 1.30, 0.78))
    for g, c in props.FLAMES:
        put(g, FIXED, c)
    g = Group('Fence'); nature.fence(g); put(g)
    g = Group('Plants'); nature.plants(g); put(g)
    clouds = []
    for name, i, h, crown, lean, base in (('Cherry tree', 0, 4.4, 1.8, (-0.9, 0.2), 0.17), ('Cherry tree at the steps', 1, 4.8, 1.9, (0.5, -0.4), 0.17), ('Cherry tree behind the house', 2, 6.4, 2.2, (-0.2, 0), 0.19)):
        g = Group(name)
        clouds.append(nature.cherry(g, *land.CHERRIES[i], i + 1, h, crown, lean, base=base))
        put(g)
    g = Group('Pine'); nature.pine(g, 11.0, -7.7, 1.0); put(g)
    g = Group('Maple'); nature.maple(g, -4.55, 3.55); put(g)
    for i, (x, y, n, s) in enumerate(((11.5, 7.0, 13, .62), (11.9, 4.7, 9, .5), (10.4, 8.7, 7, .5))):
        b = nature.bamboo_clump(i + 1, n, s)
        o = put(b, MOVING)
        o.name = f'Bamboo {i + 1}'
        o.location = (x, y, H(x, y) - 0.05)
        f = np.arange(0, 145, 8)
        a = 2 * np.pi * f / 144
        move.keys(o, 'breeze', f + 1, rotation_euler=np.stack([0.010 * np.sin(a + i), 0.012 * np.sin(2 * a + i * 2) + 0.006, 0 * a], 1))
    return corners, clouds


# ---------------------------------------------------------------- what moves on its own
def moving(corners, clouds):
    move.water(mats.get('water'))
    g = Group('Pond front'); move.water_front(g); put(g)
    g = Group('Waterfall'); move.fall(g); put(g, MOVING)
    # water in the flume and over the wheel
    # wheel: one turn in twelve seconds
    w = props.wheel()
    o = put(w, MOVING)
    o.location = props.WHEEL
    f = np.arange(0, 289, 12)
    move.keys(o, 'water wheel', f + 1, rotation_euler=np.stack([2 * np.pi * f / 288, 0 * f, 0 * f], 1))
    # deer scarer: fills for five seconds, tips, falls back on its stone
    o = put(props.shishi_moving(), MOVING)
    o.location = (props.SHISHI[0], props.SHISHI[1], H(*props.SHISHI) + 0.46)
    t = np.arange(0, 193, 1) / 24
    rest, tip = 0.30, -0.62
    a = np.interp(t, [0, 4.6, 5.0, 5.35, 6.25, 6.45, 6.53, 6.60, 6.68, 6.75, 8], [rest, rest - 0.05, rest - 0.16, tip, tip + 0.03, rest * 0.6, rest, rest - 0.07, rest, rest, rest])
    move.keys(o, 'deer scarer', np.arange(193) + 1, rotation_euler=np.stack([0 * a, a, 0 * a], 1))
    # koi
    for k, spec in enumerate(move.KOI):
        l = spec[5]
        g = Group(f'Koi {k + 1}')
        g.add('koi', move.koi_grid(l, spec[6], k + 1))
        o = put(g, MOVING)
        v = np.concatenate([p.v for p in g.parts['koi']])
        move.cache(o, move.swim(v, l), 2)
        if k == 0:  # this one is led by a coarse fish with bones
            o.mpeg_sd.shadow = move.guide(o, MOVING, spec)
            o.parent = o.mpeg_sd.shadow.parent
            continue
        n = spec[2] * 24
        f = np.arange(0, n + 1, 6)
        p, r = move.koi_path(k, len(f) - 1)
        move.keys(o, 'koi', f + 1, location=p, rotation_euler=r)
    # carp streamers and shop curtain
    g = Group('Carp streamers')
    m = props.koi_pole(Group('x'))
    fr = move.streamers(g, m, 7.05)
    move.cache(put(g, MOVING), fr, 2)
    g = Group('Shop curtain')
    fr = move.curtain(g, arch.HOUSE @ T(2.7, -2.86, 2.36))
    move.cache(put(g, MOVING), fr, 2)
    # petals and fireflies
    g = Group('Falling petals')
    fr = move.petals(g, [c[0] for c in clouds])
    move.cache(put(g, MOVING), fr, 1)
    g = Group('Fireflies')
    fr = move.fireflies(g)
    move.cache(put(g, MOVING), fr, 2)
    # boat
    g = Group('Boat'); props.boat(g)
    o = put(g, MOVING)
    f = np.arange(0, 193, 8)
    a = 2 * np.pi * f / 192
    move.keys(o, 'boat', f + 1, location=np.stack([-3.0 + 0.12 * np.sin(a), -5.0 + 0.08 * np.cos(a), land.WATER + 0.02 + 0.012 * np.sin(2 * a)], 1), rotation_euler=np.stack([0.022 * np.sin(2 * a + 1), 0.014 * np.sin(a), math.radians(38) + 0.05 * np.sin(a)], 1))
    # paper lanterns that will float on the pond
    for i, (x, y, r, s) in enumerate(((-4.8, -7.6, 0.9, 0), (-7.6, -8.2, 0.7, 1), (-2.6, -7.9, 0.8, 2), (-8.3, -5.4, 0.6, 3), (-1.6, -4.0, 0.5, 4))):
        g = Group(f'Floating lantern {i + 1}')
        g.add('wood', box((0.34, 0.34, 0.05), 0.006, LIGHT).at(T(0, 0, 0.01)))
        for a in range(4):
            q = R('z', 90 * a)
            g.add('wood', box((0.018, 0.018, 0.30), 0, MID).at(q @ T(0.12, 0.12, 0.18)))
            v = np.array([(-0.115, -0.118, 0.04), (0.115, -0.118, 0.04), (0.115, -0.118, 0.32), (-0.115, -0.118, 0.32)])
            g.add('chochin2' if i % 2 else 'afloat', Part(v, [[0, 1, 2, 3]], np.tile((0, -1.0, 0), (4, 1)), v[:, [0, 2]] * 3), m=q)
        g.add('ink', text('願', 0.13, 0.003, c=BLACK).at(T(0, -0.121, 0.18) @ R('x', 90)))
        o = put(g, MOVING)
        f = np.arange(0, 577, 16)
        a = 2 * np.pi * (f / 576 + s / 5)
        move.keys(o, 'lanterns afloat', f + 1, location=np.stack([x + r * np.cos(a), y + 0.6 * r * np.sin(a), land.WATER + 0.015 + 0.008 * np.sin(5 * a)], 1), rotation_euler=np.stack([0.02 * np.sin(4 * a), 0.02 * np.cos(3 * a), a], 1))
    # wind bells at the corners of the pagoda
    g = Group('Wind bells')
    for x, y, z in corners:
        g.add('bronze', lathe([(0.012, 0.0), (0.035, -0.012), (0.042, -0.07), (0.055, -0.095), (0.05, -0.095), (0.02, -0.02)], 9, srgb('8a7a4a')), tube([(0, 0, 0.05), (0, 0, -0.16)], 0.004, 4, False, srgb('5a4a2a')), m=T(x, y, z - 0.03))
        g.add('leaf', Part([(-0.03, 0, -0.27), (0.03, 0, -0.27), (0.03, 0, -0.15), (-0.03, 0, -0.15)], [[0, 1, 2, 3]], np.tile((0, -1.0, 0), (4, 1)), None, srgb('f0e2c0')), m=T(x, y, z - 0.03) @ R('z', x * 100 % 180))
    put(g, MOVING)


# ---------------------------------------------------------------- bell and striker
def bell():
    x, y = arch.BELL
    top = 2.52
    g = Group('Temple bell')
    c = srgb('6f7a55')
    pr = [(0.0001, -0.02), (0.18, -0.03), (0.27, -0.08), (0.31, -0.18), (0.315, -0.40), (0.33, -0.62), (0.35, -0.82), (0.385, -0.93), (0.385, -0.97), (0.34, -0.97), (0.29, -0.6), (0.27, -0.2), (0.0001, -0.1)]
    g.add('bronze', lathe(pr[::-1], 30, c, crease=40))
    for z, r in ((-0.36, 0.322), (-0.70, 0.342), (-0.90, 0.372)):
        g.add('bronze', tube([(np.cos(a) * r, np.sin(a) * r, z) for a in np.linspace(0, 2 * np.pi, 33)[:-1]], 0.010, 5, False, c * 1.1, closed=True))
    for a in range(4):
        g.add('bronze', beam((np.cos(a * np.pi / 2 + .78) * 0.318, np.sin(a * np.pi / 2 + .78) * 0.318, -0.2), (np.cos(a * np.pi / 2 + .78) * 0.345, np.sin(a * np.pi / 2 + .78) * 0.345, -0.70), 0.03, 0.02, 0, c * 1.1, up=(np.cos(a * np.pi / 2 + .78), np.sin(a * np.pi / 2 + .78), 0)))
        for i in range(3):
            for j in range(3):
                b = a * np.pi / 2 + (i - 1) * 0.28
                g.add('bronze', lathe([(0.017, 0), (0.0001, 0.022)], 6, c * 1.15).at(T(np.cos(b) * 0.315, np.sin(b) * 0.315, -0.14 - j * 0.07) @ R('z', np.degrees(b)) @ R('y', 90)))
    g.add('gold', lathe([(0.0001, 0.012), (0.07, 0.008), (0.075, 0)], 14, GOLD * 0.8).at(T(-0.345, 0, -0.78) @ R('y', -90)))
    g.add('bronze', tube([(-0.07, 0, -0.03), (-0.06, 0, 0.06), (0.06, 0, 0.06), (0.07, 0, -0.03)], 0.022, 6, True, c))
    b = put(g, MOVING, None)
    b.location = (x, y, top)
    f = np.arange(0, 121, 2)
    t = f / 24
    s = 0.05 * np.sin(2 * np.pi * t / 1.25) * np.exp(-t / 1.6)
    move.keys(b, 'bell swings', f + 1, rotation_euler=np.stack([0 * s, -s, 0 * s], 1))
    # striker: a log on ropes, which slides along x
    g = Group('Striker')
    g.add('wood', tube([(-0.62, 0, 0), (0.44, 0, 0)], 0.072, 14, True, srgb('b98a5a')))
    for z in (-0.36, 0.0):
        g.add('cloth', tube([(z, np.cos(a) * 0.078, np.sin(a) * 0.078) for a in np.linspace(0, 2 * np.pi, 13)[:-1]], 0.014, 5, False, srgb('e2d3ae'), closed=True))
    for z in (-0.33, -0.01):
        g.add('cloth', tube([(z, 0, 0.07), (z, 0, 0.655)], 0.012, 5, False, srgb('e2d3ae')), tube([(z, np.cos(a) * 0.066, 0.725 + np.sin(a) * 0.076) for a in np.linspace(0, 2 * np.pi, 15)[:-1]], 0.013, 5, False, srgb('e2d3ae'), closed=True))
    g.add('cloth', tube([(-0.58, 0, -0.07), (-0.60, 0.01, -0.45), (-0.58, 0.02, -0.80)], [0.012, 0.012, 0.026], 6, True, srgb('d8302a')))
    o = put(g, MOVING, None)
    home = V3(x - 1.03, y, 1.76)
    o.location = home
    f = np.arange(0, 49, 1)
    t = f / 24
    d = np.interp(t, [0, 0.5, 0.75, 0.85, 1.2, 1.6, 2.0], [0, -0.24, 0.10, 0.245, -0.09, 0.03, 0])
    move.keys(o, 'strike', f + 1, location=home + np.stack([d, 0 * d, 0 * d], 1))
    return b, o


# ---------------------------------------------------------------- toys
KOKESHI = tuple((r * 0.42 / 0.34, z * 0.42 / 0.34) for r, z in ((0.0001, 0), (0.054, 0), (0.054, 0.05), (0.052, 0.19), (0.061, 0.27), (0.045, 0.318), (0.0001, 0.334)))
BARREL = ((0.0001, 0), (0.245, 0), (0.285, 0.06), (0.291, 0.27), (0.285, 0.48), (0.245, 0.54), (0.0001, 0.54))


def daruma_solid(s):
    return tuple((r * s, z * s) for r, z in ((0.0001, 0), (0.33, 0.0), (0.45, 0.16), (0.50, 0.38), (0.44, 0.64), (0.26, 0.85), (0.0001, 0.92)))


def toys():
    out = []
    solid = {}

    def toy(name, build, at, turn=0, mass=1.0, shape=None, **k):
        """`shape` is a simple solid for the collisions: ('ball', r), or ('turned', profile, sides)."""
        g = Group(name)
        build(g)
        o = put(g, LOOSE)
        o.location = at
        o.rotation_euler = (0, 0, math.radians(turn))
        if shape not in solid:
            c = Group('Shape of ' + name.rstrip(' 0123456789').lower())
            c.add('leaf', Part(icosphere(1)[0] * shape[1], icosphere(1)[1], icosphere(1)[0]) if shape[0] == 'ball' else lathe(shape[1], shape[2]) if shape[0] == 'turned' else box(shape[1]).at(T(*shape[2])))
            first = put(c, HIDDEN)
            solid[shape] = first.data
            bpy.data.objects.remove(first)
        c = bpy.data.objects.new(f'{name} shape', solid[shape])
        HIDDEN.objects.link(c)
        c.hide_render, c.display_type, c.parent = True, 'WIRE', o
        d = o.mpeg_sd
        d.collider = d.dynamic = True
        d.collider_mesh = c
        d.mass = mass
        for a, b in k.items():
            setattr(d, a, b)
        out.append(o)
        return o
    I = np.eye(4)
    # skittles: a triangle of six dolls
    n = 0
    for row in range(3):
        for i in range(row + 1):
            n += 1
            x, y = 8.75 + row * 0.30, -0.75 + (i - row / 2) * 0.32
            toy(f'Kokeshi {n}', lambda g, c=('c33a2a', '2f5a8a', '2e6b4a', 'c98a1f', '7a3f8c', 'c33a2a')[n - 1]: props.kokeshi(g, I, 0.42, c), (x, y, H(x, y) + 0.004), 90 + 7 * n, 0.45, ('turned', KOKESHI, 9), restitution=0.25, static_friction=0.6, dynamic_friction=0.5, angular_damping=0.25)
    toy('Bowling ball', lambda g: props.temari(g, I, 0.17, 11), (6.35, -1.05, H(6.35, -1.05) + 0.175), 0, 2.6, ('ball', 0.17), restitution=0.2, angular_damping=0.1, linear_damping=0.05)
    for i, (x, y, r) in enumerate(((7.35, -2.35, 0.14), (7.85, -2.20, 0.12), (6.0, -2.45, 0.15), (3.55, 0.75, 0.13))):
        toy(f'Temari {i + 1}', lambda g, i=i, r=r: props.temari(g, I, r, i + 1), (x, y, H(x, y) + r + 0.005), 40 * i, 0.4, ('ball', r), restitution=0.6, angular_damping=0.25)
    # daruma tower: five discs that are knocked out from under the doll
    x, y = 7.55, 0.45
    z = H(x, y) + 0.004
    for i, c in enumerate(('2f5a8a', 'e0b03a', '2e7b52', 'd8782a', '8a4a9a')):
        toy(f'Tower disc {i + 1}', lambda g, c=c: g.add('glaze', lathe([(0.0001, 0), (0.17, 0), (0.185, 0.015), (0.185, 0.085), (0.17, 0.10), (0.0001, 0.10)], 24, srgb(c), crease=40)), (x, y, z + i * 0.101), 15 * i, 0.55, ('turned', ((0.0001, 0), (0.18, 0), (0.18, 0.10), (0.0001, 0.10)), 12), static_friction=0.45, dynamic_friction=0.35, restitution=0.05, angular_damping=0.3)
    toy('Daruma', lambda g: props.daruma(g, I, 0.40), (x, y, z + 0.507), 0, 0.6, ('turned', daruma_solid(0.40), 10), restitution=0.2, angular_damping=0.4)
    toy('Mallet', lambda g: g.add('wood', tube([(-0.13, 0, 0), (0.13, 0, 0)], 0.062, 14, True, srgb('c08a55'))).add('wood', tube([(0, 0, 0), (0, -0.52, 0)], 0.02, 8, True, srgb('d8a870'))), (8.0, 0.50, H(8.0, 0.5) + 0.065), 25, 0.8, ('box', (0.26, 0.58, 0.12), (0, -0.23, 0)), restitution=0.1)
    for i, (x, y, s) in enumerate(((6.55, 0.95, 0.24), (6.9, 1.15, 0.18))):
        toy(f'Small daruma {i + 1}', lambda g, s=s, i=i: props.daruma(g, I, s, 'd02a1c' if i else 'e0a020'), (x, y, H(x, y) + 0.004), -12 + 30 * i, 0.4, ('turned', daruma_solid(s), 10), angular_damping=0.4)
    # sake barrels
    x0, y0 = 9.05, 1.25
    z = H(x0, y0) + 0.005
    for i, (dx, dz) in enumerate(((0, 0), (0.60, 0), (1.20, 0), (0.30, BARREL[-1][1] + 0.002), (0.90, BARREL[-1][1] + 0.002), (0.60, 2 * BARREL[-1][1] + 0.004))):
        toy(f'Sake barrel {i + 1}', lambda g, i=i: props.sake_barrel(g, I, 1.0, i), (x0 + dx, y0, z + dz), -8 + 5 * (i % 3), 7.0, ('turned', BARREL, 12), restitution=0.05, static_friction=0.7, dynamic_friction=0.55, angular_damping=0.35)
    return out


# ---------------------------------------------------------------- shapes that stop the toys
def shapes():
    """One simple mesh for all that stands still."""
    g = Group('Garden shape')
    c = lambda *p, m=None: g.add('leaf', *p, m=m)
    c(land.ground(0.33))
    x0, x1, y, w, rise = arch.BRIDGE
    xs = np.linspace(x0 - 0.05, x1 + 0.05, 25)
    top = grid(np.array([[(a, y + s * w / 2, arch.deck(a)) for a in xs] for s in (-1, 1)]))
    c(top if top.n[:, 2].mean() > 0 else grid(np.array([[(a, y + s * w / 2, arch.deck(a)) for a in xs] for s in (1, -1)])))
    for s in (-1, 1):
        for a, b in zip(xs[:-1:2], xs[2::2]):
            c(beam((a, y + s * (w / 2 + 0.03), arch.deck(a) + 0.42), (b, y + s * (w / 2 + 0.03), arch.deck(b) + 0.42), 0.08, 0.8))
    sx, y0, y1, sw = land.STAIRS
    n = 12
    for i in range(n):
        z = land.HILLTOP * (i + 1) / n
        a = y0 + (y1 - y0) * i / n - 0.045  # the treads stick out a little
        c(box((sw, y1 - a + 0.42, z + 0.3)).at(T(sx, (a + y1 + 0.42) / 2, z / 2 - 0.15)))
    m = arch.HOUSE
    c(box((7.3, 5.5, 0.5)).at(T(0, 0, 0.22)), box((7.0, 1.0, 0.44)).at(T(-0.3, -3.2, 0.22)), box((7.2, 0.1, 2.4)).at(T(0, 2.7, 1.5)), box((0.1, 5.4, 2.4)).at(T(-3.6, 0, 1.5)), box((0.1, 5.4, 2.4)).at(T(3.6, 0, 1.5)),
      box((1.9, 0.12, 2.0)).at(T(-2.7, -2.7, 1.4)), box((0.95, 0.12, 2.0)).at(T(1.3, -2.7, 1.4)), box((1.8, 0.7, 1.1)).at(T(2.7, -2.7, 0.55)), m=m)
    c(box((2.5, 2.6, 2.4)).at(T(1.45, 4.6, 1.2)))
    px, py, pz = arch.PAGODA
    c(box((4.5, 4.5, 0.4)).at(T(px, py, pz - 0.035)), box((4.1, 4.1, 0.5)).at(T(px, py, pz + 0.075)), box((2.8, 2.8, 2.6)).at(T(px, py, pz + 1.5)))
    bx, by = arch.BELL
    for i, s in enumerate((2.5, 2.2)):
        c(box((s, s, 0.2)).at(T(bx, by, 0.05 + 0.17 * i)))
    for a in (-1, 1):
        for b in (-1, 1):
            c(box((0.18, 0.18, 2.4)).at(T(bx + a * 0.86, by + b * 0.86, 1.5)))
    c(box((1.65, 0.74, 0.42)).at(T(4.15, -0.75, 0.22) @ R('z', 6)))
    post = lambda x, y, r, h: c(lathe([(0.0001, -0.2), (r, -0.2), (r, h), (0.0001, h)], 8), m=T(x, y, H(x, y)))
    for x, y, r, h in ((4.0, -1.55, 0.06, 2.2), (4.0, -1.55, 0.26, 0.15), (1.95, -2.55, .05, 3), (6.6, -3.45, .05, 3), (11.7, -2.75, .05, 3), (12.1, -3.6, .08, 5), (2.35, 1.75, .3, 2), (-9.35, 1.6, .3, 2), (-10.5, 4.6, .3, 2), (-5.7, 4.75, .3, 2), (-10.9, -3.35, .45, 1),
                       (2.0, -4.35, .45, 1), (2.95, 1.30, .42, 1.1), (props.SHISHI[0] - 0.6, props.SHISHI[1], .36, .25), (11.0, -7.7, .2, 2.5), (-4.55, 3.55, .12, 1.5), (-8.05, -6.0, .2, 3.4), (-5.15, -6.0, .2, 3.4), (-6.1, 2.35, .18, .6), (-5.72, 2.45, .18, .6), (-5.36, 2.62, .18, .6)):
        post(x, y, r, h)
    for (x, y), lean in zip(land.CHERRIES, ((-0.9, 0.2), (0.5, -0.4), (-0.2, 0))):
        z = H(x, y) - 0.1
        c(tube([(x, y, z), (x + lean[0] * .35, y + lean[1] * .35, z + 0.95), (x + lean[0] * .55, y + lean[1] * .55, z + 1.8)], 0.17, 7, True))
    for x, y, s in land.ZEN_ROCKS:
        c(rock((0.95 * s, 0.75 * s, 1.15 * s), 700, 1, 4).at(T(x, y, 0.16 * s)))
    for x, y, z, s in ((-3.75, 6.35, 0.5, 1.5), (-3.55, 7.3, 1.45, 1.5), (-1.35, 7.05, 0.35, 1.5), (-0.75, 6.35, -0.1, 1.1), (-2.6, 7.75, 0.75, 1.8), (-3.9, 5.5, 0, 1.0), (-4.4, 7.1, 2.0, 1.0), (-3.3, 8.4, 2.25, .9)):
        c(rock((s, s * 0.95, s * 1.3), 500, 1, 4).at(T(x, y, z)))
    # low kerb that keeps rolling balls on the plot
    o = land.outline(0.9)
    for a, b in zip(o, np.roll(o, -1, 0)):
        z = max(H(*a), H(*b))
        if z > -0.2:
            c(beam((*a, z + 0.06), (*b, z + 0.06), 0.1, 0.12))
    o = put(g, HIDDEN)
    o.hide_render = True
    o.display_type = 'WIRE'
    ground = bpy.data.objects['Ground']
    d = ground.mpeg_sd
    d.collider, d.collider_mesh, d.static_friction, d.dynamic_friction, d.restitution = True, o, 0.8, 0.6, 0.35
    # the bell
    bell = bpy.data.objects['Temple bell']
    k = Group('Temple bell shape')
    k.add('leaf', lathe([(0.0001, -0.97), (0.385, -0.97), (0.33, -0.62), (0.30, -0.1), (0.0001, 0)], 12))
    s = put(k, HIDDEN)
    s.parent, s.hide_render, s.display_type = bell, True, 'WIRE'
    bell.mpeg_sd.collider, bell.mpeg_sd.collider_mesh = True, s
    # the drum and the bell react to hits, so they have shapes of their own
    k = Group('Drum shape')
    k.add('leaf', tube([(0, -0.28, 0.78), (0, 0.28, 0.78)], 0.37, 14, True), m=T(2.95, 1.30, 0) @ R('z', 28))
    s = put(k, HIDDEN)
    s.hide_render, s.display_type = True, 'WIRE'
    e = bpy.data.objects['Drum']
    e.mpeg_sd.collider, e.mpeg_sd.collider_mesh = True, s
    return o


def splats(clouds):
    ops = sys.modules['bl_ext.user_default.mpeg_sd.ops']
    names = ('Blossoms', 'Blossoms at the steps', 'Blossoms behind the house')
    for name, (q, c, r), seed in zip(names, clouds, (1, 2, 3)):
        p, rot, s, o, col = nature.petals_cloud(q, seed)
        origin = c
        me = ops.splat_mesh(name, p - origin, rot, s, o, np.column_stack([col, np.ones(len(col))]))
        ob = bpy.data.objects.new(name, me)
        MOVING.objects.link(ob)
        ob.location = origin
        ops.splat_preview(ob)
    # petals that lie on the pond and move with its waves
    r = np.random.default_rng(9)
    n = 2600
    a = np.concatenate([r.normal(size=(9000, 2)) * (1.5, 1.8) + (0.6, -4.9), r.normal(size=(5000, 2)) * (1.2, 1.2) + (-9.6, -2.2), r.uniform((-10, -9.8), (1, 6), (5000, 2))])
    drift = fbm(np.column_stack([a * 0.9, 0 * a[:, :1]]), 3)
    a = a[(land.sdf(land.POND, a[:, 0], a[:, 1]) < -0.12) & (np.abs(a[:, 1]) < 9.9) & (drift > r.uniform(-0.25, 0.25, len(a)))][:n]
    n = len(a)
    y = r.uniform(0, 6.28, n)
    rot = np.stack([np.cos(y / 2), 0 * y, 0 * y, np.sin(y / 2)], 1) + r.normal(size=(n, 4)) * 0.03
    col = mix(srgb('f2a5bc'), srgb('ffe9ee'), r.random((n, 1))) * np.array([0.92, 0.80, 0.86])
    me = ops.splat_mesh('Petals on the water', np.column_stack([a, np.full(n, land.WATER + 0.012)]), rot, np.column_stack([r.uniform(0.012, 0.020, n), r.uniform(0.008, 0.013, n), np.full(n, 0.0025)]), np.full(n, 0.95), np.column_stack([col, np.ones(n)]))
    ob = bpy.data.objects.new('Petals on the water', me)
    MOVING.objects.link(ob)
    ops.splat_preview(ob)
    ob.mpeg_sd.stitch = bpy.data.objects['Pond']
    # spray at the foot of the fall
    n = 900
    p = np.column_stack([r.normal(size=(n, 2)) * (0.42, 0.28) + (-2.36, 6.28), land.WATER + np.abs(r.normal(size=n)) * 0.22])
    me = ops.splat_mesh('Spray', p, unit(r.normal(size=(n, 4))), np.tile(r.uniform(0.02, 0.07, (n, 1)), (1, 3)), r.uniform(0.03, 0.12, n), np.tile((0.80, 0.82, 0.88, 1.0), (n, 1)))
    ob = bpy.data.objects.new('Spray', me)
    MOVING.objects.link(ob)
    ops.splat_preview(ob)


if __name__ == '__main__':
    out = sys.argv[sys.argv.index('--') + 1]
    corners, clouds = fixed()
    moving(corners, clouds)
    bell()
    toys()
    shapes()
    splats(clouds)
    light.world()
    light.lights(LAMPS)
    scene.frame_start, scene.frame_end = 1, 1440
    n = sum(len(o.data.loop_triangles) or sum(len(p.vertices) - 2 for p in o.data.polygons) for o in scene.objects if o.type == 'MESH' and not o.hide_render)
    print('triangles', n, 'objects', len(scene.objects))
    bpy.ops.wm.save_as_mainfile(filepath=out, compress=True)
