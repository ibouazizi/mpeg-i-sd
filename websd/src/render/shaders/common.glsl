// Shared constants, colour transfer functions and BRDF terms.
const float PI = 3.14159265358979;

vec3 srgbToLinear(vec3 c) {
  return mix(c / 12.92, pow((max(c, 0.0) + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}

vec3 linearToSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

/** Irradiance from second-order spherical harmonics, basis order (l, m) = 00, 1-1, 10, 11, 2-2, 2-1, 20, 21, 22. */
vec3 irradianceSh(vec3 n, vec3 c[9]) {
  return max(vec3(0.0),
    c[0] * 0.282095
    + c[1] * 0.488603 * n.y + c[2] * 0.488603 * n.z + c[3] * 0.488603 * n.x
    + c[4] * 1.092548 * n.x * n.y + c[5] * 1.092548 * n.y * n.z + c[6] * 0.315392 * (3.0 * n.z * n.z - 1.0)
    + c[7] * 1.092548 * n.x * n.z + c[8] * 0.546274 * (n.x * n.x - n.y * n.y));
}

float distributionGgx(float nh, float a) {
  float a2 = a * a;
  float d = nh * nh * (a2 - 1.0) + 1.0;
  return a2 / (PI * d * d);
}

/** Height-correlated Smith visibility, G / (4 nl nv). */
float visibilityGgx(float nl, float nv, float a) {
  float a2 = a * a;
  float v = nl * sqrt(nv * nv * (1.0 - a2) + a2);
  float l = nv * sqrt(nl * nl * (1.0 - a2) + a2);
  return 0.5 / max(v + l, 1e-6);
}

vec2 hammersley(uint i, uint n) {
  uint b = i;
  b = (b << 16u) | (b >> 16u);
  b = ((b & 0x55555555u) << 1u) | ((b & 0xAAAAAAAAu) >> 1u);
  b = ((b & 0x33333333u) << 2u) | ((b & 0xCCCCCCCCu) >> 2u);
  b = ((b & 0x0F0F0F0Fu) << 4u) | ((b & 0xF0F0F0F0u) >> 4u);
  b = ((b & 0x00FF00FFu) << 8u) | ((b & 0xFF00FF00u) >> 8u);
  return vec2(float(i) / float(n), float(b) * 2.3283064365386963e-10);
}

vec3 sampleGgx(vec2 xi, float a) {
  float phi = 2.0 * PI * xi.x;
  float c = sqrt((1.0 - xi.y) / (1.0 + (a * a - 1.0) * xi.y));
  float s = sqrt(max(0.0, 1.0 - c * c));
  return vec3(cos(phi) * s, sin(phi) * s, c);
}

mat3 basisAround(vec3 n) {
  vec3 up = abs(n.z) < 0.999 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
  vec3 t = normalize(cross(up, n));
  return mat3(t, cross(n, t), n);
}
