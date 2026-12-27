import { createShaderProgram } from './shaders.js';

/** Settings of a stage's exposure, tone curve and glow (star filter 6001213). */
export interface StageTonemap {
  /** Share of the exposure that the glow's source takes part in, 0..1. */
  bloomRetinaRatio: number;
  /** Luma that starts to glow. */
  bloomRange: number;
  /** Added to `bloomRange` for each coarser level. */
  bloomLevelRange: number;
  bloomIntensity: number;
  /** Subtracted from every channel before the luma test. */
  bloomOffset: number;
  /** Streaks spread evenly over a full turn; 0 for none. */
  starCount: number;
  /** Direction of the first streak: degrees clockwise from up. */
  starAngle: number;
  /** Streak length; 1 reaches 64 texels of the quarter picture. */
  starLength: number;
  starRetinaRatio: number;
  starRange: number;
  starIntensity: number;
  starOffset: number;
  /** Share of the exposure that the picture takes part in, 0..1. */
  toneRetinaRatio: number;
  /** Share of the way the exposure moves towards its target in one 60 fps frame. */
  toneRetinaSpeed: number;
  toneMiddleGray: number;
  /** Uncharted 2 curve: shoulder, linear strength, linear angle, toe strength, toe numerator, toe denominator, white. */
  curve: readonly number[];
}

/** Rows of the quarter picture, those of a 1080p one. */
const QUARTER_HEIGHT = 270;
/** Widest quarter picture for which the game makes four levels. */
const QUARTER_MAX_WIDTH = 1024;
/** A step back of up to this many frames is clock jitter; a larger one is a seek. */
const JITTER_FRAMES = 2;

const gauss = (x: number, sigma: number): number => Math.exp((-x * x) / (2 * sigma * sigma)) / (Math.sqrt(2 * Math.PI) * sigma);

/** Weights of the eight parts of a streak, for streaks without colour fringes. */
const STREAK_WEIGHTS = /* @__PURE__ */ (() => {
  const base = Array.from({ length: 8 }, (_, k) => gauss(k, 2.5));
  const rest = (1 - base.reduce((a, b) => a + b, 0)) / 8;
  return base.map((w, k) => (w + rest) * 6 * gauss(k, 3));
})();

const LUMA = 'const vec3 LUMA = vec3(0.299, 0.587, 0.114);';

const HEADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
${LUMA}
`;

const TRIANGLE = 'gl_Position = vec4(float((gl_VertexID & 1) << 2) - 1.0, float((gl_VertexID & 2) << 1) - 1.0, 0.0, 1.0);';

const PASS_VS = `${HEADER}
void main() {
  ${TRIANGLE}
}
`;

const EXTRACT = `
const float W[6] = float[6](0.199471, 0.176033, 0.120985, 0.064759, 0.026995, 0.008764);
uniform vec4 uBloom; // threshold, offset, intensity, share of the exposure
uniform vec2 uLevel; // threshold step per level, middle grey
vec3 extract(vec3 c, vec4 p, float exposure, float level) {
  c = max(c * mix(1.0, uLevel.y / (exposure + 0.001), p.w) - p.y, 0.0);
  return c * max(dot(c, LUMA) - p.x - level * uLevel.x, 0.0) * p.z;
}
`;

/**
 * Coarsest level: a texel is 16 filtered samples of the level before, about the fourth mipmap. The two
 * levels between are single filtered samples of a mipmap twice their size, the mean of its 2x2 texels.
 */
const COARSEST = `
uniform sampler2D uQuarter;
uniform ivec2 uCoarsest;
vec3 coarsest(ivec2 at) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    vec2 tap = (vec2(i & 3, i >> 2) - 1.5) * 0.25;
    sum += textureLod(uQuarter, (vec2(at) + 0.5 + tap) / vec2(uCoarsest), 4.0).rgb;
  }
  return sum / 16.0;
}
`;

const QUARTER_FS = `${HEADER}
uniform sampler2D uImage;
uniform vec2 uSize;
out vec4 fragColor;
void main() {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    sum += textureLod(uImage, (gl_FragCoord.xy + vec2(i & 1, i >> 1) * 0.5 - 0.25) / uSize, 0.0).rgb;
  }
  fragColor = vec4(sum * 0.25, 1.0);
}
`;

/** Meters the exposure on the middle 4x4 texels of the coarsest level, as the game does. */
const COARSE_VS = `${HEADER}
${COARSEST}
uniform sampler2D uCoarse; // of the frame before
uniform ivec2 uSize;
uniform float uAdapt;
flat out float vExposure;
void main() {
  ${TRIANGLE}
  float sum = 0.0;
  for (int i = 0; i < 16; i++) {
    vec2 at = clamp(vec2(uCoarsest) * 0.5 + vec2(i & 3, i >> 2) - 2.0, vec2(0.0), vec2(uCoarsest - 1));
    ivec2 a = ivec2(at), b = min(a + 1, uCoarsest - 1);
    vec2 f = at - vec2(a);
    vec3 c = mix(mix(coarsest(a), coarsest(ivec2(b.x, a.y)), f.x), mix(coarsest(ivec2(a.x, b.y)), coarsest(b), f.x), f.y);
    sum += log(dot(c, LUMA) + 0.05);
  }
  float target = exp(sum / 16.0);
  vExposure = max(uAdapt < 1.0 ? mix(texelFetch(uCoarse, ivec2(0, uSize.y), 0).r, target, uAdapt) : target, 0.01);
}
`;

/** The two coarsest glow levels in one pass, with the exposure in an extra row above them. */
const COARSE_FS = `${HEADER}
${EXTRACT}
${COARSEST}
uniform ivec2 uSize;
flat in float vExposure;
out vec4 fragColor;
vec3 wide[80];
vec3 across[80];
void main() {
  ivec2 here = ivec2(gl_FragCoord.xy);
  if (here.y >= uSize.y) {
    fragColor = vec4(vExposure);
    return;
  }
  int row = uCoarsest.x, count = min(row * uCoarsest.y, 80);
  for (int i = 0; i < 80; i++) {
    if (i >= count) break;
    wide[i] = extract(coarsest(ivec2(i % row, i / row)), uBloom, vExposure, 3.0);
  }
  for (int i = 0; i < 80; i++) {
    if (i >= count) break;
    vec3 sum = vec3(0.0);
    for (int x = -5; x <= 5; x++) {
      int at = i % row + x;
      if (at >= 0 && at < row) sum += W[abs(x)] * wide[i + x];
    }
    across[i] = sum;
  }
  for (int i = 0; i < 80; i++) {
    if (i >= count) break;
    vec3 sum = vec3(0.0);
    for (int y = -5; y <= 5; y++) {
      int at = i + y * row;
      if (at >= 0 && at < count) sum += W[abs(y)] * across[at];
    }
    wide[i] = sum;
  }
  vec3 sum = vec3(0.0);
  for (int y = -5; y <= 5; y++) for (int x = -5; x <= 5; x++) {
    ivec2 at = here + ivec2(x, y);
    if (any(lessThan(at, ivec2(0))) || any(greaterThanEqual(at, uSize))) continue;
    vec2 p = clamp((vec2(at) + 0.5) / vec2(uSize) * vec2(uCoarsest) - 0.5, vec2(0.0), vec2(uCoarsest - 1));
    ivec2 a = ivec2(p), b = min(a + 1, uCoarsest - 1);
    vec2 f = p - vec2(a);
    vec3 up = mix(mix(wide[a.x + a.y * row], wide[b.x + a.y * row], f.x), mix(wide[a.x + b.y * row], wide[b.x + b.y * row], f.x), f.y);
    sum += W[abs(x)] * W[abs(y)] * max(extract(textureLod(uQuarter, (vec2(at) + 0.5) / vec2(uSize), 3.0).rgb, uBloom, vExposure, 2.0), up);
  }
  fragColor = vec4(sum, 1.0);
}
`;

/** Second glow level, stacked above the light that makes streaks, which needs the quarter picture's size. */
const MIDDLE_FS = `${HEADER}
${EXTRACT}
uniform sampler2D uQuarter;
uniform sampler2D uCoarse;
uniform ivec2 uSize;
uniform vec4 uStar; // as uBloom
out vec4 fragColor;
void main() {
  ivec2 here = ivec2(gl_FragCoord.xy);
  ivec2 coarse = textureSize(uCoarse, 0) - ivec2(0, 1);
  float exposure = texelFetch(uCoarse, ivec2(0, coarse.y), 0).r;
  int split = textureSize(uQuarter, 0).y;
  vec3 sum = vec3(0.0);
  if (here.y < split) {
    sum = extract(texelFetch(uQuarter, here, 0).rgb, uStar, exposure, 0.0);
  } else if (here.x < uSize.x) {
    here.y -= split;
    for (int y = -5; y <= 5; y++) for (int x = -5; x <= 5; x++) {
      ivec2 at = here + ivec2(x, y);
      if (any(lessThan(at, ivec2(0))) || any(greaterThanEqual(at, uSize))) continue;
      vec2 p = clamp((vec2(at) + 0.5) / vec2(uSize) * vec2(coarse), vec2(0.5), vec2(coarse) - 0.5);
      vec3 up = textureLod(uCoarse, p / vec2(coarse + ivec2(0, 1)), 0.0).rgb;
      sum += W[abs(x)] * W[abs(y)] * max(extract(textureLod(uQuarter, (vec2(at) + 0.5) / vec2(uSize), 1.0).rgb, uBloom, exposure, 1.0), up);
    }
  }
  fragColor = vec4(sum, 1.0);
}
`;

/** Finest glow level, blurred along rows only, and the finished streaks. */
const FINE_FS = `${HEADER}
${EXTRACT}
uniform sampler2D uQuarter;
uniform sampler2D uCoarse;
uniform sampler2D uMiddle;
uniform ivec2 uSize; // of the second level
uniform vec3 uStreak; // count, first direction (radians), length
layout(location = 0) out vec4 fragGlow;
layout(location = 1) out vec4 fragStar;
const float STREAK[8] = float[8](${STREAK_WEIGHTS.map((w) => w.toFixed(7)).join(', ')});
vec3 source(vec2 at, vec2 size) {
  // Black outside the picture, fading over the last half texel as a border colour does.
  vec2 inside = clamp(0.5 + min(at, size - at), 0.0, 1.0);
  if (inside.x * inside.y == 0.0) return vec3(0.0);
  return textureLod(uMiddle, clamp(at, vec2(0.5), size - 0.5) / vec2(textureSize(uMiddle, 0)), 0.0).rgb * inside.x * inside.y;
}
float share(int texel, float stride) {
  float sum = 0.0;
  for (int j = 0; j < 8; j++) sum += max(1.0 - abs(float(j) * stride - float(texel)), 0.0);
  return sum / 8.0;
}
void main() {
  ivec2 size = textureSize(uQuarter, 0);
  ivec2 here = ivec2(gl_FragCoord.xy);
  float exposure = texelFetch(uCoarse, ivec2(0, textureSize(uCoarse, 0).y - 1), 0).r;
  vec3 sum = vec3(0.0);
  for (int x = -5; x <= 5; x++) {
    ivec2 at = here + ivec2(x, 0);
    if (at.x < 0 || at.x >= size.x) continue;
    vec2 p = clamp((vec2(at) + 0.5) / vec2(size) * vec2(uSize), vec2(0.5), vec2(uSize) - 0.5) + vec2(0.0, size.y);
    vec3 up = textureLod(uMiddle, p / vec2(textureSize(uMiddle, 0)), 0.0).rgb;
    sum += W[abs(x)] * max(extract(texelFetch(uQuarter, at, 0).rgb, uBloom, exposure, 0.0), up);
  }
  fragGlow = vec4(sum, 1.0);
  sum = vec3(0.0);
  int arms = int(uStreak.x);
  // Each of the 8 parts is the mean of 8 even steps, filtered a second time: weights of whole texels along the longer axis.
  for (int arm = 0; arm < arms; arm++) {
    float angle = uStreak.y + float(arm) * 6.2831853 / uStreak.x;
    vec2 unit = vec2(sin(angle), cos(angle));
    float longer = max(abs(unit.x), abs(unit.y));
    int reach = int(ceil(7.0 * longer * uStreak.z - 0.001));
    int texels = reach > 4 ? 2 : 1; // long ones take two texels per lookup
    for (int m = 0; m <= reach; m += texels) {
      float a = share(m, longer * uStreak.z), b = texels == 2 ? share(m + 1, longer * uStreak.z) : 0.0;
      if (a + b == 0.0) continue;
      vec2 at = gl_FragCoord.xy - unit * (float(m) + b / (a + b)) / longer;
      for (int k = 0; k < 8; k++) sum += (a + b) * STREAK[k] * source(at - unit * uStreak.z * 8.0 * float(k), vec2(size));
    }
  }
  fragStar = vec4(sum, 1.0);
}
`;

const FINAL_FS = `${HEADER}
uniform sampler2D uImage;
uniform sampler2D uCoarse;
uniform sampler2D uGlow;
uniform sampler2D uStar;
uniform vec2 uView;
uniform vec2 uExposure; // share, middle grey
uniform vec4 uCurve; // A, B, CB, DE
uniform vec3 uCurveEnd; // DF, E/F, 1/f(white)
uniform vec4 uTone; // brightness, contrast, gamma, power
uniform float uSaturation;
out vec4 fragColor;
const float W[7] = float[7](0.199471, 0.176033, 0.120985, 0.064759, 0.026995, 0.008764, 0.0);
vec3 tone(vec3 c) {
  c = pow(max(pow(max(c, 0.0) + 1.0, vec3(uTone.w)) - 1.0, 0.0), vec3(uTone.z)) + uTone.x - 0.5;
  c = max(c * uTone.y + 0.5, 0.0);
  return mix(vec3(dot(c, LUMA)), c, uSaturation);
}
/** Blurs along columns while enlarging: 12 rows in 6 filtered lookups. */
vec3 glow() {
  vec2 size = vec2(textureSize(uGlow, 0));
  vec2 at = gl_FragCoord.xy / uView * size;
  float y = clamp(at.y, 0.5, size.y - 0.5) - 0.5;
  float row = floor(y), f = y - row;
  vec3 sum = textureLod(uStar, at / size, 0.0).rgb;
  for (int i = -5; i <= 5; i += 2) {
    float r = row + float(i);
    float a = r < 0.0 || r >= size.y ? 0.0 : mix(W[abs(i)], W[abs(i - 1)], f);
    float b = r < -1.0 || r >= size.y - 1.0 ? 0.0 : mix(W[abs(i + 1)], W[abs(i)], f);
    if (a + b > 0.0) sum += (a + b) * textureLod(uGlow, vec2(at.x, r + 0.5 + b / (a + b)) / size, 0.0).rgb;
  }
  return sum;
}
void main() {
  vec3 c = max(texelFetch(uImage, ivec2(gl_FragCoord.xy), 0).rgb, 0.0);
  float exposure = texelFetch(uCoarse, ivec2(0, textureSize(uCoarse, 0).y - 1), 0).r;
  // Dark pictures lose colour to a blue tint, as night vision does.
  c = mix(c, dot(c, LUMA) * vec3(1.05, 0.97, 1.27), clamp((1.0 - (exposure + 1.5) / 4.1) * uExposure.x, 0.0, 1.0));
  c = pow(c * mix(1.0, uExposure.y / (exposure + 0.001), uExposure.x), vec3(2.2));
  c = (c * (uCurve.x * c + uCurve.z) + uCurve.w) / (c * (uCurve.x * c + uCurve.y) + uCurveEnd.x) - uCurveEnd.y;
  c = pow(max(c * uCurveEnd.z, 0.0), vec3(1.0 / 2.2));
  fragColor = vec4(tone(c + glow()), 1.0);
}
`;

const UNIFORMS = [
  'uImage', 'uQuarter', 'uCoarse', 'uMiddle', 'uGlow', 'uSize', 'uCoarsest', 'uAdapt', 'uBloom', 'uLevel', 'uStar',
  'uStreak', 'uView', 'uExposure', 'uCurve', 'uCurveEnd', 'uTone', 'uSaturation',
] as const;

type Pass = Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null> & { prog: WebGLProgram };

/**
 * Exposure, tone curve, glow, streaks and colour filter of the stages that carry filter 6001213, in
 * five draw calls. Runs over the resolved picture of the stage.
 */
export class StageTonemapPass {
  private readonly vao: WebGLVertexArrayObject;
  private readonly quarter: Pass;
  private readonly coarse: Pass;
  private readonly middle: Pass;
  private readonly fine: Pass;
  private readonly final: Pass;
  private readonly fbos: WebGLFramebuffer[] = [];
  /** Quarter picture with mipmaps, two coarse buffers used in turn, second level, finest level, streaks. */
  private textures: WebGLTexture[] = [];
  /** Width and height of the four levels. */
  private readonly sizes = new Int32Array(8);
  private width = 0;
  private height = 0;
  private turn = 0;
  private lastFrame = Number.NaN;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly colorFormat: number,
  ) {
    this.vao = gl.createVertexArray()!;
    this.quarter = this.pass(PASS_VS, QUARTER_FS, 'stageQuarter');
    this.coarse = this.pass(COARSE_VS, COARSE_FS, 'stageCoarseGlow');
    this.middle = this.pass(PASS_VS, MIDDLE_FS, 'stageMiddleGlow');
    this.fine = this.pass(PASS_VS, FINE_FS, 'stageFineGlow');
    this.final = this.pass(PASS_VS, FINAL_FS, 'stageTonemap');
    for (let i = 0; i < 5; i++) this.fbos.push(gl.createFramebuffer()!);
  }

  /** Allocates the buffers; only the shape of the picture matters, they are always those of 1080p. */
  resize(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    const gl = this.gl;
    this.width = width;
    this.height = height;
    const s = this.sizes;
    const wide = Math.round((QUARTER_HEIGHT * width) / Math.max(1, height));
    s[0] = Math.min(QUARTER_MAX_WIDTH, Math.max(16, wide));
    s[1] = QUARTER_HEIGHT;
    for (let i = 2; i < 8; i++) s[i] = Math.max(4, Math.ceil(s[i - 2] / 4));
    for (const tex of this.textures) gl.deleteTexture(tex);
    this.textures = [
      this.target(0, s[0], s[1], 5),
      this.target(1, s[4], s[5] + 1),
      this.target(2, s[4], s[5] + 1),
      this.target(3, s[0], s[1] + s[3]),
      this.target(4, s[0], s[1]),
      this.target(4, s[0], s[1], 1, 1),
    ];
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.reset();
  }

  /** Makes the next picture start with a settled exposure, as after a change of stage. */
  reset(): void {
    this.lastFrame = Number.NaN;
  }

  /**
   * Writes the finished picture into `target`, which stays bound, and returns the draw calls.
   * `frame` counts 60 fps frames; the same frame twice gives the same picture. The last pass runs
   * with the scissor test on, inside the caller's scissor box.
   */
  render(
    source: WebGLTexture,
    settings: StageTonemap,
    frame: number,
    tone: readonly number[],
    target: WebGLFramebuffer | null,
    width: number,
    height: number,
  ): number {
    if (this.textures.length === 0) return 0;
    const gl = this.gl;
    const s = this.sizes;
    const before = this.textures[1 + this.turn];
    this.turn ^= 1;
    const coarse = this.textures[1 + this.turn];

    gl.bindVertexArray(this.vao);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);

    let u = this.begin(this.quarter, 0, s[0], s[1]);
    this.bind(0, source);
    gl.uniform1i(u.uImage, 0);
    gl.uniform2f(u.uSize, s[0], s[1]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.bind(0, this.textures[0]);
    gl.generateMipmap(gl.TEXTURE_2D);

    u = this.begin(this.coarse, 1 + this.turn, s[4], s[5] + 1);
    this.bind(1, before);
    this.glowUniforms(u, settings);
    gl.uniform2i(u.uSize, s[4], s[5]);
    gl.uniform2i(u.uCoarsest, s[6], s[7]);
    gl.uniform1f(u.uAdapt, this.adapt(frame, settings.toneRetinaSpeed));
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    u = this.begin(this.middle, 3, s[0], s[1] + s[3]);
    this.bind(1, coarse);
    this.glowUniforms(u, settings);
    gl.uniform2i(u.uSize, s[2], s[3]);
    gl.uniform4f(u.uStar, settings.starRange, settings.starOffset, settings.starIntensity, settings.starRetinaRatio);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    u = this.begin(this.fine, 4, s[0], s[1]);
    this.bind(2, this.textures[3]);
    this.glowUniforms(u, settings);
    gl.uniform1i(u.uMiddle, 2);
    gl.uniform2i(u.uSize, s[2], s[3]);
    gl.uniform3f(u.uStreak, settings.starCount, (settings.starAngle * Math.PI) / 180, settings.starLength);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    u = this.final;
    gl.useProgram(u.prog);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, width, height);
    gl.enable(gl.SCISSOR_TEST);
    this.bind(0, source);
    this.bind(2, this.textures[4]);
    this.bind(3, this.textures[5]);
    gl.uniform1i(u.uImage, 0);
    gl.uniform1i(u.uCoarse, 1);
    gl.uniform1i(u.uGlow, 2);
    gl.uniform1i(u.uStar, 3);
    gl.uniform2f(u.uView, width, height);
    gl.uniform2f(u.uExposure, settings.toneRetinaRatio, settings.toneMiddleGray);
    const v = settings.curve;
    const w = v[6];
    const white = (w * (v[0] * w + v[2] * v[1]) + v[3] * v[4]) / (w * (v[0] * w + v[1]) + v[3] * v[5]) - v[4] / v[5];
    gl.uniform4f(u.uCurve, v[0], v[1], v[2] * v[1], v[3] * v[4]);
    gl.uniform3f(u.uCurveEnd, v[3] * v[5], v[4] / v[5], 1 / white);
    gl.uniform4f(u.uTone, tone[1], tone[2], tone[3], tone[4]);
    gl.uniform1f(u.uSaturation, tone[0]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(null);
    return 5;
  }

  dispose(): void {
    const gl = this.gl;
    for (const tex of this.textures) gl.deleteTexture(tex);
    for (const fbo of this.fbos) gl.deleteFramebuffer(fbo);
    this.textures.length = 0;
    this.fbos.length = 0;
    for (const pass of [this.quarter, this.coarse, this.middle, this.fine, this.final]) gl.deleteProgram(pass.prog);
    gl.deleteVertexArray(this.vao);
  }

  /** Share of the way to the target exposure that the time since the last picture covers. */
  private adapt(frame: number, speed: number): number {
    const passed = frame - this.lastFrame;
    if (passed <= 0 && passed >= -JITTER_FRAMES) return 0;
    this.lastFrame = frame;
    return passed > 0 ? 1 - Math.pow(1 - speed, passed) : 1;
  }

  private begin(pass: Pass, fbo: number, width: number, height: number): Pass {
    const gl = this.gl;
    gl.useProgram(pass.prog);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[fbo]);
    gl.viewport(0, 0, width, height);
    return pass;
  }

  private bind(unit: number, tex: WebGLTexture): void {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(this.gl.TEXTURE_2D, tex);
  }

  private glowUniforms(u: Pass, settings: StageTonemap): void {
    const gl = this.gl;
    gl.uniform1i(u.uQuarter, 0);
    gl.uniform1i(u.uCoarse, 1);
    gl.uniform4f(u.uBloom, settings.bloomRange, settings.bloomOffset, settings.bloomIntensity, settings.bloomRetinaRatio);
    gl.uniform2f(u.uLevel, settings.bloomLevelRange, settings.toneMiddleGray);
  }

  private pass(vs: string, fs: string, label: string): Pass {
    const prog = createShaderProgram(this.gl, vs, fs, label);
    const out = { prog } as Pass;
    for (const name of UNIFORMS) out[name] = this.gl.getUniformLocation(prog, name);
    return out;
  }

  private target(fbo: number, width: number, height: number, levels = 1, attachment = 0): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, levels, this.colorFormat, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_NEAREST : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[fbo]);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + attachment, gl.TEXTURE_2D, tex, 0);
    return tex;
  }
}
