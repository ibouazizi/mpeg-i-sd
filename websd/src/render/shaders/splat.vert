// Gaussian splats: each instance is a quad that covers the projected ellipse of one Gaussian.
layout(location = 0) in uint aIndex;

uniform highp sampler2D uData;   // 4 texels: position and opacity, covariance (6 values), base colour
uniform highp sampler2D uShTex;  // 15 texels: coefficients of degrees 1 to 3
uniform mat4 uModel;
uniform mat4 uView;
uniform mat4 uProj;
uniform vec3 uCameraLocal;
uniform vec2 uViewport;
uniform int uDegree;
uniform int uHasSh;

out vec2 vOffset;
flat out vec4 vColor;

vec4 data(int i, int k) {
  int w = textureSize(uData, 0).x;
  int p = i * 4 + k;
  return texelFetch(uData, ivec2(p % w, p / w), 0);
}

vec3 coefficient(int i, int k) {
  int perRow = textureSize(uShTex, 0).x / 15;
  return texelFetch(uShTex, ivec2((i % perRow) * 15 + k, i / perRow), 0).rgb;
}

/** View-dependent part of the colour. The view direction is in object space, so the coefficients need no rotation. */
vec3 harmonics(int i, vec3 d) {
  float x = d.x, y = d.y, z = d.z;
  vec3 c = 0.4886025 * (-y * coefficient(i, 0) + z * coefficient(i, 1) - x * coefficient(i, 2));
  if (uDegree < 2) return c;
  float xx = x * x, yy = y * y, zz = z * z;
  c += 1.0925484 * x * y * coefficient(i, 3) - 1.0925484 * y * z * coefficient(i, 4) + 0.3153915 * (2.0 * zz - xx - yy) * coefficient(i, 5)
     - 1.0925484 * x * z * coefficient(i, 6) + 0.5462742 * (xx - yy) * coefficient(i, 7);
  if (uDegree < 3) return c;
  return c - 0.5900436 * y * (3.0 * xx - yy) * coefficient(i, 8) + 2.8906114 * x * y * z * coefficient(i, 9)
     - 0.4570458 * y * (4.0 * zz - xx - yy) * coefficient(i, 10) + 0.3731763 * z * (2.0 * zz - 3.0 * xx - 3.0 * yy) * coefficient(i, 11)
     - 0.4570458 * x * (4.0 * zz - xx - yy) * coefficient(i, 12) + 1.4453057 * z * (xx - yy) * coefficient(i, 13)
     - 0.5900436 * x * (xx - 3.0 * yy) * coefficient(i, 14);
}

void main() {
  int i = int(aIndex);
  vec4 a = data(i, 0);
  vec4 b = data(i, 1);
  vec4 c = data(i, 2);
  gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
  mat4 mv = uView * uModel;
  vec4 eye = mv * vec4(a.xyz, 1.0);
  bool perspective = uProj[2][3] != 0.0;
  if (a.w < 0.004 || (perspective && eye.z > -0.02)) return;
  vec4 clip = uProj * eye;
  vec3 ndc = clip.xyz / clip.w;
  if (any(greaterThan(abs(ndc.xy), vec2(1.3)))) return;

  mat3 cov = mat3(b.x, b.y, b.z, b.y, b.w, c.x, b.z, c.x, c.y);
  mat3 m = mat3(mv);
  cov = m * cov * transpose(m);
  // Jacobian of the projection to pixels, linearised at the centre.
  vec2 f = vec2(uProj[0][0], uProj[1][1]) * uViewport * 0.5;
  float iz = perspective ? 1.0 / -eye.z : 1.0;
  vec3 jx = vec3(f.x * iz, 0.0, perspective ? f.x * eye.x * iz * iz : 0.0);
  vec3 jy = vec3(0.0, f.y * iz, perspective ? f.y * eye.y * iz * iz : 0.0);
  vec3 cx = cov * jx, cy = cov * jy;
  // The added 0.3 pixel^2 is a low-pass filter against aliasing of small splats.
  float xx = dot(jx, cx) + 0.3, xy = dot(jx, cy), yy = dot(jy, cy) + 0.3;
  float mid = 0.5 * (xx + yy);
  float rad = length(vec2(0.5 * (xx - yy), xy));
  float l1 = mid + rad, l2 = max(mid - rad, 0.1);
  vec2 dir = abs(xy) < 1e-6 ? (xx >= yy ? vec2(1.0, 0.0) : vec2(0.0, 1.0)) : normalize(vec2(xy, l1 - xx));
  vec2 major = min(sqrt(l1), 1024.0) * dir;
  vec2 minor = min(sqrt(l2), 1024.0) * vec2(dir.y, -dir.x);

  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  vOffset = corner * 3.0;
  vec3 color = data(i, 3).rgb;
  if (uHasSh == 1 && uDegree > 0) color += harmonics(i, normalize(a.xyz - uCameraLocal));
  vColor = vec4(max(color, 0.0), a.w);
  gl_Position = vec4((ndc.xy + (vOffset.x * major + vOffset.y * minor) * 2.0 / uViewport) * clip.w, clip.zw);
}
