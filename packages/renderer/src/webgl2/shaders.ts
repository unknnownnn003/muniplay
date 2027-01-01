import { Material } from './arcade-batch.js';

/**
 * GLSL ES 3.00 shaders for WebGL2FieldRenderer supporting both 1:1 CHUNITHM MATE (SDHD 2.50.00)
 * authentic game-asset rendering and clean-room procedural fallback when assets are not loaded.
 */

export const BACKDROP_VS = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  // Fullscreen triangle without VBO
  vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.9999, 1.0);
}
`;

export const BACKDROP_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec3 uSkyTop;
uniform vec3 uSkyHorizon;
uniform vec3 uSkyGlow;
uniform float uTime;
uniform float uFieldColorTint;
uniform sampler2D uBackdropTex;
uniform float uHasBackdrop;
uniform float uViewportAspect;
out vec4 fragColor;

void main() {
  if (uHasBackdrop > 0.5) {
    float vpAspect = uViewportAspect > 0.05 ? uViewportAspect : (16.0 / 9.0);
    float imgAspect = 16.0 / 9.0;
    vec2 centered = vUv - 0.5;
    if (vpAspect > imgAspect) {
      centered.y *= imgAspect / vpAspect;
    } else {
      centered.x *= vpAspect / imgAspect;
    }
    vec2 uv = centered + 0.5;
    // UNPACK_FLIP_Y_WEBGL = false -> v=0 is top of 1920x1080 PNG, vUv.y=1 is top of screen
    vec2 texUv = vec2(clamp(uv.x, 0.0, 1.0), clamp(1.0 - uv.y, 0.0, 1.0));
    vec3 col = texture(uBackdropTex, texUv).rgb;
    fragColor = vec4(col, 1.0);
    return;
  }

  float y = clamp(vUv.y, 0.0, 1.0);
  // Horizon sits near upper-middle of 16:9 arcade frame (~0.84 from bottom)
  float horizonY = 0.84;
  float distH = abs(y - horizonY);

  float stageDim = mix(0.38, 1.0, uFieldColorTint);
  float glowDim = mix(0.28, 1.0, uFieldColorTint);

  vec3 col = mix(uSkyHorizon, uSkyTop, smoothstep(0.0, 0.55, distH)) * stageDim;
  // Lower dark floor void beneath perspective track
  col = mix(col * 0.42, col, smoothstep(0.0, 0.72, y));

  // Luminous horizon aurora arc
  float dx = (vUv.x - 0.5) * 1.65;
  float glow = exp(-distH * 14.0) * exp(-dx * dx * 1.8);
  col += uSkyGlow * glow * 0.55 * glowDim;

  // Subtle animated radial light beams above horizon
  float ang = atan(y - horizonY + 0.04, vUv.x - 0.5);
  float rays = 0.5 + 0.5 * sin(ang * 18.0 + uTime * 0.45);
  col += uSkyGlow * rays * exp(-distH * 9.0) * 0.08 * glowDim;

  // Gentle vignette
  vec2 vig = (vUv - 0.5) * 1.45;
  col *= clamp(1.0 - dot(vig, vig) * 0.28, 0.5, 1.0);

  fragColor = vec4(col, 1.0);
}
`;

export const STAGE_PARTICLE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aQuad;     // [-1, 1] x [-1, 1]
layout(location = 1) in vec4 iRect;     // xy = ndcCenter, zw = halfSizeNdc
layout(location = 2) in vec4 iRotBlend; // x = rotRad, y = isAdditive
layout(location = 3) in vec4 iUvRect;   // u0, v0, u1, v1
layout(location = 4) in vec4 iColor;    // rgba
uniform float uViewportAspect;

out vec2 vUv;
out vec4 vColor;
out float vAdditive;

void main() {
  float aspect = uViewportAspect > 0.05 ? uViewportAspect : (16.0 / 9.0);
  float c = cos(iRotBlend.x);
  float s = sin(iRotBlend.x);
  // Rotate in units of the frame height; iRect.zw already carries the aspect ratio.
  vec2 scaled = vec2(aQuad.x * iRect.z * aspect, aQuad.y * iRect.w);
  vec2 rotated = vec2((scaled.x * c - scaled.y * s) / aspect, scaled.x * s + scaled.y * c);
  vec2 ndc = iRect.xy + rotated;

  // Top-down image UVs: aQuad.y = +1 -> v0 (top), aQuad.y = -1 -> v1 (bottom)
  vec2 localUv = vec2(aQuad.x * 0.5 + 0.5, 0.5 - aQuad.y * 0.5);
  vUv = mix(iUvRect.xy, iUvRect.zw, localUv);
  vColor = iColor;
  vAdditive = iRotBlend.y;
  gl_Position = vec4(ndc, 0.999, 1.0);
}
`;

export const STAGE_PARTICLE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
in vec4 vColor;
in float vAdditive;

uniform sampler2D uTexture;
out vec4 fragColor;

void main() {
  vec4 tex = texture(uTexture, vUv);
  float a = tex.a * vColor.a;
  if (a < 0.004) discard;
  vec3 rgb = tex.rgb * vColor.rgb;
  // Single-pass alpha + additive via gl.blendFunc(ONE, ONE_MINUS_SRC_ALPHA)
  fragColor = vec4(rgb * a, a * (1.0 - vAdditive));
}
`;

export const FIELD_DECK_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec4 aField;
uniform mat4 uViewProj;
out vec3 vWorldPos;
out vec2 vGuideUv;
flat out int vGuide;

void main() {
  vWorldPos = vec3(aField.x, 0.0, aField.y);
  vGuideUv = aField.zw;
  vGuide = aField.w < 0.0 ? 0 : 1;
  gl_Position = uViewProj * vec4(vWorldPos, 1.0);
}
`;

export const FIELD_DECK_FS = `#version 300 es
precision highp float;
precision highp sampler2DArray;

in vec3 vWorldPos;
in vec2 vGuideUv;
flat in int vGuide;

uniform vec3 uDeckBase;
uniform vec3 uRailTrim;
uniform vec3 uGoalLine;
uniform float uFieldColorTint;
uniform float uGuideDivisions;
uniform float uWallZ;
uniform float uWallEnabled;
uniform float uWallFeather;
uniform vec3 uTouchColor;
uniform float uLaneTouch[16];

uniform sampler2DArray uRibbonArray;
uniform vec3 uTile[39];
uniform float uHasAssets;
uniform float uFieldLineLayer;
uniform vec3 uSideTint;
uniform vec3 uMainTint;
uniform sampler2D uDeckTex;  // top view of a stage's own deck, X -36..36 by Z -500..-50: stage x left half + right half
uniform float uHasDeckTex;
uniform int uDeckState; // -1 for legacy decks
uniform int uDeckPass;       // 0 opaque deck, 1 tint multiplied into the stage, 2 premultiplied lines and touch light

out vec4 fragColor;

// Vertex gradient of the original deck model: tiles of 450 units, brightest at the near edge.
float deckGradient(float z) {
  float d = clamp(mod(-50.0 - z, 450.0), 0.0, 450.0);
  return d < 220.0 ? mix(1.0, 0.6, d / 220.0) : mix(0.6, 0.498, (d - 220.0) / 230.0);
}

vec4 originalDeck(float x, float z) {
  bool rail = abs(x) > 32.0;
  float tile = z < -500.0 ? 0.8 : 1.0;
  vec4 base;
  if (uHasDeckTex > 0.5) {
    float column = clamp((x + 36.0) / 144.0, 0.002, 0.498) + (uDeckPass == 2 ? 0.5 : 0.0);
    vec2 uv = vec2(column, z > -50.0 ? 1.0 : fract((z + 500.0) / 450.0));
    base = vec4(texture(uDeckTex, uv).rgb, 1.0);
    base.rgb *= tile;
  } else {
    float shade = z > -50.0 ? 1.0 : deckGradient(z) * tile;
    base = vec4((rail ? uSideTint : uMainTint) * shade, 1.0);
  }
  if (uDeckPass == 2 && uHasDeckTex < 0.5) base.rgb = vec3(0.0);
  vec3 col = (rail || uDeckState >= 0) ? base.rgb : base.rgb * uFieldColorTint;
  if (uDeckPass == 1) return vec4(col, base.a);

  float lane = clamp((x + 32.0) * 0.25, 0.0, 15.999);
  float touch = uLaneTouch[int(lane)];
  if (!rail && touch > 0.0 && z < -57.0) {
    col += uTouchColor * touch * 0.59 * clamp((z + 171.0) / 114.0, 0.0, 1.0);
  }

  return vec4(col, uDeckPass == 2 ? 0.0 : base.a);
}

vec4 sampleGuide() {
  vec3 tile = uTile[int(uFieldLineLayer)];
  vec2 dx = dFdx(vGuideUv), dy = dFdy(vGuideUv);
  if (uGuideDivisions == 8.0 && tile.z > 0.0) {
    // Native 16 x 64 inset to the right of the first 64 x 64 tile.
    // Its V neighbours are not copies. Wrap the two rows at the seam explicitly.
    vec2 unit = 1.0 / vec2(textureSize(uRibbonArray, 0).xy);
    vec2 scale = vec2(16.0 * unit.x, tile.y);
    float x = tile.x + vGuideUv.x * scale.x;
    float row = fract(vGuideUv.y) * tile.y;
    float halfRow = 0.5 * unit.y;
    if (row < halfRow || row > tile.y - halfRow) {
      vec4 last = textureLod(uRibbonArray, vec3(x, tile.y - halfRow, uFieldLineLayer), 0.0);
      vec4 first = textureLod(uRibbonArray, vec3(x, halfRow, uFieldLineLayer), 0.0);
      return mix(last, first, fract(row / unit.y + 0.5));
    }
    return textureGrad(uRibbonArray, vec3(x, row, uFieldLineLayer), dx * scale, dy * scale);
  }
  // Repeat the native tile away from the 08 inset. Differentiate before wrapping.
  vec2 uv = (fract(vGuideUv) + (tile.z > 0.0 ? 2.0 : 0.0)) * tile.xy;
  return textureGrad(uRibbonArray, vec3(uv, uFieldLineLayer), dx * tile.xy, dy * tile.xy);
}

void main() {
  if (vGuide != 0) {
    vec4 line = sampleGuide();
    // stevia::State._alphaRef is 25 on every FieldLine, 0 on barlines.
    if (line.a < 25.0 / 255.0) discard;
    fragColor = uDeckPass == 2 ? vec4(line.rgb * line.a, line.a) : line;
    return;
  }
  float x = vWorldPos.x;
  float z = vWorldPos.z;

  // Normalized lane coordinate [0..16] across X in [-32, +32]
  float laneCoord = (x + 32.0) * 0.25;
  bool insideField = (x >= -32.0 && x <= 32.0);
  float fadeFar = smoothstep(-600.0, -510.0, z);
  float wallVis = (uWallEnabled > 0.5)
    ? mix(0.22, 1.0, smoothstep(uWallZ - uWallFeather, uWallZ + uWallFeather, z))
    : 1.0;

  if (uHasAssets > 0.5) {
    vec4 deck = originalDeck(x, z);
    if (uDeckPass != 2 && deck.a < 0.5) discard;
    fragColor = deck;
    return;
  }

  // Side rails at |X| in [32.0, 36.0]
  if (!insideField) {
    float edgeDist = clamp((abs(x) - 32.0) / 4.0, 0.0, 1.0);
    // Procedural side rail fallback
    float railGlow = exp(-(abs(x) - 32.0) * 1.1);
    float railDim = mix(0.45, 1.0, uFieldColorTint);
    vec3 railCol = mix(uDeckBase * 0.5 * uFieldColorTint, uRailTrim * 1.15 * railDim, railGlow);
    fragColor = vec4(railCol * wallVis, 0.94 * fadeFar);
    return;
  }

  float laneIdx = floor(clamp(laneCoord, 0.0, 15.999));
  int iLane = int(laneIdx);

  float depthShade = mix(0.68, 1.05, smoothstep(-580.0, -65.0, z));
  vec3 col = uDeckBase * uFieldColorTint * depthShade;

  float alt = mod(laneIdx, 2.0);
  col += vec3(0.015, 0.022, 0.036) * alt * uFieldColorTint;

  if (uGuideDivisions >= 1.5) {
    float stepLanes = 16.0 / uGuideDivisions;
    float g = laneCoord / stepLanes;
    float fracG = abs(fract(g + 0.5) - 0.5);
    float fw = max(fwidth(g), 0.002);
    float lineMask = 1.0 - smoothstep(0.012, 0.012 + fw * 1.45, fracG);

    float innerMask = step(0.15, laneCoord) * step(laneCoord, 15.85);
    float isMajor = 1.0 - step(0.08, abs(fract(laneCoord * 0.25 + 0.5) - 0.5));
    float intensity = mix(0.28, 0.52, isMajor);
    col += mix(vec3(0.75, 0.88, 1.0), uRailTrim, 0.45) * lineMask * innerMask * intensity;
  }

  float touch = uLaneTouch[iLane];
  if (touch > 0.005) {
    float beamZ = smoothstep(-360.0, -65.0, z) * smoothstep(25.0, -55.0, z);
    float padZ = smoothstep(-82.0, -64.0, z) * smoothstep(18.0, -48.0, z);
    float laneCenterDist = abs(fract(laneCoord) - 0.5) * 2.0;
    float edgeSoft = 1.0 - smoothstep(0.76, 1.0, laneCenterDist);
    col += uTouchColor * touch * (beamZ * 0.55 + padZ * 0.65) * edgeSoft;
  }

  float dzGoal = abs(z - (-65.0));
  float fwZ = max(fwidth(z), 0.25);
  float goalCore = 1.0 - smoothstep(0.95, 0.95 + fwZ * 1.2, dzGoal);
  float goalHalo = exp(-dzGoal * 0.22);
  col += uGoalLine * goalHalo * 0.68 + vec3(1.0) * goalCore * 0.92;

  if (dzGoal < 4.5) {
    float tickFrac = abs(fract(laneCoord + 0.5) - 0.5);
    float fwL = max(fwidth(laneCoord), 0.005);
    float tickLine = 1.0 - smoothstep(0.03, 0.03 + fwL * 1.4, tickFrac);
    col += uGoalLine * tickLine * (1.0 - dzGoal / 4.5) * 0.5;
  }

  col *= wallVis;
  float alpha = mix(0.995, 0.80, uFieldColorTint) * fadeFar;
  fragColor = vec4(col, alpha);
}
`;

export const BARLINE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner; // x in [-32, 32], zOff in [-0.5, 0.5]
layout(location = 1) in float iZ;
layout(location = 2) in float iScaleOrMajor;

uniform mat4 uViewProj;
uniform float uHasAssets;
uniform vec3 uLineGeometry; // half-depth, height, symmetric V inset

out float vWorldZ;
out float vMajor;
out vec2 vUv;

void main() {
  float halfThickness = (uHasAssets > 0.5)
    ? uLineGeometry.x * iScaleOrMajor
    : mix(0.35, 0.85, iScaleOrMajor);
  float y = (uHasAssets > 0.5) ? uLineGeometry.y : 0.05;
  vec3 wp = vec3(aCorner.x, y, iZ + aCorner.y * halfThickness * 2.0);
  vWorldZ = wp.z;
  vMajor = iScaleOrMajor;
  vUv = vec2((aCorner.x + 32.0) / 64.0, 0.5 + aCorner.y * (1.0 - 2.0 * uLineGeometry.z));
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

export const BARLINE_FS = `#version 300 es
precision highp float;
precision highp sampler2DArray;

in float vWorldZ;
in float vMajor;
in vec2 vUv;

uniform float uWallZ;
uniform float uWallEnabled;
uniform float uWallFeather;
uniform sampler2DArray uRibbonArray;
uniform vec3 uTile[39];
uniform float uHasAssets;
uniform float uBarlineLayer;

out vec4 fragColor;

void main() {
  if (uHasAssets > 0.5) {
    vec2 scale = uTile[int(uBarlineLayer)].xy;
    vec2 dx = dFdx(vUv) * scale, dy = dFdy(vUv) * scale;
    if (uWallEnabled > 0.5 && vWorldZ < uWallZ) discard;
    fragColor = textureGrad(uRibbonArray, vec3(vUv * scale, uBarlineLayer), dx, dy);
    return;
  }
  float wallVis = (uWallEnabled > 0.5)
    ? smoothstep(uWallZ - uWallFeather, uWallZ + uWallFeather, vWorldZ)
    : 1.0;
  if (wallVis < 0.01) discard;
  float fade = smoothstep(-580.0, -490.0, vWorldZ);
  float alpha = mix(0.22, 0.58, vMajor) * fade * wallVis;
  vec3 col = mix(vec3(0.62, 0.72, 0.88), vec3(0.95, 0.98, 1.0), vMajor);
  fragColor = vec4(col, alpha);
}
`;

export const RIBBON_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec4 aColor;
layout(location = 3) in vec3 aMeta; // x=flags, y=brightness, z=world width

uniform mat4 uViewProj;

out vec2 vUv;
out vec2 vAcross; // u * width, width: stays straight when the ribbon changes width
out vec4 vColor;
out vec3 vMeta;
out float vWorldZ;

void main() {
  vUv = aUv;
  vAcross = vec2(aUv.x * aMeta.z, aMeta.z);
  vColor = aColor;
  vMeta = aMeta;
  vWorldZ = aPos.z;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

const RIBBON_FRAGMENT = `
void ribbon(int flags, float glow, float guideHalfNorm, float u, float vis) {
  vec2 uv = clamp(vec2(u, vUv.y), 0.01, 0.99);

  if (flags <= 2) {
    // Hold / Slide body adds onto the lane; brightness 1.5 while held, 0.4 once dropped.
    int bodyLayer = flags == 0 ? 0 : 1;
    vec4 body = texture(uRibbonArray, vec3(uv * uTile[bodyLayer].xy, float(bodyLayer)));
    vec3 light = min(body.rgb * glow, vec3(1.0)) * body.a;
    if (glow > 1.05) {
      light += vec3(1.0, 0.965, 0.369) * 0.11 * texture(uRibbonArray, vec3(uv * uTile[3].xy, 3.0)).a;
    }
    float cover = 0.0;
    if (flags == 1) {
      float uLine = (u - 0.5) / (2.0 * guideHalfNorm) + 0.5;
      if (uLine > 0.0 && uLine < 1.0) {
        vec4 line = textureLod(uRibbonArray, vec3(vec2(uLine, uv.y) * uTile[2].xy, 2.0), 0.0);
        light = mix(light, line.rgb, line.a);
        cover = line.a;
      }
    }
    fragColor = vec4(light * vis, cover * vis);
    return;
  }
  discard;
}
`;

export const RIBBON_FS = `#version 300 es
precision highp float;
precision highp sampler2DArray;

in vec2 vUv;
in vec2 vAcross;
in vec4 vColor;
in vec3 vMeta;
in float vWorldZ;

uniform float uWallZ;
uniform float uWallEnabled;
uniform float uWallFeather;
uniform sampler2DArray uRibbonArray;
uniform vec3 uTile[39];
uniform float uHasAssets;
uniform float uTime;

out vec4 fragColor;

${RIBBON_FRAGMENT}

void main() {
  float wallVis = (uWallEnabled > 0.5)
    ? smoothstep(uWallZ - uWallFeather, uWallZ + uWallFeather, vWorldZ)
    : 1.0;
  if (wallVis < 0.01) discard;

  int flags = int(vMeta.x + 0.5);
  float glow = vMeta.y;
  float width = max(vAcross.y, 0.001);
  float u = vAcross.x / width;
  float guideHalfNorm = 2.0 / width;
  float fadeFar = smoothstep(-600.0, -540.0, vWorldZ);

  if (uHasAssets > 0.5) {
    ribbon(flags, glow, guideHalfNorm, u, wallVis * fadeFar);
    return;
  }

  // ---- Procedural ribbon fallback ----
  if (flags == 3) {
    float edge = 1.0 - smoothstep(0.72, 1.0, abs(u - 0.5) * 2.0);
    float a = vColor.a * edge * wallVis * fadeFar;
    fragColor = vec4(vColor.rgb * a, a);
    return;
  }
  vec3 col = vColor.rgb;
  float alpha = vColor.a;

  float distCenter = abs(u - 0.5);
  float fwU = max(fwidth(u), 0.004);
  float borderMask = smoothstep(0.42 - fwU, 0.47, distCenter);
  col = mix(col, min(vec3(1.0), col * 1.45 + 0.25), borderMask * 0.8);

  if (flags == 1) {
    float guideLine = 1.0 - smoothstep(guideHalfNorm - fwU, guideHalfNorm + fwU, distCenter);
    col = mix(col, vec3(0.95, 0.99, 1.0), guideLine * 0.82);
  }

  if (flags == 4) {
    float core = 1.0 - smoothstep(0.15, 0.48, distCenter);
    col = mix(col, vec3(0.88, 1.0, 0.96), core * 0.35);
    alpha *= mix(0.65, 1.0, borderMask);
  }

  if (flags == 6) {
    col = vec3(0.88, 0.98, 1.0);
  }

  alpha = clamp(alpha, 0.0, 1.0) * wallVis * fadeFar;
  fragColor = vec4(col * glow * alpha, alpha);
}
`;

export const NOTE_VS = `#version 300 es
precision highp float;
// Per-vertex 9-slice mesh attributes
layout(location = 0) in vec2 aSlice;   // x = anchorX (-1/+1), y = capOffsetX
layout(location = 1) in vec2 aYZ;      // x = localY, y = localZ
layout(location = 2) in vec3 aNormal;
layout(location = 3) in vec3 aMetaUv;  // x = region (0=cap, 1=body, 2=core), y = u, z = v

// Per-instance attributes (divisor = 1): 12 floats split into 3 vec4s
layout(location = 4) in vec4 iTransform; // x = centerX, y = y, z = z, w = halfWidth
layout(location = 5) in vec4 iStyle;     // x = styleCode, y = heightScale, z = zScale, w = glow
layout(location = 6) in vec4 iTint;      // rgb custom tint (used by AirAction), a = alpha

uniform mat4 uViewProj;
uniform float uNoteThickness;

out vec3 vNormal;
out vec3 vMetaUv;
out vec4 vStyle;
out vec4 vTint;
out float vWorldZ;

void main() {
  float halfW = max(0.35, iTransform.w);
  float maxCap = halfW * 0.85;
  float clampedOffset = clamp(aSlice.y, -maxCap, maxCap);
  float localX = aSlice.x * halfW + clampedOffset;

  float localY = aYZ.x * iStyle.y;
  float localZ = aYZ.y * uNoteThickness * iStyle.z;

  vec3 wp = vec3(iTransform.x + localX, iTransform.y + localY, iTransform.z + localZ);
  vNormal = aNormal;
  vMetaUv = aMetaUv;
  vStyle = iStyle;
  vTint = iTint;
  vWorldZ = wp.z;

  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

export const NOTE_FS = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec3 vMetaUv;
in vec4 vStyle;
in vec4 vTint;
in float vWorldZ;

uniform float uTime;
uniform float uWallZ;
uniform float uWallEnabled;
uniform float uWallFeather;

out vec4 fragColor;

void main() {
  float wallVis = (uWallEnabled > 0.5)
    ? smoothstep(uWallZ - uWallFeather, uWallZ + uWallFeather, vWorldZ)
    : 1.0;
  if (wallVis < 0.01) discard;

  int style = int(vStyle.x + 0.5);
  float glow = vStyle.w;
  float region = vMetaUv.x;
  vec2 uv = vMetaUv.yz;

  vec3 baseCol = vec3(1.0, 0.18, 0.34);
  vec3 coreCol = vec3(1.0, 0.98, 0.98);
  vec3 capCol  = vec3(0.92, 0.95, 1.0);

  if (style == 1) {
    float pulse = 0.92 + 0.14 * sin(uTime * 14.0);
    baseCol = vec3(1.0, 0.82, 0.12) * pulse;
    coreCol = vec3(1.0, 0.99, 0.78) * 1.15;
    capCol  = vec3(1.0, 0.92, 0.45);
  } else if (style == 2 || style == 3) {
    baseCol = vec3(0.32, 0.84, 1.0);
    capCol  = vec3(0.92, 0.98, 1.0);
    float dirSign = (style == 2) ? -1.0 : 1.0;
    float chevron = fract((uv.x * 5.0 + dirSign * (abs(uv.y - 0.5) * 1.6 - uTime * 2.5)));
    float stripe = smoothstep(0.38, 0.52, chevron) * (1.0 - smoothstep(0.72, 0.85, chevron));
    coreCol = mix(vec3(0.75, 0.96, 1.0), vec3(1.0, 1.0, 1.0), stripe);
  } else if (style == 4) {
    baseCol = vec3(0.14, 0.06, 0.22);
    capCol  = vec3(0.32, 0.14, 0.44);
    float hazard = step(0.5, fract(uv.x * 6.0 + uv.y * 2.0));
    coreCol = mix(vec3(0.08, 0.03, 0.12), vec3(0.95, 0.15, 0.42), hazard);
  } else if (style == 5) {
    baseCol = vec3(1.0, 0.62, 0.12);
    coreCol = vec3(1.0, 0.95, 0.78);
  } else if (style == 6) {
    baseCol = vec3(0.12, 0.68, 1.0);
    coreCol = vec3(0.86, 0.98, 1.0);
  } else if (style == 7) {
    baseCol = vec3(0.45, 0.9, 1.0);
    coreCol = vec3(0.92, 1.0, 1.0);
  } else if (style == 8) {
    baseCol = vTint.rgb;
    coreCol = mix(vTint.rgb, vec3(1.0), 0.72);
    capCol  = mix(vTint.rgb, vec3(1.0), 0.55);
  }

  vec3 albedo = (region < 0.5) ? capCol : ((region > 1.5) ? coreCol : baseCol);

  vec3 N = normalize(vNormal);
  vec3 L = normalize(vec3(0.18, 0.85, 0.48));
  vec3 V = normalize(vec3(0.0, 0.42, 0.91));
  vec3 H = normalize(L + V);
  float diff = max(dot(N, L), 0.0);
  float spec = pow(max(dot(N, H), 0.0), 28.0);

  vec3 lit = albedo * (0.58 + 0.52 * diff) + vec3(1.0) * spec * 0.45;
  if (region > 1.5) {
    lit = max(lit, coreCol * 0.95);
  }
  lit *= glow;

  float fadeFar = smoothstep(-580.0, -500.0, vWorldZ);
  fragColor = vec4(lit, vTint.a * wallVis * fadeFar);
}
`;

/** Original note models, already expanded and ordered on the CPU (see `NoteModelBatcher`). */
const GLYPH_FRAGMENT = `
void glyph(vec4 vColor) {
  bool mips = all(greaterThanEqual(vUv, uMipRect.xy)) && all(lessThanEqual(vUv, uMipRect.zw));
  vec2 dx = dFdx(vUv), dy = dFdy(vUv);
  vec4 tex = mips ? textureGrad(uAtlas, vUv, dx, dy) : textureLod(uAtlas, vUv, 0.0);
  if (tex.a < 0.02) discard;

  float wallVis = 1.0;
  if (uClipWall > 0.5 && uWallEnabled > 0.5) {
    wallVis = step(uWallZ, vWorldZ);
  }
  // A negative vertex alpha marks an additive sprite.
  float a = tex.a * abs(vColor.a) * wallVis;
  fragColor = vec4(tex.rgb * vColor.rgb * a, vColor.a < 0.0 ? 0.0 : a);
}
`;

export const EFFECT_FRAGMENT = `
uniform sampler2D uTexture;
uniform vec4 uGlowRect;
void effect(vec3 color) {
  vec2 size = vRect.zw - vRect.xy;
  vec2 inset = vec2(0.5) / vec2(textureSize(uTexture, 0));
  vec2 uv = clamp(vRect.xy + fract(vUv) * size, vRect.xy + inset, vRect.zw - inset);
  vec2 dx = dFdx(vUv) * size, dy = dFdy(vUv) * size;
  vec4 tex = all(equal(vRect, uGlowRect)) ? textureGrad(uTexture, uv, dx, dy) : textureLod(uTexture, uv, 0.0);
  fragColor = vec4(tex.rgb * tex.a * color, 0.0);
}
`;

// The material is constant per primitive. Only model triangles are backface culled.
// Keep flipbook expansion in the vertex shader, including the legacy sheet inset.
export const ARCADE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec4 aRect;
layout(location = 3) in vec3 aMeta;
layout(location = 4) in vec2 aLayerUv;
layout(location = 5) in float aKind;
uniform mat4 uViewProj;
uniform float uSheetCols;
uniform bool uOverlay;

flat out int vKind;
out vec2 vUv;
out vec2 vLayerUv;
flat out vec4 vRect;
out float vAlpha;
flat out int vMode;
out float vWorldZ;
out vec3 vTint;
out vec4 vColor;
out vec3 vMeta;
out vec2 vAcross;

void main() {
  vKind = int(aKind);
  vec3 pos = aPos;
  vUv = aUv;
  vLayerUv = aLayerUv;
  vRect = aRect;
  vAlpha = aMeta.x;
  vMode = 0;
  vWorldZ = aPos.z;
  vTint = vec3(1.0);
  vColor = aRect;
  vMeta = aMeta;
  vAcross = vec2(aUv.x * aMeta.z, aMeta.z);
  if (vKind == ${Material.MODEL}) {
    int tint = int(aMeta.z);
    vTint = vec3(tint & 255, (tint >> 8) & 255, tint >> 16) / 255.0;
    vMode = int(aMeta.y + 0.5);
  } else if (vKind == ${Material.FLIPBOOK}) {
    pos += vec3(aUv * aMeta.x * 0.5, 0.0);
    vec2 cellUv = vec2(aUv.x * (0.5 - aRect.w) + 0.5, 0.5 - aUv.y * 0.5);
    vMeta = vec3(uSheetCols == 1.0 ? cellUv : (aRect.yz + clamp(cellUv, 0.004, 0.996)) / uSheetCols, aRect.x);
  }
  gl_Position = uViewProj * vec4(pos, 1.0);
  if (uOverlay && vKind != ${Material.MODEL}) gl_Position.z = -gl_Position.w;
}
`;

export const ARCADE_FS = `#version 300 es
precision highp float;
precision highp sampler2DArray;
flat in int vKind;
in vec2 vUv;
in vec2 vLayerUv;
flat in vec4 vRect;
in float vAlpha;
flat in int vMode;
in float vWorldZ;
in vec3 vTint;
in vec4 vColor;
in vec3 vMeta;
in vec2 vAcross;
uniform sampler2D uNotesAtlas;
uniform vec4 uLayerRect;
uniform float uWallZ;
uniform float uWallEnabled;
uniform float uWallFeather;
uniform sampler2D uAtlas;
uniform vec4 uMipRect;
uniform float uClipWall;
uniform sampler2D uWallTex;
uniform sampler2DArray uRibbonArray;
uniform vec3 uTile[39];
uniform sampler2DArray uFlipbookArray;
out vec4 fragColor;

${EFFECT_FRAGMENT}
${GLYPH_FRAGMENT}
${RIBBON_FRAGMENT}

// The cells of the atlas have mip levels of their own in the game, so the level is worked out here.
float level(vec2 uv, vec2 size) {
  if ((vMode & 32) == 0) return 0.0;
  vec2 texels = size * vec2(textureSize(uNotesAtlas, 0));
  vec2 dx = dFdx(uv) * texels, dy = dFdy(uv) * texels;
  float lod = 0.5 * log2(max(max(dot(dx, dx), dot(dy, dy)), 1e-8));
  return clamp((vMode & 16) != 0 ? lod - 1.5 : lod, 0.0, 2.0);
}

void model() {
  if (!gl_FrontFacing) discard;
  if (uWallEnabled > 0.5 && vWorldZ < uWallZ) discard;

  vec2 size = vRect.zw - vRect.xy;
  vec2 local = (vMode & 4) != 0 ? fract(vUv) : clamp(vUv, 0.0, 1.0);
  vec2 inset = vec2(0.5) / vec2(textureSize(uNotesAtlas, 0));
  vec2 uv = clamp(vRect.xy + local * size, vRect.xy + inset, vRect.zw - inset);
  vec4 tex = textureLod(uNotesAtlas, uv, level(vUv, size));

  vec2 layerSize = uLayerRect.zw - uLayerRect.xy;
  float layerLod = level(vLayerUv, layerSize);
  if ((vMode & 8) != 0) {
    vec2 layerUv = clamp(uLayerRect.xy + clamp(vLayerUv, 0.0, 1.0) * layerSize, uLayerRect.xy + inset, uLayerRect.zw - inset);
    tex.rgb *= textureLod(uNotesAtlas, layerUv, layerLod).rgb;
  }

  tex.rgb *= vTint;
  float alpha = tex.a * vAlpha;
  int blend = vMode & 3;
  if (blend == 0) fragColor = vec4(tex.rgb * alpha, alpha);
  else if (blend == 1) fragColor = vec4(tex.rgb * alpha, 0.0);
  else fragColor = vec4(0.0, 0.0, 0.0, alpha * (1.0 - tex.g));
}

void main() {
  if (vKind == ${Material.MODEL}) model();
  else if (vKind == ${Material.GLYPH}) glyph(vColor);
  else if (vKind == ${Material.WALL}) {
    vec4 tex = texture(uWallTex, vUv);
    float alpha = tex.a * vAlpha;
    fragColor = vec4(tex.rgb * alpha, alpha);
  }
  else if (vKind == ${Material.FLIPBOOK}) fragColor = vec4(texture(uFlipbookArray, vMeta).rgb, 0.0);
  else if (vKind == ${Material.EFFECT}) effect(vMeta);
  else {
    if (uWallEnabled > 0.5 && vWorldZ < uWallZ) discard;
    float width = max(vAcross.y, 0.001);
    ribbon(int(vMeta.x + 0.5), vMeta.y, 2.0 / width, vAcross.x / width, 1.0);
  }
}
`;

export const CHEVRON_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;

// Per-instance: 3 vec4s
layout(location = 3) in vec4 iPosTilt;   // xyz = world pos, w = tiltRad
layout(location = 4) in vec4 iScaleFlip; // xyz = scale, w = flipY (+1 up, -1 down)
layout(location = 5) in vec4 iColor;     // rgba

uniform mat4 uViewProj;

out vec3 vNormal;
out vec4 vColor;
out float vWorldZ;

void main() {
  vec3 p = aPos;
  p.y *= iScaleFlip.w;
  p *= iScaleFlip.xyz;

  float c = cos(iPosTilt.w);
  float s = sin(iPosTilt.w);
  vec2 rot = vec2(p.x * c - p.y * s, p.x * s + p.y * c);
  p.xy = rot;

  vec3 n = aNormal;
  n.y *= iScaleFlip.w;
  n.xy = vec2(n.x * c - n.y * s, n.x * s + n.y * c);

  vec3 wp = iPosTilt.xyz + p;
  vNormal = normalize(n);
  vColor = iColor;
  vWorldZ = wp.z;

  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

export const CHEVRON_FS = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec4 vColor;
in float vWorldZ;

uniform float uWallZ;
uniform float uWallEnabled;
uniform float uWallFeather;

out vec4 fragColor;

void main() {
  float wallVis = (uWallEnabled > 0.5)
    ? smoothstep(uWallZ - uWallFeather, uWallZ + uWallFeather, vWorldZ)
    : 1.0;
  if (wallVis < 0.01) discard;

  vec3 L = normalize(vec3(0.2, 0.78, 0.58));
  float diff = max(dot(normalize(vNormal), L), 0.0);
  vec3 col = vColor.rgb * (0.65 + 0.55 * diff) + vColor.rgb * 0.18;
  float fadeFar = smoothstep(-580.0, -490.0, vWorldZ);
  fragColor = vec4(col, vColor.a * wallVis * fadeFar);
}
`;

export const WALL_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner; // x in [-36, 36], y in [0, 54]
uniform mat4 uViewProj;
uniform float uWallZ;
out vec2 vLocalXY;

void main() {
  vLocalXY = aCorner;
  gl_Position = uViewProj * vec4(aCorner.x, aCorner.y, uWallZ, 1.0);
}
`;

export const WALL_FS = `#version 300 es
precision highp float;
in vec2 vLocalXY;
uniform vec3 uWallTrim;
out vec4 fragColor;

void main() {
  float y = vLocalXY.y;
  float xNorm = abs(vLocalXY.x) / 36.0;
  float bottomEdge = exp(-y * 0.95);

  vec3 panelCol = vec3(0.03, 0.05, 0.09);
  float sideEdge = smoothstep(0.92, 1.0, xNorm);
  float scan = 0.5 + 0.5 * sin(y * 3.5);
  vec3 col = panelCol + uWallTrim * (bottomEdge * 1.15 + sideEdge * 0.45 + scan * 0.03);
  float alpha = mix(0.84, 0.94, bottomEdge);
  fragColor = vec4(col, alpha);
}
`;

export const GLYPH_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec4 aColor;

uniform mat4 uViewProj;

out vec2 vUv;
out vec4 vColor;
out float vWorldZ;

void main() {
  vUv = aUv;
  vColor = aColor;
  vWorldZ = aPos.z;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

export const GLYPH_FS = `#version 300 es
precision highp float;
in vec2 vUv;
in vec4 vColor;
in float vWorldZ;

uniform sampler2D uAtlas;
uniform vec4 uMipRect;
uniform float uWallZ;
uniform float uWallEnabled;
uniform float uWallFeather;
uniform float uClipWall;

out vec4 fragColor;

${GLYPH_FRAGMENT}

void main() {
  glyph(vColor);
}
`;

export const PARTICLE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aQuad;     // [-1, 1] x [-1, 1]
layout(location = 1) in vec4 iPosSize;  // xyz = pos, w = size
layout(location = 2) in vec4 iColor;    // rgba
layout(location = 3) in vec4 iMotion;   // x = stretch, yz = normalized 2D dir

uniform mat4 uViewProj;
uniform vec3 uCamRight;
uniform vec3 uCamUp;

out vec2 vLocal;
out vec4 vColor;

void main() {
  vLocal = aQuad;
  vColor = iColor;
  vec2 dir = iMotion.yz;
  vec2 perp = vec2(-dir.y, dir.x);
  vec2 local = perp * (aQuad.x * iPosSize.w) + dir * (aQuad.y * iPosSize.w * iMotion.x);
  vec3 worldPos = iPosSize.xyz
    + uCamRight * local.x
    + uCamUp * local.y;
  gl_Position = uViewProj * vec4(worldPos, 1.0);
}
`;

export const PARTICLE_FS = `#version 300 es
precision highp float;
in vec2 vLocal;
in vec4 vColor;

out vec4 fragColor;

void main() {
  float d2 = dot(vLocal, vLocal);
  if (d2 > 1.0) discard;
  float core = exp(-d2 * 5.2);
  float shape = clamp(core * 0.78 + (1.0 - d2) * 0.22, 0.0, 1.0);
  vec3 col = mix(vColor.rgb, vec3(1.0), core * 0.32);
  float a = vColor.a * shape * 0.65;
  fragColor = vec4(col * a, 0.0);
}
`;

/** Compiles and links a WebGL2 shader program, throwing a clear error with info log on failure. */
export function createShaderProgram(
  gl: WebGL2RenderingContext,
  vsSource: string,
  fsSource: string,
  label: string,
): WebGLProgram {
  const vs = gl.createShader(gl.VERTEX_SHADER);
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  if (!vs || !fs) {
    throw new Error(`[renderer] Failed to allocate shader objects for ${label}`);
  }

  gl.shaderSource(vs, vsSource);
  gl.compileShader(vs);
  if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(vs) ?? 'unknown';
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error(`[renderer] Vertex shader compile error (${label}): ${log}`);
  }

  gl.shaderSource(fs, fsSource);
  gl.compileShader(fs);
  if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(fs) ?? 'unknown';
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error(`[renderer] Fragment shader compile error (${label}): ${log}`);
  }

  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error(`[renderer] Failed to create program (${label})`);
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);

  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) ?? 'unknown';
    gl.deleteProgram(prog);
    throw new Error(`[renderer] Program link error (${label}): ${log}`);
  }
  return prog;
}
