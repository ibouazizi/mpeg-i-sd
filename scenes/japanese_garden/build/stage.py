"""Materials, light and quick pictures for the build scripts."""
import math
import os
import bpy
import numpy as np
from mathutils import Matrix, Vector
from tex import OUT

_images = {}


def image(name, data=False, ext='jpg'):
    key = (name, data)
    if key not in _images or _images[key].name not in bpy.data.images:
        im = bpy.data.images.load(os.path.join(OUT, f'{name}.{ext}'), check_existing=False)
        im.name = name
        im.colorspace_settings.name = 'Non-Color' if data else 'sRGB'
        _images[key] = im
    return _images[key]


def material(name, tex=None, tint=(1, 1, 1), rough=None, metal=0.0, normal=1.0, emit=None, strength=0.0, alpha=None, double=False, colour=True, sheen=0, coat=0, transmission=0, ior=1.45, flat=None, blend=None, gloss=None):
    """Principled material: texture x vertex colour x tint, packed roughness/metalness, normal map."""
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    L = nt.links.new
    base = None
    if colour:
        a = nt.nodes.new('ShaderNodeVertexColor')
        a.layer_name = 'Color'
        base = a.outputs['Color']
    if tex or alpha:
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = image(alpha or tex + '_base', ext='png' if alpha else 'jpg')
        if base is not None:
            x = nt.nodes.new('ShaderNodeMix')
            x.data_type, x.blend_type = 'RGBA', 'MULTIPLY'
            x.inputs['Factor'].default_value = 1
            L(t.outputs['Color'], x.inputs[6])
            L(base, x.inputs[7])
            base = x.outputs[2]
        else:
            base = t.outputs['Color']
        if alpha:
            r = nt.nodes.new('ShaderNodeMath')
            r.operation = 'GREATER_THAN'
            r.inputs[1].default_value = 0.42
            L(t.outputs['Alpha'], r.inputs[0])
            L(r.outputs[0], b.inputs['Alpha'])
    if base is not None:
        if tuple(tint) != (1, 1, 1):
            x = nt.nodes.new('ShaderNodeMix')
            x.data_type, x.blend_type = 'RGBA', 'MULTIPLY'
            x.inputs['Factor'].default_value = 1
            L(base, x.inputs[6])
            x.inputs[7].default_value = (*tint, 1)
            base = x.outputs[2]
        L(base, b.inputs['Base Color'])
    else:
        b.inputs['Base Color'].default_value = (*tint, 1)
    b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = 0.8 if rough is None else rough
    if tex:
        if rough is None:
            o = nt.nodes.new('ShaderNodeTexImage')
            o.image = image(tex + '_orm', True)
            s = nt.nodes.new('ShaderNodeSeparateColor')
            L(o.outputs['Color'], s.inputs[0])
            L(s.outputs['Green'], b.inputs['Roughness'])
        if normal:
            n = nt.nodes.new('ShaderNodeTexImage')
            n.image = image(tex + '_n', True)
            k = nt.nodes.new('ShaderNodeNormalMap')
            k.inputs['Strength'].default_value = normal
            L(n.outputs['Color'], k.inputs['Color'])
            L(k.outputs[0], b.inputs['Normal'])
    if flat:  # only a normal map
        n = nt.nodes.new('ShaderNodeTexImage')
        n.image = image(flat + '_n', True)
        k = nt.nodes.new('ShaderNodeNormalMap')
        k.inputs['Strength'].default_value = normal
        L(n.outputs['Color'], k.inputs['Color'])
        L(k.outputs[0], b.inputs['Normal'])
    if blend is not None:
        b.inputs['Alpha'].default_value = blend
        m.surface_render_method = 'BLENDED'
    if emit is not None:
        b.inputs['Emission Color'].default_value = (*emit, 1)
        b.inputs['Emission Strength'].default_value = strength
    if gloss is not None:
        b.inputs['Specular IOR Level'].default_value = gloss
    if coat:
        b.inputs['Coat Weight'].default_value = coat
        b.inputs['Coat Roughness'].default_value = 0.12
    if transmission:
        b.inputs['Transmission Weight'].default_value = transmission
        b.inputs['IOR'].default_value = ior
    m.use_backface_culling = not double
    return m


def gpu(samples=64):
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    p = bpy.context.preferences.addons['cycles'].preferences
    p.compute_device_type = 'OPTIX'
    p.get_devices()
    for d in p.devices:
        d.use = d.type != 'CPU'
    s.cycles.device = 'GPU'
    s.cycles.samples = samples
    s.cycles.use_denoising = True
    s.cycles.denoiser = 'OPTIX'
    s.render.use_persistent_data = True


def sun(strength=2.6, az=-52, el=17, color=(1.0, 0.72, 0.46), angle=1.2):
    l = bpy.data.lights.get('Sun') or bpy.data.lights.new('Sun', 'SUN')
    o = bpy.data.objects.get('Sun') or bpy.data.objects.new('Sun', l)
    if o.name not in bpy.context.scene.collection.objects:
        bpy.context.scene.collection.objects.link(o)
    l.energy, l.color, l.angle = strength, color, math.radians(angle)
    d = Vector((math.sin(math.radians(az)) * math.cos(math.radians(el)), -math.cos(math.radians(az)) * math.cos(math.radians(el)), math.sin(math.radians(el))))
    o.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()
    o.location = d * 30
    return o


def look(name, eye, target, lens=35):
    c = bpy.data.objects.get(name)
    if not c:
        c = bpy.data.objects.new(name, bpy.data.cameras.new(name))
        bpy.context.scene.collection.objects.link(c)
    c.data.lens = lens
    c.location = eye
    c.rotation_euler = (Vector(eye) - Vector(target)).to_track_quat('Z', 'Y').to_euler()
    return c


def shot(path, eye, target, lens=35, size=(1280, 800), samples=48):
    s = bpy.context.scene
    s.camera = look('shot', eye, target, lens)
    s.render.resolution_x, s.render.resolution_y = size
    s.render.resolution_percentage = 100
    s.cycles.samples = samples
    s.view_settings.view_transform = 'AgX'
    s.view_settings.look = 'AgX - Medium High Contrast'
    s.render.image_settings.file_format = 'JPEG'
    s.render.filepath = path
    bpy.ops.render.render(write_still=True)


def simple_sky(top=(0.10, 0.16, 0.36), low=(0.95, 0.55, 0.38), k=0.6):
    w = bpy.context.scene.world or bpy.data.worlds.new('World')
    bpy.context.scene.world = w
    w.use_nodes = True
    nt = w.node_tree
    nt.nodes.clear()
    o, b = nt.nodes.new('ShaderNodeOutputWorld'), nt.nodes.new('ShaderNodeBackground')
    c, s, r = nt.nodes.new('ShaderNodeTexCoord'), nt.nodes.new('ShaderNodeSeparateXYZ'), nt.nodes.new('ShaderNodeValToRGB')
    nt.links.new(c.outputs['Generated'], s.inputs[0])
    nt.links.new(s.outputs['Z'], r.inputs[0])
    nt.links.new(r.outputs[0], b.inputs[0])
    nt.links.new(b.outputs[0], o.inputs[0])
    b.inputs[1].default_value = k
    e = r.color_ramp.elements
    e[0].color, e[0].position = (*low, 1), 0.0
    e[1].color, e[1].position = (*top, 1), 0.55
