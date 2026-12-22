// Fills cube map faces: from an equirectangular or packed image, from six images, or from a procedural sky, and prefilters
// the result for the GGX lobe of each mip level.
#include common
#ifdef CHARLIE
#include layers
#endif
in vec2 vUv;
out vec4 outColor;
uniform mat3 uFace;            // columns: s, t and major axis

vec3 direction() { return normalize(uFace * vec3(vUv * 2.0 - 1.0, 1.0)); }

#if defined(FROM_EQUIRECT)
uniform sampler2D uSource;
void main() {
  vec3 d = direction();
  // Centre of the picture is -Z, u grows to the right for a viewer inside the sphere.
  vec2 uv = vec2(atan(d.x, -d.z) / (2.0 * PI) + 0.5, acos(clamp(d.y, -1.0, 1.0)) / PI);
  outColor = vec4(textureLod(uSource, uv, 0.0).rgb, 1.0);
}
#elif defined(FROM_FACE)
uniform sampler2D uSource;
uniform vec4 uTile;            // offset and size of the face inside a packed image
void main() {
  // Faces are stored mirrored, as in EXT_lights_image_based. The clamp keeps filtering inside the tile.
  vec2 half_ = 0.5 / vec2(textureSize(uSource, 0));
  vec2 uv = clamp(uTile.xy + vec2(1.0 - vUv.x, vUv.y) * uTile.zw, uTile.xy + half_, uTile.xy + uTile.zw - half_);
  vec4 c = textureLod(uSource, uv, 0.0);
#ifdef RGBD
  c.rgb /= max(c.a, 1.0 / 255.0);
#endif
  outColor = vec4(c.rgb, 1.0);
}
#elif defined(PROCEDURAL)
void main() {
  // Neutral studio: soft sky, darker ground, and three area lights. A white matte surface that faces up reflects about 0.5,
  // which leaves room for the lights of the scene.
  vec3 d = direction();
  vec3 c = mix(vec3(0.16, 0.17, 0.19), vec3(0.62, 0.68, 0.78), smoothstep(-0.25, 0.75, d.y));
  c = mix(c, vec3(0.13, 0.125, 0.12), smoothstep(0.02, -0.12, d.y));
  c += vec3(6.0, 5.7, 5.2) * smoothstep(0.93, 0.965, dot(d, normalize(vec3(0.5, 0.75, 0.45))));
  c += vec3(1.6, 1.9, 2.4) * smoothstep(0.84, 0.9, dot(d, normalize(vec3(-0.8, 0.35, 0.3))));
  c += vec3(1.5, 1.4, 1.3) * smoothstep(0.88, 0.93, dot(d, normalize(vec3(0.1, 0.45, -0.9))));
  outColor = vec4(c * 0.5, 1.0);
}
#else
uniform samplerCube uSource;
uniform float uRoughness;
uniform float uSourceSize;
void main() {
  vec3 n = direction();
#ifdef CHARLIE
  float a = max(uRoughness * uRoughness, 0.01);
#else
  if (uRoughness <= 0.0) { outColor = vec4(textureLod(uSource, n, 0.0).rgb, 1.0); return; }
  float a = uRoughness * uRoughness;
#endif
  mat3 basis = basisAround(n);
  vec3 sum = vec3(0.0);
  float weight = 0.0;
  const uint SAMPLES = 48u;
  for (uint i = 0u; i < SAMPLES; i++) {
#ifdef CHARLIE
    vec2 xi = hammersley(i, SAMPLES);
    float s = pow(xi.y, a / (2.0 * a + 1.0));
    vec3 h = basis * vec3(cos(2.0 * PI * xi.x) * s, sin(2.0 * PI * xi.x) * s, sqrt(max(0.0, 1.0 - s * s)));
#else
    vec3 h = basis * sampleGgx(hammersley(i, SAMPLES), a);
#endif
    vec3 l = reflect(-n, h);
    float nl = dot(n, l);
    if (nl <= 0.0) continue;
    // Read a mip level whose texels match the solid angle of the sample, which removes most of the noise.
    float nh = max(dot(n, h), 1e-4);
#ifdef CHARLIE
    float pdf = distributionCharlie(nh, a) * 0.25;
#else
    float pdf = distributionGgx(nh, a) * 0.25;
#endif
    float lod = 0.5 * log2((1.0 / (float(SAMPLES) * pdf + 1e-6)) / (4.0 * PI / (6.0 * uSourceSize * uSourceSize)));
    sum += textureLod(uSource, l, max(lod + 0.5, 0.0)).rgb * nl;
    weight += nl;
  }
  outColor = vec4(sum / max(weight, 1e-4), 1.0);
}
#endif
