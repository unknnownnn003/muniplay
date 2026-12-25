/**
 * Clean-room GLSL ES 3.00 shaders for the 11-pass WebGL2FieldRenderer.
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
out vec4 fragColor;

void main() {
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

export const FIELD_DECK_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
uniform mat4 uViewProj;
out vec3 vWorldPos;

void main() {
  vWorldPos = aPos;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

export const FIELD_DECK_FS = `#version 300 es
precision highp float;
in vec3 vWorldPos;

uniform vec3 uDeckBase;
uniform vec3 uRailTrim;
uniform vec3 uGoalLine;
uniform vec3 uKeyBeam;
uniform float uFieldColorTint;
uniform float uGuideDivisions;
uniform float uWallZ;
uniform float uWallEnabled;
uniform float uWallFeather;
uniform float uLaneGlow[16];

out vec4 fragColor;

void main() {
  float x = vWorldPos.x;
  float z = vWorldPos.z;

  // Normalized lane coordinate [0..16] across X in [-32, +32]
  float laneCoord = (x + 32.0) * 0.25;
  bool insideField = (x >= -32.0 && x <= 32.0);

  // Side trim rails outside [-32, +32]
  if (!insideField) {
    float edgeDist = abs(x) - 32.0;
    float railGlow = exp(-edgeDist * 1.1);
    float railDim = mix(0.45, 1.0, uFieldColorTint);
    vec3 railCol = mix(uDeckBase * 0.5 * uFieldColorTint, uRailTrim * 1.15 * railDim, railGlow);
    float fadeFar = smoothstep(-600.0, -480.0, z);
    float railWallVis = (uWallEnabled > 0.5)
      ? mix(0.22, 1.0, smoothstep(uWallZ - uWallFeather, uWallZ + uWallFeather, z))
      : 1.0;
    fragColor = vec4(railCol * railWallVis, 0.94 * fadeFar);
    return;
  }

  // Base deck tinted by FieldColor (1.0 .. 0.0 -> pure black at -5)
  float depthShade = mix(0.68, 1.05, smoothstep(-580.0, -65.0, z));
  vec3 col = uDeckBase * uFieldColorTint * depthShade;

  // Subtle checkerboard lane alternation for crisp lane readability
  float laneIdx = floor(clamp(laneCoord, 0.0, 15.999));
  float alt = mod(laneIdx, 2.0);
  col += vec3(0.015, 0.022, 0.036) * alt * uFieldColorTint;

  // fwidth-antialiased GuideLine dividers (OFF / 2 / 4 / 8 / 16)
  if (uGuideDivisions >= 1.5) {
    float stepLanes = 16.0 / uGuideDivisions;
    float g = laneCoord / stepLanes;
    float fracG = abs(fract(g + 0.5) - 0.5);
    float fw = max(fwidth(g), 0.002);
    float lineMask = 1.0 - smoothstep(0.012, 0.012 + fw * 1.45, fracG);

    // Exclude outer edges (drawn by rail)
    float innerMask = step(0.15, laneCoord) * step(laneCoord, 15.85);
    // Stronger accent on center/quarter lines
    float isMajor = 1.0 - step(0.08, abs(fract(laneCoord * 0.25 + 0.5) - 0.5));
    float intensity = mix(0.28, 0.52, isMajor);
    col += mix(vec3(0.75, 0.88, 1.0), uRailTrim, 0.45) * lineMask * innerMask * intensity;
  }

  // Responsive 16-lane touch key-beams
  int iLane = int(laneIdx);
  float press = uLaneGlow[iLane];
  if (press > 0.005) {
    float beamZ = smoothstep(-360.0, -65.0, z) * smoothstep(25.0, -55.0, z);
    float padZ = smoothstep(-82.0, -64.0, z) * smoothstep(18.0, -48.0, z);
    float laneCenterDist = abs(fract(laneCoord) - 0.5) * 2.0;
    float edgeSoft = 1.0 - smoothstep(0.76, 1.0, laneCenterDist);
    col += uKeyBeam * press * (beamZ * 0.55 + padZ * 0.65) * edgeSoft;
  }

  // Glowing GoalLine at Z = -65.0
  float dzGoal = abs(z - (-65.0));
  float fwZ = max(fwidth(z), 0.25);
  float goalCore = 1.0 - smoothstep(0.95, 0.95 + fwZ * 1.2, dzGoal);
  float goalHalo = exp(-dzGoal * 0.22);
  col += uGoalLine * goalHalo * 0.68 + vec3(1.0) * goalCore * 0.92;

  // Subtle horizontal tick marks along judge zone for 16 lanes
  if (dzGoal < 4.5) {
    float tickFrac = abs(fract(laneCoord + 0.5) - 0.5);
    float fwL = max(fwidth(laneCoord), 0.005);
    float tickLine = 1.0 - smoothstep(0.03, 0.03 + fwL * 1.4, tickFrac);
    col += uGoalLine * tickLine * (1.0 - dzGoal / 4.5) * 0.5;
  }

  // Smooth fade at far boundary and optional Wall Z occlusion
  float fadeFar = smoothstep(-600.0, -530.0, z);
  float wallVis = 1.0;
  if (uWallEnabled > 0.5) {
    // Keep deck subtly darkened behind wall shutter
    wallVis = mix(0.28, 1.0, smoothstep(uWallZ - uWallFeather, uWallZ + uWallFeather, z));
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
layout(location = 2) in float iMajor;

uniform mat4 uViewProj;
out float vWorldZ;
out float vMajor;

void main() {
  float halfThickness = mix(0.35, 0.85, iMajor);
  vec3 wp = vec3(aCorner.x, 0.05, iZ + aCorner.y * halfThickness);
  vWorldZ = wp.z;
  vMajor = iMajor;
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

export const BARLINE_FS = `#version 300 es
precision highp float;
in float vWorldZ;
in float vMajor;

uniform float uWallZ;
uniform float uWallEnabled;
uniform float uWallFeather;

out vec4 fragColor;

void main() {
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
layout(location = 3) in vec3 aMeta; // x=flags, y=glow, z=guideHalfWidthNorm

uniform mat4 uViewProj;

out vec2 vUv;
out vec4 vColor;
out vec3 vMeta;
out float vWorldZ;

void main() {
  vUv = aUv;
  vColor = aColor;
  vMeta = aMeta;
  vWorldZ = aPos.z;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

export const RIBBON_FS = `#version 300 es
precision highp float;
in vec2 vUv;
in vec4 vColor;
in vec3 vMeta;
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

  int flags = int(vMeta.x + 0.5);
  float glow = vMeta.y;
  float guideHalfNorm = vMeta.z;

  // Ground drop shadow (Layer 28)
  if (flags == 3) {
    float edge = 1.0 - smoothstep(0.72, 1.0, abs(vUv.x - 0.5) * 2.0);
    fragColor = vec4(vColor.rgb, vColor.a * edge * wallVis);
    return;
  }

  vec3 col = vColor.rgb;
  float alpha = vColor.a;

  // Crisp luminous outer borders along U = 0 and U = 1
  float distCenter = abs(vUv.x - 0.5);
  float fwU = max(fwidth(vUv.x), 0.004);
  float borderMask = smoothstep(0.42 - fwU, 0.47, distCenter);
  col = mix(col, min(vec3(1.0), col * 1.45 + 0.25), borderMask * 0.8);

  // Slide center guide line (halfWidth = 2.0 world units) ONLY when flags == 1 (SLD/SXD/SLC/SXC with slideMode==0)
  // Hidden when flags == 2 (slideMode === 1 / NCL)!
  if (flags == 1) {
    float guideLine = 1.0 - smoothstep(guideHalfNorm - fwU, guideHalfNorm + fwU, distCenter);
    col = mix(col, vec3(0.95, 0.99, 1.0), guideLine * 0.82);
  }

  // AirHold / AirSlide translucent glowing energy band
  if (flags == 4) {
    float core = 1.0 - smoothstep(0.15, 0.48, distCenter);
    col = mix(col, vec3(0.88, 1.0, 0.96), core * 0.35);
    alpha *= mix(0.65, 1.0, borderMask);
  }

  // Slide interior relay joint bar
  if (flags == 6) {
    col = vec3(0.88, 0.98, 1.0);
  }

  // Apply active-held sinusoidal glow pulse
  col *= glow;
  float fadeFar = smoothstep(-600.0, -540.0, vWorldZ);
  fragColor = vec4(col, clamp(alpha, 0.0, 1.0) * wallVis * fadeFar);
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
  // Clamp end-cap offset so narrow 1-lane notes never invert while wide notes keep crisp bevels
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

  vec3 baseCol = vec3(1.0, 0.18, 0.34); // 0: TAP crimson
  vec3 coreCol = vec3(1.0, 0.98, 0.98);
  vec3 capCol  = vec3(0.92, 0.95, 1.0);

  if (style == 1) {
    // EXTAP: luminous golden yellow
    float pulse = 0.92 + 0.14 * sin(uTime * 14.0);
    baseCol = vec3(1.0, 0.82, 0.12) * pulse;
    coreCol = vec3(1.0, 0.99, 0.78) * 1.15;
    capCol  = vec3(1.0, 0.92, 0.45);
  } else if (style == 2 || style == 3) {
    // FLICK: metallic silver/cyan with directional chevron core (style 2 = FLICK_L '<', style 3 = FLICK_R '>')
    baseCol = vec3(0.32, 0.84, 1.0);
    capCol  = vec3(0.92, 0.98, 1.0);
    float dirSign = (style == 2) ? -1.0 : 1.0;
    float chevron = fract((uv.x * 5.0 + dirSign * (abs(uv.y - 0.5) * 1.6 - uTime * 2.5)));
    float stripe = smoothstep(0.38, 0.52, chevron) * (1.0 - smoothstep(0.72, 0.85, chevron));
    coreCol = mix(vec3(0.75, 0.96, 1.0), vec3(1.0, 1.0, 1.0), stripe);
  } else if (style == 4) {
    // MINE: dark violet/black with crimson hazard stripes
    baseCol = vec3(0.14, 0.06, 0.22);
    capCol  = vec3(0.32, 0.14, 0.44);
    float hazard = step(0.5, fract(uv.x * 6.0 + uv.y * 2.0));
    coreCol = mix(vec3(0.08, 0.03, 0.12), vec3(0.95, 0.15, 0.42), hazard);
  } else if (style == 5) {
    // HOLD head/tail: warm amber-orange
    baseCol = vec3(1.0, 0.62, 0.12);
    coreCol = vec3(1.0, 0.95, 0.78);
  } else if (style == 6) {
    // SLIDE head/tail: electric cyan-blue
    baseCol = vec3(0.12, 0.68, 1.0);
    coreCol = vec3(0.86, 0.98, 1.0);
  } else if (style == 7) {
    // SLIDE joint relay bar
    baseCol = vec3(0.45, 0.9, 1.0);
    coreCol = vec3(0.92, 1.0, 1.0);
  } else if (style == 8) {
    // AIR_ACTION floating 3D bar (tinted by custom air color)
    baseCol = vTint.rgb;
    coreCol = mix(vTint.rgb, vec3(1.0), 0.72);
    capCol  = mix(vTint.rgb, vec3(1.0), 0.55);
  }

  vec3 albedo = (region < 0.5) ? capCol : ((region > 1.5) ? coreCol : baseCol);

  // Crisp studio 3-point arcade lighting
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

  // Tilt around Z axis for diagonal Air directions (AUR/AUL/ADR/ADL)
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

  // Sleek frosted dark glass shutter with glowing lower laser edge at y = 0
  vec3 panelCol = vec3(0.03, 0.05, 0.09);
  float bottomEdge = exp(-y * 0.95);
  float sideEdge = smoothstep(0.92, 1.0, xNorm);

  // Subtle horizontal tech scanlines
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
uniform float uWallZ;
uniform float uWallEnabled;
uniform float uWallFeather;
uniform float uClipWall;

out vec4 fragColor;

void main() {
  vec4 tex = texture(uAtlas, vUv);
  if (tex.a < 0.02) discard;

  float wallVis = 1.0;
  if (uClipWall > 0.5 && uWallEnabled > 0.5) {
    wallVis = smoothstep(uWallZ - uWallFeather, uWallZ + uWallFeather, vWorldZ);
  }
  fragColor = vec4(tex.rgb * vColor.rgb, tex.a * vColor.a * wallVis);
}
`;

export const PARTICLE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aQuad;     // [-1, 1] x [-1, 1]
layout(location = 1) in vec4 iPosSize;  // xyz = pos, w = size
layout(location = 2) in vec4 iColor;    // rgba
layout(location = 3) in vec3 iMotion;   // x = stretch, yz = normalized 2D (right, up) direction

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
  // Under gl.blendFunc(SRC_ALPHA, ONE), keep RGB un-premultiplied by shape so luminance never squares
  fragColor = vec4(col, vColor.a * shape * 0.65);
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
