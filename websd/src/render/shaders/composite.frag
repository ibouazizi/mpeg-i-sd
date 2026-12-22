// Puts the eye images on the screen: one view, side by side, or red-cyan anaglyph.
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uLeft;
uniform sampler2D uRight;
uniform int uMode;
void main() {
  if (uMode == 0) outColor = vec4(texture(uLeft, vUv).rgb, 1.0);
  else if (uMode == 1) outColor = vec4(vUv.x < 0.5 ? texture(uLeft, vec2(vUv.x * 2.0, vUv.y)).rgb : texture(uRight, vec2(vUv.x * 2.0 - 1.0, vUv.y)).rgb, 1.0);
  else {
    vec3 l = texture(uLeft, vUv).rgb;
    vec3 r = texture(uRight, vUv).rgb;
    // Half-colour anaglyph: the left eye sees luminance only, which reduces retinal rivalry.
    outColor = vec4(dot(l, vec3(0.299, 0.587, 0.114)), r.g, r.b, 1.0);
  }
}
