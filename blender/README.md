# MPEG-I Scene Description for Blender

Creates scenes of ISO/IEC 23090-14 (2nd edition with Amendment 1) in Blender 4.5 or later and saves them as `.gltf`, `.glb`, or as an MP4 file
(ISOBMFF). The .blend file is the working file. The add-on doesn't open existing glTF scenes.

## Install

In Blender: Edit > Preferences > Add-ons > menu at the top right > Install from Disk, then choose `mpeg_sd-1.0.0.zip`.

To see a scene in the browser with one click, set the folder of the built viewer (`websd/dist`) in the preferences of the add-on.

## Where to find what

| Place | What you set there | Extensions |
|---|---|---|
| Sidebar of the 3D view (N) > MPEG-I SD | Title, media, surround sound, behaviors with their triggers and actions, anchors, timed changes, save and preview | `MPEG_media`, `MPEG_scene_interactivity`, `MPEG_anchor`, `MPEG_animation_timing`, `MPEG_scene_dynamic` |
| Object properties > MPEG-I SD | Collisions and physics, sound, reverb, avatar, label, timed mesh and the mesh it moves with, splats, recommended camera, timed light | `MPEG_node_interactivity`, `MPEG_audio_spatial`, `MPEG_node_avatar`, `MPEG_node_mapping`, `MPEG_accessor_timed`, `MPEG_buffer_circular`, `MPEG_mesh_linking`, `MPEG_gaussian_splatting_transport`, `MPEG_viewport_recommended`, `MPEG_lights_punctual` |
| Bone properties > MPEG-I SD | The part of the body that a bone moves | `MPEG_node_avatar` |
| Material properties > MPEG-I SD | Video as a texture, pictures for the left and the right eye | `MPEG_texture_video`, `MPEG_sampler_YCbCr`, `MPEG_material_stereo` |
| World properties > MPEG-I SD | Light from a picture of the surroundings, fixed or timed | `MPEG_lights_texture_based` |
| Add > MPEG-I SD | Trigger regions, Gaussian splats from a .ply file | |
| File > Export | Save an MPEG-I scene | |

## Smaller versions for phones and televisions

```
python tools/smaller.py garden.mp4
```

writes `garden-medium.mp4` and `garden-light.mp4` next to a scene that was exported as MP4. Pictures get at most 1024 or 512 pixels, and colours
and texture coordinates fewer bits. Everything else stays the same. The script needs Python with Pillow and NumPy. The viewer picks a
version by device if the list of scenes names them, see [websd](../websd/README.md#memory-and-small-devices).

## Good to know

- Video textures need MP4 files with H.264 video. Sounds can have any format that Blender reads, but browsers play fewer.
- If the scene has animation timings, a viewer plays only the animations that are listed there or that an action starts.
- A movable object with a complex mesh should get a simple shape for its collisions.
- Pick lists show names. Renaming an item in a list doesn't change the places that refer to it.
- An avatar can walk to a clicked place in websd if it has the animations `idle` and `walk`. Actions of the type Avatar gesture play the
  animation with the last word of the URN, for example `urn:websd:avatar:wave`.
- Compact (in the panel MPEG-I SD > Save) makes smaller files for the web: normals with 8 bits (`KHR_mesh_quantization`), other values rounded
  to what can be seen, and gzip for the items of an MP4 file. The garden goes from 85 MB to less than half.
- Haptics and V3C / V-PCC are not supported.

## Scripts

`test/every_extension.py` builds a small scene with every extension and shows how to set the properties from Python.
`../scenes/japanese_garden/build` builds the garden.
