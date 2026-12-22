// Terms of the glTF material extensions: sheen, anisotropy, iridescence, transmission and volume.
// Adapted from the Khronos glTF Sample Renderer (Apache License 2.0). See THIRD-PARTY.md for the origin and the changes.

float max3(vec3 v) { return max(v.x, max(v.y, v.z)); }
float sq(float x) { return x * x; }
vec3 sq(vec3 x) { return x * x; }

vec3 schlick(vec3 f0, vec3 f90, float vh) { return f0 + (f90 - f0) * pow(clamp(1.0 - vh, 0.0, 1.0), 5.0); }

// ---- sheen: Estevez and Kulla, "Production Friendly Microfacet Sheen BRDF"
float distributionCharlie(float nh, float alpha) {
  float inv = 1.0 / alpha;
  return (2.0 + inv) * pow(max(1.0 - nh * nh, 0.0), inv * 0.5) / (2.0 * PI);
}

float sheenFit(float x, float alpha) {
  float k = sq(1.0 - alpha);
  return mix(21.5473, 25.3245, k) / (1.0 + mix(3.82987, 3.32435, k) * pow(x, mix(0.19823, 0.16801, k))) + mix(-1.97760, -1.27393, k) * x + mix(-4.32054, -4.85967, k);
}

float sheenLambda(float c, float alpha) {
  return c < 0.5 ? exp(sheenFit(c, alpha)) : exp(2.0 * sheenFit(0.5, alpha) - sheenFit(1.0 - c, alpha));
}

float visibilitySheen(float nl, float nv, float alpha) {
  return clamp(1.0 / ((1.0 + sheenLambda(nv, alpha) + sheenLambda(nl, alpha)) * 4.0 * max(nv * nl, 1e-5)), 0.0, 1.0);
}

// ---- anisotropy: GGX with one roughness along the tangent and one along the bitangent
float ggxAnisotropic(float a, float strength, vec3 n, vec3 v, vec3 l, vec3 h, vec3 t, vec3 b) {
  float at = mix(a, 1.0, strength * strength);
  float ab = max(a, 0.001);
  float nl = clamp(dot(n, l), 0.0, 1.0), nv = clamp(dot(n, v), 0.0, 1.0);
  float gv = nl * length(vec3(at * dot(t, v), ab * dot(b, v), nv));
  float gLight = nv * length(vec3(at * dot(t, l), ab * dot(b, l), nl));
  float a2 = at * ab;
  vec3 f = vec3(ab * dot(t, h), at * dot(b, h), a2 * max(dot(n, h), 0.001));
  float w = a2 / dot(f, f);
  return clamp(0.5 / max(gv + gLight, 1e-6), 0.0, 1.0) * a2 * w * w / PI;
}

// ---- iridescence: Belcour and Barla, "A Practical Extension to Microfacet Theory for the Modeling of Varying Iridescence"
vec3 filmSensitivity(float opd, vec3 shift) {
  float phase = 2.0 * PI * opd * 1.0e-9;
  const vec3 val = vec3(5.4856e-13, 4.4201e-13, 5.2481e-13);
  const vec3 pos = vec3(1.6810e+06, 1.7953e+06, 2.2084e+06);
  const vec3 var = vec3(4.3278e+09, 9.3046e+09, 6.6121e+09);
  vec3 xyz = val * sqrt(2.0 * PI * var) * cos(pos * phase + shift) * exp(-sq(phase) * var);
  xyz.x += 9.7470e-14 * sqrt(2.0 * PI * 4.5282e+09) * cos(2.2399e+06 * phase + shift.x) * exp(-4.5282e+09 * sq(phase));
  return mat3(3.2404542, -0.9692660, 0.0556434, -1.5371385, 1.8760108, -0.2040259, -0.4985314, 0.0415560, 1.0572252) * (xyz / 1.0685e-7);
}

/** Reflectance of a thin film of the given thickness (nm) and index of refraction on a base with reflectance f0. */
vec3 iridescence(float filmIor, float cos1, float thickness, vec3 f0) {
  float ior = mix(1.0, filmIor, smoothstep(0.0, 0.03, thickness));
  float cos2sq = 1.0 - sq(1.0 / ior) * (1.0 - cos1 * cos1);
  if (cos2sq < 0.0) return vec3(1.0);
  float cos2 = sqrt(cos2sq);
  float r0 = sq((ior - 1.0) / (ior + 1.0));
  float r12 = r0 + (1.0 - r0) * pow(clamp(1.0 - cos1, 0.0, 1.0), 5.0);
  float t121 = 1.0 - r12;
  vec3 root = sqrt(clamp(f0, 0.0, 0.9999));
  vec3 baseIor = (1.0 + root) / (1.0 - root);
  vec3 r23 = schlick(sq((baseIor - ior) / (baseIor + ior)), vec3(1.0), cos2);
  vec3 phi = vec3(ior < 1.0 ? 0.0 : PI) + PI * vec3(lessThan(baseIor, vec3(ior)));
  float opd = 2.0 * ior * thickness * cos2;
  vec3 r123 = clamp(r12 * r23, 1e-5, 0.9999);
  vec3 rs = sq(t121) * r23 / (1.0 - r123);
  vec3 sum = r12 + rs;
  vec3 c = rs - t121;
  for (int m = 1; m <= 2; m++) {
    c *= sqrt(r123);
    sum += c * 2.0 * filmSensitivity(float(m) * opd, float(m) * phi);
  }
  return max(sum, vec3(0.0));
}

/** Mixes with a coloured weight without changing the hue of the base layer. */
vec3 mixColored(vec3 base, vec3 layer, vec3 w) { return (1.0 - max3(w)) * base + w * layer; }

// ---- transmission and volume
/** An index of refraction of 1 does not blur, 1.5 gives the full roughness. */
float refractedRoughness(float roughness, float ior) { return roughness * clamp(ior * 2.0 - 2.0, 0.0, 1.0); }

/** Beer's law. A distance of 0 stands for infinity. */
vec3 absorb(vec3 light, float path, vec3 color, float distance_) {
  return distance_ <= 0.0 ? light : light * pow(max(color, vec3(1e-6)), vec3(path / distance_));
}

/** Refracted path through the object. Thickness is given in the local space of the mesh. */
vec3 refractedRay(vec3 n, vec3 v, float thickness, float ior, vec3 scale) {
  return normalize(refract(-v, n, 1.0 / ior)) * thickness * scale;
}

float transmittedGgx(vec3 n, vec3 v, vec3 l, float a) {
  vec3 m = normalize(l - 2.0 * n * dot(l, n));
  vec3 h = m + v;
  float len = length(h);
  h = len > 1e-5 ? h / len : n;
  return distributionGgx(abs(dot(n, h)), a) * visibilityGgx(abs(dot(n, m)), abs(dot(n, v)), a);
}
