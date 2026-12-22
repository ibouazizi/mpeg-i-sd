// MPEG_sampler_YCbCr (G.2): component swizzle, chroma reconstruction, range expansion and model conversion of Vulkan 1.3, clause 16.
#include common
in vec2 vUv;
out vec4 outColor;

uniform sampler2D uLuma;
uniform sampler2D uChroma;     // CbCr for two planes, Cb for three planes
uniform sampler2D uChroma2;    // Cr for three planes
uniform int uPlanes;
uniform int uModel;            // 0 RGB identity, 1 YCbCr identity, 2 BT.709, 3 BT.601, 4 BT.2020
uniform int uRange;            // 0 full, 1 narrow
uniform int uFilter;           // 0 nearest, 1 linear
uniform ivec4 uSwizzle;        // VkComponentSwizzle for r, g, b, a
uniform ivec2 uChromaOffset;   // 0 cosited even, 1 midpoint

vec2 chromaTexel(ivec2 p) {
  p = clamp(p, ivec2(0), textureSize(uChroma, 0) - 1);
  return uPlanes == 2 ? texelFetch(uChroma, p, 0).rg : vec2(texelFetch(uChroma, p, 0).r, texelFetch(uChroma2, p, 0).r);
}

float swizzle(vec4 c, int s, float identity) {
  return s == 1 ? 0.0 : s == 2 ? 1.0 : s >= 3 ? c[s - 3] : identity;
}

void main() {
  ivec2 size = textureSize(uLuma, 0);
  // Row 0 of the picture goes to row 0 of the target, as in any glTF texture.
  ivec2 ij = min(ivec2(gl_FragCoord.xy), size - 1);
  float y = texelFetch(uLuma, ij, 0).r;
  vec2 cbcr;
  if (uFilter == 0) cbcr = chromaTexel(ij / 2);
  else {
    // Chroma sample k lies at luma position 2k (cosited) or 2k + 0.5 (midpoint).
    vec2 at = (vec2(ij) - 0.5 * vec2(uChromaOffset)) * 0.5;
    ivec2 b = ivec2(floor(at));
    vec2 f = at - floor(at);
    cbcr = mix(mix(chromaTexel(b), chromaTexel(b + ivec2(1, 0)), f.x), mix(chromaTexel(b + ivec2(0, 1)), chromaTexel(b + ivec2(1, 1)), f.x), f.y);
  }
  vec4 c = vec4(cbcr.y, y, cbcr.x, 1.0);  // R = Cr, G = Y, B = Cb
  c = vec4(swizzle(c, uSwizzle.r, c.r), swizzle(c, uSwizzle.g, c.g), swizzle(c, uSwizzle.b, c.b), swizzle(c, uSwizzle.a, c.a));
  if (uModel != 0) {
    if (uRange == 1) { c.g = (c.g * 255.0 - 16.0) / 219.0; c.rb = (c.rb * 255.0 - 128.0) / 224.0; }
    else c.rb = c.rb - 128.0 / 255.0;
  }
  if (uModel >= 2) {
    vec2 k = uModel == 2 ? vec2(0.2126, 0.0722) : uModel == 3 ? vec2(0.299, 0.114) : vec2(0.2627, 0.0593);
    float kg = 1.0 - k.x - k.y;
    float r = c.g + 2.0 * (1.0 - k.x) * c.r;
    float b = c.g + 2.0 * (1.0 - k.y) * c.b;
    c.rgb = vec3(r, (c.g - k.x * r - k.y * b) / kg, b);
  }
  c = clamp(c, 0.0, 1.0);
#ifdef LINEAR_TARGET
  outColor = c;
#else
  // The target is an sRGB texture, which encodes on write: undo that here so that the stored value is R'G'B'.
  outColor = vec4(srgbToLinear(c.rgb), c.a);
#endif
}
