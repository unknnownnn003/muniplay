import type { AssetImageSource, StageSceneAsset, StageSceneMetadata } from '../types.js';
import { createShaderProgram } from './shaders.js';
import { POSE_TEXELS, SLOT_TEXELS, STAGE_DATA_WIDTH, StageGraph } from './stage-graph.js';

const SMALL_SIZE = 256;
const LARGE_SIZE = 1024;
const VERTEX_STRIDE = 52;
const NEAR = 0.5;
const FAR = 40000;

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
uniform mat4 uView;
uniform highp sampler2D uData;
uniform int uSlotBase;

out vec4 vUv;
out vec4 vColor;
out vec3 vNormal;
out vec3 vWorld;
flat out ivec3 vFlags; // flags, base layer, second layer

vec4 fetchData(int i) {
  return texelFetch(uData, ivec2(i % ${STAGE_DATA_WIDTH}, i / ${STAGE_DATA_WIDTH}), 0);
}

void main() {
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
  // Cofactors of the 3x3 part, so that unevenly scaled models keep perpendicular normals.
  vec3 normal = vec3(
    dot(cross(r1.xyz, r2.xyz), aNormal),
    dot(cross(r2.xyz, r0.xyz), aNormal),
    dot(cross(r0.xyz, r1.xyz), aNormal));
  int slot = uSlotBase + int(aSlot) * ${SLOT_TEXELS};
  vec4 offset = fetchData(slot + 1);
  int flags = int(aFlags);
  vFlags = ivec3(flags, int(aLayers.x), int(aLayers.y));
  vUv = aUv + offset;
  if ((flags & 8) != 0) {
    vec3 facing = normalize(mat3(uView) * normal);
    vUv.xy = facing.xy * vec2(0.5, -0.5) + 0.5;
  }
  vColor = aColor * fetchData(slot);
  vNormal = normal;
  vWorld = world;
  gl_Position = uViewProj * vec4(world, 1.0);
}
`;

const STAGE_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;
in vec4 vUv;
in vec4 vColor;
in vec3 vNormal;
in vec3 vWorld;
flat in ivec3 vFlags;

uniform sampler2DArray uSmall;
uniform sampler2DArray uLarge;
uniform vec3 uAmbient;
uniform int uLightCount;
uniform vec3 uLightDir[4];
uniform vec3 uLightColor[4];
uniform int uRimCount;
uniform vec4 uRim[2];
uniform vec3 uCameraPos;
uniform vec4 uFogColor; // a: enabled
uniform vec4 uFogParams;
uniform bool uPremultiply;

out vec4 fragColor;

vec4 sampleLayer(vec2 uv, int layer) {
  vec4 a = texture(uSmall, vec3(uv, float(layer & 127)));
  vec4 b = texture(uLarge, vec3(uv, float(layer & 127)));
  return layer > 127 ? b : a;
}

void main() {
  int flags = vFlags.x;
  if ((flags & 128) != 0 && !gl_FrontFacing) discard;
  vec4 base = sampleLayer(vUv.xy, vFlags.y);
  vec4 second = sampleLayer(vUv.zw, vFlags.z);
  vec3 rgb = vColor.rgb;
  vec3 glow = vec3(0.0);
  if ((flags & 1) != 0) {
    vec3 n = normalize(vNormal);
    vec3 light = uAmbient;
    for (int i = 0; i < uLightCount; i++) light += max(dot(n, uLightDir[i]), 0.0) * uLightColor[i];
    rgb *= light;
    float facing = clamp(abs(dot(n, normalize(uCameraPos - vWorld))), 0.0, 1.0);
    for (int i = 0; i < uRimCount; i++) glow += pow(1.0 - facing, uRim[i].a) * uRim[i].rgb;
  }
  float alpha = vColor.a * base.a;
  if ((flags & 16) != 0 && alpha < 25.0 / 255.0) discard;
  rgb *= base.rgb;
  if ((flags & 2) != 0) {
    if ((flags & 4) != 0) {
      rgb *= second.rgb;
      alpha *= second.a;
    } else {
      rgb += second.rgb * second.a;
    }
  }
  rgb += glow;
  if ((flags & 32) != 0 && uFogColor.a > 0.5) {
    float clear = (uFogParams.y - length(uCameraPos - vWorld)) / (uFogParams.y - uFogParams.x) + uFogParams.z; // start > end fogs the near side
    rgb = mix(uFogColor.rgb, rgb, clamp(clear, uFogParams.z, uFogParams.w));
  }
  // Alpha blended and additive surfaces share a draw call: premultiplied, the latter without coverage.
  if (uPremultiply) fragColor = vec4(min(rgb, 1.0) * alpha, (flags & 64) != 0 ? 0.0 : alpha);
  else fragColor = vec4(rgb, alpha);
}
`;

const SPRITE_VS = `#version 300 es
precision highp float;
uniform mat4 uCorners; // NDC xy + uv per corner
out vec2 vUv;
void main() {
  vec4 c = uCorners[gl_VertexID];
  vUv = c.zw;
  gl_Position = vec4(c.xy, 0.0, 1.0);
}
`;

const SPRITE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uImage;
uniform vec4 uColor;
uniform vec2 uOffset;
out vec4 fragColor;
void main() {
  fragColor = texture(uImage, vUv + uOffset) * uColor;
}
`;

const FILTER_VS = `#version 300 es
void main() {
  gl_Position = vec4(float((gl_VertexID & 1) << 2) - 1.0, float((gl_VertexID & 2) << 1) - 1.0, 0.0, 1.0);
}
`;

/** Channel value where the glow of a stage with threshold 1 would start, fitted on footage of stage 11. */
const BLOOM_THRESHOLD = 1.125;

const BLOOM_FS = `#version 300 es
precision highp float;
uniform sampler2D uImage;
uniform vec2 uGlow; // threshold, intensity
out vec4 fragColor;
void main() {
  vec2 px = 1.0 / vec2(textureSize(uImage, 0));
  vec2 uv = gl_FragCoord.xy * 4.0 * px;
  vec3 c = texture(uImage, uv - px).rgb + texture(uImage, uv + px).rgb
    + texture(uImage, uv + vec2(px.x, -px.y)).rgb + texture(uImage, uv + vec2(-px.x, px.y)).rgb;
  fragColor = vec4(max(c * 0.25 - uGlow.x, 0.0) * uGlow.y, 1.0);
}
`;

const FILTER_FS = `#version 300 es
precision highp float;
uniform sampler2D uImage;
uniform sampler2D uBloom;
uniform bool uGlowing;
uniform vec4 uTone; // brightness, contrast, gamma, power
uniform float uSaturation;
out vec4 fragColor;
void main() {
  vec3 c = texelFetch(uImage, ivec2(gl_FragCoord.xy), 0).rgb;
  if (uGlowing) {
    vec2 uv = gl_FragCoord.xy / vec2(textureSize(uImage, 0));
    for (int i = 0; i < 4; i++) {
      vec2 d = 0.5 / vec2(textureSize(uBloom, i));
      c += 0.0625 * (textureLod(uBloom, uv - d, float(i)).rgb + textureLod(uBloom, uv + d, float(i)).rgb
        + textureLod(uBloom, uv + vec2(d.x, -d.y), float(i)).rgb + textureLod(uBloom, uv + vec2(-d.x, d.y), float(i)).rgb);
    }
    c = min(c, 1.0);
  }
  c = pow(max(pow(c + 1.0, vec3(uTone.w)) - 1.0, 0.0), vec3(uTone.z)) + uTone.x - 0.5;
  c = max(c * uTone.y + 0.5, 0.0);
  fragColor = vec4(mix(vec3(dot(c, vec3(0.299, 0.587, 0.114))), c, uSaturation), 1.0);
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

type Uniforms = Record<string, WebGLUniformLocation | null>;

function uniforms(gl: WebGL2RenderingContext, prog: WebGLProgram, names: readonly string[]): Uniforms {
  const out: Uniforms = {};
  for (const n of names) out[n] = gl.getUniformLocation(prog, n);
  return out;
}

function uploadArray(gl: WebGL2RenderingContext, images: readonly AssetImageSource[], size: number): WebGLTexture {
  const tex = gl.createTexture()!;
  const edge = images.length > 0 ? size : 1;
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.log2(edge) + 1, gl.RGBA8, edge, edge, Math.max(1, images.length));
  for (let i = 0; i < images.length; i++) {
    const image = images[i] as TexImageSource;
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, edge, edge, 1, gl.RGBA, gl.UNSIGNED_BYTE, image);
  }
  gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
  return tex;
}

function uploadImage(gl: WebGL2RenderingContext, image: AssetImageSource): WebGLTexture {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image as TexImageSource);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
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
  private readonly prog: WebGLProgram;
  private readonly spriteProg: WebGLProgram;
  private readonly filterProg: WebGLProgram;
  private readonly bloomProg: WebGLProgram;
  private readonly u: Uniforms;
  private readonly uSprite: Uniforms;
  private readonly uFilter: Uniforms;
  private readonly uBloomPass: Uniforms;

  private readonly vao: WebGLVertexArrayObject;
  private readonly vbo: WebGLBuffer;
  private readonly ibo: WebGLBuffer;
  private readonly emptyVao: WebGLVertexArrayObject;
  private screenFbo: WebGLFramebuffer | null = null;
  private screenTex: WebGLTexture | null = null;
  private bloomFbo: WebGLFramebuffer | null = null;
  private bloomTex: WebGLTexture | null = null;
  private width = 0;
  private height = 0;

  private scene: StageSceneAsset | null = null;
  private uploaded: StageSceneAsset | null = null;
  private graph: StageGraph | null = null;
  private dataTex: WebGLTexture | null = null;
  private smallTex: WebGLTexture | null = null;
  private largeTex: WebGLTexture | null = null;
  private images: WebGLTexture[] = [];

  private readonly lightDir = new Float32Array(4 * 3);
  private readonly lightCol = new Float32Array(4 * 3);
  private readonly rim = new Float32Array(2 * 4);
  private readonly ambient = new Float32Array(3);
  private readonly fogColor = new Float32Array(4);
  private readonly camPos = new Float32Array(3);
  private readonly corners = new Float32Array(16);
  private readonly proj = new Float32Array(16);
  /** Column-major matrices of the stage's own camera for the last drawn frame. */
  readonly view = new Float32Array(16);
  readonly viewProj = new Float32Array(16);

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.prog = createShaderProgram(gl, STAGE_VS, STAGE_FS, 'stageScene');
    this.spriteProg = createShaderProgram(gl, SPRITE_VS, SPRITE_FS, 'stageSprite');
    this.filterProg = createShaderProgram(gl, FILTER_VS, FILTER_FS, 'stageFilter');
    this.bloomProg = createShaderProgram(gl, FILTER_VS, BLOOM_FS, 'stageBloom');
    this.u = uniforms(gl, this.prog, [
      'uViewProj', 'uView', 'uData', 'uSlotBase', 'uSmall', 'uLarge', 'uAmbient', 'uLightCount', 'uLightDir[0]',
      'uLightColor[0]', 'uRimCount', 'uRim[0]', 'uCameraPos', 'uFogColor', 'uFogParams', 'uPremultiply',
    ]);
    this.uSprite = uniforms(gl, this.spriteProg, ['uCorners', 'uImage', 'uColor', 'uOffset']);
    this.uFilter = uniforms(gl, this.filterProg, ['uImage', 'uBloom', 'uGlowing', 'uTone', 'uSaturation']);
    this.uBloomPass = uniforms(gl, this.bloomProg, ['uImage', 'uGlow']);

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
    this.scene = scene ?? null;
    if (scene && scene !== this.uploaded) this.upload(scene);
  }

  hasScene(): boolean {
    return this.scene !== null;
  }

  /** Allocates the picture the colour filter reads; call with the size of the framebuffer drawn into. */
  resize(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    const gl = this.gl;
    this.width = width;
    this.height = height;
    if (this.screenTex) gl.deleteTexture(this.screenTex);
    if (this.bloomTex) gl.deleteTexture(this.bloomTex);
    this.screenFbo ??= gl.createFramebuffer()!;
    this.bloomFbo ??= gl.createFramebuffer()!;
    this.screenTex = this.target(this.screenFbo, width, height, 1);
    this.bloomTex = this.target(this.bloomFbo, Math.max(8, width >> 2), Math.max(8, height >> 2), 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private target(fbo: WebGLFramebuffer, width: number, height: number, levels: number): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_NEAREST : gl.LINEAR);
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
    const indexOffset = meta.vertexCount * VERTEX_STRIDE;
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(bin, 0, indexOffset), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint8Array(bin, indexOffset), gl.STATIC_DRAW);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    this.smallTex = uploadArray(gl, textures.small, SMALL_SIZE);
    this.largeTex = uploadArray(gl, textures.large, LARGE_SIZE);
    this.images = textures.images.map((image) => uploadImage(gl, image));
    this.graph = new StageGraph(meta);
    this.dataTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.dataTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, STAGE_DATA_WIDTH, this.graph.dataRows);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.uploaded = scene;
  }

  private releaseScene(): void {
    const gl = this.gl;
    for (const tex of [this.smallTex, this.largeTex, this.dataTex, ...this.images]) if (tex) gl.deleteTexture(tex);
    this.smallTex = this.largeTex = this.dataTex = null;
    this.images = [];
    this.graph = null;
    this.uploaded = null;
  }

  private computeCamera(meta: StageSceneMetadata, world: Float64Array, aspect: number): void {
    const e = meta.camera.eye * 12;
    const t = meta.camera.target * 12;
    const ex = world[e + 3], ey = world[e + 7], ez = world[e + 11];
    this.camPos[0] = ex;
    this.camPos[1] = ey;
    this.camPos[2] = ez;
    let fx = world[t + 3] - ex, fy = world[t + 7] - ey, fz = world[t + 11] - ez;
    const fl = Math.hypot(fx, fy, fz) || 1;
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

    const f = 1 / Math.tan((meta.camera.fov * Math.PI) / 360);
    const p = this.proj;
    p.fill(0);
    p[0] = f / aspect;
    p[5] = f;
    p[10] = (FAR + NEAR) / (NEAR - FAR);
    p[11] = -1;
    p[14] = (2 * FAR * NEAR) / (NEAR - FAR);
    const out = this.viewProj;
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        let s = 0;
        for (let k = 0; k < 4; k++) s += p[k * 4 + r] * v[c * 4 + k];
        out[c * 4 + r] = s;
      }
    }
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

  private drawSprites(meta: StageSceneMetadata, graph: StageGraph, front: boolean): number {
    const gl = this.gl;
    let calls = 0;
    for (let i = 0; i < meta.sprites.length; i++) {
      const sprite = meta.sprites[i];
      if (sprite.front !== front) continue;
      if (calls === 0) {
        gl.useProgram(this.spriteProg);
        gl.bindVertexArray(this.emptyVao);
        gl.activeTexture(gl.TEXTURE0);
        gl.uniform1i(this.uSprite.uImage, 0);
        gl.disable(gl.DEPTH_TEST);
      }
      const d = graph.data;
      const o = (graph.slotBase + sprite.slot * SLOT_TEXELS) * 4;
      const [x, y, w, h] = sprite.rect;
      const n = sprite.node * 12;
      const m = graph.world;
      const c = this.corners;
      const full = w >= 1920 && h >= 1080;
      for (let k = 0; k < 4; k++) {
        const u = k & 1;
        const v = k >> 1;
        // Full-screen pictures stay put; smaller ones follow their node in screen pixels.
        const px = full ? u * 1920 : x + m[n + 3] + m[n] * (u - 0.5) * w + m[n + 1] * (v - 0.5) * h;
        const py = full ? v * 1080 : y + m[n + 7] + m[n + 4] * (u - 0.5) * w + m[n + 5] * (v - 0.5) * h;
        c[k * 4] = px / 960 - 1;
        c[k * 4 + 1] = 1 - py / 540;
        c[k * 4 + 2] = u;
        c[k * 4 + 3] = v;
      }
      this.setBlend(sprite.blend);
      gl.bindTexture(gl.TEXTURE_2D, this.images[sprite.image]);
      gl.uniformMatrix4fv(this.uSprite.uCorners, false, c);
      gl.uniform4f(this.uSprite.uColor, d[o], d[o + 1], d[o + 2], d[o + 3]);
      gl.uniform2f(this.uSprite.uOffset, d[o + 4], d[o + 5]);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      calls++;
    }
    return calls;
  }

  /**
   * Draws the unfiltered stage into the bound framebuffer and returns the number of draw calls (0
   * without a scene). Follow with `applyFilter` once everything that belongs to the stage is drawn.
   */
  draw(curMs: number, aspect: number): number {
    const scene = this.scene;
    const graph = this.graph;
    if (!scene || !graph || this.uploaded !== scene) return 0;
    const meta = scene.meta;
    const gl = this.gl;
    const frame = curMs * 0.06 + STAGE_LEAD_FRAMES;
    graph.evaluate(frame);
    this.computeCamera(meta, graph.world, aspect);

    this.ambient.fill(1);
    if (meta.ambient !== null) {
      const c = graph.color(meta.ambient, frame);
      for (let i = 0; i < 3; i++) this.ambient[i] = c[i] * c[3];
    }
    for (let l = 0; l < meta.lights.length; l++) {
      const n = meta.lights[l];
      const x = graph.world[n * 12 + 2], y = graph.world[n * 12 + 6], z = graph.world[n * 12 + 10];
      const s = -1 / (Math.hypot(x, y, z) || 1); // the light travels along the node's +Z
      this.lightDir[l * 3] = x * s;
      this.lightDir[l * 3 + 1] = y * s;
      this.lightDir[l * 3 + 2] = z * s;
      const c = graph.color(n, frame);
      for (let i = 0; i < 3; i++) this.lightCol[l * 3 + i] = c[i] * c[3];
    }
    for (let r = 0; r < meta.rims.length; r++) {
      const c = graph.color(meta.rims[r].node, frame);
      for (let i = 0; i < 3; i++) this.rim[r * 4 + i] = c[i] * c[3] * meta.rims[r].intensity;
      this.rim[r * 4 + 3] = meta.rims[r].power;
    }
    this.fogColor[3] = 0;
    if (meta.fog) {
      const c = graph.color(meta.fog.node, frame);
      for (let i = 0; i < 3; i++) this.fogColor[i] = c[i];
      this.fogColor[3] = 1;
    }

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.dataTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, STAGE_DATA_WIDTH, graph.dataRows, gl.RGBA, gl.FLOAT, graph.data);
    gl.clear(gl.DEPTH_BUFFER_BIT);

    let calls = this.drawSprites(meta, graph, false);

    if (meta.buckets.length > 0) {
      const u = this.u;
      gl.useProgram(this.prog);
      gl.uniformMatrix4fv(u.uViewProj, false, this.viewProj);
      gl.uniformMatrix4fv(u.uView, false, this.view);
      gl.uniform1i(u.uData, 2);
      gl.uniform1i(u.uSlotBase, graph.slotBase);
      gl.uniform1i(u.uSmall, 0);
      gl.uniform1i(u.uLarge, 1);
      gl.uniform3fv(u.uAmbient, this.ambient);
      gl.uniform1i(u.uLightCount, meta.lights.length);
      gl.uniform3fv(u['uLightDir[0]'], this.lightDir);
      gl.uniform3fv(u['uLightColor[0]'], this.lightCol);
      gl.uniform1i(u.uRimCount, meta.rims.length);
      gl.uniform4fv(u['uRim[0]'], this.rim);
      gl.uniform3fv(u.uCameraPos, this.camPos);
      gl.uniform4fv(u.uFogColor, this.fogColor);
      if (meta.fog) gl.uniform4fv(u.uFogParams, meta.fog.params);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.largeTex);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.smallTex);
      gl.bindVertexArray(this.vao);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      for (let b = 0; b < meta.buckets.length; b++) {
        const bucket = meta.buckets[b];
        if (bucket.twoSided) gl.disable(gl.CULL_FACE);
        else gl.enable(gl.CULL_FACE);
        gl.depthMask(bucket.blend === 0);
        this.setBlend(bucket.blend);
        gl.uniform1i(u.uPremultiply, bucket.blend === 1 ? 1 : 0);
        if (bucket.blend === 1) gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.drawElements(gl.TRIANGLES, bucket.count, gl.UNSIGNED_INT, bucket.start * 4);
        calls++;
      }
      gl.depthMask(true);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.DEPTH_TEST);
    }

    calls += this.drawSprites(meta, graph, true);

    gl.bindVertexArray(null);
    gl.blendEquation(gl.FUNC_ADD);
    gl.disable(gl.BLEND);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    return calls;
  }

  /** Replaces the picture in `target` with its colour-filtered version; returns the draw calls. */
  applyFilter(target: WebGLFramebuffer | null): number {
    const meta = this.scene?.meta;
    if (!meta || !this.screenTex) return 0;
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    if (target) {
      gl.disable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.screenFbo);
      gl.blitFramebuffer(
        0, 0, this.width, this.height, 0, 0, this.width, this.height, gl.COLOR_BUFFER_BIT, gl.NEAREST,
      );
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.enable(gl.SCISSOR_TEST);
      gl.bindTexture(gl.TEXTURE_2D, this.screenTex);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, this.screenTex);
      gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, this.width, this.height);
    }
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.emptyVao);
    const glowing = meta.bloom !== null && meta.bloom[0] * BLOOM_THRESHOLD < 1;
    if (glowing) {
      gl.disable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomFbo);
      gl.viewport(0, 0, Math.max(8, this.width >> 2), Math.max(8, this.height >> 2));
      gl.useProgram(this.bloomProg);
      gl.uniform1i(this.uBloomPass.uImage, 0);
      gl.uniform2f(this.uBloomPass.uGlow, meta.bloom![0] * BLOOM_THRESHOLD, meta.bloom![1]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.viewport(0, 0, this.width, this.height);
      gl.enable(gl.SCISSOR_TEST);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.bloomTex);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    gl.useProgram(this.filterProg);
    gl.uniform1i(this.uFilter.uImage, 0);
    gl.uniform1i(this.uFilter.uBloom, 1);
    gl.uniform1i(this.uFilter.uGlowing, glowing ? 1 : 0);
    gl.uniform4f(this.uFilter.uTone, meta.filter[1], meta.filter[2], meta.filter[3], meta.filter[4]);
    gl.uniform1f(this.uFilter.uSaturation, meta.filter[0]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(null);
    return glowing ? 2 : 1;
  }

  dispose(): void {
    const gl = this.gl;
    this.releaseScene();
    gl.deleteProgram(this.prog);
    gl.deleteProgram(this.spriteProg);
    gl.deleteProgram(this.filterProg);
    gl.deleteProgram(this.bloomProg);
    gl.deleteBuffer(this.vbo);
    gl.deleteBuffer(this.ibo);
    gl.deleteVertexArray(this.vao);
    gl.deleteVertexArray(this.emptyVao);
    gl.deleteFramebuffer(this.screenFbo);
    if (this.screenTex) gl.deleteTexture(this.screenTex);
    this.screenTex = null;
    gl.deleteFramebuffer(this.bloomFbo);
    if (this.bloomTex) gl.deleteTexture(this.bloomTex);
    this.bloomTex = null;
    this.scene = null;
  }
}
