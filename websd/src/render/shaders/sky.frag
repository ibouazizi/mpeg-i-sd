// Background: the picture of the image-based light. The built-in environment is blurred, so that it does not compete with the scene.
#include common
in vec2 vUv;
out vec4 outColor;
#ifdef EQUIRECT
uniform sampler2D uPanorama;
#else
uniform samplerCube uEnvMap;
uniform float uLod;
#endif
uniform mat4 uInvViewProj;
uniform mat3 uEnvRotation;
uniform vec3 uCamera;
uniform float uIntensity;
void main() {
  vec4 p = uInvViewProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  // The far plane may be at infinity, where p.w is 0.
  vec3 d = uEnvRotation * normalize(p.xyz - uCamera * p.w);
#ifdef EQUIRECT
  // The same mapping as in environment.frag. The level is given, because the derivatives jump where u starts again.
  d = normalize(d);
  vec3 c = textureLod(uPanorama, vec2(atan(d.x, -d.z) / (2.0 * PI) + 0.5, acos(clamp(d.y, -1.0, 1.0)) / PI), 0.0).rgb * uIntensity;
#else
  vec3 c = textureLod(uEnvMap, d, uLod).rgb * uIntensity;
#endif
#ifdef DITHER
  // Noise of one step of the 8-bit output, so that wide gradients do not show bands. The factor is the slope of the sRGB curve.
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  c += noise * (2.4 / 255.0) * pow(c, vec3(0.583));
#endif
  outColor = vec4(max(c, 0.0), 1.0);
}
