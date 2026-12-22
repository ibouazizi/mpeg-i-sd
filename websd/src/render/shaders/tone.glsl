// Khronos PBR Neutral tone mapping.
const float TONE_START = 0.8 - 0.04;
const float TONE_DESATURATION = 0.15;

vec3 toneNeutral(vec3 c) {
  float x = min(c.r, min(c.g, c.b));
  c -= x < 0.08 ? x - 6.25 * x * x : 0.04;
  float peak = max(c.r, max(c.g, c.b));
  if (peak < TONE_START) return c;
  float d = 1.0 - TONE_START;
  float next = 1.0 - d * d / (peak + d - TONE_START);
  c *= next / peak;
  return mix(c, vec3(next), 1.0 - 1.0 / (TONE_DESATURATION * (peak - next) + 1.0));
}
