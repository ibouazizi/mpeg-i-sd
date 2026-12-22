# MPEG-I Scene Description tools

Tools for MPEG-I Scene Description (ISO/IEC 23090-14, 2nd edition with Amendment 1), the MPEG extensions that bring timed media,
interaction, spatial audio, avatars and AR anchors to glTF 2.0.

| Folder | What it is |
|---|---|
| [`websd`](websd) | A viewer for the browser, in TypeScript on WebGL 2, WebCodecs and Web Audio. No runtime dependencies. |
| [`blender`](blender) | An add-on for Blender 4.5 or later that creates scenes and saves them as `.gltf`, `.glb` or MP4. |
| [`scenes/japanese_garden`](scenes/japanese_garden) | A garden that uses most of the extensions, with the scripts that build it. |
| [`site`](site) | The website https://mpeg-sd.org: every extension explained, authoring guidelines, tutorials, and the state of the standard. |

Try the viewer: https://mpeg-sd.org/viewer/

## Quick start

```
cd websd
npm install
npm run dev     # http://localhost:5183
```

To make scenes in Blender, zip the content of `blender/mpeg_sd` (or download the zip from https://mpeg-sd.org), and install it under
Edit > Preferences > Add-ons > Install from Disk.

## What is not supported

Haptics, V3C / V-PCC, DASH, and MPEG-H or MPEG-I audio streams. AR anchors work with a simulated room. The tables in
[`websd/README.md`](websd/README.md) list what each extension does and where the text of the standard leaves room.

## License

- `blender/`: GPL-3.0-or-later, see [`blender/LICENSE`](blender/LICENSE).
- `websd/src/render/shaders/layers.glsl` is adapted from the Khronos glTF Sample Renderer, Apache 2.0, see
  [`websd/THIRD-PARTY.md`](websd/THIRD-PARTY.md).
- No license has been chosen for the rest yet.

The standard is published by ISO and IEC. Its text is not part of this repository.
