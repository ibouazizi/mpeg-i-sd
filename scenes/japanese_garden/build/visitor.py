"""The avatar with its clips, ready for the add-on."""
import math
import bpy
import numpy as np
import arf
import walk
from walk import FPS, Plan, pose, write
from kit import smooth, icosphere

STEP = 0.5625  # seconds
STRIDE = 0.62


class Flat:
    def __call__(self, x, y):
        return 0.0

    def pace(self, p, d, want):
        return want, 1


def blinks(t, seed=1, smile=0.0, windows=()):
    """Values of the face shapes over time."""
    r = np.random.default_rng(seed)
    v = {k: np.zeros(len(t)) for k in arf.SHAPES}
    x = 1.2
    while x < t[-1] - 0.5:
        b = np.exp(-((t - x) / 0.07) ** 2)
        for s in ('Left', 'Right'):
            v['eyeBlink' + s] = np.maximum(v['eyeBlink' + s], b)
        x += r.uniform(1.8, 4.6)
    for a, b in windows:
        w = smooth(a, a + 0.5, t) * smooth(b, b - 0.7, t)
        for s in ('Left', 'Right'):
            v['mouthSmile' + s] = np.maximum(v['mouthSmile' + s], 0.75 * w)
        v['browInnerUp'] = np.maximum(v['browInnerUp'], 0.35 * w)
    if smile:
        for s in ('Left', 'Right'):
            v['mouthSmile' + s] = np.maximum(v['mouthSmile' + s], smile)
    return v


def face(head, act, t, values):
    """Adds the face shapes to an action, in a slot of their own."""
    keys = head.data.shape_keys
    slot = act.slots.new(id_type='KEY', name=head.name)
    bag = act.layers[0].strips[0].channelbag(slot, ensure=True)
    for name, v in values.items():
        fc = bag.fcurves.new(f'key_blocks["{name}"].value')
        keep = np.ones(len(t), bool)
        same = np.zeros(len(t), bool)
        same[1:-1] = (np.abs(v[1:-1] - v[:-2]) < 1e-5) & (np.abs(v[1:-1] - v[2:]) < 1e-5)
        k = np.nonzero(keep & ~same)[0]
        fc.keyframe_points.add(len(k))
        co = np.empty(2 * len(k), np.float32)
        co[0::2], co[1::2] = k, v[k]
        fc.keyframe_points.foreach_set('co', co)
        fc.keyframe_points.foreach_set('interpolation', np.ones(len(k), int))
        fc.update()
    return slot


class Visitor:
    def __init__(self, path, collection=None, name='Visitor'):
        self.arm, self.body, self.head, _ = arf.load(path, name, collection)
        bones = self.arm.data.bones
        names = [b.name for b in bones]
        self.rig = walk.Body(names, [names.index(b.parent.name) if b.parent else -1 for b in bones], np.array([np.array(b.matrix_local) for b in bones]))
        self.collection = collection or bpy.context.scene.collection
        self.clips = {}

    def add(self, name, t, A, P, values):
        act, slot = write(self.arm, name, t, A, P, self.rig)
        k = face(self.head, act, t, values)
        self.clips[name] = (act, slot, k)
        for data, s in ((self.arm, slot), (self.head.data.shape_keys, k)):
            if not data.animation_data:
                data.animation_data_create()
            track = data.animation_data.nla_tracks.new()
            track.name = name
            strip = track.strips.new(name, 0, act)
            strip.action_slot = s
            track.mute = True
        return act

    def standard(self):
        """Clips in place, which a viewer can combine: idle, walk, wave, bow."""
        rig, flat = self.rig, Flat()
        t, A, P = pose(Plan(0, 0, 0, flat).wait(7.2), rig)
        self.add('idle', t, A, P, blinks(t, 2))
        t, A, P = pose(Plan(0, 0, 0, flat).wait(3.0, 'wave').wait(0.25), rig)
        self.add('wave', t, A, P, blinks(t, 3, windows=[(0.1, 3.1)]))
        t, A, P = pose(Plan(0, 0, 0, flat).wait(3.6, 'bow').wait(0.15), rig)
        self.add('bow', t, A, P, blinks(t, 4))
        # two steps out of the middle of a straight walk
        n = 12
        plan = Plan(0, 0, 0, flat)
        plan.t = 0.4
        for i in range(n):
            plan.step(0, -STRIDE * (i + 1) if i else -STRIDE * 0.7, 0, STEP)
        t, A, P = pose(plan, rig, 0.3)
        m = int(round(2 * STEP * FPS))
        a = int(round((0.4 + 6 * STEP) * FPS))
        A, P = A[a:a + m + 1].copy(), P[a:a + m + 1].copy()
        P[:, :, 1] -= (P[0, 0, 1] - STRIDE / STEP * np.arange(m + 1) / FPS)[:, None]
        w = np.arange(m + 1) / m
        gap = np.abs(P[-1] - P[0]).max(), np.abs(A[-1] - A[0]).max()
        P[-1], A[-1] = P[0], A[0]
        t = np.arange(m + 1) / FPS
        self.add('walk', t, A, P, {k: np.zeros(m + 1) for k in arf.SHAPES})
        return gap

    def show(self, name, frame=None):
        act, slot, k = self.clips[name]
        for data, s in ((self.arm, slot), (self.head.data.shape_keys, k)):
            data.animation_data.action = act
            data.animation_data.action_slot = s

    def mpeg(self):
        """Avatar, body parts and a capsule that pushes things, with the properties of the add-on."""
        d = self.arm.mpeg_sd
        d.avatar = True
        bones = self.arm.data.bones
        up, low = '/full_body/upper_body', '/full_body/lower_body'
        parts = {'/full_body': 'ROOT', up: 'SPINE_LOWER', up + '/head': 'HEAD'}  # the hips carry the spine, so they are no part of the lower body alone
        for s in ('left', 'right'):
            q = s.upper()
            parts.update({f'{up}/arm_{s}': q + '_ARM_UPPER', f'{up}/arm_{s}/lower_arm_{s}': q + '_ARM_LOWER', f'{up}/arm_{s}/lower_arm_{s}/hand_{s}': q + '_HAND_WRIST',
                          f'{low}/leg_{s}': q + '_UPPER_LEG', f'{low}/leg_{s}/lower_leg_{s}': q + '_LOWER_LEG', f'{low}/leg_{s}/lower_leg_{s}/foot_{s}': q + '_FOOT_ANKLE'})
        for path, bone in parts.items():
            bones[bone].mpeg_sd.avatar_path = path
        v, f = icosphere(1)
        v = v * 0.24
        v[:, 2] = np.where(v[:, 2] > 0, v[:, 2] + 1.5, v[:, 2] + 0.26)
        me = bpy.data.meshes.new('Visitor shape')
        me.from_pydata(v.tolist(), [], f.tolist())
        shape = bpy.data.objects.new('Visitor shape', me)
        self.collection.objects.link(shape)
        shape.hide_render = True
        shape.display_type = 'WIRE'
        at = bpy.data.objects.new('Visitor place', None)
        self.collection.objects.link(at)
        at.empty_display_size = 0.2
        root = self.arm.pose.bones['ROOT']
        for o in (at, shape):
            o.parent, o.parent_type, o.parent_bone = self.arm, 'BONE', 'ROOT'
            # bone children start at the tail of the bone
            o.matrix_parent_inverse = (self.arm.matrix_world @ root.bone.matrix_local @ __import__('mathutils').Matrix.Translation((0, root.bone.length, 0))).inverted()
        at.mpeg_sd.collider, at.mpeg_sd.collider_mesh = True, shape
        at.mpeg_sd.static_friction = at.mpeg_sd.dynamic_friction = 0.5
        self.place = at
        return at
