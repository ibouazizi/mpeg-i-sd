"""Adds what makes the garden an MPEG-I scene, saves the .blend file and the scene: author.py -- <japanese_garden.blend> <garden.gltf>  (run on lit.blend)"""
import math
import glob
import os
import sys
import time
import bpy
import numpy as np
from mathutils import Matrix, Vector
import arch
import land
import light
import mats
import move
import stage
import tour
from visitor import Visitor, blinks
from kit import *
from walk import pose

ops = sys.modules['bl_ext.user_default.mpeg_sd.ops']
scene = bpy.context.scene
d = scene.mpeg_sd
O = bpy.data.objects
MOVING = scene.collection.children['Moving']
HERE = os.path.dirname(os.path.abspath(__file__))
LOOPS = ('water wheel', 'deer scarer', 'koi', 'boat', 'lanterns afloat', 'breeze')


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


def empty(name, at, size=0.2, kind='PLAIN_AXES'):
    o = O.new(name, None)
    MOVING.objects.link(o)
    o.location, o.empty_display_size, o.empty_display_type = at, size, kind
    return o


def basics():
    d.title = 'Sakura garden'
    d.text = ('A Japanese garden at dusk, made in Blender. Click the ground to send the visitor there, and click the visitor for a greeting. '
              'Drag the balls and throw them at the dolls. Click the bell or the drum. The space bar tidies up.')
    w = scene.world.mpeg_sd
    w.enabled, w.intensity = True, light.SKY
    c = stage.look('Camera', (1.5, -21, 5.0), (-0.6, 0, 3.1), 34)
    scene.camera = c
    c.data.clip_end = 200
    c.mpeg_sd.listener = True
    scene.render.resolution_x, scene.render.resolution_y = 1600, 900
    for n in LOOPS:
        add(d.timings, '', time=0, animation=n, state='LOOP')


def visitor():
    """The avatar walks a round, and has clips for the viewer: idle, walk, wave, bow."""
    global guest
    guest = Visitor(glob.glob(os.path.join(HERE, '..', 'avatar', '*.arfz'))[0], MOVING)
    guest.standard()
    t, A, P = pose(tour.route(), guest.rig)
    guest.add('tour', t, A, P, blinks(t, 5, windows=((0.6, 4.4),)))
    guest.show('tour')
    guest.mpeg()
    scene.frame_start, scene.frame_end = 1, len(t)
    add(d.timings, '', time=0, animation='tour', state='LOOP')


# seconds, camera, target
FLIGHT = [
    (0, (3.2, -17.5, 4.2), (0.6, 0, 2.9)), (5, (7.6, -9.4, 2.3), (5.6, -1.2, 1.5)), (10, (8.6, -7.6, 2.1), (4.8, 0.2, 1.4)), (16, (3.2, -8.2, 1.8), (0.2, 0, 1.6)), (22, (-1.6, -8.6, 1.3), (-2.0, 0.3, 1.7)),
    (29, (-4.6, -9.2, 1.4), (-5.0, -0.6, 1.4)), (34.5, (-6.6, -8.0, 1.4), (-6.4, -0.6, 1.35)),  # through the gate in the water
    (40, (-7.5, -3.6, 1.45), (-7.6, 1.6, 1.7)), (45, (-7.6, -0.4, 1.6), (-7.6, 3.6, 2.5)), (47.5, (-7.4, 1.5, 1.8), (-7.6, 4.6, 2.75)), (49.5, (-7.15, 2.05, 2.2), (-7.65, 4.9, 2.9)), (53.5, (-7.1, 2.05, 2.2), (-7.65, 4.9, 2.9)),  # up the steps
    (55.5, (-7.4, 1.5, 1.8), (-7.6, 4.6, 2.75)), (57.5, (-7.6, -0.6, 1.7), (-7.6, 4.0, 2.35)), (61, (-6.4, -4.0, 1.75), (-7.5, 2.0, 1.5)), (63.8, (-3.5, -6.4, 2.7), (-6.6, 1.0, 1.4)), (67.5, (-2.4, -11.5, 5.2), (-4.2, 0.4, 1.8)),
    (72, (2.6, -14.2, 6.0), (-0.6, 0.8, 2.4)), (76.5, (8.6, -13.6, 4.4), (3.4, 0.2, 1.9)),
]


def flight():
    """A round for the camera, in step with that of the visitor. The viewer starts with it (MPEG_viewport_recommended)."""
    n = scene.frame_end - 1
    t = np.array([k[0] for k in FLIGHT] + [n / 24])
    f = np.arange(0, n + 1, 12)
    p = np.array([(*k[1], *k[2]) for k in FLIGHT] + [(*FLIGHT[0][1], *FLIGHT[0][2])])
    slope = np.empty_like(p)  # smooth curve through all places, which closes
    for i in range(len(t)):
        a, b = (i - 1, i + 1) if 0 < i < len(t) - 1 else (-2, 1)
        slope[i] = (p[b] - p[a]) / ((t[b] - t[a]) if 0 < i < len(t) - 1 else (t[1] - t[0] + t[-1] - t[-2]))
    x = f / 24
    i = np.clip(np.searchsorted(t, x, 'right') - 1, 0, len(t) - 2)
    h = (t[i + 1] - t[i])[:, None]
    u = ((x - t[i]) / h[:, 0])[:, None]
    q = (2 * u ** 3 - 3 * u ** 2 + 1) * p[i] + (u ** 3 - 2 * u ** 2 + u) * h * slope[i] + (3 * u ** 2 - 2 * u ** 3) * p[i + 1] + (u ** 3 - u ** 2) * h * slope[i + 1]
    c = O.new('Flight', bpy.data.cameras.new('Flight'))
    MOVING.objects.link(c)
    c.data.lens, c.data.clip_end = 34, 200
    r = [Vector(k[3:] - k[:3]).to_track_quat('-Z', 'Y') for k in q]
    for a, b in zip(r, r[1:]):
        if a.dot(b) < 0:
            b.negate()
    move.keys(c, 'flight', f + 1, location=q[:, :3], rotation_quaternion=np.array(r))
    m = c.mpeg_sd
    m.recommended, m.track_start, m.track_end, m.track_step = True, 1, n + 1, 4


def lamps():
    """Two paper lanterns flicker (MPEG_lights_punctual)."""
    f = np.arange(0, 241, 4)
    for name, seed in (('Lamp yard', 1), ('Lamp boat', 4)):
        o, r = O[name], np.random.default_rng(seed)
        k = sum(g * np.sin(2 * np.pi * (n * f / 240 + r.random())) for n, g in ((3, 0.05), (7, 0.05), (13, 0.06), (19, 0.04)))
        e, c = o.data.energy, np.array(o.data.color)
        for x, v in zip(f + 1, k):
            o.data.energy, o.data.color = e * (1 + v), np.clip(c * (1, 1 + 0.25 * v, 1 + 0.6 * v), 0, 1)
            o.data.keyframe_insert('energy', frame=int(x)), o.data.keyframe_insert('color', frame=int(x))
        o.mpeg_sd.timed_light, o.mpeg_sd.track_start, o.mpeg_sd.track_end, o.mpeg_sd.track_step = True, 1, 241, 4


def smaller(name):
    """A long sound as MP3."""
    import aud
    source, target = (os.path.abspath(os.path.join(HERE, '..', 'sounds', name + e)) for e in ('.wav', '.mp3'))
    if not os.path.exists(target) or os.path.getmtime(target) < os.path.getmtime(source):
        aud.Sound.file(source).write(target, aud.RATE_48000, aud.CHANNELS_MONO, aud.FORMAT_S16, aud.CONTAINER_MP3, aud.CODEC_MP3, 112000)
    return name + '.mp3'


def media():
    """Sounds, videos and pictures for both eyes."""
    # The four parts of the music start together, so they stay in step.
    files = [('sounds', smaller(n), dict(group=1)) for n in ('koto', 'pagoda_flute', 'boat_strings', 'bowls')]
    files += [('sounds', n + '.wav', {}) for n in ('waterfall', 'deer_scarer', 'wind_bells', 'evening', 'brook', 'water_wheel', 'bamboo_grove', 'bell_crickets', 'warbler', 'streamers')]
    files += [('films', 'waterfall.mp4', {}), ('films', 'shadows.mp4', {})]
    files += [('sounds', n + '.wav', dict(autoplay=False, loop=False)) for n in ('temple_bell', 'taiko', 'knock')]
    for folder, name, k in files:
        add(d.media, 'falling water' if name == 'waterfall.mp4' else os.path.splitext(name)[0].replace('_', ' '), filepath=os.path.join(HERE, '..', folder, name), **k)
    d.ambient, d.ambient_gain = 'evening', -13
    add(d.reverbs, 'valley', predelay=0.05, rt60=(4.2, 3.0, 1.3), dsr=(-8, -10, -14))
    tree = land.CHERRIES[0]
    spots = (
        # music
        (empty('Koto player', (5.7, 2.6, 1.1)), 'koto', dict(gain=3, distance_reference=3, distance_max=60, rolloff=1.6)),
        (empty('Flute player', (-8.3, 5.2, 3.6)), 'pagoda flute', dict(gain=-4, distance_reference=3.5, distance_max=60, rolloff=1.5, reverb='valley', reverb_gain=-19)),
        ('Boat', 'boat strings', dict(gain=1, distance_reference=3, distance_max=50, rolloff=1.6)),
        (empty('Singing bowls', (-6.6, -6.0, 1.2)), 'bowls', dict(gain=-2, distance_reference=3, distance_max=50, rolloff=1.6, reverb='valley', reverb_gain=-20)),
        # water, wind and animals. Sound comes from the origin of an object, and the waterfall and the bells have theirs in the middle of the garden.
        (empty('Sound of the waterfall', (-2.4, 6.8, 0.6)), 'waterfall', dict(gain=8, distance_reference=2, distance_max=40, rolloff=1.5)),
        (empty('Stream below the bridge', (-1.8, 0.0, -0.2)), 'brook', dict(gain=4, distance_reference=1.5, distance_max=30, rolloff=1.4)),
        ('Water wheel', 'water wheel', dict(gain=4, distance_reference=2, distance_max=30, rolloff=1.4)),
        ('Shishi-odoshi', 'deer scarer', dict(gain=3, distance_reference=2.5, distance_max=40)),
        (empty('Sound of the wind bells', (-8.3, 7.0, 6.5)), 'wind bells', dict(gain=1, distance_reference=2.5, distance_max=40)),
        (empty('Bamboo grove', (11.4, 6.6, 2.2)), 'bamboo grove', dict(gain=8, distance_reference=2.5, distance_max=40, rolloff=1.3)),
        (empty('Crickets in the irises', (-9.4, -2.4, 0.2)), 'bell crickets', dict(gain=-5, distance_reference=2, distance_max=30, rolloff=1.4)),
        (empty('Warbler', (tree[0], tree[1], 4.2)), 'warbler', dict(gain=-3, distance_reference=3, distance_max=50, rolloff=1.1, reverb='valley', reverb_gain=-24)),
        (empty('Carp streamers in the wind', (12.1, -3.6, 6.2)), 'streamers', dict(gain=7, distance_reference=2.5, distance_max=40, rolloff=1.3)),
        # what the visitor strikes
        ('Temple bell', 'temple bell', dict(gain=0, distance_reference=5, distance_max=90, rolloff=0.6, reverb='valley', reverb_gain=-4)),
        ('Drum', 'taiko', dict(gain=0, distance_reference=4, distance_max=60, rolloff=0.7, reverb='valley', reverb_gain=-9)),
        ('Kokeshi 1', 'knock', dict(gain=-3, distance_reference=4, distance_max=40, rolloff=0.7)))
    for name, sound, k in spots:
        m = (O[name] if isinstance(name, str) else name).mpeg_sd
        m.sound = sound
        for a, b in k.items():
            setattr(m, a, b)
    M = bpy.data.materials
    for m in M:
        if m.name.split(' ')[0] == 'fall' or m.name == 'fall':
            m.mpeg_sd.video, m.mpeg_sd.video_slot, m.mpeg_sd.ycbcr = 'falling water', 'BASE', True
        elif m.name.split(' ')[0] == 'screen':
            m.mpeg_sd.video, m.mpeg_sd.video_slot = 'shadows', 'EMISSION'
        elif m.name.split(' ')[0] == 'scroll':
            m.mpeg_sd.stereo_left, m.mpeg_sd.stereo_right = bpy.data.images['scroll_base'], stage.image('scroll_right')


def rules():
    """What happens when things are touched (clause 8.2)."""
    trig = lambda name, *o, regions=(), **k: (lambda t: (refs(t.targets, *o), refs(t.regions, *regions)))(add(d.triggers, name, **k))

    def act(name, *o, **k):
        refs(add(d.actions, name, **k).targets, *o)

    def when(name, on, do, **k):
        b = add(d.behaviors, name, **k)
        refs(b.triggers, *([on] if isinstance(on, str) else on)), refs(b.actions, *([do] if isinstance(do, str) else do))
    toys = list(bpy.data.collections['Toys'].objects)
    balls = [o for o in toys if o.name.startswith(('Temari', 'Bowling'))]
    # everything loose can be taken along and thrown
    for o in toys:
        trig(f'take {o.name}', o)
        act(f'move {o.name}', o, type='MANIPULATE', manipulation='TRANSLATE')
        when(f'Carry {o.name}', f'take {o.name}', f'move {o.name}')
    # the temple bell: a click swings the log, and whatever hits the bell makes it ring
    x, y = arch.BELL
    near_bell = empty('Around the bell', (x, y, 1.95), 0.40)
    near_bell.mpeg_sd.region = 'CYLINDER'
    trig('bell is clicked', O['Temple bell'], O['Striker'])
    trig('bell is hit', O['Striker'], *balls, type='COLLISION', regions=[near_bell])
    act('swing the log', type='ANIMATION', animation='strike')
    act('ring', type='MEDIA', media='temple bell')
    act('bell swings', type='ANIMATION', animation='bell swings')
    when('Ask for the bell', 'bell is clicked', 'swing the log')
    when('Ring the bell', 'bell is hit', ['ring', 'bell swings'])
    # the drum
    skin = empty('Around the drum', (2.95, 1.30, 0.78), 0.40)
    skin.mpeg_sd.region = 'SPHEROID'
    trig('drum is clicked', O['Drum'])
    trig('drum is hit', *balls, O['Mallet'], type='COLLISION', regions=[skin])
    act('beat', type='MEDIA', media='taiko')
    when('Beat the drum', ['drum is clicked', 'drum is hit'], 'beat')
    # skittles
    trig('dolls are hit', O['Bowling ball'], *[o for o in toys if o.name.startswith('Kokeshi')], type='COLLISION')
    act('knock', type='MEDIA', media='knock')
    when('Dolls fall', 'dolls are hit', 'knock')
    # the space bar puts everything back
    trig('space bar', input='/user/keyboard/input/space/click')
    for o in toys:
        act(f'put {o.name} back', o, type='TRANSFORM')
    when('Tidy up', 'space bar', [f'put {o.name} back' for o in toys])
    # stone lanterns get brighter when the visitor comes near
    dim, bright = bpy.data.materials['flame'], bpy.data.materials.get('flame bright') or mats.get('flame bright')
    for i in range(1, 7):
        o = O[f'Lantern flame {i}']
        trig(f'visitor at lantern {i}', o, type='PROXIMITY', reference=guest.place, upper=3.0)
        act(f'light lantern {i}', o, type='SET_MATERIAL', material=bright), act(f'dim lantern {i}', o, type='SET_MATERIAL', material=dim)
        when(f'Lantern {i} lights up', f'visitor at lantern {i}', f'light lantern {i}')
        when(f'Lantern {i} goes down', f'visitor at lantern {i}', f'dim lantern {i}', activation='EACH_EXIT')
    steps = empty('Top of the steps', (-7.6, 4.4, 2.3))
    trig('visitor at the pagoda', steps, type='PROXIMITY', reference=guest.place, upper=2.4)
    act('lamp on', O['Lamp pagoda'], type='ACTIVATE', enable='SHOW'), act('lamp off', O['Lamp pagoda'], type='ACTIVATE', enable='HIDE')
    when('Pagoda lights up', 'visitor at the pagoda', 'lamp on')
    when('Pagoda goes dark', 'visitor at the pagoda', 'lamp off', combination='~#0')
    # the visitor greets
    trig('visitor is clicked', guest.body, guest.head)
    act('wave', guest.arm, type='SET_AVATAR', gesture='urn:websd:avatar:wave')
    when('Greeting', 'visitor is clicked', 'wave')


def places():
    """Labels, an anchor for augmented reality, and lanterns that appear one after the other."""
    for name, text, off in (('Koto player', '♪ Koto', (0, 0, 0.25)), ('Flute player', '♪ Flute', (0, 0, 0.35)), ('Boat', '♪ Strings', (0, 0, 0.75)), ('Singing bowls', '♪ Bowls', (0, 0, 0)),
                            ('Temple bell', 'Click me', (0, 0, 0.55)), ('Bowling ball', 'Throw me', (0, 0, 0.42)), ('Drum', 'Taiko', (0, 0, 0.75))):
        O[name].mpeg_sd.label, O[name].mpeg_sd.label_offset = text, off
    add(d.trackables, 'floor', type='FLOOR')
    add(d.anchors, 'on the floor of the room', trackable='floor', required=False, light=True)
    O['Bonsai'].mpeg_sd.anchor = 'on the floor of the room'
    for i, t in ((3, 6), (4, 11), (5, 16)):
        add(d.updates, '', time=t, type='SHOW', target=O[f'Floating lantern {i}'])


def tidy():
    """Relative paths, so that the folder can be moved, and a view that shows the garden when the file opens."""
    bpy.ops.file.make_paths_relative()
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = O['Drum']
    O['Drum'].select_set(True)
    for m in d.media:
        m.filepath = bpy.path.relpath(os.path.normpath(bpy.path.abspath(m.filepath)))
    d.filepath = '//japanese_garden.mp4'
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == 'VIEW_3D' and screen.name == 'Layout':
                v = area.spaces.active
                v.shading.type, v.show_region_ui, v.region_3d.view_perspective = 'MATERIAL', True, 'CAMERA'
                v.shading.use_scene_lights = v.shading.use_scene_world = True
                v.overlay.show_floor = v.overlay.show_axis_x = v.overlay.show_axis_y = v.overlay.show_relationship_lines = v.overlay.show_extras = v.overlay.show_bones = False


STEPS = [basics, visitor, flight, lamps, media, rules, places]


if __name__ == '__main__':
    a = sys.argv[sys.argv.index('--') + 1:]
    for f in STEPS:
        f()
    bpy.context.view_layer.update()
    for o in scene.collection.children['Shapes for collisions'].objects:
        o.hide_set(True)
    d.compact = True
    for space in (s for w in bpy.data.screens for area in w.areas for s in area.spaces if s.type == 'FILE_BROWSER' and s.params):
        for text in (b'/' * 1000, b'//'):  # not the folder of whoever builds it, and nothing of it behind the end of the text
            space.params.directory = text
    bpy.ops.wm.save_as_mainfile(filepath=a[0], compress=True)
    tidy()
    bpy.ops.wm.save_mainfile(compress=True)
    t = time.time()
    save = sys.modules['bl_ext.user_default.mpeg_sd.export'].save
    os.makedirs(os.path.dirname(a[1]), exist_ok=True)
    print('SAVED', save(bpy.context, a[1], {'.gltf': 'GLTF', '.glb': 'GLB', '.mp4': 'ISOBMFF'}[os.path.splitext(a[1])[1]]), round(time.time() - t), 's')
