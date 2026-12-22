"""Builds a small scene that uses every extension of the add-on, and saves it in the three containers and in compact files.
blender -b --python every_extension.py -- <output folder> <websd samples folder>"""
import math
import os
import sys

import bpy
import numpy as np

out, samples = sys.argv[sys.argv.index('--') + 1:][:2]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.preferences.addon_enable(module='bl_ext.user_default.mpeg_sd')
bpy.ops.preferences.addon_enable(module='io_scene_gltf2')
ops = sys.modules['bl_ext.user_default.mpeg_sd.ops']
scene = bpy.context.scene
d = scene.mpeg_sd
d.title, d.text = 'Every extension', 'Test of the Blender add-on.'
scene.frame_end = 48


def material(name, color, **inputs):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1)
    for k, v in inputs.items():
        b.inputs[k.replace('_', ' ')].default_value = v
    return m


def mesh(kind, name, at, mat=None, **k):
    getattr(bpy.ops.mesh, f'primitive_{kind}_add')(location=at, **k)
    o = bpy.context.object
    o.name = o.data.name = name
    if mat:
        o.data.materials.append(mat)
    return o


def add(items, name, **k):
    i = items.add()
    i.name = name
    for key, v in k.items():
        setattr(i, key, v)
    return i


def refs(items, *objects):
    for o in objects:
        if isinstance(o, str):
            items.add().name = o
        else:
            items.add().object = o


red, green, gold = material('red', (0.7, 0.05, 0.04)), material('green', (0.1, 0.4, 0.1)), material('gold', (1, 0.7, 0.2), Metallic=1, Roughness=0.2)
floor = mesh('plane', 'floor', (0, 0, 0), material('floor', (0.3, 0.3, 0.32)), size=14)
floor.mpeg_sd.collider = True
for f in ('cinema/waves.mp4', 'sound/koto.wav', 'sound/wind.wav'):
    m = d.media.add()
    m.name, m.filepath = os.path.splitext(os.path.basename(f))[0], os.path.join(samples, f)
d.media['koto'].autoplay = False

# Physics, drag, region, sound and material change.
ball = mesh('uv_sphere', 'ball', (-1, -2, 1.5), red, radius=0.3)
bpy.ops.object.shade_smooth()
ball.mpeg_sd.collider = ball.mpeg_sd.dynamic = True
hull = mesh('cube', 'crate shape', (1.6, -1, 0.5), size=1)
crate = mesh('cube', 'crate', (1.6, -1, 0.5), gold, size=1)
hull.hide_render = True
crate.mpeg_sd.collider, crate.mpeg_sd.collider_mesh = True, hull
region = bpy.data.objects.new('region', None)
scene.collection.objects.link(region)
region.empty_display_type, region.empty_display_size, region.location, region.mpeg_sd.region = 'CUBE', 0.6, (-1, -2, 0.4), 'CUBOID'
crate.mpeg_sd.sound, crate.mpeg_sd.reverb = 'koto', 'hall'
add(d.reverbs, 'hall')
refs(add(d.triggers, 'grab', type='USER_INPUT').targets, ball)
refs(add(d.actions, 'move', type='MANIPULATE', manipulation='TRANSLATE').targets, ball)
t = add(d.triggers, 'landed', type='COLLISION')
refs(t.targets, ball), refs(t.regions, region)
refs(add(d.actions, 'paint', type='SET_MATERIAL', material=green).targets, ball)
add(d.actions, 'play koto', type='MEDIA', media='koto')
refs(add(d.triggers, 'near', type='PROXIMITY', upper=3).targets, crate)
target = bpy.data.objects.new('target', None)
scene.collection.objects.link(target)
target.location = (0, -3, 2)
refs(add(d.actions, 'put back', type='TRANSFORM', pose=target, delay=0.5).targets, ball)
for name, on, do in (('drag', 'grab', ['move']), ('land', 'landed', ['paint', 'play koto'])):
    b = add(d.behaviors, name)
    refs(b.triggers, on), refs(b.actions, *do)

# Animation with a timing track.
spinner = mesh('torus', 'spinner', (3, 1, 1), gold, major_radius=0.5, minor_radius=0.15)
spinner.rotation_euler = (0, 0, 0)
spinner.keyframe_insert('rotation_euler', frame=1)
spinner.rotation_euler = (0, 0, math.pi)
spinner.keyframe_insert('rotation_euler', frame=25)
spinner.animation_data.action.name = 'spin'
add(d.timings, '', time=0, animation='spin', state='LOOP')
add(d.timings, '', time=3, animation='spin', state='PAUSE')
d.timing_loop = 5

# Timed mesh, and splats stitched to it.
water = mesh('grid', 'water', (-3, 1.5, 0.3), material('water', (0.02, 0.15, 0.2), Roughness=0.05), x_subdivisions=20, y_subdivisions=20, size=2)
bpy.ops.object.shade_smooth()
wave = water.modifiers.new('wave', 'WAVE')
wave.height, wave.width, wave.speed, wave.narrowness = 0.1, 0.6, 0.05, 3
water.mpeg_sd.timed, water.mpeg_sd.timed_start, water.mpeg_sd.timed_end = True, 100, 148
rng = np.random.default_rng(1)
n = 300
p = np.stack([rng.uniform(-0.9, 0.9, n) - 3, rng.uniform(-0.9, 0.9, n) + 1.5, np.full(n, 0.31)], 1)
petals = bpy.data.objects.new('petals', ops.splat_mesh('petals', p, np.tile((1, 0, 0, 0), (n, 1)), np.tile((0.04, 0.025, 0.005), (n, 1)), np.full(n, 0.95), np.tile((1, 0.4, 0.55, 1), (n, 1))))
scene.collection.objects.link(petals)
ops.splat_preview(petals)
petals.mpeg_sd.stitch = water
puff = bpy.data.objects.new('puff', ops.splat_mesh('puff', rng.normal(0, 0.3, (800, 3)), rng.normal(size=(800, 4)), np.full((800, 3), 0.05), np.full(800, 0.8), np.tile((0.9, 0.3, 0.45, 1), (800, 1)), [np.zeros((800, 3)), np.full((800, 3), 0.3), np.zeros((800, 3))]))
scene.collection.objects.link(puff)
puff.location = (-3.5, 3, 1.5)
ops.splat_preview(puff)
puff.mpeg_sd.label, puff.mpeg_sd.label_offset = 'Blossoms', (0, 0, 0.9)

# Mesh linking: a fine tube that breathes, moved by a coarse one with bones.
arm = bpy.data.objects.new('bones', bpy.data.armatures.new('bones'))
scene.collection.objects.link(arm)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode='EDIT')
last = None
for i in range(3):
    b = arm.data.edit_bones.new(f'bone{i}')
    b.head, b.tail, b.parent = (0, 0, i * 0.5), (0, 0, (i + 1) * 0.5), last
    last = b
bpy.ops.object.mode_set(mode='OBJECT')


def tube(name, rings, sides, r, mat):
    a = np.linspace(0, 2 * np.pi, sides, endpoint=False)
    v = [(r * math.cos(x), r * math.sin(x), z) for z in np.linspace(0, 1.5, rings + 1) for x in a]
    f = [(k * sides + i, k * sides + (i + 1) % sides, (k + 1) * sides + (i + 1) % sides, (k + 1) * sides + i) for k in range(rings) for i in range(sides)]
    me = bpy.data.meshes.new(name)
    me.from_pydata(v, [], f)
    me.materials.append(mat)
    me.shade_smooth()
    o = bpy.data.objects.new(name, me)
    scene.collection.objects.link(o)
    return o


coarse, fine = tube('coarse', 6, 8, 0.2, red), tube('fine', 30, 24, 0.22, green)
coarse.parent = arm
coarse.modifiers.new('bones', 'ARMATURE').object = arm
for i in range(3):
    g = coarse.vertex_groups.new(name=f'bone{i}')
    g.add([v.index for v in coarse.data.vertices if i * 0.5 <= v.co.z < (i + 1) * 0.5 or (i == 2 and v.co.z >= 1.5)], 1, 'REPLACE')
arm.location = fine.location = (3, 3, 0)
fine.shape_key_add(name='Basis')
key = fine.shape_key_add(name='breathe')
for v, k in zip(fine.data.vertices, key.data):
    k.co = (v.co.x * 1.4, v.co.y * 1.4, v.co.z)
for f, x in ((1, 0), (13, 1), (25, 0)):
    key.value = x
    key.keyframe_insert('value', frame=f)
fine.mpeg_sd.timed, fine.mpeg_sd.timed_start, fine.mpeg_sd.timed_end, fine.mpeg_sd.shadow = True, 1, 25, coarse
for f, a in ((1, -0.4), (13, 0.4), (25, -0.4)):
    for i in (1, 2):
        b = arm.pose.bones[f'bone{i}']
        b.rotation_mode = 'XYZ'
        b.rotation_euler = (a, 0, 0)
        b.keyframe_insert('rotation_euler', frame=f)
arm.animation_data.action.name = 'sway'

# Video, stereo pictures, scene updates.
screen = mesh('plane', 'screen', (0, 4, 1.6), material('screen', (0, 0, 0)), size=1)
screen.rotation_euler, screen.scale = (math.pi / 2, 0, 0), (3.2, 1.8, 1)
screen.data.materials[0].mpeg_sd.video, screen.data.materials[0].mpeg_sd.video_slot = 'waves', 'EMISSION'
poster = mesh('plane', 'poster', (3, 5, 1.5), material('poster', (1, 1, 1)), size=1.5)
poster.rotation_euler = (math.pi / 2, 0, 0)
pm = poster.data.materials[0].mpeg_sd
pm.stereo_left, pm.stereo_right = (bpy.data.images.load(os.path.join(samples, 'cinema', f)) for f in ('left.png', 'right.png'))
post = mesh('cylinder', 'post', (-5, 0, 0.8), red, radius=0.1, depth=1.6)
lamp_box = mesh('cube', 'lamp box', (-5, 0, 1.8), gold, size=0.4)
add(d.updates, '', time=1, type='SHOW', target=lamp_box)
add(d.updates, '', time=2, type='MATERIAL', target=post, material=green)
add(d.updates, '', time=3, type='HIDE', target=lamp_box)
d.update_loop = 4

# Avatar.
body = mesh('cylinder', 'body', (5, -1, 0.7), red, radius=0.25, depth=1.4)
head = mesh('uv_sphere', 'head', (5, -1, 1.6), gold, radius=0.18)
body.mpeg_sd.avatar, body.mpeg_sd.avatar_path, head.mpeg_sd.avatar_path = True, '/full_body', '/full_body/upper_body/head'
bpy.context.view_layer.update()
head.parent, head.matrix_parent_inverse = body, body.matrix_world.inverted()

# Anchor.
add(d.trackables, 'table', type='PLANE')
add(d.anchors, 'on the table', trackable='table', required=False, aligned='ALIGNED_SCALED', space=(0.4, 0.3, 0.2))
cup = mesh('cylinder', 'cup', (0, 0, 0.05), green, radius=0.05, depth=0.1)
cup.mpeg_sd.anchor = 'on the table'

# Lights, environment, cameras, surround sound.
lamp = bpy.data.objects.new('lamp', bpy.data.lights.new('lamp', 'POINT'))
scene.collection.objects.link(lamp)
lamp.location = (1, 0, 3)
for f, e, c in ((1, 50, (1, 0.5, 0.2)), (25, 500, (0.3, 0.6, 1)), (48, 50, (1, 0.5, 0.2))):
    lamp.data.energy, lamp.data.color = e, c
    lamp.data.keyframe_insert('energy', frame=f), lamp.data.keyframe_insert('color', frame=f)
lamp.mpeg_sd.timed_light, lamp.mpeg_sd.track_end = True, 48
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
scene.collection.objects.link(sun)
sun.data.energy, sun.rotation_euler = 2, (0.7, 0.2, 0.5)
scene.world = bpy.data.worlds.new('sky')
sky = bpy.data.images.new('sky', 512, 256, float_buffer=True)
v, u = np.meshgrid(np.linspace(0, 1, 256), np.linspace(0, 1, 512), indexing='ij')
px = np.ones((256, 512, 4), np.float32)
px[..., 0], px[..., 1], px[..., 2] = 0.2 + 0.5 * (u < 0.5) * (v > 0.5), 0.3 * v + 0.1, 0.6 * v + 0.1
sky.pixels.foreach_set(px.reshape(-1))
w = scene.world.mpeg_sd
w.enabled, w.image, w.timed, w.track_end = True, sky, True, 48
w.rotation = 0
scene.world.keyframe_insert('mpeg_sd.rotation', frame=1)
w.rotation = 1
scene.world.keyframe_insert('mpeg_sd.rotation', frame=48)
d.ambient = 'wind'
for name, at in (('Camera', (0, -10, 3.5)), ('flight', (0, -9, 3))):
    c = bpy.data.objects.new(name, bpy.data.cameras.new(name))
    scene.collection.objects.link(c)
    c.location, c.rotation_euler = at, (1.35, 0, 0)
scene.camera = bpy.data.objects['Camera']
scene.camera.mpeg_sd.listener = True
flight = bpy.data.objects['flight']
flight.mpeg_sd.recommended, flight.mpeg_sd.track_end = True, 48
for f, x in ((1, -2), (24, 2), (48, -2)):
    flight.location.x = x
    flight.keyframe_insert('location', frame=f)

os.makedirs(out, exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out, 'every.blend'))
save = sys.modules['bl_ext.user_default.mpeg_sd.export'].save
for container, name in (('GLTF', 'every.gltf'), ('GLB', 'every_glb.glb'), ('ISOBMFF', 'every_iso.mp4'), ('GLB', 'small_glb.glb'), ('ISOBMFF', 'small_iso.mp4')):
    d.compact = name.startswith('small')
    print('SAVED', name, save(bpy.context, os.path.join(out, name), container))
