# SPDX-License-Identifier: GPL-3.0-or-later
import bpy

from . import props as P

ICONS = {
    'media': 'FILE_MOVIE', 'triggers': 'RESTRICT_SELECT_OFF', 'actions': 'PLAY', 'behaviors': 'LINKED', 'trackables': 'TRACKER', 'anchors': 'PINNED', 'reverbs': 'SOUND', 'timings': 'TIME', 'updates': 'FILE_REFRESH',
}


class Items(bpy.types.UIList):
    bl_idname = 'MPEG_SD_UL_items'

    def draw_item(self, context, layout, data, item, icon, active_data, active_prop, index):
        key = active_prop[:-len('_index')]
        row = layout.row(align=True)
        if key in ('timings', 'updates'):
            row.label(text=f'{item.time:.1f} s', icon=ICONS[key])
            what = item.animation if key == 'timings' else (item.target.name if item.target else '')
            state = item.state if key == 'timings' else item.type
            names = P.TIMING_STATES if key == 'timings' else P.UPDATES
            row.label(text=f'{names[P.index(names, state)][1]} {what}')
            return
        row.prop(item, 'name', text='', emboss=False, icon=ICONS[key])
        if key in ('triggers', 'actions', 'trackables'):
            names = {'triggers': P.TRIGGERS, 'actions': P.ACTIONS, 'trackables': P.TRACKABLES}[key]
            row.label(text=names[P.index(names, item.type)][1])


def item_list(layout, data, key):
    """The list with its buttons. Returns the active item."""
    row = layout.row()
    row.template_list('MPEG_SD_UL_items', key, data, key, data, key + '_index', rows=3)
    side = row.column(align=True)
    if key == 'media':
        side.operator('mpeg_sd.media_open', text='', icon='ADD')
    else:
        side.operator('mpeg_sd.list_add', text='', icon='ADD').path = key
    side.operator('mpeg_sd.list_remove', text='', icon='REMOVE').path = key
    side.separator()
    for icon, step in (('TRIA_UP', -1), ('TRIA_DOWN', 1)):
        op = side.operator('mpeg_sd.list_move', text='', icon=icon)
        op.path, op.step = key, step
    items, i = getattr(data, key), getattr(data, key + '_index')
    return items[i] if 0 <= i < len(items) else None


def references(layout, data, item, path, label, source=None):
    """Objects, or items of another list, that an item refers to."""
    box = layout.box()
    row = box.row()
    row.label(text=label)
    if source is None:
        row.operator('mpeg_sd.add_selected', text='', icon='RESTRICT_SELECT_OFF').path = path
    row.operator('mpeg_sd.list_add', text='', icon='ADD').path = path
    for i, ref in enumerate(getattr(item, path.split('.')[1])):
        row = box.row(align=True)
        if source is None:
            row.prop(ref, 'object', text='')
        else:
            row.prop_search(ref, 'name', data, source, text=f'#{i}' if source == 'triggers' else '', icon=ICONS[source])
        op = row.operator('mpeg_sd.list_remove', text='', icon='X')
        op.path, op.index = path, i


class Base:
    bl_space_type = 'VIEW_3D'
    bl_region_type = 'UI'
    bl_category = 'MPEG-I SD'
    bl_options = {'DEFAULT_CLOSED'}


class ScenePanel(Base, bpy.types.Panel):
    bl_idname = 'MPEG_SD_PT_scene'
    bl_label = 'MPEG-I scene'
    bl_options = set()

    def draw(self, context):
        d, layout = context.scene.mpeg_sd, self.layout
        layout.use_property_split = True
        layout.use_property_decorate = False
        layout.prop(d, 'title')
        layout.prop(d, 'text')
        layout.prop(d, 'filepath')
        layout.prop(d, 'compact')
        row = layout.row(align=True)
        row.scale_y = 1.3
        row.operator('mpeg_sd.save', icon='FILE_TICK')
        row.operator('export_scene.mpeg_sd', text='Save as')
        layout.operator('mpeg_sd.preview', icon='URL')


class MediaPanel(Base, bpy.types.Panel):
    bl_idname = 'MPEG_SD_PT_media'
    bl_label = 'Media and sound'

    def draw(self, context):
        d, layout = context.scene.mpeg_sd, self.layout
        m = item_list(layout, d, 'media')
        layout.use_property_split = True
        layout.use_property_decorate = False
        if m:
            for key in ('filepath', 'mime', 'autoplay', 'loop', 'controls', 'start', 'trim_start', 'trim_end', 'group'):
                layout.prop(m, key)
        layout.separator()
        layout.prop_search(d, 'ambient', d, 'media')
        layout.prop(d, 'ambient_gain')
        layout.label(text='Reverbs')
        layout.use_property_split = False
        r = item_list(layout, d, 'reverbs')
        if r:
            for key in ('predelay', 'rt60', 'dsr'):
                layout.prop(r, key)


class InteractionPanel(Base, bpy.types.Panel):
    bl_idname = 'MPEG_SD_PT_interaction'
    bl_label = 'Interactivity'

    def draw(self, context):
        d, layout = context.scene.mpeg_sd, self.layout
        layout.operator_menu_enum('mpeg_sd.behave', 'kind', text='Quick interaction for the selection', icon='ADD')
        layout.use_property_decorate = False
        layout.prop(d, 'gravity')
        layout.prop(d, 'physics_rate')
        layout.prop(d, 'precise')


class Sub(Base):
    bl_parent_id = 'MPEG_SD_PT_interaction'


class BehaviorPanel(Sub, bpy.types.Panel):
    bl_idname = 'MPEG_SD_PT_behaviors'
    bl_label = 'Behaviors'

    def draw(self, context):
        d, layout = context.scene.mpeg_sd, self.layout
        b = item_list(layout, d, 'behaviors')
        if b:
            references(layout, d, b, 'behaviors.triggers', 'When', 'triggers')
            layout.prop(b, 'combination')
            layout.prop(b, 'activation')
            references(layout, d, b, 'behaviors.actions', 'Do', 'actions')
            layout.prop(b, 'order')
            layout.prop_search(b, 'interrupt', d, 'actions')
            layout.prop(b, 'priority')


class TriggerPanel(Sub, bpy.types.Panel):
    bl_idname = 'MPEG_SD_PT_triggers'
    bl_label = 'Triggers'

    def draw(self, context):
        d, layout = context.scene.mpeg_sd, self.layout
        t = item_list(layout, d, 'triggers')
        if not t:
            return
        layout.prop(t, 'type')
        references(layout, d, t, 'triggers.targets', 'Objects')
        if t.type == 'COLLISION':
            references(layout, d, t, 'triggers.regions', 'Regions (empties)')
        elif t.type == 'PROXIMITY':
            for key in ('reference', 'lower', 'upper'):
                layout.prop(t, key)
        elif t.type == 'USER_INPUT':
            layout.prop(t, 'input')
            if t.input == 'CUSTOM':
                layout.prop(t, 'custom_input')
        else:
            layout.prop(t, 'camera')
        layout.prop(t, 'multi_user')
        if t.multi_user:
            row = layout.row(align=True)
            row.prop(t, 'multi_condition', text='')
            row.prop(t, 'multi_number')
            row.prop(t, 'multi_duration')


class ActionPanel(Sub, bpy.types.Panel):
    bl_idname = 'MPEG_SD_PT_actions'
    bl_label = 'Actions'

    def draw(self, context):
        d, layout = context.scene.mpeg_sd, self.layout
        a = item_list(layout, d, 'actions')
        if not a:
            return
        layout.prop(a, 'type')
        layout.prop(a, 'delay')
        if a.type == 'ANIMATION':
            layout.prop_search(a, 'animation', bpy.data, 'actions')
            layout.prop(a, 'control')
        elif a.type == 'MEDIA':
            layout.prop_search(a, 'media', d, 'media')
            layout.prop(a, 'control')
        else:
            references(layout, d, a, 'actions.targets', 'Objects')
        if a.type == 'ACTIVATE':
            layout.row().prop(a, 'enable', expand=True)
        elif a.type == 'TRANSFORM':
            layout.prop(a, 'pose')
        elif a.type == 'MANIPULATE':
            layout.prop(a, 'manipulation')
            if a.manipulation in ('SLIDE', 'ROTATE'):
                layout.prop(a, 'axis')
            layout.prop(a, 'input')
            if a.input == 'CUSTOM':
                layout.prop(a, 'custom_input')
        elif a.type == 'SET_MATERIAL':
            layout.prop(a, 'material')
        elif a.type == 'SET_AVATAR':
            layout.prop(a, 'gesture')


class AnchorPanel(Base, bpy.types.Panel):
    bl_idname = 'MPEG_SD_PT_anchors'
    bl_label = 'AR anchors'

    def draw(self, context):
        d, layout = context.scene.mpeg_sd, self.layout
        layout.label(text='Trackables')
        t = item_list(layout, d, 'trackables')
        if t:
            layout.prop(t, 'type')
            key = {'CONTROLLER': 'path', 'PLANE': 'constraint', 'MARKER_2D': 'marker', 'MARKER_3D': 'marker', 'MARKER_GEO': 'coordinates', 'APPLICATION': 'trackable_id'}.get(t.type)
            if key:
                layout.prop(t, key)
        layout.label(text='Anchors')
        a = item_list(layout, d, 'anchors')
        if a:
            layout.prop_search(a, 'trackable', d, 'trackables')
            for key in ('required', 'aligned', 'space', 'light'):
                layout.prop(a, key)
            references(layout, d, a, 'anchors.actions', 'When found, do', 'actions')
        layout.label(text='Choose the anchor of an object in its properties.', icon='INFO')


class TimelinePanel(Base, bpy.types.Panel):
    bl_idname = 'MPEG_SD_PT_timeline'
    bl_label = 'Timed changes'

    def draw(self, context):
        d, layout = context.scene.mpeg_sd, self.layout
        layout.label(text='Animation timing')
        t = item_list(layout, d, 'timings')
        if t:
            layout.prop(t, 'time')
            layout.prop_search(t, 'animation', bpy.data, 'actions')
            for key in ('state', 'speed') + (('start_frame', 'end_frame') if t.state == 'LOOP' else ()):
                layout.prop(t, key)
        layout.prop(d, 'timing_loop')
        layout.separator()
        layout.label(text='Scene updates')
        u = item_list(layout, d, 'updates')
        if u:
            layout.prop(u, 'time')
            layout.prop(u, 'type')
            for key in {'SHOW': ('target',), 'HIDE': ('target',), 'MATERIAL': ('target', 'material'), 'MOVE': ('target', 'pose'), 'PATCH': ('patch',)}[u.type]:
                layout.prop(u, key)
        layout.prop(d, 'update_loop')


class Properties:
    bl_space_type = 'PROPERTIES'
    bl_region_type = 'WINDOW'
    bl_options = {'DEFAULT_CLOSED'}


class ObjectPanel(Properties, bpy.types.Panel):
    bl_idname = 'MPEG_SD_PT_object'
    bl_label = 'MPEG-I SD'
    bl_context = 'object'

    def draw(self, context):
        o, scene, layout = context.object, context.scene.mpeg_sd, self.layout
        d = o.mpeg_sd
        layout.use_property_split = True
        layout.use_property_decorate = False

        def section(name, *keys, on=None):
            box = layout.box()
            if on:
                box.prop(d, on)
                if not getattr(d, on):
                    return box
            else:
                box.label(text=name)
            for k in keys:
                box.prop(d, k)
            return box
        track = ('track_start', 'track_end', 'track_step')
        if o.type == 'MESH':
            section('Splats', 'stitch', on='splats')
        if o.type in ('MESH', 'CURVE', 'SURFACE', 'FONT', 'META'):
            section('Timed mesh', 'timed_start', 'timed_end', 'timed_step', 'shadow', on='timed')
            box = section('Collisions', 'collider_mesh', 'dynamic', on='collider')
            if d.collider:
                keys = ('restitution', 'static_friction', 'dynamic_friction')
                for k in (('use_gravity', 'mass') + keys + ('linear_damping', 'angular_damping', 'precise') if d.dynamic else keys):
                    box.prop(d, k)
        elif o.type == 'EMPTY':
            section('Trigger region', 'region', 'region_boundary')
            box = section('Collisions', 'collider_mesh', on='collider')
            if d.collider:
                for k in ('restitution', 'static_friction', 'dynamic_friction'):
                    box.prop(d, k)
        elif o.type == 'CAMERA':
            section('Recommended view', *track, on='recommended')
            layout.box().prop(d, 'listener')
        elif o.type == 'LIGHT':
            section('Timed light', *track, on='timed_light').prop(d, 'nature')
        box = layout.box()
        box.prop_search(d, 'sound', scene, 'media')
        if d.sound:
            for k in ('gain', 'speed', 'attenuation'):
                box.prop(d, k)
            if d.attenuation != 'noAttenuation':
                for k in ('distance_reference', 'distance_max', 'rolloff'):
                    box.prop(d, k)
            box.prop_search(d, 'reverb', scene, 'reverbs')
            if d.reverb:
                box.prop(d, 'reverb_gain')
        layout.box().prop_search(d, 'anchor', scene, 'anchors')
        box = section('Label', 'label')
        if d.label:
            box.prop(d, 'label_offset')
        box = section('Avatar', 'avatar', 'avatar_path')
        if o.type == 'ARMATURE':
            box.operator('mpeg_sd.map_bones', icon='BONE_DATA')
        section('Triggers', 'occlusion', 'partial')


class BonePanel(Properties, bpy.types.Panel):
    bl_idname = 'MPEG_SD_PT_bone'
    bl_label = 'MPEG-I SD'
    bl_context = 'bone'

    @classmethod
    def poll(cls, context):
        return context.bone is not None

    def draw(self, context):
        self.layout.use_property_split = True
        self.layout.prop(context.bone.mpeg_sd, 'avatar_path')


class MaterialPanel(Properties, bpy.types.Panel):
    bl_idname = 'MPEG_SD_PT_material'
    bl_label = 'MPEG-I SD'
    bl_context = 'material'

    @classmethod
    def poll(cls, context):
        return context.material is not None

    def draw(self, context):
        d, layout = context.material.mpeg_sd, self.layout
        layout.use_property_split = True
        layout.use_property_decorate = False
        layout.prop_search(d, 'video', context.scene.mpeg_sd, 'media')
        if d.video:
            layout.prop(d, 'video_slot')
            layout.prop(d, 'ycbcr')
        layout.label(text='Stereo pictures')
        layout.template_ID(d, 'stereo_left', open='image.open')
        layout.template_ID(d, 'stereo_right', open='image.open')


class WorldPanel(Properties, bpy.types.Panel):
    bl_idname = 'MPEG_SD_PT_world'
    bl_label = 'MPEG-I SD'
    bl_context = 'world'

    @classmethod
    def poll(cls, context):
        return context.world is not None

    def draw_header(self, context):
        self.layout.prop(context.world.mpeg_sd, 'enabled', text='')

    def draw(self, context):
        d, layout = context.world.mpeg_sd, self.layout
        layout.use_property_split = True
        layout.active = d.enabled
        layout.template_ID(d, 'image', open='image.open')
        for k in ('intensity', 'rotation', 'nature', 'timed') + (('track_start', 'track_end', 'track_step') if d.timed else ()):
            layout.prop(d, k)


class AddMenu(bpy.types.Menu):
    bl_idname = 'MPEG_SD_MT_add'
    bl_label = 'MPEG-I SD'

    def draw(self, context):
        self.layout.operator_menu_enum('mpeg_sd.add_region', 'shape', icon='EMPTY_DATA')
        self.layout.operator('mpeg_sd.import_splats', text='Gaussian splats (.ply)', icon='POINTCLOUD_DATA')


def add_menu(self, context):
    self.layout.menu(AddMenu.bl_idname, icon='WORLD')


def file_menu(self, context):
    self.layout.operator('export_scene.mpeg_sd', text='MPEG-I Scene Description (.gltf/.glb/.mp4)')


CLASSES = (Items, ScenePanel, MediaPanel, InteractionPanel, BehaviorPanel, TriggerPanel, ActionPanel, AnchorPanel, TimelinePanel, ObjectPanel, BonePanel, MaterialPanel, WorldPanel, AddMenu)
