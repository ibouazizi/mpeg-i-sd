# websd

A renderer for MPEG-I Scene Description (ISO/IEC 23090-14, 2nd edition with Amendment 1) that runs in the browser. It is written in
TypeScript on WebGL 2, WebCodecs and Web Audio. The shaders are its own, and it has no runtime dependencies.

## Run it

```
npm install
npm run dev        # http://localhost:5183
npm run build      # type check and static site in dist/
npm test           # parsers, timing, physics and engine tests in Node 22.18 or later
npm run samples    # writes the sample scenes to public/samples
```

`dist/` works from any folder of a web server. Open a scene with the file button, by dropping a `.gltf` with its files, a `.glb` or an
`.mp4` on the page, with `?scene=<sample>` or with `?url=<address>`. Files that you open stay on your computer.

The `cinema` sample needs an H.264 file that Node cannot encode. With the development server running, open the page and run
`(await import('/tools/encode.ts')).run()` in the console. It writes `public/samples/cinema/waves.mp4`.

## Extensions

| Extension | State | Notes |
|---|---|---|
| `MPEG_media` | in part | ISOBMFF, files that the browser plays, and `rtmedia` URLs. No DASH. |
| `MPEG_accessor_timed`, `MPEG_buffer_circular` | yes | |
| `MPEG_scene_dynamic` | yes | JSON Patch and whole documents from a track. |
| `MPEG_texture_video`, `MPEG_sampler_YCbCr` | yes | RGB and planar formats through WebCodecs. |
| `MPEG_mesh_linking` | yes | |
| `MPEG_audio_spatial` | in part | Objects, first-order ambisonics, reverberation. No custom attenuation, no MPEG-H or MPEG-I decoder. |
| `MPEG_viewport_recommended`, `MPEG_animation_timing` | yes | |
| `MPEG_anchor` | in part | The trackables come from a simulated XR runtime. `XrRuntime` is the place to connect a real one. |
| `MPEG_scene_interactivity`, `MPEG_node_interactivity` | yes | With rigid-body physics. Haptic actions are ignored. |
| `MPEG_node_avatar` | in part | Path mapping and poses. No source for facial blend shapes. |
| `MPEG_lights_texture_based`, `MPEG_lights_punctual` | yes | |
| `MPEG_node_mapping` | yes | Register an external renderer with `NodeMappingSystem.register`. |
| `KHR_gaussian_splatting`, `MPEG_gaussian_splatting_transport` | yes | Progressive stages, spherical harmonics up to degree 3, stitching. |
| `MPEG_material_stereo` | yes | Side by side, or anaglyph. |
| `MPEG_haptic*`, `MPEG_primitive_V3C` | no | Left out on purpose. Scenes that use them still load. |

Materials: metallic-roughness with anisotropy, clearcoat, diffuse transmission, dispersion, ior, iridescence, sheen, specular,
transmission, volume, emissive strength, unlit, variants and texture transform.

## Picture and avatars

`engine.settings` holds what the View tab shows, among others `exposure`, `bloom` (glow of bright parts, 0 to switch it off) and
`reflections` (still water and flat, smooth metal show the scene; the largest such surface in view gets them). The sky is drawn from the
original environment picture, while reflections and diffuse light use the filtered cube map.

An avatar (`MPEG_node_avatar`) with animations called `idle` and `walk` goes where the user clicks the ground. It finds its way over the
static colliders, climbs steps up to 25 cm, pushes movable objects, and after 15 seconds goes back and carries on with its own animation.
- The walk cycle runs in place. Its speed is measured at the joints that are mapped to `foot_left` and `foot_right`.
- `extras.clickToWalk: false` in the scene, or `engine.settings.clickToWalk = false`, switches it off. `engine.walkTo([x, y, z])` sends the
  avatar from a program.
- The view follows it from behind (`engine.setView({ kind: 'follow' })`). V or the button in the bar switches to the view from its eyes
  (`{ kind: 'first' }`) and back, and W A S D walk it in both. The camera keeps away from walls, stays close to the ground on steps, and what
  stands between it and the avatar fades. Scenes with a recommended viewport open there and fly to the avatar. Moving the camera with the
  right mouse button leaves this view.
- Each foot stands on the ground below it, for avatars that map their legs down to `foot_left` and `foot_right`.
- `ACTION_SET_AVATAR` with `urn:websd:avatar:<name>` plays the animation of that name once. Without one, `wave` and `bow` are made up.
- Sound starts with the first click or key, because browsers do not allow it earlier. Until then, a button at the top offers to turn it on. The choice to mute it is remembered.
- The View tab asks whether you listen with headphones or loudspeakers. For headphones, the direction of sounds is calculated with head-related filters.
- `extras.title` and `extras.description` of the scene appear in the Scene tab.

## Memory and small devices

Phones, televisions and refrigerators stop a page that takes too much memory. `src/engine/quality.ts` has three levels, `full`, `medium` and
`light`, which limit the size of textures, shadows and the picture. The viewer chooses one by device, and computers always start with `full`.
`?quality=light` or the View tab choose another. In a program, use `new Engine(canvas, { quality: deviceLevel(navigator) })` or set `engine.level`.

- `public/samples/index.json` can list smaller versions of a scene: `"versions": { "medium": "a-medium.mp4", "light": "a-light.mp4" }`.
  `../blender/tools/smaller.py` makes them. A level without a version of its own takes the next better one.
- Files above 3 MB are read piece by piece from the storage of the browser and never held as a whole. Large arrays give their memory back
  right after use (`src/gltf/free.ts`), because browsers may take too long to do it.
- A slow device first gets fewer pixels. If that does not help, `engine.onslow` is called and the viewer goes down one level.
  `src/app/level.ts` remembers the limits of a device.
- A picture is on the GPU once, whatever number of textures use it, and its decoded copy is closed after the upload.
- When the browser takes the graphics memory away, `engine.onlost` is called. `await engine.restore('light')` makes the picture again. The
  scene itself keeps running.
- `src/app/guard.ts` notices when the browser stopped the whole page, and starts one level lower. Files above 3 MB are kept in the Cache API
  (`src/gltf/keep.ts`), so that this does not download them again.
- http://localhost:5183/tools/memory.html?scene=garden&dpr=3&quality=medium runs the viewer and counts what it allocates. Call `memory()` in
  the console, or `memory('image texture')` for details.
- `tools/check.html` finds out why a device stops the viewer. It runs several steps by itself and writes each one to the log of the web server,
  as a request for `log.txt`. Open the page again if the device stopped it. Build it with `tools/check.html` as the input of Vite.

## Structure

| Folder | Content |
|---|---|
| `src/mpeg` | ISOBMFF, media access function, circular buffers, clock, JSON Patch, trigger expressions |
| `src/gltf` | Documents, accessors, table of supported extensions |
| `src/engine` | Presentation engine: scene graph, media, updates, animation, interaction, anchors, avatars, audio. `Engine` is the class to use. |
| `src/physics` | Collision shapes and rigid bodies |
| `src/render` | WebGL 2 renderer and the GLSL shaders |
| `src/app` | The viewer page |
| `tools` | Sample scenes and tools for checks in the browser |

```ts
const engine = new Engine(canvas);
await engine.load({ url: 'scene.gltf' });
engine.start();
```

## Where the text of the standard leaves room

Data formats
- Items of an ISOBMFF file (7.3.2) can have the content encoding `gzip` or `deflate`.
- Headers of timed accessors are read as big-endian, like the ISOBMFF samples that carry them.
- The matrices of the pose accessor in mesh linking are joint transforms relative to the mesh, in the order of `skin.joints`. The result
  is relative to the node of the dependent mesh.
- The barycentric coordinates of Annex E use signed areas, so vertices that project outside their face keep their place.
- Weights of glTF animation samples are read as unsigned.
- Where the schemas and the tables spell a property differently, both spellings are read.

Light
- The centre of an equirectangular image is -Z. Packed cube maps are recognised by their aspect ratio, in the order +X, -X, +Y, -Y, +Z, -Z.
- The nearest light probe is used. Probes are not blended.

Interaction
- `#n` in `triggersCombinationControl` is the index of a trigger, counted from 0.
- The target of a button is the node under the pointer when it goes down, and stays the same until it is released.
- Primitives of a proximity trigger replace its distance test. Collision primitives of the scene are in scene space.
- `allowOcclusion: true` is read literally: it requires a free line of sight.
- `SEQUENTIAL` adds up the delays. It does not wait for media or animations to end.
- Behaviors of equal priority all run, in document order. `PLAY` is not repeated while a condition holds.
- A manipulation lasts while the combination of its triggers keeps its value. Nothing undoes `ACTION_BLOCK`.
- The collider of a movable node is a convex hull of at most about 60 corners, or a sphere when it is round. Primitives that overlap share one.
- Friction and restitution of two bodies are combined by their mean. A held body goes only as far as contacts let it.

Anchors and audio
- `minimumRequiredSpace` is compared by volume. A lost trackable hides its nodes if `requiresAnchoring` is set.
- Geographic markers use y up. The axes in the text cannot form a right-handed system.
- `DSR` is in decibels. `attenuationParameters` holds the maximum distance and then the rolloff factor.

## Differences from the Khronos sample viewer

The material model follows its published shaders (see `THIRD-PARTY.md`), with these differences: diffuse light comes from second-order
spherical harmonics, the reflectance of clearcoat is fixed at 0.04, and `KHR_materials_scatter` is not implemented. Transmissive objects
do not show each other.
