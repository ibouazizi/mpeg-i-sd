# Third-party material

websd has no runtime dependencies. One shader file is adapted from other work:

| File | Origin | License | Changes |
| --- | --- | --- | --- |
| `src/render/shaders/layers.glsl` | [Khronos glTF Sample Renderer](https://github.com/KhronosGroup/glTF-Sample-Renderer), commit `e7d11c9`, `source/Renderer/shaders/{brdf,iridescence,ibl,punctual,functions}.glsl` | Apache 2.0, see [licenses](licenses/Apache-2.0-Khronos-glTF-Sample-Renderer.md) | Sheen, anisotropy, thin-film and transmission terms renamed and shortened, with their inputs passed as parameters |

`src/render/shaders/mesh.frag` is written for websd. It combines the material layers in the same order and with the same
formulas as the `pbr.frag` of that renderer, which served as the reference.
