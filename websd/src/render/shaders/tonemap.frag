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
  vec3 c = texelFetch(uHdr, ivec2(gl_FragCoord.xy), 0).rgb * uExposure;
#ifdef BLOOM
  c += texture(uBloom, vUv).rgb * uBloomStrength;
#endif
  outColor = vec4(linearToSrgb(toneNeutral(c)), 1.0);
}
