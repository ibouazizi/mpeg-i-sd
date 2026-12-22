// One step of the bloom chain: bright pass, reduction to half the size, or enlargement to twice the size.
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSource;
uniform vec2 uTexel;       // size of a texel of the source
uniform float uExposure;

// In units of the exposed image, where the tone curve reaches white far above 1.
const float THRESHOLD = 1.1;
const float KNEE = 0.5;

vec4 at(float x, float y) {
  vec4 c = texture(uSource, vUv + vec2(x, y) * uTexel);
#ifdef PREFILTER
  // Alpha is 0 where the picture is display-referred, so white pages and videos do not glow.
  vec3 e = min(c.rgb * uExposure, vec3(24.0)) * c.a;
  float peak = max(e.r, max(e.g, e.b));
  float soft = clamp(peak - THRESHOLD + KNEE, 0.0, 2.0 * KNEE);
  e *= max(soft * soft / (4.0 * KNEE), peak - THRESHOLD) / max(peak, 1e-4);
  // Weights by brightness keep single bright pixels from flickering.
  return vec4(e, 1.0) / (1.0 + max(e.r, max(e.g, e.b)));
#else
  return vec4(c.rgb, 1.0);
#endif
}

void main() {
#ifdef UPSAMPLE
  vec4 s = at(0.0, 0.0) * 4.0 + (at(1.0, 0.0) + at(-1.0, 0.0) + at(0.0, 1.0) + at(0.0, -1.0)) * 2.0 + at(1.0, 1.0) + at(-1.0, 1.0) + at(1.0, -1.0) + at(-1.0, -1.0);
#else
  // Five overlapping boxes of four bilinear samples each: stable while the picture moves.
  vec4 s = (at(1.0, 1.0) + at(-1.0, 1.0) + at(1.0, -1.0) + at(-1.0, -1.0)) * 4.0 + at(0.0, 0.0) * 4.0
    + (at(2.0, 0.0) + at(-2.0, 0.0) + at(0.0, 2.0) + at(0.0, -2.0)) * 2.0 + at(2.0, 2.0) + at(-2.0, 2.0) + at(2.0, -2.0) + at(-2.0, -2.0);
#endif
  outColor = vec4(s.rgb / s.a, 1.0);
}
