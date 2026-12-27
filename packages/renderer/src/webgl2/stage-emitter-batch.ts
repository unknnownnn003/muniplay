import type { StageSceneMetadata, StageSceneSprite } from '../types.js';
import { createShaderProgram } from './shaders.js';
import { EMITTER_VERTEX_WORDS, StageEmitter, type StageEmitterFrame } from './stage-emitters.js';
import { SLOT_TEXELS, type StageGraph } from './stage-graph.js';

export const SPRITE_BATCH = 16;

// Eight fragment units, starting above the stage model and light map samplers.
export const MIXED_BATCH = 8;
const FIRST_UNIT = 6;
const VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec4 aColor;
uniform mat4 uViewProj;
uniform bool uScreen;
uniform vec4 uCell[${SPRITE_BATCH}];
uniform ivec2 uRange[${SPRITE_BATCH}]; // exclusive vertex end, texture layer
flat out highp int vBatch;
out vec3 vUv;
out vec4 vColor;
void main() {
  int i = 0;
  while (i < ${SPRITE_BATCH - 1} && gl_VertexID >= uRange[i].x) i++;
  int layer = uRange[i].y;
  vBatch = layer >> 16;
  vUv = vec3(aUv * uCell[i].xy + uCell[i].zw, float(layer & 65535));
  vColor = aColor;
  gl_Position = uScreen || (vBatch & 16) != 0
    ? vec4(aPosition.x / 960.0 - 1.0, 1.0 - aPosition.y / 540.0, -1.0, 1.0) : uViewProj * vec4(aPosition, 1.0);
}
`;

const FS = `#version 300 es
precision highp float;
in vec3 vUv;
in vec4 vColor;
uniform lowp sampler2DArray uImage;
out vec4 fragColor;
void main() {
  fragColor = texture(uImage, vUv) * vColor;
}
`;

// Constant sampler subscripts are required by GLSL ES 3.00. Alpha and
// additive particles share ONE, ONE_MINUS_SRC_ALPHA in their original order.
const MIXED_FS = `#version 300 es
precision highp float;
in vec3 vUv;
in vec4 vColor;
flat in highp int vBatch;
uniform lowp sampler2DArray uImages[${MIXED_BATCH}];
out vec4 fragColor;
void main() {
  vec2 dx = dFdx(vUv.xy), dy = dFdy(vUv.xy);
  vec4 c = vec4(0);
  switch (vBatch & 7) {
    ${Array.from({ length: MIXED_BATCH }, (_, i) =>
      `case ${i}: c = textureGrad(uImages[${i}], vUv, dx, dy); break;`).join('\n    ')}
  }
  c *= vColor;
  fragColor = vec4(c.rgb * c.a, (vBatch & 8) == 0 ? c.a : 0.0);
}
`;

/** Past node matrices kept per emitter; longer than any trail or particle path of the game's stages. */
const HISTORY = 512;

/** One emitter with what it asks for: its node's past matrices and the colour and camera of the frame. */
class Source implements StageEmitterFrame {
  frame = 0;
  readonly color = new Float64Array(4);
  readonly emitter: StageEmitter;
  /** First word and vertex count in the shared buffer. */
  offset = 0;
  count = 0;
  private readonly chain: Uint16Array;
  private readonly frames = new Int32Array(HISTORY).fill(-1);
  private readonly matrices = new Float64Array(HISTORY * 12);

  constructor(
    readonly sprite: StageSceneSprite,
    private readonly graph: StageGraph,
    readonly cameraEye: Float32Array,
    readonly cameraRight: Float32Array,
    readonly cameraUp: Float32Array,
    seed: number,
  ) {
    this.emitter = new StageEmitter(sprite.emitter!, seed);
    this.chain = graph.ancestry(sprite.node);
    this.emitter.preparePath(this);
  }

  worldAt(frame: number, out: Float64Array): void {
    const i = frame % HISTORY;
    const o = i * 12;
    if (this.frames[i] !== frame) {
      const stage = this.graph.stageFrame(this.sprite.node, frame);
      this.graph.worldAt(this.chain, stage, this.matrices, o);
      this.frames[i] = frame;
    }
    for (let k = 0; k < 12; k++) out[k] = this.matrices[o + k];
  }
}

/** Particles, trails and simple solids of a stage: rebuilt every frame into one buffer, neighbours of one look share a draw call. */
export class StageEmitterBatch {
  private readonly prog: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly vbo: WebGLBuffer;
  private readonly uViewProj: WebGLUniformLocation | null;
  private readonly uScreen: WebGLUniformLocation | null;
  private readonly uCell: WebGLUniformLocation | null;
  private readonly uRange: WebGLUniformLocation | null;
  private readonly units = new Int32Array(MIXED_BATCH);
  private readonly uImages: WebGLUniformLocation | null;
  private readonly cells = new Float32Array(SPRITE_BATCH * 4);
  private readonly ranges = new Int32Array(SPRITE_BATCH * 2);
  private first = 0;
  private readonly sources: Source[] = [];
  private readonly bySprite = new Array<Source>();
  private readonly f32: Float32Array;
  private readonly u32: Uint32Array;
  private readonly right = new Float32Array(3);
  private readonly up = new Float32Array(3);

  constructor(
    private readonly gl: WebGL2RenderingContext,
    meta: StageSceneMetadata,
    private readonly graph: StageGraph,
    cameraEye: Float32Array,
    readonly mixed = false,
  ) {
    let words = 0;
    for (let i = 0; i < meta.sprites.length; i++) {
      const sprite = meta.sprites[i];
      if (!sprite.emitter) continue;
      const source = new Source(sprite, graph, cameraEye, this.right, this.up, this.sources.length + 1);
      words += source.emitter.maxVertices * EMITTER_VERTEX_WORDS;
      this.sources.push(source);
      this.bySprite[i] = source;
    }
    const bytes = new ArrayBuffer(words * 4);
    this.f32 = new Float32Array(bytes);
    this.u32 = new Uint32Array(bytes);
    this.prog = createShaderProgram(gl, VS, mixed ? MIXED_FS : FS, 'stageEmitter');
    this.uImages = mixed ? gl.getUniformLocation(this.prog, 'uImages[0]') : null;
    this.uViewProj = gl.getUniformLocation(this.prog, 'uViewProj');
    this.uScreen = gl.getUniformLocation(this.prog, 'uScreen');
    this.uCell = gl.getUniformLocation(this.prog, 'uCell[0]');
    this.uRange = gl.getUniformLocation(this.prog, 'uRange[0]');
    this.vao = gl.createVertexArray()!;
    this.vbo = gl.createBuffer()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, words * 4, gl.DYNAMIC_DRAW);
    const stride = EMITTER_VERTEX_WORDS * 4;
    for (let i = 0; i < 3; i++) gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 12);
    gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, stride, 20);
    gl.bindVertexArray(null);
  }

  /** Builds the vertices of the evaluated frame; `view` is the column-major view matrix. */
  update(frame: number, view: Float32Array): void {
    const gl = this.gl;
    for (let k = 0; k < 3; k++) {
      this.right[k] = view[k * 4];
      this.up[k] = view[k * 4 + 1];
    }
    let words = 0;
    for (let s = 0; s < this.sources.length; s++) {
      const source = this.sources[s];
      const o = (this.graph.slotBase + source.sprite.slot * SLOT_TEXELS) * 4;
      for (let c = 0; c < 4; c++) source.color[c] = Math.min(1, Math.max(0, this.graph.data[o + c]));
      source.frame = this.graph.localFrame(source.sprite.node, frame);
      source.count = source.color[3] > 0 ? source.emitter.write(source, this.f32, this.u32, words) : 0;
      source.offset = words;
      words += source.count * EMITTER_VERTEX_WORDS;
    }
    if (words === 0) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.f32, 0, words);
  }

  capacity(index: number): number {
    return this.bySprite[index].emitter.maxVertices;
  }

  /** Pack a lone emitter into the spare tail of the stage mesh. */
  pack(index: number, dst: Float32Array, words: Uint32Array): number {
    const source = this.bySprite[index], sprite = source.sprite;
    const cell = (this.graph.slotBase + sprite.slot * SLOT_TEXELS) * 4 + 4;
    const x = this.graph.data[cell], y = this.graph.data[cell + 1];
    for (let i = 0, p = source.offset; i < source.count; ++i, p += EMITTER_VERTEX_WORDS) {
      const q = i * 13;
      dst[q] = this.f32[p];
      dst[q + 1] = this.f32[p + 1];
      dst[q + 2] = this.f32[p + 2];
      dst[q + 4] = this.f32[p + 3] * sprite.uv[0] + x;
      dst[q + 5] = this.f32[p + 4] * sprite.uv[1] + y;
      words[q + 8] = this.u32[p + 5];
    }
    return source.count;
  }

  visible(index: number): boolean {
    return this.bySprite[index].count > 0;
  }

  append(index: number, at: number, layer: number, texture: WebGLTexture): void {
    const source = this.bySprite[index];
    const sprite = source.sprite;
    const cell = (this.graph.slotBase + sprite.slot * SLOT_TEXELS) * 4 + 4;
    const start = source.offset / EMITTER_VERTEX_WORDS;
    if (at === 0) this.first = start;
    this.ranges[at * 2] = start + source.count;
    if (this.mixed) {
      const gl = this.gl;
      this.units[at] = FIRST_UNIT + at;
      gl.activeTexture(gl.TEXTURE0 + FIRST_UNIT + at);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
      layer |= (at | (sprite.blend === 2 ? 8 : 0) | (sprite.emitter!.kind === 209 ? 16 : 0)) << 16;
    }
    this.ranges[at * 2 + 1] = layer;
    this.cells[at * 4] = sprite.uv[0];
    this.cells[at * 4 + 1] = sprite.uv[1];
    this.cells[at * 4 + 2] = this.graph.data[cell];
    this.cells[at * 4 + 3] = this.graph.data[cell + 1];
  }

  draw(count: number, screen: boolean, viewProj: Float32Array, noDepthTest = false): void {
    const gl = this.gl;
    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(this.uViewProj, false, viewProj);
    if (this.mixed) {
      this.units.fill(FIRST_UNIT, count);
      gl.uniform1iv(this.uImages, this.units);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
    gl.uniform1i(this.uScreen, screen && !this.mixed ? 1 : 0);
    gl.uniform4fv(this.uCell, this.cells, 0, count * 4);
    gl.uniform2iv(this.uRange, this.ranges, 0, count * 2);
    gl.disable(gl.CULL_FACE);
    if ((screen && !this.mixed) || noDepthTest) gl.disable(gl.DEPTH_TEST);
    else gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, this.first, this.ranges[count * 2 - 2] - this.first);
    gl.depthMask(true);
    gl.disable(gl.DEPTH_TEST);
  }

  dispose(): void {
    this.gl.deleteProgram(this.prog);
    this.gl.deleteBuffer(this.vbo);
    this.gl.deleteVertexArray(this.vao);
  }
}
