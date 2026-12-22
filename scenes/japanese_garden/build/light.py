"""World, sun and lamps of the garden."""
import math
import os
import bpy
import land
import stage
from kit import srgb
from tex import OUT

SKY = 0.50          # strength of the sky picture
EXPOSURE = 0.0
WARM, RED, CREAM = srgb('ff9a45'), srgb('ff5a30'), srgb('ffb468')
# name, place, watts, colour, reach; these stay on in the viewer
LIVE = [
    ('Lamp yard', (4.3, -2.75, 2.35), 26, CREAM, 6.5),
    ('Lamp yard right', (9.0, -2.75, 2.30), 26, WARM, 6.5),
    ('Lamp tea house', (6.1, 1.25, 2.25), 24, CREAM, 5.5),
    ('Lamp bridge', (2.35, 1.35, 1.95), 13, WARM, 5.0),
    ('Lamp boat', (-2.05, -4.05, 1.05), 9, CREAM, 4.5),
    ('Lamp steps', (-9.0, 1.45, 1.9), 14, WARM, 6.0),
    ('Lamp pagoda', (-7.6, 4.75, 4.35), 16, CREAM, 6.0),  # only while somebody is up there
]
# only in the baked light
BAKED = [
    ('Glow inside', (5.6, 4.6, 2.3), 34, WARM),
    ('Glow shop', (8.9, 3.1, 2.1), 16, CREAM),
    ('Glow bell tower', (11.0, -0.9, 2.45), 9, WARM),
    ('Glow pagoda', (-8.3, 4.7, 4.6), 20, WARM),
    ('Glow fall', (-2.0, 4.9, 2.6), 16, srgb('b8c4ff')),
    ('Glow steps', (-5.4, 4.3, 1.6), 7, WARM),
    ('Glow pagoda 2', (-8.3, 7.0, 6.6), 14, WARM),
]


def world():
    s = bpy.context.scene
    w = bpy.data.worlds.get('Dusk') or bpy.data.worlds.new('Dusk')
    s.world = w
    w.use_nodes = True
    nt = w.node_tree
    nt.nodes.clear()
    o, b, e = nt.nodes.new('ShaderNodeOutputWorld'), nt.nodes.new('ShaderNodeBackground'), nt.nodes.new('ShaderNodeTexEnvironment')
    e.image = bpy.data.images.load(os.path.join(OUT, 'sky.hdr'), check_existing=True)
    b.inputs[1].default_value = SKY
    nt.links.new(e.outputs[0], b.inputs[0])
    nt.links.new(b.outputs[0], o.inputs[0])
    o.location, b.location, e.location = (300, 0), (100, 0), (-250, 0)
    return w


def lamp(coll, name, at, watt, color, reach=None):
    l = bpy.data.lights.new(name, 'POINT')
    l.energy, l.color, l.shadow_soft_size = watt, color, 0.12
    if reach:
        l.use_custom_distance, l.cutoff_distance = True, reach
    o = bpy.data.objects.new(name, l)
    o.location = at
    coll.objects.link(o)
    return o


def lights(coll):
    stage.sun(3.0, color=(1.0, 0.66, 0.38), angle=1.0)
    live = [lamp(coll, *a) for a in LIVE]
    baked = [lamp(coll, *a) for a in BAKED]
    return live, baked
