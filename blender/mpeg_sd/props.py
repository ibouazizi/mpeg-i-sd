# SPDX-License-Identifier: GPL-3.0-or-later
"""Data that the add-on stores in the .blend file. Everything is saved with Blender's own Save."""
import re

import bpy
from bpy.props import (BoolProperty, CollectionProperty, EnumProperty, FloatProperty, FloatVectorProperty, IntProperty, PointerProperty, StringProperty)

# The position of an item in these lists is its value in ISO/IEC 23090-14.
TRIGGERS = [
    ('COLLISION', 'Collision', 'An object touches another object or a region'),
    ('PROXIMITY', 'Proximity', 'The viewer, or a reference object, is within a range of distances'),
    ('USER_INPUT', 'User input', 'A controller, pointer or key is used on the objects'),
    ('VISIBILITY', 'Visibility', 'The objects are visible from a camera'),
]
ACTIONS = [
    ('ACTIVATE', 'Show or hide', 'Enable or disable objects'),
    ('TRANSFORM', 'Place', 'Move objects to the place of another object'),
    ('BLOCK', 'Block', 'Lock the transform of objects'),
    ('ANIMATION', 'Animation', 'Play, pause, resume or stop an animation'),
    ('MEDIA', 'Media', 'Play, pause, resume or stop a media item'),
    ('MANIPULATE', 'Manipulate', 'Let the user move the objects'),
    ('SET_MATERIAL', 'Set material', 'Give the objects another material'),
    ('HAPTIC', 'Haptic', 'Not supported by this add-on'),
    ('SET_AVATAR', 'Avatar gesture', 'Ask an avatar to do something'),
]
ACTIONS_UI = [a + (i,) for i, a in enumerate(ACTIONS) if a[0] != 'HAPTIC']
ACTIVATIONS = [
    ('FIRST_ENTER', 'First time it becomes true', ''), ('EACH_ENTER', 'Each time it becomes true', ''), ('ON', 'While it is true', ''),
    ('FIRST_EXIT', 'First time it becomes false', ''), ('EACH_EXIT', 'Each time it becomes false', ''), ('OFF', 'While it is false', ''),
]
CONTROLS = [('SEQUENTIAL', 'One after the other', ''), ('PARALLEL', 'At the same time', '')]
PLAY = [('PLAY', 'Play', 'From the beginning'), ('PAUSE', 'Pause', ''), ('RESUME', 'Resume', 'From where it was paused'), ('STOP', 'Stop', '')]
MANIPULATIONS = [('FREE', 'Free', 'Follow the pointer in all directions'), ('SLIDE', 'Slide', 'Along an axis'), ('TRANSLATE', 'Translate', 'Keep the orientation'), ('ROTATE', 'Rotate', 'Around an axis'), ('SCALE', 'Scale', '')]
REGIONS = [('CUBOID', 'Box', ''), ('PLANE', 'Plane', ''), ('CYLINDER', 'Cylinder', ''), ('CAPSULE', 'Capsule', ''), ('SPHEROID', 'Sphere', '')]
TRACKABLES = [
    ('FLOOR', 'Floor', ''), ('VIEWER', 'Viewer', 'The head of the user'), ('CONTROLLER', 'Controller', 'A hand or controller of the user'), ('PLANE', 'Plane', 'A detected horizontal or vertical plane'),
    ('MARKER_2D', '2D marker', 'A picture in the real world'), ('MARKER_3D', '3D marker', 'An object in the real world'), ('MARKER_GEO', 'Geographic marker', 'A place on earth'), ('APPLICATION', 'Application', 'Defined by the application'),
]
CONSTRAINTS = [('HORIZONTAL', 'Horizontal', ''), ('VERTICAL', 'Vertical', '')]
ALIGNMENTS = [('NOT_USED', 'Not used', ''), ('ALIGNED', 'Aligned', 'Aligned with the free space, at the original size'), ('ALIGNED_SCALED', 'Aligned and scaled', 'Fitted into the free space')]
ATTENUATIONS = [
    ('noAttenuation', 'None', ''), ('inverseDistance', 'Inverse', 'Natural decay'), ('linearDistance', 'Linear', 'Silent at the maximum distance'), ('exponentialDistance', 'Exponential', ''),
]
NATURES = [('PHYSICAL', 'Physical', 'A light of the real room'), ('VIRTUAL', 'Virtual', ''), ('PHYSICAL_VIRTUAL', 'Both', ''), ('UNSPECIFIED', 'Unknown', '')]
TIMING_STATES = [
    ('PLAY', 'Play', 'Play once'), ('STOP_INITIAL', 'Stop at start', ''), ('STOP_FINAL', 'Stop at end', ''), ('PAUSE', 'Pause', ''), ('RESTART', 'Restart', ''), ('UPDATE', 'Change speed', ''), ('LOOP', 'Loop', 'Loop between two key frames'),
]
UPDATES = [
    ('SHOW', 'Add object', 'Add the object to the scene'), ('HIDE', 'Remove object', 'Remove the object from the scene'), ('MATERIAL', 'Change material', 'Give the mesh another material'),
    ('MOVE', 'Place', 'Move the object to the place of another object'), ('PATCH', 'JSON Patch', 'Operations of RFC 6902, written by hand'),
]
INPUTS = [
    ('/user/hand/right/input/select/click', 'Select, right hand', 'Mouse click, touch or controller trigger'), ('/user/hand/left/input/select/click', 'Select, left hand', ''),
    ('/user/hand/right/aim/pose', 'Aim pose, right hand', 'For Manipulate'), ('/user/hand/left/aim/pose', 'Aim pose, left hand', 'For Manipulate'),
    ('/user/keyboard/input/space/click', 'Space key', ''), ('CUSTOM', 'Other path', 'An OpenXR input path'),
]
AVATAR_PATHS = ['/full_body'] + ['/full_body/' + p for p in (
    'upper_body', 'lower_body', 'upper_body/head',
    *[f'upper_body/arm_{s}{x}' for s in ('left', 'right') for x in ('', f'/lower_arm_{s}', f'/lower_arm_{s}/hand_{s}')],
    *[f'lower_body/leg_{s}{x}' for s in ('left', 'right') for x in ('', f'/lower_leg_{s}', f'/lower_leg_{s}/foot_{s}')])]


BONE_WORDS = [  # words in the names of bones, for the parts below the body
    ('upper_body', r'spine|chest|torso|upper.?body'), ('upper_body/head', r'head'), ('lower_body', r'hips?|pelvis|lower.?body'),
    *[item for s, side in (('left', r'(left|(^|[._ ])l([._ ]|$)|l$)'), ('right', r'(right|(^|[._ ])r([._ ]|$)|r$)')) for item in (
        (f'upper_body/arm_{s}', side + r'&(arm.?upper|upper.?arm|(?<!fore)(?<!lower)(?<!lower.)arm$|arm[._ ]?[lr]$)'), (f'upper_body/arm_{s}/lower_arm_{s}', side + r'&(fore.?arm|arm.?lower|lower.?arm)'),
        (f'upper_body/arm_{s}/lower_arm_{s}/hand_{s}', side + r'&(wrist|hand)'), (f'lower_body/leg_{s}', side + r'&(upper.?leg|leg.?upper|up.?leg|thigh)'),
        (f'lower_body/leg_{s}/lower_leg_{s}', side + r'&(lower.?leg|leg.?lower|shin|calf|(?<!up)leg$)'), (f'lower_body/leg_{s}/lower_leg_{s}/foot_{s}', side + r'&(ankle|foot)'))],
]


def guess_parts(bones):
    """Body parts for the bones of a figure, from their names. The paths of the standard nest the arms and the head below the
    upper body, so a part is only used if the bone of its parent is above it."""
    found = {}
    for part, words in BONE_WORDS:
        tests = [re.compile(w, re.I) for w in words.split('&')]
        for b in bones:  # parents come first
            if b not in found.values() and all(t.search(b.name) for t in tests):
                found['/full_body/' + part] = b
                break
    # Many skeletons hang the spine below the hips. Then the hips move the whole figure, not only its lower body.
    if found.get('/full_body/lower_body') in getattr(found.get('/full_body/upper_body'), 'parent_recursive', ()):
        del found['/full_body/lower_body']
    root = next((b for b in bones if not b.parent), None)
    if root and root not in found.values():
        found['/full_body'] = root
    for part in sorted(found, key=len):
        up = part.rsplit('/', 1)[0]
        if up in found and found[up] not in found[part].parent_recursive:
            del found[part]
    return found


def index(items, name):
    return [i[0] for i in items].index(name)


class Ref(bpy.types.PropertyGroup):
    """An entry of a list that points to an object or, by name, to an item of another list."""
    object: PointerProperty(type=bpy.types.Object, name='Object')
    # `name` is built in.


class Media(bpy.types.PropertyGroup):
    filepath: StringProperty(name='File', subtype='FILE_PATH', options={'ANIMATABLE', 'PATH_SUPPORTS_BLEND_RELATIVE'}, description='Video or sound. The file is copied next to the scene when you save it')
    mime: StringProperty(name='Type', description='MIME type. Leave it empty to derive it from the file')
    autoplay: BoolProperty(name='Autoplay', default=True)
    group: IntProperty(name='Group', default=-1, min=-1, description='Items of the same group start together. -1: no group')
    loop: BoolProperty(name='Loop', default=True)
    controls: BoolProperty(name='Show controls')
    start: FloatProperty(name='Start', min=0, unit='TIME_ABSOLUTE', description='Time at which the item starts')
    trim_start: FloatProperty(name='Trim start', min=0, unit='TIME_ABSOLUTE')
    trim_end: FloatProperty(name='Trim end', min=0, unit='TIME_ABSOLUTE', description='End within the file. 0: to the end')


class Trigger(bpy.types.PropertyGroup):
    type: EnumProperty(name='Type', items=TRIGGERS, default='USER_INPUT')
    targets: CollectionProperty(type=Ref)
    regions: CollectionProperty(type=Ref)
    reference: PointerProperty(type=bpy.types.Object, name='Reference', description='Distances are measured from this object. Empty: from the viewer')
    lower: FloatProperty(name='Nearest', min=0, unit='LENGTH')
    upper: FloatProperty(name='Farthest', min=0, default=3, unit='LENGTH')
    input: EnumProperty(name='Input', items=INPUTS)
    custom_input: StringProperty(name='Path')
    camera: PointerProperty(type=bpy.types.Object, name='Camera', poll=lambda s, o: o.type == 'CAMERA')
    multi_user: BoolProperty(name='Several users', description='Annex I: the condition has to be met by several users')
    multi_condition: EnumProperty(name='Users', items=[('ALL', 'All', ''), ('ONLY_N', 'Exactly', ''), ('AT_LEAST_N', 'At least', '')])
    multi_number: IntProperty(name='Number', default=2, min=1)
    multi_duration: FloatProperty(name='Within', default=2, min=0, unit='TIME_ABSOLUTE')


class Action(bpy.types.PropertyGroup):
    type: EnumProperty(name='Type', items=ACTIONS_UI, default='ACTIVATE')
    delay: FloatProperty(name='Delay', min=0, unit='TIME_ABSOLUTE')
    targets: CollectionProperty(type=Ref)
    enable: EnumProperty(name='Status', items=[('SHOW', 'Show', ''), ('HIDE', 'Hide', '')])
    pose: PointerProperty(type=bpy.types.Object, name='To', description='The targets move to the place of this object. Empty: back to where they are in Blender')
    animation: StringProperty(name='Animation')
    media: StringProperty(name='Media')
    control: EnumProperty(name='Control', items=PLAY)
    manipulation: EnumProperty(name='Movement', items=MANIPULATIONS)
    axis: FloatVectorProperty(name='Axis', default=(0, 0, 1), subtype='XYZ')
    input: EnumProperty(name='Input', items=INPUTS, default='/user/hand/right/aim/pose')
    custom_input: StringProperty(name='Path')
    material: PointerProperty(type=bpy.types.Material, name='Material')
    gesture: StringProperty(name='Gesture', default='urn:websd:avatar:wave', description='URN of the gesture')


class Behavior(bpy.types.PropertyGroup):
    triggers: CollectionProperty(type=Ref)
    actions: CollectionProperty(type=Ref)
    combination: StringProperty(name='Condition', description='For example "#0 & ~#1". The numbers count the triggers of this behavior. Empty: any of them')
    activation: EnumProperty(name='Run', items=ACTIVATIONS, default='EACH_ENTER')
    order: EnumProperty(name='Actions', items=CONTROLS, default='PARALLEL')
    interrupt: StringProperty(name='If interrupted', description='Action that runs when a behavior with a higher priority takes over')
    priority: IntProperty(name='Priority', min=0)


class Trackable(bpy.types.PropertyGroup):
    type: EnumProperty(name='Type', items=TRACKABLES, default='PLANE')
    path: StringProperty(name='Path', default='/user/hand/right/aim/pose', description='OpenXR path of the controller')
    constraint: EnumProperty(name='Direction', items=CONSTRAINTS)
    marker: PointerProperty(type=bpy.types.Object, name='Marker', description='Object that shows what the marker looks like')
    coordinates: FloatVectorProperty(name='Longitude, latitude, height', precision=6)
    trackable_id: StringProperty(name='Identifier')


class Anchor(bpy.types.PropertyGroup):
    trackable: StringProperty(name='Attached to')
    required: BoolProperty(name='Hide until found', default=True)
    space: FloatVectorProperty(name='Space needed', min=0, subtype='XYZ', unit='LENGTH', description='Width, depth and height that have to be free. 0: any')
    aligned: EnumProperty(name='Fit', items=ALIGNMENTS)
    actions: CollectionProperty(type=Ref)
    light: BoolProperty(name='Use the light of the room', description='Refers to the environment light of the world')


class Reverb(bpy.types.PropertyGroup):
    predelay: FloatProperty(name='Pre-delay', default=0.02, min=0, unit='TIME_ABSOLUTE')
    rt60: FloatVectorProperty(name='Decay', size=3, default=(3.2, 2.4, 1.1), min=0, description='Time for a decay of 60 dB at 250 Hz, 1500 Hz and 6000 Hz')
    dsr: FloatVectorProperty(name='Level', size=3, default=(-4, -6, -10), description='Diffuse-to-source ratio in dB at the same frequencies')


class Timing(bpy.types.PropertyGroup):
    time: FloatProperty(name='Time', min=0, unit='TIME_ABSOLUTE')
    animation: StringProperty(name='Animation')
    state: EnumProperty(name='State', items=TIMING_STATES, default='LOOP')
    speed: FloatProperty(name='Speed', default=1, min=0, soft_max=4)
    start_frame: IntProperty(name='First key', min=0)
    end_frame: IntProperty(name='Last key', min=0, description='0: the last key frame of the animation')


class Update(bpy.types.PropertyGroup):
    time: FloatProperty(name='Time', min=0, unit='TIME_ABSOLUTE')
    type: EnumProperty(name='Change', items=UPDATES)
    target: PointerProperty(type=bpy.types.Object, name='Object')
    material: PointerProperty(type=bpy.types.Material, name='Material')
    pose: PointerProperty(type=bpy.types.Object, name='To')
    patch: StringProperty(name='Operations', description='JSON array of operations')


LISTS = {
    'media': Media, 'triggers': Trigger, 'actions': Action, 'behaviors': Behavior, 'trackables': Trackable, 'anchors': Anchor, 'reverbs': Reverb, 'timings': Timing, 'updates': Update,
}


class SceneData(bpy.types.PropertyGroup):
    gravity: FloatProperty(name='Gravity', default=9.81, unit='ACCELERATION')
    physics_rate: IntProperty(name='Steps per second', default=100, min=20, max=500)
    precise: BoolProperty(name='High precision')
    ambient: StringProperty(name='Surround', description='First-order ambisonics recording (4 channels, W Y Z X, N3D) that surrounds the viewer')
    ambient_gain: FloatProperty(name='Gain', default=-6, soft_min=-40, soft_max=12, description='In dB')
    update_loop: FloatProperty(name='Repeat after', min=0, unit='TIME_ABSOLUTE', description='The updates start again after this time. 0: they run once')
    timing_loop: FloatProperty(name='Repeat after', min=0, unit='TIME_ABSOLUTE', description='The timing starts again after this time. 0: it runs once')
    filepath: StringProperty(name='Saved as', subtype='FILE_PATH', options={'ANIMATABLE', 'PATH_SUPPORTS_BLEND_RELATIVE'})
    compact: BoolProperty(name='Compact', description='Smaller files for the web: normals with 8 bits, and other values rounded to what can be seen. ISOBMFF files are also compressed')
    title: StringProperty(name='Title')
    text: StringProperty(name='Description')


class ObjectData(bpy.types.PropertyGroup):
    # MPEG_node_interactivity
    collider: BoolProperty(name='Collisions', description='The object takes part in collisions')
    collider_mesh: PointerProperty(type=bpy.types.Object, name='Shape', description='Simpler mesh for the collisions. Empty: the mesh of the object', poll=lambda s, o: o.type == 'MESH')
    dynamic: BoolProperty(name='Movable', description='The object falls and can be pushed')
    use_gravity: BoolProperty(name='Gravity', default=True)
    mass: FloatProperty(name='Mass', default=1, min=0.001, unit='MASS')
    restitution: FloatProperty(name='Bounce', default=0.3, min=0, max=1, subtype='FACTOR')
    static_friction: FloatProperty(name='Static friction', default=0.6, min=0, soft_max=2)
    dynamic_friction: FloatProperty(name='Dynamic friction', default=0.45, min=0, soft_max=2)
    linear_damping: FloatProperty(name='Linear damping', default=0.05, min=0, soft_max=1)
    angular_damping: FloatProperty(name='Angular damping', default=0.15, min=0, soft_max=1)
    precise: BoolProperty(name='Precise', description='Continuous collision detection for fast objects')
    occlusion: BoolProperty(name='Proximity through walls', default=True)
    partial: BoolProperty(name='Partly visible is enough', default=True)
    region: EnumProperty(name='Region', items=REGIONS, default='SPHEROID', description='Shape of this empty when a trigger uses it as a region')
    region_boundary: FloatProperty(name='Shell', min=0, unit='LENGTH', description='Only this far inside the surface counts. 0: the whole volume')
    # MPEG_anchor
    anchor: StringProperty(name='Anchor')
    # MPEG_audio_spatial
    sound: StringProperty(name='Sound', description='Media item that plays from this object')
    gain: FloatProperty(name='Gain', soft_min=-40, soft_max=12, description='In dB')
    speed: FloatProperty(name='Speed', default=1, min=0.1, max=4)
    attenuation: EnumProperty(name='Decay', items=ATTENUATIONS, default='inverseDistance')
    distance_reference: FloatProperty(name='Full volume within', default=1, min=0.01, unit='LENGTH')
    distance_max: FloatProperty(name='Maximum distance', default=50, min=0.1, unit='LENGTH')
    rolloff: FloatProperty(name='Rolloff', default=1, min=0)
    reverb: StringProperty(name='Reverb')
    reverb_gain: FloatProperty(name='Reverb gain', default=-3, soft_min=-40, soft_max=12, description='In dB')
    # MPEG_node_avatar
    avatar: BoolProperty(name='Avatar')
    avatar_path: StringProperty(name='Body part', search=lambda s, c, text: [p for p in AVATAR_PATHS if text in p])
    # MPEG_node_mapping
    label: StringProperty(name='Label', description='An external renderer shows this text at the object')
    label_offset: FloatVectorProperty(name='Offset', subtype='TRANSLATION', unit='LENGTH')
    # Timed accessors
    timed: BoolProperty(name='Timed mesh', description='Save the deformation of the mesh as a timed track (MPEG_accessor_timed)')
    timed_start: IntProperty(name='Start', default=1)
    timed_end: IntProperty(name='End', default=60, description='The track loops. This frame is not saved if it repeats the first one')
    timed_step: IntProperty(name='Step', default=2, min=1)
    # MPEG_mesh_linking
    shadow: PointerProperty(type=bpy.types.Object, name='Moves with', description='Coarse mesh with a skin or animation that moves this timed mesh', poll=lambda s, o: o.type == 'MESH')
    # Cameras
    recommended: BoolProperty(name='Recommended view', description='Save the movement of the camera as a timed track (MPEG_viewport_recommended)')
    listener: BoolProperty(name='Listener', description='Sounds are heard from this camera')
    # Lights
    timed_light: BoolProperty(name='Timed light', description='Save the changes of colour and power as a timed track (MPEG_lights_punctual)')
    nature: EnumProperty(name='Nature', items=NATURES, default='VIRTUAL')
    track_start: IntProperty(name='Start', default=1)
    track_end: IntProperty(name='End', default=240)
    track_step: IntProperty(name='Step', default=2, min=1)
    # Splats
    splats: BoolProperty(name='Gaussian splats', description='Each vertex is a splat. Attributes: "splat_rotation", "splat_scale", "splat_opacity", "splat_color", and "splat_sh1_0" to "splat_sh1_2" for the first harmonics')
    stitch: PointerProperty(type=bpy.types.Object, name='Stitch to', description='The splats follow the faces of this mesh', poll=lambda s, o: o.type == 'MESH')


class BoneData(bpy.types.PropertyGroup):
    avatar_path: StringProperty(name='Body part', description='Part of the avatar that this bone moves (MPEG_node_avatar)', search=lambda s, c, text: [p for p in AVATAR_PATHS if text in p])


class MaterialData(bpy.types.PropertyGroup):
    video: StringProperty(name='Video', description='Media item that replaces a texture (MPEG_texture_video)')
    video_slot: EnumProperty(name='Use as', items=[('BASE', 'Base colour', ''), ('EMISSION', 'Emission', '')])
    ycbcr: BoolProperty(name='Keep YCbCr', description='Store the planes of the decoder and convert them in the shader (MPEG_sampler_YCbCr)')
    stereo_left: PointerProperty(type=bpy.types.Image, name='Left eye')
    stereo_right: PointerProperty(type=bpy.types.Image, name='Right eye')


class WorldData(bpy.types.PropertyGroup):
    enabled: BoolProperty(name='Environment light', description='Light the scene with a picture (MPEG_lights_texture_based)')
    image: PointerProperty(type=bpy.types.Image, name='Picture', description='Equirectangular picture. Empty: the environment texture of the world')
    intensity: FloatProperty(name='Intensity', default=1, min=0, soft_max=4)
    rotation: FloatProperty(name='Turn', subtype='ANGLE')
    timed: BoolProperty(name='Timed', description='Save the changes of turn and intensity as a track')
    track_start: IntProperty(name='Start', default=1)
    track_end: IntProperty(name='End', default=240)
    track_step: IntProperty(name='Step', default=4, min=1)
    nature: EnumProperty(name='Nature', items=NATURES, default='VIRTUAL')


for _key, _type in LISTS.items():
    SceneData.__annotations__[_key] = CollectionProperty(type=_type)
    SceneData.__annotations__[_key + '_index'] = IntProperty()

CLASSES = (Ref, *LISTS.values(), SceneData, ObjectData, BoneData, MaterialData, WorldData)
OWNERS = ((bpy.types.Scene, SceneData), (bpy.types.Object, ObjectData), (bpy.types.Bone, BoneData), (bpy.types.Material, MaterialData), (bpy.types.World, WorldData))


def register():
    for c in CLASSES:
        bpy.utils.register_class(c)
    for owner, data in OWNERS:
        owner.mpeg_sd = PointerProperty(type=data)


def unregister():
    for owner, _ in OWNERS:
        del owner.mpeg_sd
    for c in reversed(CLASSES):
        bpy.utils.unregister_class(c)
