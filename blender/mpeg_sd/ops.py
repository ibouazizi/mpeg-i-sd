# SPDX-License-Identifier: GPL-3.0-or-later
import os

import bpy
import numpy as np
from bpy.props import EnumProperty, IntProperty, StringProperty
from bpy_extras.io_utils import ExportHelper, ImportHelper

from . import export, preview
from . import props as P


def unique(items, name):
    if name not in items:
        return name
    n = 1
    while f'{name}.{n:03d}' in items:
        n += 1
    return f'{name}.{n:03d}'


def owner_of(context, path):
    """A list of the scene ("triggers"), or a list of its active item ("triggers.targets")."""
    data = context.scene.mpeg_sd
    head, _, tail = path.partition('.')
    if not tail:
        return data, head
    items, i = getattr(data, head), getattr(data, head + '_index')
    return (items[i], tail) if 0 <= i < len(items) else (None, tail)


class ListAdd(bpy.types.Operator):
    bl_idname = 'mpeg_sd.list_add'
    bl_label = 'Add'
    bl_description = 'Add an item'
    bl_options = {'REGISTER', 'UNDO'}
    path: StringProperty(options={'HIDDEN'})
    name: StringProperty(name='Name')

    def execute(self, context):
        owner, key = owner_of(context, self.path)
        items = getattr(owner, key)
        item = items.add()
        if '.' not in self.path:
            item.name = unique([i.name for i in items[:-1]], self.name or key.rstrip('s').capitalize().replace('Media', 'Media item'))
            setattr(owner, key + '_index', len(items) - 1)
        else:
            item.name = self.name
        return {'FINISHED'}


class ListRemove(bpy.types.Operator):
    bl_idname = 'mpeg_sd.list_remove'
    bl_label = 'Remove'
    bl_description = 'Remove this item'
    bl_options = {'REGISTER', 'UNDO'}
    path: StringProperty(options={'HIDDEN'})
    index: IntProperty(default=-1, options={'HIDDEN'})

    def execute(self, context):
        owner, key = owner_of(context, self.path)
        i = self.index if self.index >= 0 else getattr(owner, key + '_index')
        items = getattr(owner, key)
        if not 0 <= i < len(items):
            return {'CANCELLED'}
        items.remove(i)
        if '.' not in self.path:
            setattr(owner, key + '_index', max(0, min(i, len(items) - 1)))
        return {'FINISHED'}


class ListMove(bpy.types.Operator):
    bl_idname = 'mpeg_sd.list_move'
    bl_label = 'Move'
    bl_description = 'Change the order'
    bl_options = {'REGISTER', 'UNDO'}
    path: StringProperty(options={'HIDDEN'})
    step: IntProperty(options={'HIDDEN'})

    def execute(self, context):
        owner, key = owner_of(context, self.path)
        items, i = getattr(owner, key), getattr(owner, key + '_index')
        if not 0 <= i + self.step < len(items):
            return {'CANCELLED'}
        items.move(i, i + self.step)
        setattr(owner, key + '_index', i + self.step)
        return {'FINISHED'}


class AddSelected(bpy.types.Operator):
    bl_idname = 'mpeg_sd.add_selected'
    bl_label = 'Add selected objects'
    bl_description = 'Add the selected objects to this list'
    bl_options = {'REGISTER', 'UNDO'}
    path: StringProperty(options={'HIDDEN'})

    def execute(self, context):
        owner, key = owner_of(context, self.path)
        items = getattr(owner, key)
        present = {i.object for i in items}
        for o in context.selected_objects:
            if o not in present:
                items.add().object = o
        return {'FINISHED'}


class MediaOpen(bpy.types.Operator, ImportHelper):
    bl_idname = 'mpeg_sd.media_open'
    bl_label = 'Add media files'
    bl_description = 'Add video or sound files to the scene'
    bl_options = {'REGISTER', 'UNDO'}
    filter_glob: StringProperty(default='*.mp4;*.wav;*.mp3;*.m4a;*.ogg;*.webm', options={'HIDDEN'})
    files: bpy.props.CollectionProperty(type=bpy.types.OperatorFileListElement, options={'HIDDEN', 'SKIP_SAVE'})
    directory: StringProperty(subtype='DIR_PATH', options={'HIDDEN'})

    def execute(self, context):
        data = context.scene.mpeg_sd
        for f in self.files:
            path = os.path.join(self.directory, f.name)
            if os.path.isfile(path):
                item = data.media.add()
                item.name, item.filepath = unique([m.name for m in data.media[:-1]], os.path.splitext(f.name)[0]), path
                data.media_index = len(data.media) - 1
        return {'FINISHED'}


class Behave(bpy.types.Operator):
    """Creates the trigger, action and behavior of a common interaction for the selected objects"""
    bl_idname = 'mpeg_sd.behave'
    bl_label = 'Add an interaction'
    bl_options = {'REGISTER', 'UNDO'}
    kind: EnumProperty(name='Interaction', items=[
        ('GRAB', 'Drag', 'Drag the objects with the pointer'), ('CLICK_ANIMATION', 'Click to play an animation', ''), ('CLICK_SOUND', 'Click to play a media item', ''),
        ('CLICK_HIDE', 'Click to hide', 'Hide the objects with a click'), ('NEAR_ANIMATION', 'Come close to play an animation', '')])
    name: StringProperty(name='Animation or media')

    @classmethod
    def poll(cls, context):
        return bool(context.selected_objects)

    def invoke(self, context, event):
        return self.execute(context) if self.kind in ('GRAB', 'CLICK_HIDE') else context.window_manager.invoke_props_dialog(self)

    def draw(self, context):
        if self.kind == 'CLICK_SOUND':
            self.layout.prop_search(self, 'name', context.scene.mpeg_sd, 'media', text='Media')
        else:
            self.layout.prop_search(self, 'name', bpy.data, 'actions', text='Animation')

    def execute(self, context):
        data, targets = context.scene.mpeg_sd, context.selected_objects
        title = {'GRAB': 'Drag', 'CLICK_ANIMATION': 'Click', 'CLICK_SOUND': 'Click', 'CLICK_HIDE': 'Hide', 'NEAR_ANIMATION': 'Approach'}[self.kind] + ' ' + (context.object or targets[0]).name

        def add(items):
            item = items.add()
            item.name = unique([i.name for i in items[:-1]], title)
            return item
        trigger, action, behavior = add(data.triggers), add(data.actions), add(data.behaviors)
        for o in targets:
            trigger.targets.add().object = o
        trigger.type = 'PROXIMITY' if self.kind == 'NEAR_ANIMATION' else 'USER_INPUT'
        action.type = {'GRAB': 'MANIPULATE', 'CLICK_HIDE': 'ACTIVATE', 'CLICK_SOUND': 'MEDIA'}.get(self.kind, 'ANIMATION')
        if action.type in ('MANIPULATE', 'ACTIVATE'):
            action.enable, action.manipulation = 'HIDE', 'TRANSLATE'
            for o in targets:
                action.targets.add().object = o
        action.animation = action.media = self.name
        behavior.triggers.add().name, behavior.actions.add().name = trigger.name, action.name
        for key in ('triggers', 'actions', 'behaviors'):
            setattr(data, key + '_index', len(getattr(data, key)) - 1)
        return {'FINISHED'}


class MapBones(bpy.types.Operator):
    bl_idname = 'mpeg_sd.map_bones'
    bl_label = 'Map bones by name'
    bl_description = 'Find the parts of the body from the names of the bones. You can correct each one in the properties of the bone'
    bl_options = {'REGISTER', 'UNDO'}

    @classmethod
    def poll(cls, context):
        return context.object is not None and context.object.type == 'ARMATURE'

    def execute(self, context):
        bones = context.object.data.bones
        parts = P.guess_parts(list(bones))
        for b in bones:
            b.mpeg_sd.avatar_path = next((k for k, v in parts.items() if v == b), '')
        self.report({'INFO'} if parts else {'WARNING'}, f'{len(parts)} of {len(P.AVATAR_PATHS)} body parts found')
        return {'FINISHED'}


class AddRegion(bpy.types.Operator):
    bl_idname = 'mpeg_sd.add_region'
    bl_label = 'Trigger region'
    bl_description = 'Add an empty that collision triggers can use as a region'
    bl_options = {'REGISTER', 'UNDO'}
    shape: EnumProperty(name='Shape', items=P.REGIONS)

    def execute(self, context):
        o = bpy.data.objects.new('Region', None)
        o.empty_display_type = {'CUBOID': 'CUBE', 'SPHEROID': 'SPHERE'}.get(self.shape, 'CIRCLE')
        o.empty_display_size, o.mpeg_sd.region = 0.5, self.shape
        context.collection.objects.link(o)
        o.location = context.scene.cursor.location
        for s in context.selected_objects:
            s.select_set(False)
        o.select_set(True)
        context.view_layer.objects.active = o
        return {'FINISHED'}


def splat_mesh(name, position, rotation, scale, opacity, color, harmonics=()):
    """Point mesh in the form that the exporter and the preview read. Colours are linear, rotations are (w, x, y, z)."""
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(position))
    me.vertices.foreach_set('co', np.asarray(position, np.float32).reshape(-1))
    columns = [('splat_rotation', 'QUATERNION', 'value', rotation), ('splat_scale', 'FLOAT_VECTOR', 'vector', scale), ('splat_opacity', 'FLOAT', 'value', opacity), ('splat_color', 'FLOAT_COLOR', 'color', color)]
    columns += [(f'splat_sh1_{i}', 'FLOAT_VECTOR', 'vector', h) for i, h in enumerate(harmonics)]
    for key, kind, prop, values in columns:
        me.attributes.new(key, kind, 'POINT').data.foreach_set(prop, np.asarray(values, np.float32).reshape(-1))
    me.update()
    return me


def splat_preview(obj):
    """Geometry nodes that draw an ellipsoid for each splat in the viewport. The exporter reads the points themselves."""
    tree = bpy.data.node_groups.get('Splat preview')
    if tree is None:
        tree = bpy.data.node_groups.new('Splat preview', 'GeometryNodeTree')
        tree.interface.new_socket('Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
        tree.interface.new_socket('Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
        N, L = tree.nodes.new, tree.links.new
        begin, end, points, ball, material = N('NodeGroupInput'), N('NodeGroupOutput'), N('GeometryNodeInstanceOnPoints'), N('GeometryNodeMeshIcoSphere'), N('GeometryNodeSetMaterial')
        ball.inputs['Radius'].default_value, ball.inputs['Subdivisions'].default_value = 1.4, 1

        def attribute(name, kind):
            n = N('GeometryNodeInputNamedAttribute')
            n.data_type, n.inputs['Name'].default_value = kind, name
            return n.outputs['Attribute']
        L(begin.outputs[0], points.inputs['Points'])
        L(ball.outputs['Mesh'], points.inputs['Instance'])
        L(attribute('splat_rotation', 'QUATERNION'), points.inputs['Rotation'])
        L(attribute('splat_scale', 'FLOAT_VECTOR'), points.inputs['Scale'])
        L(points.outputs['Instances'], material.inputs['Geometry'])
        L(material.outputs['Geometry'], end.inputs[0])
        m = bpy.data.materials.new('Splat preview')
        m.use_nodes = True
        nodes, links = m.node_tree.nodes, m.node_tree.links
        color = nodes.new('ShaderNodeAttribute')
        color.attribute_name, color.attribute_type = 'splat_color', 'INSTANCER'
        shader = nodes['Principled BSDF']
        shader.inputs['Roughness'].default_value = 0.9
        shader.inputs['Emission Strength'].default_value = 0.45
        links.new(color.outputs['Color'], shader.inputs['Base Color'])
        links.new(color.outputs['Color'], shader.inputs['Emission Color'])
        material.inputs['Material'].default_value = m
    obj.modifiers.new('Splat preview', 'NODES').node_group = tree
    obj.mpeg_sd.splats = True


def read_ply(path):
    """Splats in the usual .ply layout: x y z, f_dc_*, f_rest_*, opacity, scale_*, rot_*."""
    with open(path, 'rb') as f:
        if f.readline().strip() != b'ply':
            raise ValueError('this is not a PLY file')
        kinds, fields, count, element, binary = {'float': '<f4', 'float32': '<f4', 'double': '<f8', 'uchar': 'u1', 'uint8': 'u1', 'int': '<i4', 'uint': '<u4', 'short': '<i2', 'ushort': '<u2', 'char': 'i1'}, [], 0, None, False
        while True:
            line = f.readline()
            if not line:
                raise ValueError('the header has no end')
            w = line.decode('ascii', 'replace').split()
            if w[:1] == ['end_header']:
                break
            if w[:1] == ['format']:
                binary = w[1] == 'binary_little_endian'
            elif w[:1] == ['element']:
                element = w[1]
                if element == 'vertex':
                    count = int(w[2])
                elif not count:
                    raise ValueError('the vertices have to come first')
            elif w[:1] == ['property'] and element == 'vertex':
                fields.append((w[2], kinds[w[1]]))
        if not binary:
            raise ValueError('only binary little-endian files can be read')
        data = np.frombuffer(f.read(count * np.dtype(fields).itemsize), np.dtype(fields), count)
    missing = [k for k in ('x', 'f_dc_0', 'opacity', 'scale_0', 'rot_0') if k not in data.dtype.names]
    if missing:
        raise ValueError(f'the file has no Gaussian splats: {", ".join(missing)} missing')
    get = lambda *names: np.stack([data[n].astype(np.float32) for n in names], 1)
    display = np.clip(get('f_dc_0', 'f_dc_1', 'f_dc_2') * 0.28209479177387814 + 0.5, 0, 1)
    color = np.where(display <= 0.04045, display / 12.92, ((display + 0.055) / 1.055) ** 2.4)
    rest = [n for n in data.dtype.names if n.startswith('f_rest_')]
    k = len(rest) // 3
    harmonics = [get(*[f'f_rest_{c * k + i}' for c in range(3)]) for i in range(3)] if k >= 3 else []
    return dict(position=get('x', 'y', 'z'), rotation=get('rot_0', 'rot_1', 'rot_2', 'rot_3'), scale=np.exp(get('scale_0', 'scale_1', 'scale_2')), opacity=1 / (1 + np.exp(-data['opacity'].astype(np.float32))),
                color=np.concatenate([color, np.ones((count, 1), np.float32)], 1), harmonics=harmonics)


class ImportSplats(bpy.types.Operator, ImportHelper):
    bl_idname = 'mpeg_sd.import_splats'
    bl_label = 'Import Gaussian splats'
    bl_description = 'Read Gaussian splats from a .ply file'
    bl_options = {'REGISTER', 'UNDO'}
    filename_ext = '.ply'
    filter_glob: StringProperty(default='*.ply', options={'HIDDEN'})

    def execute(self, context):
        name = os.path.splitext(os.path.basename(self.filepath))[0]
        try:
            me = splat_mesh(name, **read_ply(self.filepath))
        except (OSError, ValueError, KeyError) as e:
            self.report({'ERROR'}, f'{name}: {e}')
            return {'CANCELLED'}
        o = bpy.data.objects.new(name, me)
        context.collection.objects.link(o)
        splat_preview(o)
        return {'FINISHED'}


def finish(op, context, path, container):
    try:
        warnings = export.save(context, path, container)
    except Exception as e:
        import traceback
        traceback.print_exc()
        op.report({'ERROR'}, f'The scene was not saved: {e}')
        return {'CANCELLED'}
    context.scene.mpeg_sd.filepath = path
    for w in warnings:
        op.report({'WARNING'}, w)
    op.report({'INFO'}, f'Saved {os.path.basename(path)}' + (f' with {len(warnings)} warnings' if warnings else ''))
    return {'FINISHED'}


CONTAINERS = [('GLTF', 'glTF (.gltf)', 'JSON with separate files'), ('GLB', 'Binary glTF (.glb)', 'One file, with the media next to it'), ('ISOBMFF', 'ISOBMFF (.mp4)', 'Scene and media as items of one file (clause 7.3)')]
EXTENSIONS = {'GLTF': '.gltf', 'GLB': '.glb', 'ISOBMFF': '.mp4'}


class SaveAs(bpy.types.Operator, ExportHelper):
    bl_idname = 'export_scene.mpeg_sd'
    bl_label = 'Save MPEG-I scene'
    bl_description = 'Save the scene as an MPEG-I Scene Description (ISO/IEC 23090-14)'
    bl_options = {'PRESET'}
    filename_ext = '.gltf'
    check_extension = None
    filter_glob: StringProperty(default='*.gltf;*.glb;*.mp4', options={'HIDDEN'})
    container: EnumProperty(name='Format', items=CONTAINERS)

    def check(self, context):
        path = bpy.path.ensure_ext(os.path.splitext(self.filepath)[0], EXTENSIONS[self.container])
        changed, self.filepath = path != self.filepath, path
        return changed

    def execute(self, context):
        self.check(context)
        return finish(self, context, self.filepath, self.container)


class Save(bpy.types.Operator):
    bl_idname = 'mpeg_sd.save'
    bl_label = 'Save'
    bl_description = 'Save the scene again to the same file'

    def invoke(self, context, event):
        if not context.scene.mpeg_sd.filepath:
            return bpy.ops.export_scene.mpeg_sd('INVOKE_DEFAULT')
        return self.execute(context)

    def execute(self, context):
        path = context.scene.mpeg_sd.filepath
        if not path:
            self.report({'ERROR'}, 'Choose a file first')
            return {'CANCELLED'}
        return finish(self, context, path, {v: k for k, v in EXTENSIONS.items()}.get(os.path.splitext(path)[1].lower(), 'GLTF'))


class Preview(bpy.types.Operator):
    bl_idname = 'mpeg_sd.preview'
    bl_label = 'Save and preview'
    bl_description = 'Save the scene and open it in websd in the browser. Only this computer can reach the preview'

    @classmethod
    def poll(cls, context):
        return bool(context.scene.mpeg_sd.filepath)

    def execute(self, context):
        viewer = bpy.path.abspath(context.preferences.addons[__package__].preferences.viewer)
        if not os.path.isfile(os.path.join(viewer, 'index.html')):
            self.report({'ERROR'}, 'Choose the folder of the built websd viewer in the preferences of this add-on')
            return {'CANCELLED'}
        result = bpy.ops.mpeg_sd.save()
        if 'FINISHED' in result:
            bpy.ops.wm.url_open(url=preview.serve(viewer, bpy.path.abspath(context.scene.mpeg_sd.filepath)))
        return result


CLASSES = (ListAdd, ListRemove, ListMove, AddSelected, MediaOpen, Behave, MapBones, AddRegion, ImportSplats, SaveAs, Save, Preview)
