// Bloom, exposure, tone mapping and sRGB encoding.
#include common
#include tone
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uHdr;
uniform float uExposure;
#ifdef BLOOM
uniform sampler2D uBloom;    // exposed
uniform float uBloomStrength;
#endif
void main() {
  vec4 hdr = texelFetch(uHdr, ivec2(gl_FragCoord.xy), 0);
  vec3 c = hdr.rgb * uExposure;
#ifdef BLOOM
  c += texture(uBloom, vUv).rgb * uBloomStrength;
#endif
  // Alpha is the part of the pixel that is light. The rest is a finished picture, such as an unlit material.
  outColor = vec4(linearToSrgb(mix(c, toneNeutral(c), clamp(hdr.a, 0.0, 1.0))), 1.0);
}
