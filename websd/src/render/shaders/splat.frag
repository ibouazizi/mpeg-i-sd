in vec2 vOffset;
flat in vec4 vColor;
out vec4 outColor;
void main() {
  float r2 = dot(vOffset, vOffset);
  if (r2 > 9.0) discard;
  float a = vColor.a * exp(-0.5 * r2);
  outColor = vec4(vColor.rgb * a, a);
}
