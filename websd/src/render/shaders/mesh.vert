layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aTangent;
layout(location = 3) in vec2 aUv0;
layout(location = 4) in vec2 aUv1;
layout(location = 5) in vec4 aColor;
layout(location = 6) in vec4 aJoints0;
layout(location = 7) in vec4 aWeights0;
layout(location = 8) in vec4 aJoints1;
layout(location = 9) in vec4 aWeights1;

uniform mat4 uModel;
uniform mat4 uViewProj;
uniform mat3 uNormalMatrix;
uniform float uPointSize;

#ifdef SKIN
uniform highp sampler2D uJointTex;
mat4 jointMatrix(float j) {
  int i = int(j);
  return mat4(texelFetch(uJointTex, ivec2(0, i), 0), texelFetch(uJointTex, ivec2(1, i), 0), texelFetch(uJointTex, ivec2(2, i), 0), texelFetch(uJointTex, ivec2(3, i), 0));
}
#endif

#ifdef MORPH
// Layer 2t holds the position offsets of target t, layer 2t + 1 its normal offsets.
uniform highp sampler2DArray uMorphTex;
uniform float uMorphWeights[MORPH];
vec3 morph(int kind) {
  int w = textureSize(uMorphTex, 0).x;
  ivec2 p = ivec2(gl_VertexID % w, gl_VertexID / w);
  vec3 s = vec3(0.0);
  for (int t = 0; t < MORPH; t++) if (uMorphWeights[t] != 0.0) s += uMorphWeights[t] * texelFetch(uMorphTex, ivec3(p, 2 * t + kind), 0).xyz;
  return s;
}
#endif

#ifndef DEPTH_ONLY
out vec3 vWorld;
out vec3 vNormal;
out vec4 vTangent;
out vec4 vColor;
#endif
out vec4 vUv;

vec3 unit(vec3 v) { float l = dot(v, v); return l > 0.0 ? v * inversesqrt(l) : v; }

void main() {
  vec3 p = aPosition;
  vec3 n = aNormal;
  vec3 t = aTangent.xyz;
#ifdef MORPH
  p += morph(0);
  n += morph(1);
#endif
#ifdef SKIN
  mat4 s = aWeights0.x * jointMatrix(aJoints0.x) + aWeights0.y * jointMatrix(aJoints0.y) + aWeights0.z * jointMatrix(aJoints0.z) + aWeights0.w * jointMatrix(aJoints0.w);
#ifdef SKIN8
  s += aWeights1.x * jointMatrix(aJoints1.x) + aWeights1.y * jointMatrix(aJoints1.y) + aWeights1.z * jointMatrix(aJoints1.z) + aWeights1.w * jointMatrix(aJoints1.w);
#endif
  p = (s * vec4(p, 1.0)).xyz;
  n = mat3(s) * n;
  t = mat3(s) * t;
#endif
  vec4 world = uModel * vec4(p, 1.0);
  gl_Position = uViewProj * world;
  gl_PointSize = uPointSize;
  vUv = vec4(aUv0, aUv1);
#ifndef DEPTH_ONLY
  vWorld = world.xyz;
  // Normalized before interpolation, as MikkTSpace asks for. A mirroring transform changes the handedness.
  vNormal = unit(uNormalMatrix * n);
  vTangent = vec4(unit(mat3(uModel) * t), aTangent.w * (determinant(mat3(uModel)) < 0.0 ? -1.0 : 1.0));
  vColor = aColor;
#endif
}
