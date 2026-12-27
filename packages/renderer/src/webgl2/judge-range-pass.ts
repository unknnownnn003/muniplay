import type { ChartData, JudgeRangeTable } from '@muniplay/core';
import {
  BAND_TINTS, CENTRE_WIDTH, CORNER_HEIGHT_FRACTION, EDGE_WIDTH, JUDGE_BAND_FLOATS,
  JudgeBandPart, JudgeRangeGeometry, MAX_CORNER_LENGTH, SIDE_WIDTH,
} from '../geometry/judge-ranges.js';
import type { JudgeRangeConfig, RenderFrameState } from '../types.js';
import { createShaderProgram } from './shaders.js';

const VS = `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec4 aBox;
layout(location=1) in vec4 aStyle;
uniform mat4 uViewProj;
uniform vec2 uPixel;
out float vAcross;
out float vStrokeOffset;
flat out int vTint;
flat out int vPart;
flat out float vAlpha;
flat out float vCorner;
void main() {
  vAcross = float(gl_VertexID & 1);
  float along = float(gl_VertexID >> 1);
  float x = mix(aBox.x, aBox.y, vAcross);
  vTint = int(aStyle.y);
  vPart = int(aStyle.z);
  vAlpha = aStyle.w;
  vStrokeOffset = vCorner = 0.0;
  if (vPart == ${JudgeBandPart.FILL} || vPart == ${JudgeBandPart.SIDES}) {
    gl_Position = uViewProj * vec4(x, aStyle.x, mix(aBox.z, aBox.w, along), 1.0);
  } else {
    gl_Position = uViewProj * vec4(x, aStyle.x, aBox.z, 1.0);
    float width = (vPart == ${JudgeBandPart.CENTRE} ? ${CENTRE_WIDTH} : ${EDGE_WIDTH}) * uPixel.y;
    if (vPart == ${JudgeBandPart.EDGE} && aBox.z != aBox.w && gl_Position.w > 0.0) {
      vec4 reference = uViewProj * vec4(x, aStyle.x, aBox.w, 1.0);
      if (reference.w > 0.0) {
        float gapPx = (reference.y / reference.w - gl_Position.y / gl_Position.w) / uPixel.x;
        float limit = ${MAX_CORNER_LENGTH.toFixed(1)} * uPixel.y;
        vCorner = clamp(gapPx * ${CORNER_HEIGHT_FRACTION}, -limit, limit);
      }
    }
    float halfStroke = 0.5 * (width + 1.0);
    vStrokeOffset = mix(min(-halfStroke, vCorner - 0.5), max(halfStroke, vCorner + 0.5), along);
    gl_Position.y += vStrokeOffset * uPixel.x * gl_Position.w;
  }
}`;

const FS = `#version 300 es
precision highp float;
precision highp int;
in float vAcross;
in float vStrokeOffset;
flat in int vTint;
flat in int vPart;
flat in float vAlpha;
flat in float vCorner;
uniform vec2 uPixel;
out vec4 fragColor;
const vec3 palette[3] = vec3[3](
  ${BAND_TINTS.map(rgb => `vec3(${rgb.map(x => x.toFixed(3)).join(',')})`).join(',\n  ')}
);
void main() {
  float coverage = 1.0;
  if (vPart == ${JudgeBandPart.SIDES}) {
    float dx = max(length(vec2(dFdx(vAcross), dFdy(vAcross))), 0.0001);
    float distancePx = min(vAcross, 1.0 - vAcross) / dx;
    float width = ${SIDE_WIDTH} * uPixel.y;
    coverage = 1.0 - smoothstep(width - 0.5, width + 0.5, distancePx);
  } else if (vPart != ${JudgeBandPart.FILL}) {
    float width = (vPart == ${JudgeBandPart.CENTRE} ? ${CENTRE_WIDTH} : ${EDGE_WIDTH}) * uPixel.y;
    coverage = 1.0 - smoothstep(0.5 * width - 0.5, 0.5 * width + 0.5, abs(vStrokeOffset));
    if (vPart == ${JudgeBandPart.EDGE}) {
      float dx = max(length(vec2(dFdx(vAcross), dFdy(vAcross))), 0.0001);
      float side = min(vAcross, 1.0 - vAcross) / dx;
      float stub = 1.0 - smoothstep(width - 0.5, width + 0.5, side);
      float offset = vStrokeOffset * sign(vCorner);
      if (offset > 0.0) coverage = max(coverage, stub * clamp(abs(vCorner) + 0.5 - offset, 0.0, 1.0));
    }
  }
  fragColor = vec4(palette[vTint], vAlpha * coverage);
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
