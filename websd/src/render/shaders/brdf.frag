// Lookup table over n.v (x) and roughness (y): scale and bias of F0 for the split-sum approximation, and the directional
// albedo of the sheen layer.
#include common
#include layers
in vec2 vUv;
out vec4 outColor;
void main() {
  float nv = max(vUv.x, 1e-3);
  float a = max(vUv.y * vUv.y, 0.002);
  vec3 v = vec3(sqrt(1.0 - nv * nv), 0.0, nv);
  vec2 s = vec2(0.0);
  const uint N = 512u;
  for (uint i = 0u; i < N; i++) {
    vec3 h = sampleGgx(hammersley(i, N), a);
    vec3 l = reflect(-v, h);
    if (l.z <= 0.0) continue;
    float vh = max(dot(v, h), 0.0);
    float g = visibilityGgx(l.z, nv, a) * 4.0 * l.z * vh / h.z;
    float f = pow(1.0 - vh, 5.0);
    s += vec2((1.0 - f) * g, f * g);
  }
  float sheen = 0.0;
  float sa = max(vUv.y * vUv.y, 0.005);
  for (uint i = 0u; i < N; i++) {
    vec2 xi = hammersley(i, N);
    float t = pow(xi.y, sa / (2.0 * sa + 1.0));
    vec3 h = vec3(cos(2.0 * PI * xi.x) * t, sin(2.0 * PI * xi.x) * t, sqrt(max(0.0, 1.0 - t * t)));
    float vh = dot(v, h);
    vec3 l = 2.0 * vh * h - v;
    if (l.z <= 0.0 || vh <= 0.0) continue;
    sheen += visibilitySheen(l.z, nv, sa) * l.z * 4.0 * vh / max(h.z, 1e-4);
  }
  outColor = vec4(s / float(N), min(sheen / float(N), 1.0), 1.0);
}
