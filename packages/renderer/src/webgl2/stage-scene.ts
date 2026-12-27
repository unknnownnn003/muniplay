import { RenderTarget } from './render-target.js';
import type { AssetImageSource, StageSceneAsset, StageSceneMetadata, StageSceneSprite } from '../types.js';
import { SETUP_WAIT, setupFrames } from '../hud/flow.js';
import { offsetHalfPixel } from '../math.js';
import { createShaderProgram, EFFECT_FRAGMENT } from './shaders.js';
import { MIXED_BATCH, SPRITE_BATCH, StageEmitterBatch } from './stage-emitter-batch.js';
import { StagePost } from './stage-post.js';
import { StageTonemapPass } from './stage-tonemap.js';
import { POSE_TEXELS, SLOT_TEXELS, STAGE_DATA_WIDTH, StageGraph, StageMapCamera, turnSine, type StageLightMap } from './stage-graph.js';

const SMALL_SIZE = 256;
const LARGE_SIZE = 1024;
const SAMPLING_LAYERS = 128 + 24; // 7-bit small index, at most 24 large layers
const VERTEX_STRIDE = 52;
const NO_POINTS: NonNullable<StageSceneMetadata['points']> = [];

/**
 * Frames (60 fps) a stage has been running when the song starts. The arcade starts the stage while
 * the song loads, so it varies: drifting objects in footage of two songs give 376 and 462.
 */
export const STAGE_LEAD_FRAMES = 420;

const STAGE_VS = `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in uint aFlags;
layout(location = 3) in vec4 aUv;
layout(location = 4) in vec4 aColor;
layout(location = 5) in uvec4 aJoints;
layout(location = 6) in vec4 aWeights;
layout(location = 7) in uint aSlot;
layout(location = 8) in uvec2 aLayers;

uniform mat4 uViewProj;
uniform highp sampler2D uData;
uniform int uSlotBase;
uniform ivec3 uInsert; // appended image layer, screen coordinates, additive
uniform vec4 uInsertTint;
uniform vec3 uCameraPos;
uniform vec4 uFogParams; // far, visibility per unit, most and least visibility
uniform vec3 uWindReach;
uniform vec3 uWindSpan;
uniform vec3 uWindSlow; // phases
uniform vec3 uWindFast;

#ifdef MIRROR
out vec4 vScreen;
uniform vec2 uRasterOffset;
#endif
#if defined(MIRROR) || defined(CASTER)
uniform vec2 uMapOffset;
#endif
out vec4 vUv;
out vec2 vNormalUv;
out vec4 vColor;
out vec3 vNormal;
out vec3 vWorld;
flat out ivec3 vFlags; // flags, base layer, second layer
flat out vec4 vSpecular; // colour, exponent
flat out float vRim;
flat out float vAlphaRef;
flat out ivec4 vMaps; // normal map and environment map (layer + 1), environment weighed by the mask's alpha
flat out vec4 vEmissive; // w: signed layer + 1, negative for UV1
flat out vec3 vEdge; // scale, bias, power
out float vClear; // the game computes fog per vertex, which matters on long triangles

vec4 fetchData(int i) {
  return texelFetch(uData, ivec2(i % ${STAGE_DATA_WIDTH}, i / ${STAGE_DATA_WIDTH}), 0);
}

void main() {
  if (aSlot == 65535u) {
    vFlags = ivec3(-1, uInsert.x, uInsert.z);
    vUv = aUv;
    vColor = aColor * uInsertTint;
    gl_Position = uInsert.y == 1 ? vec4(aPos.xy, -1.0, 1.0) : uViewProj * vec4(aPos, 1.0);
    return;
  }
  vec4 r0 = vec4(0.0), r1 = vec4(0.0), r2 = vec4(0.0);
  for (int k = 0; k < 4; k++) {
    float w = aWeights[k];
    if (w == 0.0) continue;
    int i = int(aJoints[k]) * ${POSE_TEXELS};
    r0 += w * fetchData(i);
    r1 += w * fetchData(i + 1);
    r2 += w * fetchData(i + 2);
  }
  vec4 local = vec4(aPos, 1.0);
  vec3 world = vec3(dot(r0, local), dot(r1, local), dot(r2, local));
  vec4 color = aColor;
  int slot = uSlotBase + int(aSlot) * ${SLOT_TEXELS};
  vec4 edge = fetchData(slot + 6);
  if (edge.w > 0.5) {
    float phase = (world.x / uWindSpan.x) * (world.y / uWindSpan.y) * (world.z / uWindSpan.z);
    world += uWindReach * (1.0 - aColor.r) * (sin(uWindSlow + phase) + sin(uWindFast + phase) - 1.0);
    color.rgb = vec3(1.0);
  }
  // DefaultVSFunc.h transforms normals with the same linear part as positions, even under uneven scale.
  vec3 normal = vec3(dot(r0.xyz, aNormal), dot(r1.xyz, aNormal), dot(r2.xyz, aNormal));
  vec4 offset = fetchData(slot + 1);
  int flags = int(aFlags);
  vFlags = ivec3(flags, edge.w < 0.0 ? int(-edge.w) - 1 : int(aLayers.x), int(aLayers.y));
  vec4 maps = fetchData(slot + 7);
  if ((flags & 6) == 4) offset.zw = maps.xy;
  vNormalUv = aUv.xy + maps.zw;
  vUv = aUv + offset;
  vec4 tint = fetchData(slot);
  vColor = color * tint;
  vNormal = normal;
  vWorld = world;
  vSpecular = fetchData(slot + 2);
  vec4 surface = fetchData(slot + 3);
  vRim = surface.x;
  vAlphaRef = surface.w;
  vColor.rgb *= surface.z;
  vMaps = ivec4(fetchData(slot + 4));
  vEmissive = fetchData(slot + 5);
  vEdge = edge.xyz;
  vClear = clamp((uFogParams.x - length(uCameraPos - world)) * uFogParams.y + uFogParams.w, uFogParams.w, uFogParams.z);
  gl_Position = uViewProj * vec4(world, 1.0);
#ifdef MIRROR
  vScreen = gl_Position;
  vScreen.xy -= uRasterOffset * vScreen.w;
#endif
#if defined(MIRROR) || defined(CASTER)
  gl_Position.xy += uMapOffset * gl_Position.w;
#endif
#ifndef CASTER
  if (surface.y > 0.5) gl_Position.z = -gl_Position.w;
#endif
  if (tint.a < 0.0) gl_Position = vec4(2.0, 0.0, 0.0, 1.0);
}
`;

const STAGE_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;
in vec4 vUv;
in vec2 vNormalUv;
in vec4 vColor;
in vec3 vNormal;
in vec3 vWorld;
flat in ivec3 vFlags;
flat in vec4 vSpecular;
flat in float vRim;
flat in float vAlphaRef;
flat in ivec4 vMaps; // normal, environment, mask alpha, lights of the group
flat in vec4 vEmissive;
flat in vec3 vEdge;
in float vClear;

uniform sampler2DArray uInsertedImage;
uniform sampler2DArray uSmall;
uniform sampler2DArray uLarge;
uniform vec4 uSampling[${SAMPLING_LAYERS}]; // tile size, bias, last mip + packed address modes
uniform mat4 uView;
uniform vec3 uAmbient;
uniform int uLightCount;
uniform vec3 uLightDir[4];
uniform vec3 uLightColor[4];
uniform vec3 uLightSpecular[4];
uniform vec4 uLightGround[4]; // a: hemisphere light
uniform int uRimCount;
uniform vec4 uRim[2];
uniform vec3 uCameraPos;
uniform int uPointCount;
uniform vec3 uPointSpecular[2];
uniform vec4 uPointPos[2]; // w: distance where the light ends
uniform vec4 uPointColor[2]; // w: falloff per unit
uniform vec3 uFogColor;
uniform bool uPremultiply;
#ifdef MIRROR
in vec4 vScreen;
uniform bool uCapture;
uniform bool uClip;
uniform vec4 uPlane;
uniform vec4 uMirrorColor; // RGB and refractive factor
uniform highp sampler2D uMirror;
#endif
#ifdef CASTER
uniform vec3 uBias; // constant, slope, alpha threshold
#endif
#ifdef SHADOW
uniform mat4 uShadow0;
uniform mat4 uShadow1;
uniform highp sampler2DShadow uDepth0;
uniform highp sampler2DShadow uDepth1;
uniform vec3 uShadowDir;
uniform vec3 uShadowDiffuse;
uniform vec3 uShadowSpec;
uniform vec3 uShadowColor;
uniform bool uColorMode;

// DefaultPSFuncTex.h:522-573. EdgeHide=0 selects by the L1 distance, not by Z.
float visibility() {
  vec4 p = uShadow0 * vec4(vWorld, 1.0);
  if (abs(p.x) + abs(p.y) < abs(p.w)) return texture(uDepth0, p.xyz / p.w * 0.5 + 0.5);
  p = uShadow1 * vec4(vWorld, 1.0);
  if (abs(p.x) + abs(p.y) < abs(p.w)) return texture(uDepth1, p.xyz / p.w * 0.5 + 0.5);
  return 1.0;
}
#endif

out vec4 fragColor;

vec4 readLayer(vec2 texels, int layer, float lod) {
  float side = layer > 127 ? ${LARGE_SIZE}.0 : ${SMALL_SIZE}.0;
  vec3 coord = vec3(texels / side, float(layer & 127));
  return layer > 127 ? textureLod(uLarge, coord, lod) : textureLod(uSmall, coord, lod);
}

// Clamp to texel centres separately at each level of the trilinear blend.
vec4 edgeSample(vec2 xy, vec2 size, bvec2 bounded, int layer, float lod) {
  vec2 edge = min(0.5 * size, vec2(0.5 * exp2(lod)));
  return readLayer(mix(xy, clamp(xy, edge, size - edge), bounded), layer, lod);
}

vec4 sampleLayer(vec2 uv, int layer) {
  vec4 state = uSampling[layer];
  vec2 dx = dFdx(uv) * state.xy, dy = dFdy(uv) * state.xy;
  int mode = int(state.w) >> 4;
  float last = float(int(state.w) & 15);
  float lod = 0.0;
  if (last > 0.0) {
    float rho2 = max(dot(dx, dx), dot(dy, dy));
    lod = clamp(0.5 * log2(max(rho2, 1e-8)) + state.z, 0.0, last);
  }
  if (mode == 0) return readLayer(uv * state.xy, layer, lod);
  ivec2 wrap = ivec2(mode & 3, mode >> 2);
  vec2 mirrored = 1.0 - abs(mod(uv, 2.0) - 1.0);
  vec2 xy = mix(uv, mirrored, equal(wrap, ivec2(1))) * state.xy;
  bvec2 bounded = notEqual(wrap, ivec2(0));
  vec4 lo = edgeSample(xy, state.xy, bounded, layer, floor(lod));
  if (fract(lod) == 0.0) return lo;
  return mix(lo, edgeSample(xy, state.xy, bounded, layer, ceil(lod)), fract(lod));
}

// Tangent frame from the screen derivatives; the binormal runs against v.
vec3 bump(vec3 n, vec3 dx, vec3 dy, vec2 ux, vec2 uy) {
  float side = sign(ux.x * uy.y - uy.x * ux.y);
  vec3 t = (dx * uy.y - dy * ux.y) * side;
  t -= n * dot(n, t);
  vec3 b = (dx * uy.x - dy * ux.x) * side;
  b -= n * dot(n, b);
  float size = min(dot(t, t), dot(b, b));
  if (size < 1e-20) return n;
  vec3 m = sampleLayer(vNormalUv, vMaps.x - 1).xyz * 2.0 - 1.0;
  return normalize(normalize(t) * m.x + normalize(b) * m.y + n * m.z);
}

// DDS face orientation, with v increasing down the image.
vec3 sampleCubeFaces(vec3 r, int first) {
  vec3 a = abs(r);
  vec2 uv;
  int face;
  if (a.x >= a.y && a.x >= a.z) {
    face = r.x >= 0.0 ? 0 : 1;
    uv = vec2(-sign(r.x) * r.z, -r.y) / a.x;
  } else if (a.y >= a.z) {
    face = r.y >= 0.0 ? 2 : 3;
    uv = vec2(r.x, sign(r.y) * r.z) / a.y;
  } else {
    face = r.z >= 0.0 ? 4 : 5;
    uv = vec2(sign(r.z) * r.x, -r.y) / a.z;
  }
  return sampleLayer(uv * 0.5 + 0.5, first + face).rgb;
}

void main() {
  int flags = vFlags.x;
#ifdef CASTER
  float slope = max(abs(dFdx(gl_FragCoord.z)), abs(dFdy(gl_FragCoord.z)));
  float coverage = sampleLayer(vUv.xy, vFlags.y).a;
  if ((vMaps.w & 2048) == 0 || coverage < uBias.z) discard;
  // D3DRS_DEPTHBIAS is in normalized depth, unlike the units of polygonOffset.
  gl_FragDepth = clamp(gl_FragCoord.z + uBias.x + slope * uBias.y, 0.0, 1.0);
#else
  if (flags == -1) {
    vec4 c = texture(uInsertedImage, vec3(vUv.xy, float(vFlags.y))) * vColor;
    fragColor = vec4(c.rgb * c.a, vFlags.z != 0 ? 0.0 : c.a);
    return;
  }
  vec3 dx = dFdx(vWorld), dy = dFdy(vWorld);
  vec2 ux = dFdx(vUv.xy), uy = dFdy(vUv.xy);
#ifdef MIRROR
  if (uCapture) {
    if ((vMaps.w & 2048) == 0 || ((vMaps.w & 8192) == 0 && !gl_FrontFacing)) discard;
    if (uClip && dot(uPlane, vec4(vWorld, 1.0)) < 0.0) discard;
  }
#endif
  if ((flags & 128) != 0 && !gl_FrontFacing) discard;
  vec4 base = sampleLayer(vUv.xy, vFlags.y);
  vec4 second = sampleLayer(vUv.zw, vFlags.z);
  vec3 rgb = vColor.rgb;
  vec3 glow = vEmissive.rgb;
  if (vEmissive.w != 0.0) {
    vec2 uv = vEmissive.w < 0.0 ? vUv.zw : vUv.xy;
    glow += sampleLayer(uv, int(abs(vEmissive.w)) - 1).rgb;
  }
#ifdef SHADOW
  bool receives = (vMaps.w & 4096) != 0;
  float shadow = receives ? visibility() : 1.0;
  vec3 ratio = mix(uShadowColor, vec3(1.0), shadow);
  if ((flags & 1) == 0 && receives) rgb *= ratio;
#endif
  float edge = 0.0;
  if ((flags & 1) != 0) {
    vec3 n = normalize(vNormal);
    if (vMaps.x > 0) n = bump(n, dx, dy, ux, uy);
    vec3 light = (vMaps.w & 256) != 0 ? uAmbient : vec3((vMaps.w & 1024) != 0 ? 1.0 : 0.0);
    vec3 toEye = normalize(uCameraPos - vWorld);
    vec3 shiny = vSpecular.rgb * ((flags & 6) == 4 ? second.rgb : vec3(1.0));
    if (vMaps.z < 0) shiny *= sampleLayer(vUv.xy, -1 - vMaps.z).rgb;
#ifdef SHADOW
    vec3 emission = glow;
    glow = vec3(0.0);
#endif
    for (int i = 0; i < uLightCount; i++) {
      if ((vMaps.w & 1 << i) == 0) continue;
      float lambert = dot(n, uLightDir[i]);
      if (uLightGround[i].a > 0.5) {
        light += mix(uLightGround[i].rgb, uLightColor[i], lambert * 0.5 + 0.5);
        continue;
      }
      if (lambert <= 0.0) continue;
      light += lambert * uLightColor[i];
      if (vSpecular.a > 0.0) {
        float shine = max(dot(n, normalize(uLightDir[i] + toEye)), 0.0);
        glow += pow(shine, vSpecular.a) * uLightSpecular[i] * shiny;
      }
    }
#ifdef SHADOW
    // DefaultPSFuncLight.h:266-315. Mode 1 also tints accumulated ambient
    // and parallel terms. Emission, point lights, rims and maps come later.
    if (receives) {
      float lambert = max(dot(n, uShadowDir), 0.0);
      float spec = lambert > 0.0 ? pow(max(dot(n, normalize(uShadowDir + toEye)), 0.0), vSpecular.a) : 0.0;
      if (uColorMode) {
        light = (light + lambert * uShadowDiffuse) * ratio;
        glow = (glow + spec * uShadowSpec * shiny) * ratio;
      } else {
        light += mix(uShadowColor, uShadowDiffuse, clamp(shadow * lambert, 0.0, 1.0));
        glow += mix(uShadowColor, uShadowSpec, clamp(shadow * spec, 0.0, 1.0)) * shiny;
      }
    }
    glow += emission;
#endif
    for (int i = 0; i < uPointCount; i++) {
      if ((vMaps.w & 64 << i) == 0) continue;
      vec3 to = uPointPos[i].xyz - vWorld;
      float dist = length(to);
      if (dist == 0.0) continue;
      vec3 dir = to / dist;
      float lambert = dot(n, dir);
      if (lambert <= 0.0) continue;
      float attn = clamp((uPointPos[i].w - dist) * uPointColor[i].w, 0.0, 1.0);
      light += lambert * uPointColor[i].rgb * attn;
      if (vSpecular.a > 0.0) {
        float shine = max(dot(n, normalize(dir + toEye)), 0.0);
        glow += pow(shine, vSpecular.a) * uPointSpecular[i] * shiny * attn;
      }
    }
    rgb *= light;
#ifdef MIRROR
    if (!uCapture && (vMaps.w & 4096) != 0 && vMaps.y != 0) {
      float mask = vMaps.z > 0 && (flags & 6) == 4 ? second.a : dot(shiny, vec3(0.299, 0.587, 0.114));
      vec2 uv = vScreen.xy / vScreen.w * 0.5 + 0.5;
      vec3 delta = reflect(toEye, n) - reflect(toEye, uPlane.xyz);
      // The FBO is bottom-up. Convert the Cg downward screen displacement once.
      uv += tan(delta.zx) * vec2(1.0, -1.0) * uMirrorColor.w;
      glow += texture(uMirror, uv).rgb * uMirrorColor.rgb * mask;
    } else
#endif
    if (vMaps.y < 0) {
      float mask = vMaps.z > 0 && (flags & 6) == 4 ? second.a : dot(shiny, vec3(0.299, 0.587, 0.114));
      glow += sampleCubeFaces(reflect(-toEye, n), -vMaps.y - 1) * mask;
    } else if (vMaps.y > 0) {
      float mask = vMaps.z > 0 && (flags & 6) == 4 ? second.a : dot(shiny, vec3(0.299, 0.587, 0.114));
      glow += sampleLayer((mat3(uView) * n).xy * 0.5 + 0.5, vMaps.y - 1).rgb * mask;
    }
    float facing = clamp(abs(dot(n, toEye)), 0.0, 1.0);
    for (int i = 0; i < uRimCount; i++) if ((vMaps.w & 16 << i) != 0) glow += pow(1.0 - facing, uRim[i].a) * uRim[i].rgb * vRim;
    if (vEdge.z > 0.0) edge = pow(1.0 - facing, vEdge.z) * vEdge.x + vEdge.y;
  }
  float alpha = clamp(vColor.a * base.a - edge, 0.0, 1.0);
  if ((flags & 16) != 0 && base.a < vAlphaRef) discard;
  // The second texture multiplies the first, adds to it or covers it by its own alpha; alone, flag 4 marks a highlight mask.
  if ((flags & 6) == 6) base.rgb *= second.rgb;
  else if ((flags & 10) == 10) base.rgb += second.rgb;
  else if ((flags & 2) != 0) base.rgb = mix(base.rgb, second.rgb, second.a);
  rgb *= base.rgb;
  rgb += glow;
  if ((flags & 32) != 0 && (vMaps.w & 512) != 0) rgb = mix(uFogColor, rgb, vClear);
  // Alpha blended and additive surfaces share a draw call: premultiplied, the latter without coverage.
  if (uPremultiply) fragColor = vec4(rgb * alpha, (flags & 64) != 0 ? 0.0 : alpha);
  else fragColor = vec4(rgb, alpha);
#endif
}
`;

const GLOW_HEIGHT = 270;

const SPRITE_VS = `#version 300 es
precision highp float;
uniform mat4 uCorners[${SPRITE_BATCH}]; // NDC xy + uv per corner
uniform vec4 uColor[${SPRITE_BATCH}];
uniform int uLayer[${SPRITE_BATCH}];
out vec3 vUv;
flat out vec4 vColor;
void main() {
  vec4 c = uCorners[gl_InstanceID][gl_VertexID];
  vUv = vec3(c.zw, float(uLayer[gl_InstanceID]));
  vColor = uColor[gl_InstanceID];
  gl_Position = vec4(c.xy, 0.0, 1.0);
}
`;

const SPRITE_FS = `#version 300 es
precision highp float;
in vec3 vUv;
flat in vec4 vColor;
uniform lowp sampler2DArray uImage;
out vec4 fragColor;
void main() {
  fragColor = texture(uImage, vUv) * vColor;
}
`;

const FILTER_VS = `#version 300 es
void main() {
  gl_Position = vec4(float((gl_VertexID & 1) << 2) - 1.0, float((gl_VertexID & 2) << 1) - 1.0, 0.0, 1.0);
}
`;

const TONE = `
uniform vec4 uTone; // brightness, contrast, gamma, power
uniform vec4 uMono; // monochrome tint, saturation
vec3 tone(vec3 c) {
  c = pow(max(pow(max(c, 0.0) + 1.0, vec3(uTone.w)) - 1.0, 0.0), vec3(uTone.z)) + uTone.x - 0.5;
  c = max(c * uTone.y + 0.5, 0.0);
  return mix(uMono.rgb * dot(c, vec3(0.299, 0.587, 0.114)), c, uMono.a);
}
`;

/** Quarter of a 1080p picture, after the colour filter when that runs first. */
const GLOW_SOURCE_FS = `#version 300 es
precision highp float;
uniform sampler2D uImage;
uniform vec2 uSize;
uniform bool uToneFirst;
out vec4 fragColor;
${TONE}
void main() {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    vec2 at = gl_FragCoord.xy + vec2(float(i & 1), float(i >> 1)) * 0.5 - 0.25;
    vec3 c = texture(uImage, at / uSize).rgb;
    sum += uToneFirst ? tone(c) : c;
  }
  fragColor = vec4(sum * 0.25, 1.0);
}
`;

/** Wide part of the glow: a sixteenth of the picture above twice the threshold, blurred over 5x5 texels. */
const GLOW_WIDE_FS = `#version 300 es
precision highp float;
uniform sampler2D uImage;
uniform float uRange;
out vec4 fragColor;
const float W[3] = float[3](0.402620, 0.244201, 0.054489);
void main() {
  vec2 size = vec2(textureSize(uImage, 0));
  vec3 sum = vec3(0.0);
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 at = (gl_FragCoord.xy + vec2(x, y)) * 4.0;
    if (any(lessThan(at, vec2(0.0))) || any(greaterThan(at, size))) continue;
    vec3 c = texture(uImage, (at + vec2(-1.0, -1.0)) / size).rgb + texture(uImage, (at + vec2(1.0, -1.0)) / size).rgb
      + texture(uImage, (at + vec2(-1.0, 1.0)) / size).rgb + texture(uImage, (at + vec2(1.0, 1.0)) / size).rgb;
    sum += W[abs(x)] * W[abs(y)] * max(c * 0.25 - 2.0 * uRange, 0.0);
  }
  fragColor = vec4(sum, 1.0);
}
`;

/** Blurred light above the threshold plus four star arms; both are finished here so that one lookup adds them. */
const GLOW_FS = `#version 300 es
precision highp float;
uniform sampler2D uImage;
uniform sampler2D uWide;
uniform vec2 uGlow; // threshold, intensity
uniform vec4 uStar; // threshold, intensity, first arm (radians), length in texels
uniform float uStarWeight[8];
out vec4 fragColor;
const float W[3] = float[3](0.402620, 0.244201, 0.054489);
vec3 star(vec2 at, vec2 size) {
  if (any(lessThan(at, vec2(0.0))) || any(greaterThan(at, size))) return vec3(0.0);
  return max(textureLod(uImage, at / size, 0.0).rgb - uStar.x, 0.0);
}
void main() {
  ivec2 last = textureSize(uImage, 0) - 1;
  vec2 size = vec2(last + 1);
  ivec2 here = ivec2(gl_FragCoord.xy);
  vec3 sum = vec3(0.0);
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    ivec2 at = here + ivec2(x, y);
    if (any(lessThan(at, ivec2(0))) || any(greaterThan(at, last))) continue;
    vec3 c = max(texelFetch(uImage, at, 0).rgb - uGlow.x, textureLod(uWide, (vec2(at) + 0.5) / size, 0.0).rgb);
    sum += W[abs(x)] * W[abs(y)] * max(c, 0.0);
  }
  sum *= uGlow.y;
  if (uStar.w == 0.0) {
    float all = 0.0;
    for (int k = 0; k < 8; k++) all += uStarWeight[k];
    sum += 4.0 * all * uStar.y * star(gl_FragCoord.xy, size);
  } else if (uStar.y > 0.0) {
    for (int arm = 0; arm < 4; arm++) {
      float angle = uStar.z + float(arm) * 1.5707963;
      vec2 step1 = vec2(sin(angle), cos(angle)) * uStar.w;
      for (int k = 0; k < 7; k++) for (int j = 0; j < 8; j++) {
        sum += star(gl_FragCoord.xy - step1 * float(k * 8 + j), size) * uStarWeight[k] * 0.125 * uStar.y;
      }
    }
  }
  fragColor = vec4(sum, 1.0);
}
`;

// The first three vertices replace the destination. Optional ExTap triangles follow
// with zero source alpha and thus add to that already filtered, rounded colour.
const COMPOSITE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec4 aRect;
layout(location = 3) in vec3 aColor;
uniform mat4 uViewProj;
out vec2 vUv;
flat out vec4 vRect;
out vec3 vColor;
flat out int vBack;
void main() {
  vUv = aUv;
  vRect = aRect;
  vColor = aColor;
  vBack = gl_VertexID < 3 ? 0 : 1;
  gl_Position = vBack == 0
    ? vec4(float((gl_VertexID & 1) << 2) - 1.0, float((gl_VertexID & 2) << 1) - 1.0, 0.0, 1.0)
    : uViewProj * vec4(aPos, 1.0);
}
`;

export interface BackEffects {
  vao: WebGLVertexArrayObject;
  count: number;
  viewProj: Float32Array;
  texture: WebGLTexture;
  glowRect: Float32Array;
}

const FILTER_FS = `#version 300 es
precision highp float;
uniform sampler2D uImage;
uniform sampler2D uBloom;
in vec2 vUv;
flat in vec4 vRect;
in vec3 vColor;
flat in int vBack;
uniform int uGlowing; // 0 none, 1 before the colour filter, 2 after it
uniform vec2 uStageScale;
out vec4 fragColor;
${TONE}
${EFFECT_FRAGMENT}
void main() {
  if (vBack != 0) {
    effect(vColor);
    return;
  }
  vec3 c = uStageScale.x == 0.0 ? texelFetch(uImage, ivec2(gl_FragCoord.xy), 0).rgb
    : texture(uImage, gl_FragCoord.xy * uStageScale / vec2(textureSize(uImage, 0))).rgb;
  vec3 glow = uGlowing == 0 ? vec3(0.0) : texture(uBloom, gl_FragCoord.xy / vec2(textureSize(uImage, 0))).rgb;
  if (uGlowing == 0) c = min(c, 1.0); // stages without a glow are drawn in 8 bits
  c = uGlowing == 3 ? c + glow : uGlowing == 1 ? tone(c + glow) : tone(c) + glow;
  fragColor = vec4(c, 1.0);
}
`;

const VERTEX_LAYOUT: readonly (readonly [size: number, type: 'f' | 'b' | 'B' | 'H', normalized: boolean, offset: number, integer: boolean])[] = [
  [3, 'f', false, 0, false],
  [3, 'b', true, 12, false],
  [1, 'B', false, 15, true],
  [4, 'f', false, 16, false],
  [4, 'B', true, 32, false],
  [4, 'H', false, 36, true],
  [4, 'B', true, 44, false],
  [1, 'H', false, 48, true],
  [2, 'B', false, 50, true],
];

const STAGE_UNIFORMS = [
  'uViewProj', 'uView', 'uData', 'uSlotBase', 'uSmall', 'uLarge', 'uSampling[0]', 'uAmbient', 'uLightCount', 'uLightDir[0]',
  'uLightColor[0]', 'uLightSpecular[0]', 'uLightGround[0]', 'uRimCount', 'uRim[0]', 'uCameraPos', 'uFogColor', 'uFogParams', 'uPremultiply',
  'uWindReach', 'uWindSpan', 'uWindSlow', 'uWindFast', 'uInsert', 'uInsertTint', 'uInsertedImage',
  'uPointCount', 'uPointPos[0]', 'uPointColor[0]', 'uPointSpecular[0]',
];

type MapRun = { start: number; count: number; blend: number; depthWrite: boolean; strict: boolean };
type Pixels = { readonly x?: number; readonly y?: number; readonly width: number; readonly height: number };

function mapProgram(gl: WebGL2RenderingContext, mode: 'MIRROR' | 'SHADOW' | 'CASTER'): WebGLProgram {
  const define = (src: string) => src.replace('#version 300 es', '#version 300 es\n#define ' + mode);
  return createShaderProgram(gl, define(STAGE_VS), define(STAGE_FS), mode);
}

/** Owned by the uploaded scene. No framebuffer, scratch storage or shader for ordinary stages. */
class StageMapPass {
  readonly camera = new StageMapCamera();
  readonly runs: MapRun[] = [];
  readonly textures: WebGLTexture[] = [];
  readonly fbos: WebGLFramebuffer[] = [];
  readonly caster?: WebGLProgram;
  readonly depthUniforms?: Uniforms;
  private depth: WebGLRenderbuffer | null = null;
  width = 0;
  height = 0;

  constructor(private readonly gl: WebGL2RenderingContext, readonly map: StageLightMap) {
    if (map.kind === 'shadow') {
      this.caster = mapProgram(gl, 'CASTER');
      this.depthUniforms = uniforms(gl, this.caster, [
        'uViewProj', 'uData', 'uSlotBase', 'uSmall', 'uLarge', 'uSampling[0]', 'uMapOffset', 'uBias',
        'uWindReach', 'uWindSpan', 'uWindSlow', 'uWindFast',
      ]);
    }
  }

  /** Preserve the main index range. The mirror sorts opaque geometry first, then
   * keeps the original transparent order. A later opaque wins equal-depth ties. */
  indices(meta: StageSceneMetadata, src: Uint32Array): Uint32Array {
    if (this.map.kind !== 'reflection') return src;
    const buckets = meta.buckets;
    const lastOpaque = buckets.reduce((last, b, i) => b.blend ? last : i, -1);
    const sorted = buckets.some((b, i) => i < lastOpaque && b.blend !== 0);
    const dst = sorted ? new Uint32Array(2 * src.length) : src;
    if (sorted) dst.set(src);
    let start = sorted ? src.length : 0;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < buckets.length; i++) {
        const b = buckets[i];
        if ((b.blend === 0) !== (pass === 0)) continue;
        const strict = pass === 1 && i < lastOpaque;
        if (sorted) dst.set(src.subarray(b.start, b.start + b.count), start);
        const prev = this.runs[this.runs.length - 1];
        const depthWrite = b.depthWrite ?? b.blend === 0;
        if (prev && prev.blend === b.blend && prev.depthWrite === depthWrite && prev.strict === strict) prev.count += b.count;
        else this.runs.push({ start, count: b.count, blend: b.blend, depthWrite, strict });
        start += b.count;
      }
    }
    return dst;
  }

  resize(w: number, h: number): void {
    const { map, gl } = this;
    const div = map.kind === 'reflection' ? map.divisor : 0;
    const width = div > 0 ? Math.max(1, Math.floor(w / div)) : map.width;
    const height = div > 0 ? Math.max(1, Math.floor(h / div)) : map.height;
    if (this.width === width && this.height === height && this.textures.length) return;
    this.releaseTargets();
    this.width = width;
    this.height = height;
    for (let i = 0; i < (map.kind === 'shadow' ? 2 : 1); i++) {
      const tex = gl.createTexture()!, fbo = gl.createFramebuffer()!;
      this.textures.push(tex);
      this.fbos.push(fbo);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (map.kind === 'reflection') {
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        this.depth = gl.createRenderbuffer()!;
        gl.bindRenderbuffer(gl.RENDERBUFFER, this.depth);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depth);
        gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      } else {
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, width, height);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
        gl.drawBuffers([gl.NONE]);
        gl.readBuffer(gl.NONE);
      }
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error('Incomplete stage light map framebuffer');
      }
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  releaseTargets(): void {
    for (const tex of this.textures) this.gl.deleteTexture(tex);
    for (const fbo of this.fbos) this.gl.deleteFramebuffer(fbo);
    if (this.depth) this.gl.deleteRenderbuffer(this.depth);
    this.textures.length = this.fbos.length = 0;
    this.depth = null;
  }

  dispose(): void {
    this.releaseTargets();
    if (this.caster) this.gl.deleteProgram(this.caster);
  }
}

type Uniforms = Record<string, WebGLUniformLocation | null>;

function uniforms(gl: WebGL2RenderingContext, prog: WebGLProgram, names: readonly string[]): Uniforms {
  const out: Uniforms = {};
  for (const n of names) out[n] = gl.getUniformLocation(prog, n);
  return out;
}

function uploadArray(gl: WebGL2RenderingContext, images: readonly AssetImageSource[], width: number, height = width, levels = 1): WebGLTexture {
  const tex = gl.createTexture()!;
  if (!images.length) width = height = levels = 1;
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, gl.RGBA8, width, height, Math.max(1, images.length));
  for (let i = 0; i < images.length; i++) {
    const image = images[i] as TexImageSource;
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, width, height, 1, gl.RGBA, gl.UNSIGNED_BYTE, image);
  }
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAX_LEVEL, levels - 1);
  if (levels > 1) gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
  return tex;
}

/**
 * Live 3D stage renderer: evaluates the exported AcroArts scene graph every frame, draws it, and
 * runs the stage's colour filter over the finished picture as the game does.
 *
 * Zero per-frame heap allocations; GPU resources are created when a stage is loaded or the canvas is
 * resized, never while a stage plays.
 */
export class StageSceneRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly baseProg: WebGLProgram;
  private readonly baseU: Uniforms;
  private mapPass: StageMapPass | null = null;
  private prog: WebGLProgram;
  private readonly spriteProg: WebGLProgram;
  private readonly filterProg: WebGLProgram;
  private readonly glowProgs: WebGLProgram[];
  private u: Uniforms;
  private readonly uSprite: Uniforms;
  private readonly uFilter: Uniforms;
  private readonly uGlowPass: Uniforms[];

  private readonly vao: WebGLVertexArrayObject;
  private readonly vbo: WebGLBuffer;
  private readonly ibo: WebGLBuffer;
  private readonly emptyVao: WebGLVertexArrayObject;
  /** Colours beyond white survive until the filter, so dark overlays tint overlapping lights instead of greying them. */
  private readonly colorFormat: number;
  private reducedTarget: RenderTarget | null = null;
  private reducedBucket = NaN;
  private reducedLastMs = -Infinity;
  private reducedOpeningSkill = false;
  updatedDrawCalls = 0;
  private sceneFbo: WebGLFramebuffer | null = null;
  private sceneColor: WebGLRenderbuffer | null = null;
  private sceneDepth: WebGLRenderbuffer | null = null;
  private screenFbo: WebGLFramebuffer | null = null;
  private screenTex: WebGLTexture | null = null;
  /** Quarter picture, wide glow and finished glow. */
  private readonly glowFbo: WebGLFramebuffer[] = [];
  private glowTex: WebGLTexture[] = [];
  private readonly glowSize = new Int32Array(6);
  private readonly starWeights = new Float32Array(8);
  private post: StagePost | null = null;
  private tonemap: StageTonemapPass | null = null;
  private emitters: StageEmitterBatch | null = null;
  private width = 0;
  private height = 0;
  private samples = 0;
  private smooth = true;
  private fullTargets = true;
  private frame = 0;

  private scene: StageSceneAsset | null = null;
  private uploaded: StageSceneAsset | null = null;
  private graph: StageGraph | null = null;
  private dataTex: WebGLTexture | null = null;
  private smallTex: WebGLTexture | null = null;
  private largeTex: WebGLTexture | null = null;
  private readonly images: WebGLTexture[] = [];
  private readonly imageLayers: number[] = [];

  private readonly lightDir = new Float32Array(4 * 3);
  private readonly lightCol = new Float32Array(4 * 3);
  private readonly lightSpec = new Float32Array(4 * 3);
  private readonly lightGround = new Float32Array(4 * 4);
  private readonly rim = new Float32Array(2 * 4);
  private readonly ambient = new Float32Array(3);
  private readonly pointPos = new Float32Array(2 * 4);
  private readonly pointCol = new Float32Array(2 * 4);
  private readonly pointSpec = new Float32Array(2 * 3);
  private readonly fogColor = new Float32Array(3);
  private readonly fogParams = new Float32Array(4);
  // BgScene owns one BasicCamera (0xae5437, 0x70245a). Property
  // defaults at 0x654627..0x654ab9 survive until a camera writes them.
  private readonly camPos = new Float32Array([0, 0, 30]);
  private readonly camTarget = new Float64Array(3);
  private camFov = 45;
  private camNear = 1;
  private camFar = 30000;
  private inserts: Int32Array | null = null;
  private drawOffsets: Uint32Array | null = null;
  private extra: Float32Array | null = null;
  private extraWords: Uint32Array | null = null;
  private readonly picture = new Float32Array(16);
  private readonly layers = new Int32Array(SPRITE_BATCH);
  private readonly corners = new Float32Array(16 * SPRITE_BATCH);
  private readonly tints = new Float32Array(4 * SPRITE_BATCH);
  private readonly proj = new Float32Array(16);
  /** Column-major matrices of the stage's own camera for the last drawn frame. */
  readonly view = new Float32Array(16);
  readonly viewProj = new Float32Array(16);

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.colorFormat = gl.getExtension('EXT_color_buffer_float') ? gl.RGBA16F : gl.RGBA8;
    this.baseProg = this.prog = createShaderProgram(gl, STAGE_VS, STAGE_FS, 'stageScene');
    this.spriteProg = createShaderProgram(gl, SPRITE_VS, SPRITE_FS, 'stageSprite');
    this.filterProg = createShaderProgram(gl, COMPOSITE_VS, FILTER_FS, 'stageFilter');
    this.glowProgs = [GLOW_SOURCE_FS, GLOW_WIDE_FS, GLOW_FS].map((fs, i) =>
      createShaderProgram(gl, FILTER_VS, fs, `stageGlow${i}`),
    );
    this.baseU = this.u = uniforms(gl, this.prog, STAGE_UNIFORMS);
    this.uSprite = uniforms(gl, this.spriteProg, ['uCorners[0]', 'uImage', 'uColor[0]', 'uLayer[0]']);
    this.uFilter = uniforms(gl, this.filterProg, [
      'uImage', 'uBloom', 'uGlowing', 'uStageScale', 'uTone', 'uMono', 'uViewProj', 'uTexture', 'uGlowRect',
    ]);
    this.uGlowPass = this.glowProgs.map((prog) =>
      uniforms(gl, prog, ['uImage', 'uWide', 'uSize', 'uToneFirst', 'uTone', 'uMono', 'uRange', 'uGlow', 'uStar', 'uStarWeight[0]']),
    );

    this.emptyVao = gl.createVertexArray()!;
    this.vao = gl.createVertexArray()!;
    this.vbo = gl.createBuffer()!;
    this.ibo = gl.createBuffer()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    const types = { f: gl.FLOAT, b: gl.BYTE, B: gl.UNSIGNED_BYTE, H: gl.UNSIGNED_SHORT };
    VERTEX_LAYOUT.forEach(([size, type, normalized, offset, integer], i) => {
      gl.enableVertexAttribArray(i);
      if (integer) gl.vertexAttribIPointer(i, size, types[type], VERTEX_STRIDE, offset);
      else gl.vertexAttribPointer(i, size, types[type], normalized, VERTEX_STRIDE, offset);
    });
    gl.bindVertexArray(null);
  }

  setScene(scene: StageSceneAsset | null): void {
    this.invalidateReducedFrame();
    if (!scene) {
      if (this.uploaded) {
        const gl = this.gl;
        gl.bindVertexArray(this.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
        gl.bufferData(gl.ARRAY_BUFFER, 0, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, 0, gl.STATIC_DRAW);
        gl.bindVertexArray(null);
      }
      this.scene = null;
      this.releaseScene();
      this.releaseFullTargets();
      return;
    }
    if (scene === this.uploaded) return;
    try {
      this.upload(scene);
      this.scene = scene;
      if (this.fullTargets && this.width > 0) this.allocateFullTargets();
    } catch (error) {
      this.scene = null;
      this.releaseScene();
      this.releaseFullTargets();
      throw error;
    }
  }

  releaseReduced(): void {
    this.reducedTarget?.dispose();
    this.reducedTarget = null;
    this.invalidateReducedFrame();
  }

  resizeReduced(width: number, height: number): void {
    this.reducedTarget ??= new RenderTarget(this.gl, this.colorFormat);
    this.reducedTarget.resize(width, height);
    this.invalidateReducedFrame();
  }

  invalidateReducedFrame(): void {
    this.reducedBucket = NaN;
  }

  /** Reuse the last stage picture between 30 Hz stage updates. */
  drawReduced(curMs: number, aspect: number, pixels: Pixels, openingSkill: boolean, force: boolean, presentationMs = curMs): boolean {
    this.updatedDrawCalls = 0;
    if (!this.reducedTarget?.ready || !this.scene) return false;
    const bucket = Math.floor(presentationMs * 30 / 1000);
    if (force || bucket !== this.reducedBucket || curMs < this.reducedLastMs ||
        openingSkill !== this.reducedOpeningSkill) {
      this.updatedDrawCalls = this.draw(curMs, aspect, pixels, openingSkill, true);
      this.reducedBucket = this.updatedDrawCalls > 0 ? bucket : NaN;
    }
    this.reducedOpeningSkill = openingSkill;
    this.reducedLastMs = curMs;
    return this.reducedBucket === bucket;
  }

  hasScene(): boolean {
    return this.scene !== null;
  }

  /** Allocates the buffers of the stage picture; call with the size of the framebuffer drawn into. */
  resize(width: number, height: number, samples: number, full = true): void {
    if (width === this.width && height === this.height && samples === this.samples && full === this.fullTargets) return;
    this.width = width;
    this.height = height;
    this.samples = samples;
    this.fullTargets = full;
    if (full && this.scene) this.allocateFullTargets();
    else if (!full) this.releaseFullTargets();
  }

  private allocateFullTargets(): void {
    const gl = this.gl;
    const meta = this.scene!.meta;
    this.releaseFullTargets();
    this.screenFbo = gl.createFramebuffer()!;
    this.screenTex = this.target(this.screenFbo, this.width, this.height);
    // Glow widths are texels of a 1080p picture.
    if (!meta.tonemap && meta.bloom) {
      const wide = Math.max(8, Math.round(GLOW_HEIGHT * this.width / Math.max(1, this.height)));
      this.glowTex = [1, 4, 1].map((shrink, i) => {
        this.glowFbo[i] = gl.createFramebuffer()!;
        this.glowSize[i * 2] = Math.ceil(wide / shrink);
        this.glowSize[i * 2 + 1] = Math.ceil(GLOW_HEIGHT / shrink);
        return this.target(this.glowFbo[i], this.glowSize[i * 2], this.glowSize[i * 2 + 1]);
      });
    }
    if (meta.tonemap) {
      this.tonemap = new StageTonemapPass(gl, this.colorFormat);
      this.tonemap.resize(this.width, this.height);
      this.tonemap.reset();
    } else if (meta.post) {
      this.post = new StagePost(gl, meta.post, this.colorFormat, FILTER_VS, COMPOSITE_VS, TONE);
    }
    this.allocateScene();
  }

  private releaseFullTargets(): void {
    const gl = this.gl;
    this.tonemap?.dispose();
    this.tonemap = null;
    this.post?.dispose();
    this.post = null;
    this.mapPass?.releaseTargets();
    if (this.sceneFbo) gl.deleteFramebuffer(this.sceneFbo);
    if (this.sceneColor) gl.deleteRenderbuffer(this.sceneColor);
    if (this.sceneDepth) gl.deleteRenderbuffer(this.sceneDepth);
    if (this.screenFbo) gl.deleteFramebuffer(this.screenFbo);
    if (this.screenTex) gl.deleteTexture(this.screenTex);
    this.sceneFbo = this.screenFbo = this.sceneColor = this.sceneDepth = this.screenTex = null;
    for (const fbo of this.glowFbo) gl.deleteFramebuffer(fbo);
    for (const tex of this.glowTex) gl.deleteTexture(tex);
    this.glowFbo.length = this.glowTex.length = 0;
  }

  /** Pictures have no edges to smooth, so only stages with models pay for multisampling. */
  private allocateScene(): void {
    const gl = this.gl;
    this.smooth = !this.scene || this.scene.meta.buckets.length > 0 || this.scene.meta.sprites.some((s) => s.emitter);
    const samples = this.smooth ? this.samples : 0;
    this.mapPass?.resize(this.width, this.height);
    this.post?.resize(this.width, this.height, this.screenFbo!);
    this.sceneFbo ??= gl.createFramebuffer()!;
    this.sceneColor ??= gl.createRenderbuffer()!;
    this.sceneDepth ??= gl.createRenderbuffer()!;
    const supported = gl.getInternalformatParameter(gl.RENDERBUFFER, this.colorFormat, gl.SAMPLES) as Int32Array | null;
    const count = Math.min(samples < 2 ? 0 : samples, supported?.[0] ?? 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneFbo);
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.sceneColor);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, count, this.colorFormat, this.width, this.height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, this.sceneColor);
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.sceneDepth);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, count, gl.DEPTH_COMPONENT24, this.width, this.height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.sceneDepth);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private target(fbo: WebGLFramebuffer, width: number, height: number): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, this.colorFormat, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return tex;
  }

  private upload(scene: StageSceneAsset): void {
    const gl = this.gl;
    this.releaseScene();
    const { meta, bin, textures } = scene;
    const map = meta.lightMap;
    // Only the modes present in the exported corpus have a matching shader.
    if (map && (map.kind === 'reflection' ? !map.hdr :
        map.cascades === 2 && map.softness === 0 && !map.edgeHide &&
        (map.colorMode === 0 || map.colorMode === 1) && (map.projection === 0 || map.projection === 1))) {
      this.mapPass = new StageMapPass(gl, map);
      this.prog = mapProgram(gl, map.kind === 'reflection' ? 'MIRROR' : 'SHADOW');
      this.u = uniforms(gl, this.prog, [...STAGE_UNIFORMS, 'uMapOffset', 'uRasterOffset', 'uPlane', 'uClip',
        'uCapture', 'uMirror', 'uMirrorColor', 'uShadow0', 'uShadow1', 'uDepth0', 'uDepth1',
        'uShadowDir', 'uShadowDiffuse', 'uShadowSpec', 'uShadowColor', 'uColorMode']);
    }
    gl.bindVertexArray(null);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    let smallLevels = 1, largeLevels = 1;
    // The table is constant until a stage switch. Old packs have full-size, stretched layers.
    const sampling = new Float32Array(SAMPLING_LAYERS * 4);
    for (let layer = 0; layer < SAMPLING_LAYERS; layer++) {
      const s = meta.sampling?.[layer];
      const side = layer < 128 ? SMALL_SIZE : LARGE_SIZE;
      sampling[layer * 4] = s?.width ?? side;
      sampling[layer * 4 + 1] = s?.height ?? side;
      sampling[layer * 4 + 2] = s?.lodBias ?? 0;
      const count = layer < 128 ? textures.small.length : textures.large.length;
      const used = (layer & 127) < count && layer !== 0;
      const last = used ? Math.min(Math.log2(side), (s?.levels ?? Infinity) - 1) : 0;
      if (layer < 128) smallLevels = Math.max(smallLevels, last + 1);
      else largeLevels = Math.max(largeLevels, last + 1);
      sampling[layer * 4 + 3] = last + ((s?.wrapU ?? 0) << 4) + ((s?.wrapV ?? 0) << 6);
    }
    if (this.mapPass?.caster) {
      gl.useProgram(this.mapPass.caster);
      gl.uniform4fv(this.mapPass.depthUniforms!['uSampling[0]'], sampling);
    }
    gl.useProgram(this.baseProg);
    gl.uniform4fv(this.baseU['uSampling[0]'], sampling);
    if (this.mapPass) {
      gl.useProgram(this.prog);
      gl.uniform4fv(this.u['uSampling[0]'], sampling);
    }
    this.smallTex = uploadArray(gl, textures.small, SMALL_SIZE, SMALL_SIZE, smallLevels);
    this.largeTex = uploadArray(gl, textures.large, LARGE_SIZE, LARGE_SIZE, largeLevels);
    this.uploadImages(textures.images);
    this.graph = new StageGraph(meta);
    // Reserve 11 calls for the deck, field, counters, goal, sparks and notes.
    const passes = (meta.bloom ? 4 : 1) + (meta.post ? 2 : 0);
    const dense = meta.buckets.length + meta.sprites.length + passes > 14;
    if (meta.sprites.some((s) => s.emitter)) {
      const first = meta.sprites.find(s => s.emitter)!;
      const mixed = dense && meta.sprites.some(s => s.emitter &&
        (s.blend !== first.blend || this.images[s.image] !== this.images[first.image])) &&
        meta.sprites.every(s => !s.emitter || s.blend === 1 || s.blend === 2);
      this.emitters = new StageEmitterBatch(gl, meta, this.graph, this.camPos, mixed);
    }
    const indexOffset = meta.vertexCount * VERTEX_STRIDE;
    let indices: Uint32Array = new Uint32Array(bin, indexOffset);
    if (this.mapPass) indices = this.mapPass.indices(meta, indices);
    else if (dense) indices = this.planInserts(meta, indices);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    const vertices = new Uint8Array(bin, 0, indexOffset);
    if (this.extra) {
      gl.bufferData(gl.ARRAY_BUFFER, indexOffset + this.extra.byteLength, gl.DYNAMIC_DRAW);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices);
    } else gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    this.dataTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.dataTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, STAGE_DATA_WIDTH, this.graph.dataRows);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.uploaded = scene;
  }

  // An isolated picture or particle list between meshes can share the preceding
  // premultiplied draw. Reserve indices for the maximum size at upload. Each
  // draw only consumes the visible prefix. There is no change of triangle order.
  private planInserts(meta: StageSceneMetadata, src: Uint32Array): Uint32Array {
    const inserts = new Int32Array(meta.buckets.length).fill(-1);
    const capacity = new Uint32Array(inserts.length);
    let total = 0, max = 0;
    for (let i = 0; i < meta.sprites.length; i++) {
      const s = meta.sprites[i], b = s.bucket - 1;
      const bucket = meta.buckets[b];
      if (!bucket || bucket.blend !== 1 || bucket.depthWrite || !bucket.twoSided ||
          (s.blend !== 1 && s.blend !== 2) || s.emitter?.kind === 209 || s.emitter?.noDepthTest ||
          meta.sprites[i - 1]?.bucket === s.bucket || meta.sprites[i + 1]?.bucket === s.bucket) continue;
      inserts[b] = i;
      capacity[b] = s.emitter ? this.emitters!.capacity(i) : 6;
      total += capacity[b];
      max = Math.max(max, capacity[b]);
    }
    if (!total) return src;
    this.inserts = inserts;
    this.extra = new Float32Array(max * VERTEX_STRIDE / 4);
    this.extraWords = new Uint32Array(this.extra.buffer);
    for (let i = 0; i < max; ++i) this.extraWords[i * 13 + 12] = 65535;
    const indices = new Uint32Array(src.length + total);
    this.drawOffsets = new Uint32Array(inserts.length);
    let off = 0;
    for (let b = 0; b < inserts.length; ++b) {
      const bucket = meta.buckets[b];
      this.drawOffsets[b] = off;
      indices.set(src.subarray(bucket.start, bucket.start + bucket.count), off);
      off += bucket.count;
      for (let i = 0; i < capacity[b]; ++i) indices[off++] = meta.vertexCount + i;
    }
    return indices;
  }

  private insert(meta: StageSceneMetadata, graph: StageGraph, index: number, u: Uniforms): number {
    const s = meta.sprites[index], gl = this.gl, extra = this.extra!, words = this.extraWords!;
    const image = graph.images[s.slot] < 0 ? s.image : graph.images[s.slot];
    let count = 6;
    if (s.emitter) {
      count = this.emitters!.pack(index, extra, words);
      if (!count) return 0;
      gl.uniform4f(u.uInsertTint, 1, 1, 1, 1);
    } else {
      if (!this.visiblePicture(s, graph)) return 0;
      for (let i = 0; i < 6; ++i) {
        const q = i * 13, p = (i < 3 ? i : 6 - i) * 4;
        extra[q] = this.picture[p];
        extra[q + 1] = this.picture[p + 1];
        extra[q + 4] = this.picture[p + 2];
        extra[q + 5] = this.picture[p + 3];
        words[q + 8] = 0xffffffff;
      }
      gl.uniform4fv(u.uInsertTint, graph.data, (graph.slotBase + s.slot * SLOT_TEXELS) * 4, 4);
    }
    gl.uniform3i(u.uInsert, this.imageLayers[image], s.emitter ? 0 : 1, s.blend === 2 ? 1 : 0);
    gl.activeTexture(gl.TEXTURE0 + 6);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.images[image]);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, meta.vertexCount * VERTEX_STRIDE, extra, 0, count * 13);
    return count;
  }

  // Native-size layers keep repeat wrapping and linear filtering independent at the edges.
  private uploadImages(images: readonly AssetImageSource[]): void {
    const groups = new Map<string, { width: number; height: number; indices: number[] }>();
    for (let i = 0; i < images.length; i++) {
      const image = images[i];
      const width = (image as HTMLImageElement).naturalWidth || image.width;
      const height = (image as HTMLImageElement).naturalHeight || image.height;
      const key = `${width}x${height}`;
      let group = groups.get(key);
      if (!group) {
        group = { width, height, indices: [] };
        groups.set(key, group);
      }
      group.indices.push(i);
    }
    for (const { width, height, indices } of groups.values()) {
      const tex = uploadArray(this.gl, indices.map((i) => images[i]), width, height);
      for (let i = 0; i < indices.length; i++) {
        this.images[indices[i]] = tex;
        this.imageLayers[indices[i]] = i;
      }
    }
  }

  private releaseScene(): void {
    if (this.post?.config.kind === 'dof' && this.screenFbo) {
      const gl = this.gl;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.screenFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, null, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    this.post?.dispose();
    this.post = null;
    const gl = this.gl;
    for (const tex of [this.smallTex, this.largeTex, this.dataTex, ...new Set(this.images)]) if (tex) gl.deleteTexture(tex);
    this.smallTex = this.largeTex = this.dataTex = null;
    this.images.length = this.imageLayers.length = 0;
    if (this.mapPass) {
      this.mapPass.dispose();
      this.mapPass = null;
      gl.deleteProgram(this.prog);
      this.prog = this.baseProg;
      this.u = this.baseU;
    }
    this.inserts = this.drawOffsets = this.extra = this.extraWords = null;
    this.graph = null;
    this.emitters?.dispose();
    this.emitters = null;
    this.uploaded = null;
  }

  copyCamera(previous: StageSceneRenderer): void {
    this.camPos.set(previous.camPos);
    this.camTarget.set(previous.camTarget);
    this.camFov = previous.camFov;
    this.camNear = previous.camNear;
    this.camFar = previous.camFar;
  }

  private computeCamera(meta: StageSceneMetadata, world: Float64Array, aspect: number): void {
    const e = meta.camera.eye * 12;
    const t = meta.camera.target * 12;
    const camera = meta.camera;
    if (!camera.inherit) {
      this.camFov = camera.fov;
      // 0x1475e39: negative planes leave the current value alone.
      if (camera.near !== undefined && camera.near >= 0) this.camNear = camera.near;
      if (camera.far !== undefined && camera.far >= 0) this.camFar = camera.far;
      for (let i = 0; i < 3; i++) {
        this.camPos[i] = world[e + 3 + i * 4];
        this.camTarget[i] = world[t + 3 + i * 4];
      }
    }
    const ex = camera.inherit ? this.camPos[0] : world[e + 3];
    const ey = camera.inherit ? this.camPos[1] : world[e + 7];
    const ez = camera.inherit ? this.camPos[2] : world[e + 11];
    let fx = this.camTarget[0] - ex, fy = this.camTarget[1] - ey, fz = this.camTarget[2] - ez;
    const distance = Math.hypot(fx, fy, fz);
    this.post?.setCamera(this.camNear, this.camFar, distance);
    const fl = distance || 1;
    fx /= fl; fy /= fl; fz /= fl;
    // right = forward x (0, 1, 0)
    let rx = -fz, rz = fx;
    const rl = Math.hypot(rx, rz) || 1;
    rx /= rl; rz /= rl;
    const ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;
    const v = this.view;
    v[0] = rx; v[1] = ux; v[2] = -fx; v[3] = 0;
    v[4] = 0; v[5] = uy; v[6] = -fy; v[7] = 0;
    v[8] = rz; v[9] = uz; v[10] = -fz; v[11] = 0;
    v[12] = -(rx * ex + rz * ez);
    v[13] = -(ux * ex + uy * ey + uz * ez);
    v[14] = fx * ex + fy * ey + fz * ez;
    v[15] = 1;
    const roll = meta.cameraRoll;
    if (roll) {
      // MomSendParam mode 3 and camera parameter 4 both truncate to 16-bit turns.
      const time = Math.max(0, Math.min(this.frame, roll[4]));
      const phase = Math.trunc(Math.fround(Math.fround(65536 / roll[2]) * time))
        - Math.trunc(Math.fround(roll[3] * Math.fround(-65536 / 360)));
      const degrees = (roll[0] + roll[1] + (roll[0] - roll[1]) * turnSine(phase)) * 0.5;
      const turn = Math.trunc(Math.fround(Math.fround(degrees) * Math.fround(65536 / 360)));
      const sin = turnSine(turn), cos = turnSine(turn + 16384);
      for (let i = 0; i < 16; i += 4) {
        const right = v[i], up = v[i + 1];
        v[i] = right * cos + up * sin;
        v[i + 1] = up * cos - right * sin;
      }
    }

    // 0x1475e13..33 truncates the camera FOV to a 16-bit turn.
    // 0x128b00a..29 converts that angle back to degrees for SGL.
    const angle = Math.trunc(Math.fround(Math.fround(this.camFov) * Math.fround(65536 / 360)));
    const f = 1 / Math.tan((angle * Math.PI) / 65536);
    const p = this.proj;
    p.fill(0);
    p[0] = f / aspect;
    p[5] = f;
    const near = this.camNear, far = this.camFar;
    p[10] = (far + near) / (near - far);
    p[11] = -1;
    p[14] = (2 * far * near) / (near - far);
    const out = this.viewProj;
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        let s = 0;
        for (let k = 0; k < 4; k++) s += p[k * 4 + r] * v[c * 4 + k];
        out[c * 4 + r] = s;
      }
    }
  }

  private setWind(u: Uniforms, wind: StageSceneMetadata['wind'], frame: number): void {
    const gl = this.gl;
    if (wind) {
      const { reach, span, slow, fast } = wind;
      const turn = (Math.PI * 2 * frame) / 60;
      gl.uniform3f(u.uWindReach, reach[0], reach[1], reach[2]);
      gl.uniform3f(u.uWindSpan, span[0], span[1], span[2]);
      gl.uniform3f(u.uWindSlow, slow[0] * turn, slow[1] * turn, slow[2] * turn);
      gl.uniform3f(u.uWindFast, fast[0] * turn, fast[1] * turn, fast[2] * turn);
    } else {
      gl.uniform3f(u.uWindReach, 0, 0, 0);
      gl.uniform3f(u.uWindSpan, 1, 1, 1);
    }
  }

  private drawMap(pass: StageMapPass, meta: StageSceneMetadata, graph: StageGraph, pixels?: Pixels): number {
    const gl = this.gl, u = this.u;
    const { camera, map, width, height } = pass;
    const c = graph.light(map.node, this.frame);
    const p = camera.plane;
    gl.disable(gl.SCISSOR_TEST);
    gl.viewport(0, 0, width, height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.smallTex);
    gl.bindVertexArray(this.vao);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    let calls = 0;
    if (map.kind === 'reflection') {
      gl.uniform4fv(u.uPlane, p);
      gl.uniform1i(u.uClip, map.clip ? 1 : 0);
      gl.uniform4f(u.uMirrorColor, c[0], c[1], c[2], map.refractive);
      gl.uniform1i(u.uMirror, 3);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.dataTex); // no read/write feedback during capture
      gl.bindFramebuffer(gl.FRAMEBUFFER, pass.fbos[0]);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform1i(u.uCapture, 1);
      gl.uniformMatrix4fv(u.uViewProj, false, camera.first);
      gl.uniform2f(u.uMapOffset, 1 / width, -1 / height);
      gl.disable(gl.CULL_FACE);
      gl.frontFace(gl.CW);
      for (let i = 0; i < pass.runs.length; i++) {
        const run = pass.runs[i];
        gl.depthFunc(run.strict ? gl.LESS : gl.LEQUAL);
        gl.depthMask(run.depthWrite);
        this.setBlend(run.blend);
        gl.uniform1i(u.uPremultiply, run.blend === 1 ? 1 : 0);
        if (run.blend === 1) gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.drawElements(gl.TRIANGLES, run.count, gl.UNSIGNED_INT, run.start * 4);
        calls++;
      }
      gl.frontFace(gl.CCW);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.uniform1i(u.uCapture, 0);
      gl.uniformMatrix4fv(u.uViewProj, false, this.viewProj);
      gl.uniform2f(u.uMapOffset, 0, 0);
      gl.uniform2f(u.uRasterOffset, pixels ? 1 / pixels.width : 0, pixels ? -1 / pixels.height : 0);
      gl.bindTexture(gl.TEXTURE_2D, pass.textures[0]);
    } else {
      const d = pass.depthUniforms!;
      gl.useProgram(pass.caster!);
      gl.uniform1i(d.uData, 2);
      gl.uniform1i(d.uSlotBase, graph.slotBase);
      gl.uniform1i(d.uSmall, 0);
      gl.uniform1i(d.uLarge, 1);
      this.setWind(d, meta.wind, this.frame);
      gl.uniform2f(d.uMapOffset, 1 / width, -1 / height);
      gl.uniform3f(d.uBias, -map.bias * 1e-6, -map.slope, Math.max(map.alphaRef / 255, 0.0001));
      gl.disable(gl.BLEND);
      gl.enable(gl.CULL_FACE);
      for (let i = 0; i < 2; i++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, pass.fbos[i]);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.uniformMatrix4fv(d.uViewProj, false, i === 0 ? camera.first : camera.second);
        gl.drawElements(gl.TRIANGLES, meta.indexCount, gl.UNSIGNED_INT, 0);
        calls++;
      }
      gl.disable(gl.CULL_FACE);
      gl.useProgram(this.prog);
      gl.uniform1i(u.uDepth0, 3);
      gl.uniform1i(u.uDepth1, 4);
      gl.uniformMatrix4fv(u.uShadow0, false, camera.first);
      gl.uniformMatrix4fv(u.uShadow1, false, camera.second);
      gl.uniform3f(u.uShadowDir, p[0], p[1], p[2]);
      gl.uniform3f(u.uShadowDiffuse, c[0], c[1], c[2]);
      gl.uniform3f(u.uShadowSpec, map.specular[0], map.specular[1], map.specular[2]);
      gl.uniform3f(u.uShadowColor, map.shadowColor[0], map.shadowColor[1], map.shadowColor[2]);
      gl.uniform1i(u.uColorMode, map.colorMode);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, pass.textures[0]);
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, pass.textures[1]);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneFbo);
    gl.viewport(pixels?.x ?? 0, pixels?.y ?? 0, pixels?.width ?? this.width, pixels?.height ?? this.height);
    if (pixels) gl.enable(gl.SCISSOR_TEST);
    gl.disable(gl.DEPTH_TEST);
    return calls;
  }

  private setBlend(blend: number): void {
    const gl = this.gl;
    if (blend === 0) {
      gl.disable(gl.BLEND);
      return;
    }
    gl.enable(gl.BLEND);
    gl.blendEquation(blend === 3 ? gl.FUNC_REVERSE_SUBTRACT : gl.FUNC_ADD);
    if (blend === 1) gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    else if (blend === 4) gl.blendFunc(gl.ZERO, gl.SRC_COLOR);
    else gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
  }

  private visiblePicture(sprite: StageSceneSprite, graph: StageGraph): boolean {
    const d = graph.data;
    const o = (graph.slotBase + sprite.slot * SLOT_TEXELS) * 4;
    const r = sprite.rect;
    const x = r[0], y = r[1], w = r[2], h = r[3];
    const n = sprite.node * 12;
    const m = graph.world;
    const c = this.picture;
    if (d[o + 3] <= 0) return false;
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (let k = 0; k < 4; k++) {
      const u = k & 1;
      const v = k >> 1;
      const du = (u - 0.5) * w;
      const dv = (v - 0.5) * h;
      const px = sprite.full ? u * 1920 : x + m[n + 3] + 0.5 * w + m[n] * du + m[n + 1] * dv;
      const py = sprite.full ? v * 1080 : y + m[n + 7] + 0.5 * h + m[n + 4] * du + m[n + 5] * dv;
      left = Math.min(left, px);
      right = Math.max(right, px);
      top = Math.min(top, py);
      bottom = Math.max(bottom, py);
      const q = k * 4;
      c[q] = px / 960 - 1;
      c[q + 1] = 1 - py / 540;
      c[q + 2] = u * sprite.uv[0] + d[o + 4];
      c[q + 3] = v * sprite.uv[1] + d[o + 5];
    }
    return right > 0 && left < 1920 && bottom > 0 && top < 1080;
  }

  private drawSprites(meta: StageSceneMetadata, graph: StageGraph, bucket: number, reduced: boolean): number {
    let calls = 0, count = 0;
    let first: StageSceneSprite | null = null;
    let firstImage = 0;
    for (let i = 0; i < meta.sprites.length; i++) {
      const sprite = meta.sprites[i];
      if ((reduced && sprite.emitter) || sprite.bucket !== bucket || this.inserts?.[bucket - 1] === i) continue;
      if (sprite.emitter ? !this.emitters!.visible(i) : !this.visiblePicture(sprite, graph)) continue;
      const selected = graph.images[sprite.slot];
      const image = selected < 0 ? sprite.image : selected;
      const mix = sprite.emitter && this.emitters!.mixed;
      if (first && (count === (mix ? MIXED_BATCH : SPRITE_BATCH) || !!first.emitter !== !!sprite.emitter ||
          !!first.emitter?.noDepthTest !== !!sprite.emitter?.noDepthTest ||
          (!mix && (this.images[firstImage] !== this.images[image] || first.blend !== sprite.blend ||
            (first.emitter?.kind === 209) !== (sprite.emitter?.kind === 209))))) {
        this.flushSprites(first, count, firstImage);
        calls++;
        count = 0;
      }
      if (count === 0) {
        first = sprite;
        firstImage = image;
      }
      const layer = this.imageLayers[image];
      if (sprite.emitter) this.emitters!.append(i, count, layer, this.images[image]);
      else {
        this.corners.set(this.picture, count * 16);
        this.layers[count] = layer;
        const o = (graph.slotBase + sprite.slot * SLOT_TEXELS) * 4;
        for (let k = 0; k < 4; k++) this.tints[count * 4 + k] = graph.data[o + k];
      }
      count++;
    }
    if (first) {
      this.flushSprites(first, count, firstImage);
      calls++;
    }
    return calls;
  }

  private flushSprites(first: StageSceneSprite, count: number, image: number): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.images[image]);
    this.setBlend(first.blend);
    if (first.emitter) {
      this.emitters!.draw(count, first.emitter.kind === 209, this.viewProj, first.emitter.noDepthTest);
      return;
    }
    gl.useProgram(this.spriteProg);
    gl.bindVertexArray(this.emptyVao);
    gl.uniform1i(this.uSprite.uImage, 0);
    gl.disable(gl.DEPTH_TEST);
    gl.uniform1iv(this.uSprite['uLayer[0]'], this.layers);
    gl.uniformMatrix4fv(this.uSprite['uCorners[0]'], false, this.corners);
    gl.uniform4fv(this.uSprite['uColor[0]'], this.tints);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
  }

  /**
   * Draws the unfiltered stage into its own framebuffer, which stays bound, and returns the number of
   * draw calls (0 without a scene). Follow with `applyFilter` once everything of the stage is drawn.
   */
  draw(curMs: number, aspect: number, pixels?: Pixels, openingSkill = false, reduced = false): number {
    const scene = this.scene;
    const graph = this.graph;
    if (!scene || !graph || this.uploaded !== scene) return 0;
    const meta = scene.meta;
    const gl = this.gl;
    // GameSetup starts the HUD and its 333 ms minimum wait together
    // (0xdd135e, 0xdd13eb, 0xdd3b45). Count only the extra wait in
    // the SDK's 60 Hz intro model. The estimated base lead includes setup.
    const extra = setupFrames(openingSkill) - SETUP_WAIT;
    const frame = curMs * 0.06 + STAGE_LEAD_FRAMES + extra;
    this.frame = frame;
    graph.evaluate(frame);
    this.computeCamera(meta, graph.world, aspect);
    if (!reduced) this.mapPass?.camera.update(this.mapPass.map, graph.world, this.camPos, this.view, this.proj, this.viewProj);
    if (pixels) offsetHalfPixel(this.viewProj, pixels.width, pixels.height);
    if (!reduced) this.emitters?.update(frame, this.view);

    if (meta.ambient !== null) {
      const c = graph.light(meta.ambient, frame);
      for (let i = 0; i < 3; i++) this.ambient[i] = c[i];
    }
    for (let l = 0; l < meta.lights.length; l++) {
      const n = meta.lights[l];
      const x = graph.world[n * 12 + 2], y = graph.world[n * 12 + 6], z = graph.world[n * 12 + 10];
      const s = -1 / (Math.hypot(x, y, z) || 1); // the light travels along the node's +Z
      this.lightDir[l * 3] = x * s;
      this.lightDir[l * 3 + 1] = y * s;
      this.lightDir[l * 3 + 2] = z * s;
      const c = graph.light(n, frame);
      const spec = meta.speculars?.[l];
      const ground = meta.grounds?.[l];
      this.lightGround[l * 4 + 3] = ground ? 1 : 0;
      for (let i = 0; i < 3; i++) {
        if (ground) this.lightGround[l * 4 + i] = ground[i];
        this.lightCol[l * 3 + i] = c[i];
        this.lightSpec[l * 3 + i] = spec ? spec[i] : 0;
      }
    }
    for (let r = 0; r < meta.rims.length; r++) {
      const c = graph.light(meta.rims[r].node, frame);
      for (let i = 0; i < 3; i++) this.rim[r * 4 + i] = c[i] * meta.rims[r].intensity;
      this.rim[r * 4 + 3] = meta.rims[r].power;
    }
    const points = meta.points ?? NO_POINTS;
    for (let p = 0; p < points.length; p++) {
      const { node, near, far, specular } = points[p];
      const c = graph.light(node, frame);
      for (let i = 0; i < 3; i++) {
        this.pointPos[p * 4 + i] = graph.world[node * 12 + 3 + i * 4];
        this.pointCol[p * 4 + i] = c[i];
        this.pointSpec[p * 3 + i] = specular?.[i] ?? 0;
      }
      this.pointPos[p * 4 + 3] = far;
      this.pointCol[p * 4 + 3] = 1 / Math.max(0.001, far - near);
    }
    if (meta.fog) {
      const c = graph.light(meta.fog.node, frame);
      for (let i = 0; i < 3; i++) this.fogColor[i] = c[i];
      const p = meta.fog.params; // near, far, least and most fog
      const banded = meta.fog.mode !== 1; // mode 1 runs from clear to full fog and ignores the limits
      this.fogParams[0] = p[1];
      this.fogParams[1] = (banded ? p[3] - p[2] : 1) / (Math.abs(p[1] - p[0]) < 0.001 ? 0.001 : p[1] - p[0]);
      this.fogParams[2] = banded ? 1 - p[2] : 1;
      this.fogParams[3] = banded ? 1 - p[3] : 0;
    }

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.dataTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, STAGE_DATA_WIDTH, graph.dataRows, gl.RGBA, gl.FLOAT, graph.data);
    gl.bindFramebuffer(gl.FRAMEBUFFER, reduced ? this.reducedTarget!.framebuffer : this.sceneFbo);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    let calls = 0;
    if (meta.buckets.length > 0) {
      const u = reduced ? this.baseU : this.u;
      const program = reduced ? this.baseProg : this.prog;
      gl.useProgram(program);
      gl.uniformMatrix4fv(u.uViewProj, false, this.viewProj);
      gl.uniformMatrix4fv(u.uView, false, this.view);
      gl.uniform1i(u.uData, 2);
      gl.uniform1i(u.uInsertedImage, this.inserts ? 6 : 0);
      if (this.inserts) {
        gl.activeTexture(gl.TEXTURE0 + 6);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.smallTex);
      }
      gl.uniform1i(u.uSlotBase, graph.slotBase);
      gl.uniform1i(u.uSmall, 0);
      gl.uniform1i(u.uLarge, 1);
      gl.uniform3fv(u.uAmbient, this.ambient);
      gl.uniform1i(u.uLightCount, meta.lights.length);
      gl.uniform3fv(u['uLightDir[0]'], this.lightDir);
      gl.uniform3fv(u['uLightColor[0]'], this.lightCol);
      gl.uniform3fv(u['uLightSpecular[0]'], this.lightSpec);
      gl.uniform4fv(u['uLightGround[0]'], this.lightGround);
      gl.uniform1i(u.uRimCount, meta.rims.length);
      gl.uniform4fv(u['uRim[0]'], this.rim);
      gl.uniform3fv(u.uCameraPos, this.camPos);
      gl.uniform3fv(u.uFogColor, this.fogColor);
      gl.uniform4fv(u.uFogParams, this.fogParams);
      this.setWind(u, meta.wind, frame);
      gl.uniform1i(u.uPointCount, points.length);
      gl.uniform4fv(u['uPointPos[0]'], this.pointPos);
      gl.uniform4fv(u['uPointColor[0]'], this.pointCol);
      gl.uniform3fv(u['uPointSpecular[0]'], this.pointSpec);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.largeTex);
      gl.depthFunc(gl.LEQUAL);
      if (!reduced && this.mapPass) calls += this.drawMap(this.mapPass, meta, graph, pixels);
      for (let b = 0; b < meta.buckets.length; b++) {
        const sprites = this.drawSprites(meta, graph, b, reduced);
        calls += sprites;
        if (b === 0 || sprites > 0) {
          gl.useProgram(program);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.smallTex);
          gl.bindVertexArray(this.vao);
          gl.enable(gl.DEPTH_TEST);
        }
        const bucket = meta.buckets[b];
        if (bucket.twoSided) gl.disable(gl.CULL_FACE);
        else gl.enable(gl.CULL_FACE);
        gl.depthMask(bucket.depthWrite ?? bucket.blend === 0);
        this.setBlend(bucket.blend);
        gl.uniform1i(u.uPremultiply, bucket.blend === 1 ? 1 : 0);
        if (bucket.blend === 1) gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        const index = this.inserts?.[b] ?? -1;
        const extra = index < 0 || (reduced && meta.sprites[index].emitter) ? 0 : this.insert(meta, graph, index, u);
        gl.drawElements(gl.TRIANGLES, bucket.count + extra, gl.UNSIGNED_INT, (this.drawOffsets?.[b] ?? bucket.start) * 4);
        calls++;
      }
      gl.depthMask(true);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.DEPTH_TEST);
    }

    calls += this.drawSprites(meta, graph, meta.buckets.length, reduced);

    gl.bindVertexArray(null);
    gl.blendEquation(gl.FUNC_ADD);
    gl.disable(gl.BLEND);
    return calls;
  }

  canBatchBackEffects(reduced = false): boolean {
    return reduced || (!!this.scene && !!this.screenTex && !this.tonemap);
  }

  /** Writes the colour-filtered stage into `target`, which stays bound; returns the draw calls. */
  applyFilter(target: WebGLFramebuffer | null, back?: BackEffects, viewport?: Pixels, stage?: Pixels): number {
    const meta = this.scene?.meta;
    const reduced = !!stage;
    const screen = reduced ? this.reducedTarget?.color : this.screenTex;
    if (!meta || !screen) return 0;
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    if (!reduced) {
      gl.disable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.sceneFbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.screenFbo);
      gl.blitFramebuffer(
        0, 0, this.width, this.height, 0, 0, this.width, this.height,
        gl.COLOR_BUFFER_BIT | (this.post?.config.kind === 'dof' ? gl.DEPTH_BUFFER_BIT : 0), gl.NEAREST,
      );
      if (meta.tonemap && this.tonemap) {
        return this.tonemap.render(screen, meta.tonemap, this.frame, meta.filter, target, this.width, this.height);
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.enable(gl.SCISSOR_TEST);
    gl.bindTexture(gl.TEXTURE_2D, screen);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.emptyVao);
    const bloom = reduced ? undefined : meta.bloom;
    const tone = this.graph!.filter;
    const post = reduced ? null : this.post;
    const early = post?.config.kind === 'mlaa' && post.config.beforeGlow && !!bloom;
    let calls = bloom ? 4 : 1;
    if (early) {
      // Equal filter orders follow the AFNC list. Resolve tone and MLAA before reduction.
      calls += post.begin(screen, this.glowTex[2], 3, tone) + 1;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.screenFbo);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindTexture(gl.TEXTURE_2D, screen);
    }
    if (bloom) {
      gl.disable(gl.SCISSOR_TEST);
      for (let i = 0; i < 3; i++) {
        const u = this.uGlowPass[i];
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.glowFbo[i]);
        gl.viewport(0, 0, this.glowSize[i * 2], this.glowSize[i * 2 + 1]);
        gl.useProgram(this.glowProgs[i]);
        gl.uniform1i(u.uImage, 0);
        if (i === 0) {
          gl.uniform2f(u.uSize, this.glowSize[0], this.glowSize[1]);
          gl.uniform1i(u.uToneFirst, bloom.last && !early ? 1 : 0);
          gl.uniform4fv(u.uTone, tone, 1, 4);
          gl.uniform4f(u.uMono, tone[5], tone[6], tone[7], tone[0]);
        } else if (i === 1) {
          gl.bindTexture(gl.TEXTURE_2D, this.glowTex[0]);
          gl.uniform1f(u.uRange, bloom.range);
        } else {
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, this.glowTex[1]);
          gl.activeTexture(gl.TEXTURE0);
          const star = bloom.star;
          for (let k = 0; k < 7; k++) {
            this.starWeights[k] = Math.exp((-k * k) / (2 * star.sigma * star.sigma)) / (Math.sqrt(2 * Math.PI) * star.sigma);
          }
          gl.uniform1i(u.uWide, 1);
          gl.uniform2f(u.uGlow, bloom.range, bloom.intensity);
          gl.uniform4f(u.uStar, star.range, star.intensity, (star.angle * Math.PI) / 180, star.length);
          gl.uniform1fv(u['uStarWeight[0]'], this.starWeights);
        }
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.viewport(0, 0, this.width, this.height);
      gl.enable(gl.SCISSOR_TEST);
      gl.bindTexture(gl.TEXTURE_2D, screen);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.glowTex[2]);
    }
    const glowing = bloom ? (bloom.last ? 2 : 1) : 0;
    let u = this.uFilter;
    if (post && !early) {
      calls += post.begin(screen, this.glowTex[2] ?? null, glowing, tone);
      u = post.finish.u;
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.viewport(0, 0, this.width, this.height);
      gl.enable(gl.SCISSOR_TEST);
    } else {
      gl.useProgram(this.filterProg);
      gl.uniform1i(u.uImage, 0);
      gl.uniform1i(u.uBloom, 1);
      gl.uniform1i(u.uGlowing, early ? 3 : glowing);
      gl.uniform2f(u.uStageScale, stage ? stage.width / viewport!.width : 0,
        stage ? stage.height / viewport!.height : 0);
      gl.uniform4fv(u.uTone, tone, 1, 4);
      gl.uniform4f(u.uMono, tone[5], tone[6], tone[7], tone[0]);
    }
    if (back) {
      // The stage reads framebuffer coordinates. The joined effects use the
      // playfield viewport, also on letterboxed canvases.
      if (viewport) gl.viewport(viewport.x ?? 0, viewport.y ?? 0, viewport.width, viewport.height);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, back.texture);
      gl.uniform1i(u.uTexture, 2);
      gl.uniform4fv(u.uGlowRect, back.glowRect);
      gl.uniformMatrix4fv(u.uViewProj, false, back.viewProj);
      gl.bindVertexArray(back.vao);
      gl.drawElements(gl.TRIANGLES, back.count, gl.UNSIGNED_INT, 0);
    } else {
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(null);
    return calls;
  }

  dispose(): void {
    const gl = this.gl;
    this.releaseScene();
    this.reducedTarget?.dispose();
    gl.deleteProgram(this.prog);
    gl.deleteProgram(this.spriteProg);
    gl.deleteProgram(this.filterProg);
    for (const prog of this.glowProgs) gl.deleteProgram(prog);
    gl.deleteBuffer(this.vbo);
    gl.deleteBuffer(this.ibo);
    gl.deleteVertexArray(this.vao);
    gl.deleteVertexArray(this.emptyVao);
    this.releaseFullTargets();
    this.scene = null;
  }
}
