import { SPACE, type ChartData, type JudgeRangeTable } from '@muniplay/core';
import {
  AIR_CAP_MIN_PX, AIR_CAP_PX, AIR_STRIP_FRACTION, AIR_STRIP_MAX_WORLD, AIR_STRIP_MIN, BAND_COLORS,
  JUDGE_BAND_FLOATS, JUDGE_COLLAPSED_PX, JUDGE_FRAME_CAP_PX, JUDGE_FRAME_DIVIDER_HALF_PX, JUDGE_FRAME_FILL_ALPHA,
  JUDGE_FRAME_INSET_PX, JUDGE_FRAME_SHADE_ALPHA, JUDGE_FRAME_SIDE_PX,
  JudgeBandEdge, JudgeBandPart, JudgeRangeGeometry,
} from '../geometry/judge-ranges.js';
import type { JudgeRangeConfig, RenderFrameState } from '../types.js';
import { createShaderProgram } from './shaders.js';

const VS = `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec4 aBox;
layout(location=1) in vec4 aStyle;
layout(location=2) in float aEdges;
layout(location=3) in vec4 aClip;
uniform mat4 uViewProj;
uniform vec2 uPixel;
out float vAcross;
out float vY;
flat out vec4 vMetrics;
flat out int vColor;
flat out int vPart;
flat out int vEdges;
flat out float vAlpha;
void main() {
  float x = mix(aClip.x, aClip.y, float(gl_VertexID & 1));
  float z = mix(aClip.z, aClip.w, float(gl_VertexID >> 1));
  gl_Position = uViewProj * vec4(x, aStyle.x, z, 1.0);
  vEdges = int(aEdges);
  if ((vEdges & ${JudgeBandEdge.COLLAPSED}) != 0) {
    float height = max(1.0, ${JUDGE_COLLAPSED_PX} * uPixel.y);
    gl_Position.y += (float(gl_VertexID >> 1) - 0.5) * height * uPixel.x * gl_Position.w;
  }
  float worldWidth = aBox.y - aBox.x;
  vAcross = (x - aBox.x) / worldWidth;
  vY = gl_Position.y;
  vec4 start = uViewProj * vec4(0.0, aStyle.x, aBox.z, 1.0);
  vec4 end = uViewProj * vec4(0.0, aStyle.x, aBox.w, 1.0);
  vec4 judge = uViewProj * vec4(0.0, aStyle.x, ${SPACE.Z_JUDGE.toFixed(1)}, 1.0);
  vMetrics = vec4(start.y / start.w, end.y / end.w, judge.w, worldWidth);
  vColor = int(aStyle.y);
  vPart = int(aStyle.z);
  vAlpha = aStyle.w;
}`;

const FS = `#version 300 es
precision highp float;
precision highp int;
in float vAcross;
in float vY;
flat in vec4 vMetrics;
flat in int vColor;
flat in int vPart;
flat in int vEdges;
flat in float vAlpha;
uniform vec2 uPixel;
out vec4 fragColor;
const vec3 palette[${BAND_COLORS.length}] = vec3[${BAND_COLORS.length}](
  ${BAND_COLORS.map(rgb => `vec3(${rgb.map(x => x.toFixed(3)).join(',')})`).join(',\n  ')}
);
bool hasEdge(int flag) { return (vEdges & flag) != 0; }
float lineCoverage(float width, float distance) {
  return width <= 0.0 ? 0.0 : 1.0 - smoothstep(-0.5, 0.5, distance - width);
}

void main() {
  if (hasEdge(${JudgeBandEdge.COLLAPSED})) {
    fragColor = vec4(palette[vColor], vAlpha);
    return;
  }
  float width = 1.0 / max(abs(dFdx(vAcross)), 0.00001);
  // Undo interpolation of clip-space w to recover screen-space y.
  float ndcY = vY * gl_FragCoord.w;
  float startDist = abs(ndcY - vMetrics.x) / uPixel.x;
  float endDist = abs(ndcY - vMetrics.y) / uPixel.x;
  float halfHeight = abs(vMetrics.x - vMetrics.y) * 0.5 / uPixel.x;
  float scale = min(1.0, vMetrics.z * gl_FragCoord.w) * uPixel.y;
  vec3 color = palette[vColor];

  if (vPart == ${JudgeBandPart.AIR}) {
    float strip = min(width, max(${AIR_STRIP_MIN.toFixed(1)} * uPixel.y,
      width * min(${AIR_STRIP_FRACTION}, ${AIR_STRIP_MAX_WORLD} / vMetrics.w)));
    float cap = min(halfHeight, max(${AIR_CAP_MIN_PX}, ${AIR_CAP_PX.toFixed(1)} * scale));
    float caps = max(
      hasEdge(${JudgeBandEdge.START_CAP}) ? lineCoverage(cap, startDist) : 0.0,
      hasEdge(${JudgeBandEdge.END_CAP}) ? lineCoverage(cap, endDist) : 0.0);
    float distance = min(vAcross * width - 0.5 * strip, (1.0 - vAcross) * width - strip);
    float coverage = max(caps, 1.0 - smoothstep(-0.5, 0.5, distance));
    fragColor = vec4(color, vAlpha * coverage);
    return;
  }

  float sideDist = min(hasEdge(${JudgeBandEdge.LEFT}) ? vAcross * width : 1e6,
    hasEdge(${JudgeBandEdge.RIGHT}) ? (1.0 - vAcross) * width : 1e6);
  float inset = min(${JUDGE_FRAME_INSET_PX.toFixed(1)} * scale, width * 0.1);
  float side = min(${JUDGE_FRAME_SIDE_PX} * scale, width * 0.35);
  float startWidth = hasEdge(${JudgeBandEdge.START_CAP}) ? ${JUDGE_FRAME_CAP_PX.toFixed(1)}
    : hasEdge(${JudgeBandEdge.START}) ? ${JUDGE_FRAME_DIVIDER_HALF_PX} : 0.0;
  float endWidth = hasEdge(${JudgeBandEdge.END_CAP}) ? ${JUDGE_FRAME_CAP_PX.toFixed(1)}
    : hasEdge(${JudgeBandEdge.END}) ? ${JUDGE_FRAME_DIVIDER_HALF_PX} : 0.0;
  float caps = max(lineCoverage(min(startWidth * scale, halfHeight), startDist),
    lineCoverage(min(endWidth * scale, halfHeight), endDist));
  float edge = max(caps, lineCoverage(side, sideDist - inset));
  float coverage = smoothstep(-0.5, 0.5, sideDist - inset);
  float fill = vAlpha * ${JUDGE_FRAME_FILL_ALPHA};
  float shade = vAlpha * ${JUDGE_FRAME_SHADE_ALPHA} * (1.0 - fill);
  float alpha = mix(fill + shade, vAlpha, edge);
  fragColor = vec4(color * mix(fill, vAlpha, edge) / max(alpha, 0.00001), coverage * alpha);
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
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, stride, 36);
    gl.vertexAttribDivisor(3, 1);
    gl.bindVertexArray(null);
  }

  configure(chart: ChartData | null, table: JudgeRangeTable | null, config: JudgeRangeConfig): void {
    this.geometry.configure(table ? chart : null, table, config);
  }

  clearChart(): void {
    this.geometry.clearChart();
  }

  draw(state: RenderFrameState, visualFrame: number, speed: number, zMin: number,
    noteZMax: number, arcadeNotes: boolean, viewProj: Float32Array, height: number, outputHeight: number): number {
    const geometry = this.geometry;
    geometry.collect(state, visualFrame, speed, zMin, noteZMax, arcadeNotes);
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
