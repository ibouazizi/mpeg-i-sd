// Metallic-roughness material of glTF 2.0 (ISO/IEC 12113, Appendix B) with the Khronos material extensions,
// lit by punctual lights and by an image-based light.
#include common
#include tone

in vec3 vWorld;
in vec3 vNormal;
in vec4 vTangent;
in vec4 vColor;
in vec4 vUv;
out vec4 outColor;

uniform vec3 uCamera;
uniform mat3 uReveal;        // middle of what must stay visible, direction to it, and in the last column: distance to it or 0
uniform mat4 uModel;
uniform mat4 uViewProj;
uniform vec4 uBaseColor;
uniform vec3 uEmissive;
uniform vec4 uParams;       // metallic, roughness, normal scale, occlusion strength
uniform float uAlphaCutoff;
uniform float uExposure;

// Each texture: which TEXCOORD set, and a KHR_texture_transform matrix (two rows).
// gl.ts expands TEXTURE(X), UV(X) and TEXEL(X), because GLSL ES cannot join names.
vec2 uvOf(vec3 m[2], int set) {
  vec3 p = vec3(set == 0 ? vUv.xy : vUv.zw, 1.0);
  return vec2(dot(m[0], p), dot(m[1], p));
}
#ifdef BASE_TEX
TEXTURE(BaseTex)
#endif
#ifdef EMISSIVE_TEX
TEXTURE(EmissiveTex)
#endif

#ifndef UNLIT
#include layers

#ifdef MR_TEX
TEXTURE(MrTex)
#endif
#ifdef NORMAL_TEX
TEXTURE(NormalTex)
#endif
#ifdef OCCLUSION_TEX
TEXTURE(OcclusionTex)
#endif
#ifdef SPEC_GLOSS
uniform vec4 uSpecGloss;
#ifdef SPEC_GLOSS_TEX
TEXTURE(SpecGlossTex)
#endif
#endif
uniform float uIor;
#ifdef SPECULAR
uniform vec4 uSpecular;      // colour, factor
#ifdef SPECULAR_TEX
TEXTURE(SpecularTex)
#endif
#ifdef SPECULAR_COLOR_TEX
TEXTURE(SpecularColorTex)
#endif
#endif
#ifdef CLEARCOAT
uniform vec3 uClearcoat;     // factor, roughness, normal scale
#ifdef CLEARCOAT_TEX
TEXTURE(ClearcoatTex)
#endif
#ifdef CLEARCOAT_ROUGHNESS_TEX
TEXTURE(ClearcoatRoughnessTex)
#endif
#ifdef CLEARCOAT_NORMAL_TEX
TEXTURE(ClearcoatNormalTex)
#endif
#endif
#ifdef SHEEN
uniform vec4 uSheen;         // colour, roughness
uniform samplerCube uSheenMap;
#ifdef SHEEN_COLOR_TEX
TEXTURE(SheenColorTex)
#endif
#ifdef SHEEN_ROUGHNESS_TEX
TEXTURE(SheenRoughnessTex)
#endif
#endif
#ifdef ANISOTROPY
uniform vec3 uAnisotropy;    // cos, sin of the rotation, strength
#ifdef ANISOTROPY_TEX
TEXTURE(AnisotropyTex)
#endif
#endif
#ifdef IRIDESCENCE
uniform vec4 uIridescence;   // factor, ior, minimum and maximum thickness
#ifdef IRIDESCENCE_TEX
TEXTURE(IridescenceTex)
#endif
#ifdef IRIDESCENCE_THICKNESS_TEX
TEXTURE(IridescenceThicknessTex)
#endif
#endif
#ifdef TRANSMISSION
uniform float uTransmission;
uniform float uDispersion;
uniform sampler2D uScene;    // the opaque part of the scene, with mip levels
#ifdef TRANSMISSION_TEX
TEXTURE(TransmissionTex)
#endif
#endif
#ifdef VOLUME
uniform vec4 uVolume;        // attenuation colour and distance
uniform float uThickness;
#ifdef THICKNESS_TEX
TEXTURE(ThicknessTex)
#endif
#endif
#ifdef DIFFUSE_TRANSMISSION
uniform vec4 uDiffuseTransmission;  // colour, factor
#ifdef DIFFUSE_TRANSMISSION_TEX
TEXTURE(DiffuseTransmissionTex)
#endif
#ifdef DIFFUSE_TRANSMISSION_COLOR_TEX
TEXTURE(DiffuseTransmissionColorTex)
#endif
#endif

// Image-based light: irradiance as spherical harmonics, radiance as a prefiltered cube map.
uniform vec3 uSh[9];
uniform samplerCube uEnvMap;
uniform sampler2D uBrdfLut;  // scale and bias for F0, directional albedo of sheen
uniform float uEnvLevels;
uniform float uEnvIntensity;
uniform mat3 uEnvRotation;   // world to light space

#define MAX_LIGHTS 8
struct Light { vec4 position; vec4 direction; vec4 color; vec4 cone; };  // w: type, range, -, -
uniform Light uLights[MAX_LIGHTS];
uniform int uLightCount;

uniform highp sampler2DShadow uShadowMap;
uniform mat4 uShadowMatrix;
uniform int uShadowLight;
uniform vec2 uShadowBias;    // size of a texel of the shadow map in the scene, constant depth bias

/** Integral of a tent of width 7 from its left end to x. */
vec4 tentArea(vec4 x) { x = clamp(x / 3.5, -1.0, 1.0); return 0.5 + x - 0.5 * x * abs(x); }

/** Share of the light that arrives: comparisons with 8 x 8 texels, weighted by a tent, in 16 filtered samples. */
float shadow(vec3 p, vec3 n, float nl) {
  // The surface is lifted by as much as the filter is wide, so that it does not shade itself.
  vec4 q = uShadowMatrix * vec4(p + n * uShadowBias.x * (1.0 + 3.0 * sqrt(1.0 - nl * nl)), 1.0);
  vec3 c = q.xyz / q.w;
  if (any(lessThan(c, vec3(0.0))) || any(greaterThan(c, vec3(1.0)))) return 1.0;
  c.z -= uShadowBias.y;
  float size = float(textureSize(uShadowMap, 0).x);
  vec2 t = c.xy * size, corner = floor(t + 0.5), f = corner - t;
  // Left edges of the texel pairs, relative to the sample point.
  const vec4 PAIR = vec4(-4.0, -2.0, 0.0, 2.0);
  vec4 x0 = tentArea(PAIR + f.x), x1 = tentArea(PAIR + 1.0 + f.x), x2 = tentArea(PAIR + 2.0 + f.x);
  vec4 y0 = tentArea(PAIR + f.y), y1 = tentArea(PAIR + 1.0 + f.y), y2 = tentArea(PAIR + 2.0 + f.y);
  vec4 wx = x2 - x0, wy = y2 - y0;
  // One bilinear sample between the centres of two texels gives both with the right weights.
  vec4 px = (corner.x + PAIR + 0.5 + (x2 - x1) / max(wx, 1e-5)) / size, py = (corner.y + PAIR + 0.5 + (y2 - y1) / max(wy, 1e-5)) / size;
  float s = 0.0;
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) s += wx[i] * wy[j] * textureLod(uShadowMap, vec3(px[i], py[j], c.z), 0.0);
  return s;
}

/** Tangent, bitangent and normal, for a normal map that is sampled at `uv`. */
mat3 tangentFrame(vec2 uv) {
#ifdef HAS_NORMAL
  vec3 n = vNormal;
#else
  vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
#endif
#if defined(HAS_NORMAL) && defined(HAS_TANGENT)
  // MikkTSpace: the interpolated vectors are used as they are, because normal maps are baked against exactly this basis.
  mat3 f = mat3(vTangent.xyz, cross(n, vTangent.xyz) * vTangent.w, n);
#else
  // From screen-space derivatives. The v axis of glTF runs down the picture and normal maps store +y upwards.
  n = normalize(n);
  vec2 ux = dFdx(uv), uy = dFdy(uv);
  vec3 px = dFdx(vWorld), py = dFdy(vWorld);
  float s = sign(ux.x * uy.y - uy.x * ux.y);
  vec3 du = (uy.y * px - ux.y * py) * s, dv = (ux.x * py - uy.x * px) * s;
  vec3 t = du - n * dot(n, du);
  if (dot(t, t) <= 1e-6 * dot(du, du)) t = cross(n, abs(n.x) < 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0));
  t = normalize(t);
  vec3 b = cross(n, t);
  if (dot(b, dv) > 0.0) b = -b;
  mat3 f = mat3(t, b, n);
#endif
#ifdef HAS_NORMAL
  if (!gl_FrontFacing) f *= -1.0;
#endif
  return f;
}

vec3 mappedNormal(mat3 frame, vec3 texel, float scale) {
  return normalize(frame * normalize((texel * 2.0 - 1.0) * vec3(scale, scale, 1.0)));
}

vec3 irradiance(vec3 n) { return irradianceSh(uEnvRotation * n, uSh) * uEnvIntensity / PI; }
vec3 radiance(vec3 r, float roughness) { return textureLod(uEnvMap, uEnvRotation * r, roughness * (uEnvLevels - 1.0)).rgb * uEnvIntensity; }

#ifdef PLANAR
uniform sampler2D uMirror;       // the scene mirrored in the mean plane of this surface, with mip levels
uniform mat4 uMirrorViewProj;
uniform vec4 uMirrorPlane;       // normal, offset
/** What a nearly flat surface reflects along r. The reflected things are taken to be as far from the surface as the eye is. */
vec3 planar(vec3 r, float roughness) {
  vec3 up = uMirrorPlane.xyz;
  // Steep waves point below the surface, where nothing was drawn.
  r = normalize(r + up * max(0.0, 0.02 - dot(r, up)));
  vec3 p = vWorld - up * (dot(up, vWorld) - uMirrorPlane.w);
  vec4 q = uMirrorViewProj * vec4(p + r * distance(uCamera, p), 1.0);
  vec2 uv = q.xy / q.w * 0.5 + 0.5;
  vec4 c = textureLod(uMirror, uv, roughness * 8.0);
  // Display-referred colours of unlit materials would be far too bright as light.
  vec3 seen = mix(min(c.rgb, vec3(1.0)), c.rgb, c.a);
  vec2 edge = min(uv, 1.0 - uv);
  return mix(radiance(r, roughness), seen, clamp(1.0 + 20.0 * min(edge.x, edge.y), 0.0, 1.0));
}
#endif

/** Split-sum Fresnel with the multiple-scattering term of Fdez-Aguera. */
vec3 environmentFresnel(vec3 f0, float weight, float nv, float roughness, vec2 ab) {
  vec3 ks = f0 + (max(vec3(1.0 - roughness), f0) - f0) * pow(1.0 - nv, 5.0);
  vec3 single = weight * (ks * ab.x + ab.y);
  float ems = 1.0 - (ab.x + ab.y);
  vec3 favg = weight * (f0 + (1.0 - f0) / 21.0);
  return single + ems * single * favg / (1.0 - favg * ems);
}
#endif

/** Things in front of an avatar that the view follows make room for it, with a soft edge of single pixels. */
bool hides() {
  vec3 d = vWorld - uCamera, ahead = uReveal[1];
  float far = uReveal[2].x, t = dot(d, ahead);
  if (t > far - 0.25) return false;
  // Where the line of sight passes the avatar, sideways and up from its middle. The ground in front of its feet stays.
  vec3 q = uCamera + d * (far / max(t, 0.01)) - uReveal[0];
  float up = dot(q, normalize(vec3(0.0, 1.0, 0.0) - ahead * ahead.y));
  vec2 e = vec2(sqrt(max(0.0, dot(q, q) - up * up)) / 0.75, up / (up > 0.0 ? 1.25 : 0.85));
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  return smoothstep(0.7, 1.0, length(e)) < noise + 0.004;
}

void main() {
  vec4 base = uBaseColor * vColor;
#ifdef BASE_TEX
  base *= TEXEL(BaseTex);
#endif
#ifndef ALPHA_BLEND
#ifndef ALPHA_MASK
  base.a = 1.0;
#endif
#endif
  vec3 emissive = uEmissive;
#ifdef EMISSIVE_TEX
  emissive *= TEXEL(EmissiveTex).rgb;
#endif

#ifdef UNLIT
#ifdef ALPHA_MASK
  if (base.a < uAlphaCutoff) discard;
  base.a = 1.0;
#endif
#ifdef PLAIN
  // Points and lines without normals: base colour plus emission (glTF 2.0, 3.7.2.1).
  outColor = vec4((base.rgb + emissive) * base.a, base.a);
#else
  // KHR_materials_unlit: tone mapping must not change the colour, so it is undone in advance.
  // Opaque pixels are marked with an alpha of 0, which keeps them out of the bloom.
#ifdef ALPHA_BLEND
  outColor = vec4(toneNeutralInverse(base.rgb) / uExposure * base.a, base.a);
#else
  outColor = vec4(toneNeutralInverse(base.rgb) / uExposure, 0.0);
#endif
#endif
#else
  // ---------------------------------------------------------------- material
  float metallic = uParams.x;
  float roughness = uParams.y;
#ifdef MR_TEX
  vec4 mr = TEXEL(MrTex);
  metallic *= mr.b;
  roughness *= mr.g;
#endif
  vec3 f0 = vec3(sq((uIor - 1.0) / (uIor + 1.0)));
  float weight = 1.0;
#ifdef SPECULAR
  vec4 specular = uSpecular;
#ifdef SPECULAR_TEX
  specular.a *= TEXEL(SpecularTex).a;
#endif
#ifdef SPECULAR_COLOR_TEX
  specular.rgb *= TEXEL(SpecularColorTex).rgb;
#endif
  f0 = min(f0 * specular.rgb, vec3(1.0));
  weight = specular.a;
#endif
#ifdef SPEC_GLOSS
  vec4 sg = uSpecGloss;
#ifdef SPEC_GLOSS_TEX
  sg *= TEXEL(SpecGlossTex);
#endif
  f0 = sg.rgb;
  metallic = 0.0;
  roughness = 1.0 - sg.a;
#endif
  metallic = clamp(metallic, 0.0, 1.0);
  roughness = clamp(roughness, 0.0, 1.0);
  // Punctual lights have no size: a small minimum keeps the highlight of a polished surface visible.
  float a = max(roughness * roughness, 0.002);

  vec3 v = normalize(uCamera - vWorld);
#ifdef NORMAL_TEX
  mat3 frame = tangentFrame(UV(NormalTex));
  vec3 ng = normalize(frame[2]);
  vec3 n = mappedNormal(frame, TEXEL(NormalTex).xyz, uParams.z);
#else
  mat3 frame = tangentFrame(vUv.xy);
  vec3 ng = normalize(frame[2]);
  vec3 n = ng;
#endif
  float nv = clamp(dot(n, v), 1e-4, 1.0);

#ifdef ANISOTROPY
  vec2 direction = vec2(1.0, 0.0);
  float strength = uAnisotropy.z;
#ifdef ANISOTROPY_TEX
  vec3 an = TEXEL(AnisotropyTex).xyz;
  direction = an.xy * 2.0 - 1.0;
  strength *= an.z;
#endif
  strength = clamp(strength, 0.0, 1.0);
  direction = mat2(uAnisotropy.x, uAnisotropy.y, -uAnisotropy.y, uAnisotropy.x) * direction;
  vec3 at = normalize(normalize(frame[0]) * direction.x + normalize(frame[1]) * direction.y);
  vec3 ab_ = cross(ng, at);
#endif

#ifdef CLEARCOAT
  float coat = uClearcoat.x;
  float coatRoughness = uClearcoat.y;
  vec3 nc = ng;
#ifdef CLEARCOAT_TEX
  coat *= TEXEL(ClearcoatTex).r;
#endif
#ifdef CLEARCOAT_ROUGHNESS_TEX
  coatRoughness *= TEXEL(ClearcoatRoughnessTex).g;
#endif
#ifdef CLEARCOAT_NORMAL_TEX
  nc = mappedNormal(tangentFrame(UV(ClearcoatNormalTex)), TEXEL(ClearcoatNormalTex).xyz, uClearcoat.z);
#endif
  coatRoughness = clamp(coatRoughness, 0.0, 1.0);
  float coatNv = clamp(dot(nc, v), 0.0, 1.0);
  float coatF = coat * schlick(vec3(0.04), vec3(1.0), coatNv).x;
#endif

#ifdef SHEEN
  vec3 sheenColor = uSheen.rgb;
  float sheenRoughness = uSheen.a;
#ifdef SHEEN_COLOR_TEX
  sheenColor *= TEXEL(SheenColorTex).rgb;
#endif
#ifdef SHEEN_ROUGHNESS_TEX
  sheenRoughness *= TEXEL(SheenRoughnessTex).a;
#endif
  sheenRoughness = clamp(sheenRoughness, 0.07, 1.0);
  float sheenAlpha = sheenRoughness * sheenRoughness;
  float sheenAlbedo = texture(uBrdfLut, vec2(nv, sheenRoughness)).b;
#endif

  float thickness = 0.0;
  vec4 volume = vec4(1.0, 1.0, 1.0, 0.0);
#ifdef VOLUME
  volume = uVolume;
  thickness = uThickness;
#ifdef THICKNESS_TEX
  thickness *= TEXEL(ThicknessTex).g;
#endif
#endif
  vec3 scale = vec3(length(uModel[0].xyz), length(uModel[1].xyz), length(uModel[2].xyz));

#ifdef TRANSMISSION
  float transmission = uTransmission;
#ifdef TRANSMISSION_TEX
  transmission *= TEXEL(TransmissionTex).r;
#endif
#endif
#ifdef DIFFUSE_TRANSMISSION
  vec4 through = uDiffuseTransmission;
#ifdef DIFFUSE_TRANSMISSION_TEX
  through.a *= TEXEL(DiffuseTransmissionTex).a;
#endif
#ifdef DIFFUSE_TRANSMISSION_COLOR_TEX
  through.rgb *= TEXEL(DiffuseTransmissionColorTex).rgb;
#endif
  float throughPath = thickness * (scale.x + scale.y + scale.z) / 3.0;
#endif

#ifdef IRIDESCENCE
  float film = uIridescence.x;
  float filmThickness = uIridescence.w;
#ifdef IRIDESCENCE_TEX
  film *= TEXEL(IridescenceTex).r;
#endif
#ifdef IRIDESCENCE_THICKNESS_TEX
  filmThickness = mix(uIridescence.z, uIridescence.w, TEXEL(IridescenceThicknessTex).g);
#endif
  if (filmThickness <= 0.0) film = 0.0;
  vec3 filmDielectric = iridescence(uIridescence.y, nv, filmThickness, f0);
  vec3 filmMetal = iridescence(uIridescence.y, nv, filmThickness, base.rgb);
#endif

  // ---------------------------------------------------------------- image-based light
  vec3 diffuse = irradiance(n) * base.rgb;
#ifdef DIFFUSE_TRANSMISSION
  diffuse = mix(diffuse, absorb(irradiance(-n) * through.rgb, throughPath, volume.rgb, volume.a), through.a);
#endif
#ifdef TRANSMISSION
  {
    vec3 behind = vec3(0.0);
    float path = 0.0;
    float levels = log2(float(textureSize(uScene, 0).x));
#ifdef DISPERSION
    float spread = (uIor - 1.0) * 0.025 * uDispersion;
    for (int i = 0; i < 3; i++) {
      float ior = uIor + spread * float(i - 1);
      vec3 ray = refractedRay(n, v, thickness, ior, scale);
      vec4 clip = uViewProj * vec4(vWorld + ray, 1.0);
      behind[i] = textureLod(uScene, clip.xy / clip.w * 0.5 + 0.5, levels * refractedRoughness(roughness, ior))[i];
      if (i == 1) path = length(ray);
    }
#else
    vec3 ray = refractedRay(n, v, thickness, uIor, scale);
    vec4 clip = uViewProj * vec4(vWorld + ray, 1.0);
    behind = textureLod(uScene, clip.xy / clip.w * 0.5 + 0.5, levels * refractedRoughness(roughness, uIor)).rgb;
    path = length(ray);
#endif
    diffuse = mix(diffuse, absorb(behind, path, volume.rgb, volume.a) * base.rgb, transmission);
  }
#endif

#ifdef ANISOTROPY
  // Bend the reflection towards the direction in which the highlight is stretched.
  float bend = sq(sq(1.0 - strength * (1.0 - roughness)));
  vec3 mirror = reflect(-v, normalize(mix(cross(cross(ab_, v), ab_), n, bend)));
#else
  vec3 mirror = reflect(-v, n);
#endif
#ifdef PLANAR
  vec3 reflected = planar(mirror, roughness);
#else
  vec3 reflected = radiance(mirror, roughness);
#endif
  vec2 ab = texture(uBrdfLut, vec2(nv, roughness)).rg;
  vec3 metalPart = environmentFresnel(base.rgb, 1.0, nv, roughness, ab) * reflected;
  vec3 dielectricPart = mix(diffuse, reflected, environmentFresnel(f0, weight, nv, roughness, ab));
#ifdef IRIDESCENCE
  metalPart = mix(metalPart, reflected * filmMetal, film);
  dielectricPart = mix(dielectricPart, mixColored(diffuse, reflected, filmDielectric), film);
#endif
  vec3 color = mix(dielectricPart, metalPart, metallic);
#ifdef SHEEN
  color = color * (1.0 - max3(sheenColor) * sheenAlbedo) + sheenColor * sheenAlbedo * uEnvIntensity * textureLod(uSheenMap, uEnvRotation * reflect(-v, n), sheenRoughness * (uEnvLevels - 1.0)).rgb;
#endif
#ifdef CLEARCOAT
  color = mix(color, radiance(reflect(-v, nc), coatRoughness), coatF);
#endif
#ifdef OCCLUSION_TEX
  color *= 1.0 + uParams.w * (TEXEL(OcclusionTex).r - 1.0);
#endif

  // ---------------------------------------------------------------- punctual lights
  for (int i = 0; i < uLightCount; i++) {
    Light light = uLights[i];
    int type = int(light.position.w);
    vec3 l = -light.direction.xyz;
    vec3 toLight = l;
    float att = 1.0;
    if (type != 0) {
      toLight = light.position.xyz - vWorld;
      float dist2 = max(dot(toLight, toLight), 1e-6);
      l = toLight * inversesqrt(dist2);
      att = 1.0 / dist2;
      float range = light.direction.w;
      if (range > 0.0) { float r = dist2 / (range * range); att *= clamp(1.0 - r * r, 0.0, 1.0); }
      if (type == 2) { float c = clamp(dot(-l, light.direction.xyz) * light.cone.x + light.cone.y, 0.0, 1.0); att *= c * c; }
    }
    float nl = clamp(dot(n, l), 0.0, 1.0);
#if !defined(TRANSMISSION) && !defined(DIFFUSE_TRANSMISSION) && !defined(CLEARCOAT)
    if (nl <= 0.0) continue;
#endif
    if (att <= 0.0) continue;
    if (i == uShadowLight) att *= shadow(vWorld, ng, nl);
    vec3 power = light.color.rgb * att;
    vec3 h = l + v;
    float len = length(h);
    h = len > 1e-5 ? h / len : n;
    float nh = clamp(dot(n, h), 0.0, 1.0), vh = clamp(dot(v, h), 0.0, 1.0);

    vec3 lit = power * nl * base.rgb / PI;
#ifdef DIFFUSE_TRANSMISSION
    lit *= 1.0 - through.a;
#endif
#ifdef TRANSMISSION
    lit *= 1.0 - transmission;
#endif
#ifdef ANISOTROPY
    vec3 glint = power * nl * ggxAnisotropic(a, strength, n, v, l, h, at, ab_);
#else
    vec3 glint = power * nl * distributionGgx(nh, a) * visibilityGgx(nl, nv, a);
#endif
    vec3 lm = schlick(base.rgb, vec3(1.0), vh) * glint;
    vec3 ld = mix(lit, glint, schlick(f0 * weight, vec3(weight), vh));
#ifdef IRIDESCENCE
    lm = mix(lm, glint * filmMetal, film);
    ld = mix(ld, mixColored(lit, glint, filmDielectric), film);
#endif
#if defined(TRANSMISSION) || defined(DIFFUSE_TRANSMISSION)
    // Light from behind leaves through the front face, so the view angle decides how much of it gets out.
    vec3 exitance = 1.0 - schlick(f0 * weight, vec3(weight), nv);
#endif
#ifdef DIFFUSE_TRANSMISSION
    float share = through.a;
#ifdef TRANSMISSION
    share *= 1.0 - transmission;
#endif
    ld += absorb(power * clamp(-dot(n, l), 0.0, 1.0) * through.rgb / PI, throughPath, volume.rgb, volume.a) * share * exitance;
#endif
#ifdef TRANSMISSION
    {
      vec3 ray = refractedRay(n, v, thickness, uIor, scale);
      vec3 l2 = type == 0 ? l : normalize(toLight - ray);
      vec3 passed = power * base.rgb * transmittedGgx(n, v, l2, max(refractedRoughness(a, uIor), 0.002));
      ld += absorb(passed, length(ray), volume.rgb, volume.a) * transmission * exitance;
    }
#endif
    vec3 sum = mix(ld, lm, metallic);
#ifdef SHEEN
    float dimmed = 1.0 - max3(sheenColor) * max(sheenAlbedo, texture(uBrdfLut, vec2(nl, sheenRoughness)).b);
    sum = sum * dimmed + power * nl * sheenColor * distributionCharlie(nh, sheenAlpha) * visibilitySheen(nl, nv, sheenAlpha);
#endif
#ifdef CLEARCOAT
    float ca = max(coatRoughness * coatRoughness, 0.002);
    float cl = clamp(dot(nc, l), 0.0, 1.0);
    sum = mix(sum, power * cl * distributionGgx(clamp(dot(nc, h), 0.0, 1.0), ca) * visibilityGgx(cl, max(coatNv, 1e-4), ca), coatF);
#endif
    color += sum;
  }

#ifdef CLEARCOAT
  emissive *= 1.0 - coatF;
#endif
  color += emissive;
#ifdef ALPHA_MASK
  // After all derivatives have been taken, so that they stay defined at the edges.
  if (base.a < uAlphaCutoff) discard;
  base.a = 1.0;
#endif
#ifndef SKIN
  if (uReveal[2].x > 0.0 && hides()) discard;
#endif
  outColor = vec4(color * base.a, base.a);
#endif
}
