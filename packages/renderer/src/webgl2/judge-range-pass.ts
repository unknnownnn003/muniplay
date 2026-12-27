import type { ChartData, JudgeRangeTable } from '@muniplay/core';
import {
  AIR_STRIP_FRACTION, AIR_STRIP_MAX_WORLD, AIR_STRIP_MIN, BAND_COLORS, BAND_GAP_HALF,
  COLUMN_FRACTION, COLUMN_MAX_WIDTH, COLUMN_MIN_HALF_PX, COLUMN_OUTLINE_PX,
  EDGE_WIDTH, JUDGE_BAND_FLOATS, JudgeBandGap, JudgeBandPart, JudgeRangeGeometry,
} from '../geometry/judge-ranges.js';
import type { JudgeRangeConfig, RenderFrameState } from '../types.js';
import { createShaderProgram } from './shaders.js';

const VS = `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec4 aBox;
layout(location=1) in vec4 aStyle;
layout(location=2) in float aGap;
uniform mat4 uViewProj;
uniform vec2 uPixel;
out float vAcross;
out float vStrokeOffset;
flat out int vColor;
flat out int vPart;
flat out float vAlpha;
flat out float vWidthFraction;
void main() {
  vAcross = float(gl_VertexID & 1);
  int end = gl_VertexID >> 1;
  float x = mix(aBox.x, aBox.y, vAcross);
  vColor = int(aStyle.y);
  vPart = int(aStyle.z);
  vAlpha = aStyle.w;
  vWidthFraction = vPart >= ${JudgeBandPart.AIR}
    ? min(${AIR_STRIP_FRACTION}, ${AIR_STRIP_MAX_WORLD} / (aBox.y - aBox.x))
    : min(${COLUMN_FRACTION}, ${COLUMN_MAX_WIDTH.toFixed(1)} / (aBox.y - aBox.x));
  vStrokeOffset = 0.0;
  if (vPart == ${JudgeBandPart.EDGE} || vPart == ${JudgeBandPart.AIR_CAP}) {
    gl_Position = uViewProj * vec4(x, aStyle.x, aBox.z, 1.0);
    float width = ${EDGE_WIDTH.toFixed(1)} * uPixel.y;
    vStrokeOffset = (float(end) - 0.5) * (width + 1.0);
    gl_Position.y += vStrokeOffset * uPixel.x * gl_Position.w;
  } else {
    gl_Position = uViewProj * vec4(x, aStyle.x, mix(aBox.z, aBox.w, float(end)), 1.0);
    int flag = end == 0 ? ${JudgeBandGap.START} : ${JudgeBandGap.END};
    if ((int(aGap) & flag) != 0 && gl_Position.w > 0.0) {
      vec4 other = uViewProj * vec4(x, aStyle.x, mix(aBox.w, aBox.z, float(end)), 1.0);
      if (other.w > 0.0) {
        vec2 delta = other.xy / other.w - gl_Position.xy / gl_Position.w;
        float trim = min(0.5, ${BAND_GAP_HALF} * uPixel.x * uPixel.y / max(abs(delta.y), 0.000001));
        gl_Position.xy += delta * trim * gl_Position.w;
      }
    }
  }
}`;

const FS = `#version 300 es
precision highp float;
precision highp int;
in float vAcross;
in float vStrokeOffset;
flat in int vColor;
flat in int vPart;
flat in float vAlpha;
flat in float vWidthFraction;
uniform vec2 uPixel;
out vec4 fragColor;
const vec3 palette[${BAND_COLORS.length}] = vec3[${BAND_COLORS.length}](
  ${BAND_COLORS.map(rgb => `vec3(${rgb.map(x => x.toFixed(3)).join(',')})`).join(',\n  ')}
);
void main() {
  float coverage;
  vec3 color = palette[vColor];
  float fullWidth = 1.0 / max(abs(dFdx(vAcross)), 0.00001);
  if (vPart == ${JudgeBandPart.EDGE} || vPart == ${JudgeBandPart.AIR_CAP}) {
    float width = ${EDGE_WIDTH.toFixed(1)} * uPixel.y;
    coverage = 1.0 - smoothstep(0.5 * width - 0.5, 0.5 * width + 0.5, abs(vStrokeOffset));
  } else if (vPart == ${JudgeBandPart.AIR}) {
    coverage = 1.0;
  } else {
    float rim = min(${COLUMN_OUTLINE_PX.toFixed(1)} * uPixel.y, fullWidth * 0.25);
    float halfWidth = min(fullWidth * 0.5 - rim,
      max(${COLUMN_MIN_HALF_PX.toFixed(1)} * uPixel.y, vWidthFraction * fullWidth * 0.5));
    float distance = abs(vAcross - 0.5) * fullWidth;
    float body = 1.0 - smoothstep(halfWidth - 0.5, halfWidth + 0.5, distance);
    coverage = 1.0 - smoothstep(halfWidth + rim - 0.5, halfWidth + rim + 0.5, distance);
    color *= body / max(coverage, 0.00001);
  }
  if (vPart >= ${JudgeBandPart.AIR}) {
    float width = min(fullWidth, max(${AIR_STRIP_MIN.toFixed(1)} * uPixel.y, vWidthFraction * fullWidth));
    coverage *= 1.0 - smoothstep(width - 0.5, width + 0.5, (1.0 - vAcross) * fullWidth);
  }
  fragColor = vec4(color, vAlpha * coverage);
}`;

export class JudgeRangePass {
  private readonly geometry = new JudgeRangeGeometry();
  private readonly program: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly buffer: WebGLBuffer;
  private readonly viewProj: WebGLUniformLocation | null;
  private readonly pixel: WebGLUniformLocation | null;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.program = createShaderProgram(gl, VS, FS, 'judge ranges');
    this.viewProj = gl.getUniformLocation(this.program, 'uViewProj');
    this.pixel = gl.getUniformLocation(this.program, 'uPixel');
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
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride, 16);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 32);
    gl.vertexAttribDivisor(2, 1);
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
