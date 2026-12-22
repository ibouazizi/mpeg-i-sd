# SPDX-License-Identifier: GPL-3.0-or-later
"""MPEG-I Scene Description (ISO/IEC 23090-14) for Blender: create scenes, edit their extensions, and save them."""
import bpy

from . import export, ops, preview, props, ui

# Blender's glTF exporter looks for a class with this name in each add-on.
glTF2ExportUserExtension = export.Hooks


class Preferences(bpy.types.AddonPreferences):
    bl_idname = __package__
    viewer: bpy.props.StringProperty(name='Viewer', subtype='DIR_PATH', description='Folder of the built websd viewer (websd/dist). "Save and preview" shows the scene in it')

    def draw(self, context):
        self.layout.prop(self, 'viewer')


def register():
    props.register()
    for c in (Preferences, *ops.CLASSES, *ui.CLASSES):
        bpy.utils.register_class(c)
    bpy.types.VIEW3D_MT_add.append(ui.add_menu)
    bpy.types.TOPBAR_MT_file_export.append(ui.file_menu)


def unregister():
    preview.stop()
    bpy.types.TOPBAR_MT_file_export.remove(ui.file_menu)
    bpy.types.VIEW3D_MT_add.remove(ui.add_menu)
    for c in reversed((Preferences, *ops.CLASSES, *ui.CLASSES)):
        bpy.utils.unregister_class(c)
    props.unregister()
