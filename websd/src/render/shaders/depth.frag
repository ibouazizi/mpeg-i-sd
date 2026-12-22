// Shadow map pass. Only masked materials need the texture.
in vec4 vUv;
#ifdef ALPHA_MASK
uniform vec4 uBaseColor;
uniform float uAlphaCutoff;
#ifdef BASE_TEX
uniform sampler2D uBaseTex;
uniform vec3 uBaseTexUv[2];
uniform int uBaseTexSet;
#endif
#endif
void main() {
#ifdef ALPHA_MASK
  float a = uBaseColor.a;
#ifdef BASE_TEX
  vec3 p = vec3(uBaseTexSet == 0 ? vUv.xy : vUv.zw, 1.0);
  a *= texture(uBaseTex, vec2(dot(uBaseTexUv[0], p), dot(uBaseTexUv[1], p))).a;
#endif
  if (a < uAlphaCutoff) discard;
#endif
}
