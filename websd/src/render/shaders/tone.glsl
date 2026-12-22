// Khronos PBR Neutral tone mapping, and its inverse for content that has to reach the screen unchanged.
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

vec3 toneNeutralInverse(vec3 c) {
  c = clamp(c, 0.0, 0.998);
  float peak = max(c.r, max(c.g, c.b));
  if (peak > TONE_START) {
    float d = 1.0 - TONE_START;
    float old = d * d / (1.0 - peak) - d + TONE_START;
    float f = TONE_DESATURATION * (old - peak) + 1.0;
    c = (c + (1.0 / f - 1.0) * peak) * f * old / peak;
  }
  float y = min(c.r, min(c.g, c.b));
  float x = sqrt(max(y, 0.0) / 6.25);
  return c + (y < 0.04 ? x - 6.25 * x * x : 0.04);
}
