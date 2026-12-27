import { SPACE, type ChartData, type JudgeRangeTable } from '@muniplay/core';
import {
  AIR_FILL_FACTOR, BAND_ALPHA, BAND_COLORS, CENTRE_WIDTH, EDGE_WIDTH, JUDGE_BAND_FLOATS,
  JudgeRangeGeometry, judgeRangeInk,
} from '../geometry/judge-ranges.js';
import type { JudgeRangeConfig, RenderFrameState } from '../types.js';
import { createShaderProgram } from './shaders.js';

const VS = `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec4 aBox;
layout(location=1) in vec3 aStyle;
uniform mat4 uViewProj;
uniform vec2 uPixel;
out vec2 vUv;
out vec3 vWorld;
flat out int vGrade;
flat out int vPart;
out float vInk;
void main() {
  vUv = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  float x = mix(aBox.x, aBox.y, vUv.x);
  vGrade = int(aStyle.y);
  vPart = int(aStyle.z);
  vInk = 1.0;
  if (vPart == 0) {
    vWorld = vec3(x, aStyle.x, mix(aBox.z, aBox.w, vUv.y));
    gl_Position = uViewProj * vec4(vWorld, 1.0);
  } else {
    vWorld = vec3(x, aStyle.x, aBox.z);
    gl_Position = uViewProj * vec4(vWorld, 1.0);
    float width = (vPart == 2 ? ${CENTRE_WIDTH} : ${EDGE_WIDTH}) * uPixel.y;
    if (vPart == 1 && gl_Position.w > 0.0) {
      vec4 reference = uViewProj * vec4(x, aStyle.x, aBox.w, 1.0);
      float gapPx = abs(reference.y / reference.w - gl_Position.y / gl_Position.w) / (uPixel.x * uPixel.y);
      vInk = smoothstep(0.35, 1.45, gapPx);
    }
    gl_Position.y += (vUv.y - 0.5) * (width + 1.0) * uPixel.x * gl_Position.w;
  }
}`;

const FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
in vec3 vWorld;
flat in int vGrade;
flat in int vPart;
in float vInk;
uniform vec3 uOpacity;
uniform vec2 uPixel;
uniform float uGuides;
out vec4 fragColor;
const vec4 palette[5] = vec4[5](
  ${BAND_COLORS.map((rgb, i) => `vec4(${[...rgb, BAND_ALPHA[i]].map(x => x.toFixed(3)).join(',')})`).join(',\n  ')}
);
void main() {
  vec4 band = palette[vGrade];
  bool air = vWorld.y > 0.03;
  float alpha;
  if (vPart != 0) {
    float width = (vPart == 2 ? ${CENTRE_WIDTH} : ${EDGE_WIDTH}) * uPixel.y;
    float dist = abs(vUv.y - 0.5) * (width + 1.0);
    float coverage = 1.0 - smoothstep(0.5 * width - 0.5, 0.5 * width + 0.5, dist);
    alpha = coverage * vInk * (vPart == 2 ? uOpacity.z : uOpacity.y) * (air ? 0.8 : 1.0);
  } else if (air) {
    float dx = max(length(vec2(dFdx(vUv.x), dFdy(vUv.x))), 0.0001);
    float dist = min(vUv.x, 1.0 - vUv.x) / dx;
    float side = 1.0 - smoothstep(0.75, 1.55, dist / uPixel.y);
    alpha = mix(uOpacity.x * band.a * ${AIR_FILL_FACTOR}, uOpacity.y * 0.72, side);
  } else {
    alpha = band.a * uOpacity.x;
    float lane = (vWorld.x + 32.0) / 64.0;
    float guide = abs(fract(lane * uGuides + 0.5) - 0.5) * 64.0 / max(1.0, uGuides);
    if (uGuides > 1.0) alpha *= mix(0.36, 1.0, smoothstep(0.08, 0.32, guide));
    alpha *= mix(0.42, 1.0, smoothstep(1.3, 3.0, abs(vWorld.z - ${SPACE.Z_JUDGE.toFixed(1)})));
  }
  fragColor = vec4(band.rgb, min(1.0, alpha));
}`;

export class JudgeRangePass {
  private readonly geometry = new JudgeRangeGeometry();
  private readonly program: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly buffer: WebGLBuffer;
  private readonly viewProj: WebGLUniformLocation | null;
  private readonly pixel: WebGLUniformLocation | null;
  private readonly opacity: WebGLUniformLocation | null;
  private readonly guides: WebGLUniformLocation | null;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.program = createShaderProgram(gl, VS, FS, 'judge ranges');
    this.viewProj = gl.getUniformLocation(this.program, 'uViewProj');
    this.pixel = gl.getUniformLocation(this.program, 'uPixel');
    this.opacity = gl.getUniformLocation(this.program, 'uOpacity');
    this.guides = gl.getUniformLocation(this.program, 'uGuides');
    this.vao = gl.createVertexArray()!;
    this.buffer = gl.createBuffer()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.geometry.data.byteLength, gl.DYNAMIC_DRAW);
    const stride = JUDGE_BAND_FLOATS * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, stride, 0);
    gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 16);
    gl.vertexAttribDivisor(1, 1);
    gl.bindVertexArray(null);
  }

  configure(chart: ChartData | null, table: JudgeRangeTable | null, config: JudgeRangeConfig): void {
    this.geometry.configure(table ? chart : null, table, config);
  }

  clearChart(): void {
    this.geometry.clearChart();
  }

  draw(state: RenderFrameState, visualFrame: number, speed: number, zMin: number,
    viewProj: Float32Array, height: number, outputHeight: number): number {
    const geometry = this.geometry;
    geometry.collect(state, visualFrame, speed, zMin);
    if (!geometry.count) return 0;
    const gl = this.gl;
    gl.useProgram(this.program);
    gl.uniformMatrix4fv(this.viewProj, false, viewProj);
    // Reduced targets still need enough coverage to survive rasterisation.
    gl.uniform2f(this.pixel, 2 / height, Math.max(0.60, height / outputHeight));
    const opacity = geometry.config.opacity;
    gl.uniform3f(this.opacity, opacity, judgeRangeInk(opacity, false), judgeRangeInk(opacity, true));
    gl.uniform1f(this.guides, state.options.guideLineDivision);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, geometry.data, 0, geometry.count * JUDGE_BAND_FLOATS);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, geometry.count);
    return 1;
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteBuffer(this.buffer);
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.program);
  }
}
