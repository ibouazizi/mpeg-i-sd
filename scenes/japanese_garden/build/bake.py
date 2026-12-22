"""Light that does not change is baked into textures.
  bake.py -- unwrap <out.blend>   second UV set and a copy of the materials for each atlas (run on build.blend)
  bake.py -- bake <atlas>         shadows of the sky and lamp light for one atlas (run on the result)
  bake.py -- plants               the same shadows for plants, one value per vertex"""
import math
import os
import sys
import time
import bpy
import numpy as np
import light
import stage
import tex
from tex import OUT

ATLAS = {  # objects, size of the light picture, size of the shadow picture
    'house': (['Tea house'], 4096, 2048),
    'temple': (['Pagoda', 'Bell tower', 'Bridge', 'Water gate', 'Yard'], 4096, 2048),
    'ground': (['Ground'], 2048, 2048),
}
PLANTS = ['Drum', 'Bonsai', 'Stones', 'Cut earth', 'Cherry tree', 'Cherry tree at the steps', 'Cherry tree behind the house', 'Maple', 'Pine', 'Fence', 'Plants', 'Bamboo 1', 'Bamboo 2', 'Bamboo 3']
KEEP = {'shoji', 'screen', 'screen2', 'glow', 'chochin', 'chochin2', 'blossom', 'maple', 'pine', 'bamboo', 'shrub', 'fern'}
DENSITY = {('Pagoda', None): 0.62, (None, 'tile'): 0.55, ('Tea house', 'glaze'): 0.4, ('Tea house', 'ink'): 0.3, ('Tea house', 'gold'): 0.3, (None, 'ink'): 0.3, ('Water gate', 'cloth'): 0.7}
STRENGTH = {}


def select(objects):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:
        o.hide_set(False)
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]


def occlusion_group():
    g = bpy.data.node_groups.get('glTF Material Output')
    if g is None:
        g = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
        g.interface.new_socket('Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
    return g


def placeholder(name):
    """The pictures come later, the materials need them now."""
    im = bpy.data.images.get(name)
    if im is None:
        path = os.path.join(OUT, name + '.jpg')
        if not os.path.exists(path):
            tex.save(name, np.zeros((4, 4, 3)) + (1.0 if name.endswith('ao') else 0.0), 90)
        im = bpy.data.images.load(path)
        im.name = name
        im.colorspace_settings.name = 'Non-Color' if name.endswith('ao') else 'sRGB'
    return im


def dress(m, atlas, layer):
    """Adds the two baked pictures to a material."""
    nt = m.node_tree
    L = nt.links.new
    b = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    uv = nt.nodes.new('ShaderNodeUVMap')
    uv.uv_map = layer
    a = nt.nodes.new('ShaderNodeTexImage')
    a.image, a.label = placeholder(f'bake_{atlas}_ao'), 'Baked shadows'
    s = nt.nodes.new('ShaderNodeSeparateColor')
    o = nt.nodes.new('ShaderNodeGroup')
    o.node_tree = occlusion_group()
    L(uv.outputs[0], a.inputs[0])
    L(a.outputs['Color'], s.inputs[0])
    L(s.outputs['Red'], o.inputs['Occlusion'])
    e = nt.nodes.new('ShaderNodeTexImage')
    e.image, e.label = placeholder(f'bake_{atlas}_light'), 'Baked lamp light'
    L(uv.outputs[0], e.inputs[0])
    L(e.outputs['Color'], b.inputs['Emission Color'])
    b.inputs['Emission Strength'].default_value = 1
    for n, p in ((uv, (-900, -700)), (a, (-650, -560)), (s, (-350, -560)), (o, (-100, -700)), (e, (-650, -850))):
        n.location = p


def unwrap(out):
    for name, (objects, _, _) in ATLAS.items():
        t = time.time()
        obs = [bpy.data.objects[n] for n in objects]
        layer = 'UVMap' if name == 'ground' else 'Bake'
        if name != 'ground':
            for o in obs:
                o.data.uv_layers.active = o.data.uv_layers.new(name='Bake')
            select(obs)
            bpy.ops.object.mode_set(mode='EDIT')
            bpy.ops.mesh.select_all(action='SELECT')
            bpy.ops.uv.smart_project(angle_limit=math.radians(50), margin_method='SCALED', island_margin=0.0, area_weight=0, correct_aspect=False, scale_to_bounds=False)
            bpy.ops.uv.select_all(action='SELECT')
            bpy.ops.uv.average_islands_scale()
            bpy.ops.object.mode_set(mode='OBJECT')
            for o in obs:
                me = o.data
                k = np.ones(len(me.polygons), np.float32)
                mi = np.empty(len(k), np.int32)
                me.polygons.foreach_get('material_index', mi)
                for i, m in enumerate(me.materials):
                    f = 1.0
                    for (a, b), v in DENSITY.items():
                        if (a is None or a == o.name) and (b is None or b == m.name):
                            f *= v
                    if m.name in KEEP:
                        f = 0.02
                    k[mi == i] = f
                n = np.empty(len(k), np.int32)
                me.polygons.foreach_get('loop_total', n)
                uv = np.empty(len(me.loops) * 2, np.float32)
                me.uv_layers['Bake'].uv.foreach_get('vector', uv)
                me.uv_layers['Bake'].uv.foreach_set('vector', uv * np.repeat(np.repeat(k, n), 2))
            bpy.ops.object.mode_set(mode='EDIT')
            bpy.ops.uv.select_all(action='SELECT')
            bpy.ops.uv.pack_islands(rotate=True, rotate_method='CARDINAL', margin_method='FRACTION', margin=0.0004, shape_method='AABB')
            bpy.ops.object.mode_set(mode='OBJECT')
            for o in obs:
                o.data.uv_layers['UVMap'].active_render = True
                o.data.uv_layers.active = o.data.uv_layers['UVMap']
        copies = {}
        for o in obs:
            for s in o.material_slots:
                m = s.material
                if m.name in KEEP:
                    continue
                if m.name not in copies:
                    c = copies[m.name] = m.copy()
                    c.name = f'{m.name} {name}'
                    dress(c, name, layer)
                s.material = copies[m.name]
        print(name, len(copies), 'materials', round(time.time() - t, 1), 's')
    bpy.ops.wm.save_as_mainfile(filepath=out, compress=True)


def ready():
    """Only what stands still throws baked shadows."""
    stage.gpu()
    s = bpy.context.scene
    s.cycles.use_denoising = False
    s.render.bake.use_selected_to_active = False
    s.render.bake.margin = 6
    s.render.bake.margin_type = 'ADJACENT_FACES'
    for o in s.objects:
        still = o.name.startswith(('Bamboo', 'Blossoms')) or any(c.name == 'Garden' for c in o.users_collection)
        if o.type == 'MESH' and not still or o.name in ('Spray', 'Petals on the water'):
            o.hide_render = True
    for m in bpy.data.materials:  # the pictures that are being made must not shine
        if m.use_nodes and any(n.label == 'Baked lamp light' for n in m.node_tree.nodes):
            next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Emission Strength'].default_value = 0


def switch(sky, sun, live, baked, shine):
    s = bpy.context.scene
    s.world.node_tree.nodes['Background'].inputs[1].default_value = light.SKY if sky else 0
    for o in s.objects:
        if o.type == 'LIGHT':
            o.hide_render = not (sun if o.data.type == 'SUN' else baked if o.name in {b[0] for b in light.BAKED} else live)
    for m in bpy.data.materials:
        if m.name in KEEP and m.use_nodes:
            b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Emission Strength']
            STRENGTH.setdefault(m.name, b.default_value)
            b.default_value = STRENGTH[m.name] if shine else 0


def bake(name):
    objects, size, small = ATLAS[name]
    obs = [bpy.data.objects[n] for n in objects]
    ready()
    s = bpy.context.scene
    layer = 'UVMap' if name == 'ground' else 'Bake'
    mats = {x.material for o in obs for x in o.material_slots}

    def run(label, res, samples, kind, passes=None):
        t = time.time()
        im = bpy.data.images.new(label, res, res, float_buffer=True, is_data=True)
        for m in mats:
            n = m.node_tree.nodes.new('ShaderNodeTexImage')
            n.image = im
            m.node_tree.nodes.active = n
        for o in obs:
            o.data.uv_layers.active = o.data.uv_layers[layer]
        select(obs)
        s.cycles.samples = samples
        bpy.ops.object.bake(type=kind, uv_layer=layer, use_clear=True, **({'pass_filter': passes} if passes else {}))
        px = np.empty(res * res * 4, np.float32)
        im.pixels.foreach_get(px)
        print(f'{name} {label}: {time.time() - t:.0f} s')
        return px.reshape(res, res, 4)[::-1, :, :3].copy()
    s.world.light_settings.distance = 9
    switch(True, False, False, False, False)
    ao = run('ao', small, 300, 'AO')[..., 0]
    switch(False, False, False, True, True)
    s.cycles.sample_clamp_indirect = 4
    lamps = run('lamps', size, 160, 'DIFFUSE', {'DIRECT', 'INDIRECT', 'COLOR'})
    switch(False, True, True, False, False)
    bounce = run('bounce', size // 2, 120, 'DIFFUSE', {'INDIRECT', 'COLOR'})
    np.savez_compressed(os.path.join(os.path.dirname(OUT), 'cache', f'bake_{name}.npz'), ao=ao.astype(np.float16), lamps=lamps.astype(np.float16), bounce=bounce.astype(np.float16))
    print('mean', ao.mean(), lamps.mean((0, 1)), bounce.mean((0, 1)))


def plants():
    ready()
    for o in bpy.data.objects:
        if o.name.startswith('Blossoms'):
            o.hide_render = True
    s = bpy.context.scene
    s.world.light_settings.distance = 4
    switch(True, False, False, False, False)
    s.cycles.samples = 96
    s.render.bake.target = 'VERTEX_COLORS'
    out = {}
    t = time.time()
    for n in PLANTS:
        o = bpy.data.objects[n]
        a = o.data.color_attributes.new('Bake', 'FLOAT_COLOR', 'POINT')
        o.data.color_attributes.active_color = a
        select([o])
        bpy.ops.object.bake(type='AO')
        c = np.empty(len(o.data.vertices) * 4, np.float32)
        a.data.foreach_get('color', c)
        out[n] = c[::4]
        print(n, c[::4].mean(), round(time.time() - t, 1))
    np.savez_compressed(os.path.join(os.path.dirname(OUT), 'cache', 'bake_plants.npz'), **out)


def denoise(px):
    """Open Image Denoise, run by the compositor on a picture."""
    h, w = px.shape[:2]
    s = bpy.data.scenes.new('denoise')
    for v in s.view_layers:
        v.use = False
    s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = w, h, 100
    im = bpy.data.images.new('noisy', w, h, float_buffer=True, is_data=True)
    q = np.ones((h, w, 4), np.float32)
    q[..., :3] = px
    im.pixels.foreach_set(q[::-1].reshape(-1))
    s.use_nodes = True
    nt = s.node_tree
    nt.nodes.clear()
    a, d, o = nt.nodes.new('CompositorNodeImage'), nt.nodes.new('CompositorNodeDenoise'), nt.nodes.new('CompositorNodeOutputFile')
    a.image = im
    d.prefilter, d.use_hdr = 'NONE', True
    folder = os.path.join(os.path.dirname(OUT), 'cache')
    o.base_path, o.format.file_format, o.format.color_depth, o.format.color_mode = folder, 'OPEN_EXR', '32', 'RGB'
    tag = f'denoised_{os.getpid()}_'
    o.file_slots[0].path = tag
    nt.links.new(a.outputs[0], d.inputs[0])
    nt.links.new(d.outputs[0], o.inputs[0])
    c = nt.nodes.new('CompositorNodeComposite')
    nt.links.new(d.outputs[0], c.inputs[0])
    bpy.ops.render.render(scene=s.name)
    f = next(os.path.join(folder, n) for n in os.listdir(folder) if n.startswith(tag))
    r = bpy.data.images.load(f)
    r.colorspace_settings.name = 'Non-Color'
    out = np.empty(w * h * r.channels, np.float32)
    r.pixels.foreach_get(out)
    out = out.reshape(h, w, -1)[::-1, :, :3].copy()
    bpy.data.images.remove(r)
    bpy.data.images.remove(im)
    bpy.data.scenes.remove(s)
    os.remove(f)
    return out


LAMP, BOUNCE = 3.2, 1.5  # the lanterns shine a little brighter than they would


def pictures(name):
    """Turns the baked values into the two pictures of an atlas."""
    _, size, small = ATLAS[name]
    z = np.load(os.path.join(os.path.dirname(OUT), 'cache', f'bake_{name}.npz'))
    ao = denoise(np.repeat(z['ao'].astype(np.float32)[..., None], 3, 2))[..., 0]
    tex.save(f'bake_{name}_ao', 0.05 + 0.95 * np.clip(ao, 0, 1) ** 0.85, 82)
    b = np.repeat(np.repeat(denoise(z['bounce'].astype(np.float32)), 2, 0), 2, 1)
    l = denoise(z['lamps'].astype(np.float32)) * LAMP + b * BOUNCE
    peak = float(np.clip(np.percentile(l[l.max(-1) > 1e-4], 99.9), 0.05, 4))
    tex.save(f'bake_{name}_light', tex.encode(np.clip(l / peak, 0, 1)), 84)
    with open(os.path.join(os.path.dirname(OUT), 'cache', f'peak_{name}.txt'), 'w') as f:
        f.write(str(peak))
    print(name, 'peak', peak)


def finish(out):
    cache = os.path.join(os.path.dirname(OUT), 'cache')
    for name in ATLAS:
        peak = float(open(os.path.join(cache, f'peak_{name}.txt')).read())
        for m in bpy.data.materials:
            if m.name.endswith(' ' + name) and m.use_nodes:
                next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Emission Strength'].default_value = peak
        for k in ('ao', 'light'):
            bpy.data.images[f'bake_{name}_{k}'].reload()
    z = np.load(os.path.join(cache, 'bake_plants.npz'))
    for n in z.files:
        o = bpy.data.objects[n]
        a = np.clip(z[n], 0, 1)
        a = a / max(0.3, np.percentile(a, 97))
        k = 0.12 + 0.88 * np.clip(a, 0, 1) ** 0.8 if n in ('Drum', 'Stones', 'Cut earth') else 0.30 + 0.70 * np.clip(a, 0, 1) ** 0.6
        c = o.data.color_attributes['Color']
        assert c.domain == 'POINT'
        q = np.empty(len(k) * 4, np.float32)
        c.data.foreach_get('color', q)
        q = q.reshape(-1, 4)
        q[:, :3] *= k[:, None]
        c.data.foreach_set('color', q.reshape(-1))
    for name, *_ in light.BAKED:
        o = bpy.data.objects[name]
        l = o.data
        bpy.data.objects.remove(o)
        bpy.data.lights.remove(l)
    bpy.ops.wm.save_as_mainfile(filepath=out, compress=True)


if __name__ == '__main__':
    a = sys.argv[sys.argv.index('--') + 1:]
    {'unwrap': unwrap, 'bake': bake, 'plants': plants, 'pictures': pictures, 'finish': finish}[a[0]](*a[1:])
