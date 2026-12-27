import { CAMERA_MOTION_0, SPACE } from '@muniplay/core';
import { GLYPH_VERTEX_FLOATS, type GlyphQuadBatcher } from '../geometry/glyph-atlas.js';
import { NOTE_MODEL_VERTEX_FLOATS, type NoteModelBatcher } from '../geometry/note-model-batcher.js';
import { RIBBON_VERTEX_FLOATS, type RibbonBatcher } from '../geometry/ribbon-batcher.js';
import type { CameraMatrices } from '../math.js';
import { EFFECT_VERTEX_FLOATS, FLIPBOOK_INSTANCE_FLOATS, type EffectBatcher } from './acroarts.js';

// Keep each producer's original layout, padding to the longest (model) and adding one material tag.
export const ARCADE_LAYOUT = [3, 2, 4, 3, 2, 1] as const;
export const ARCADE_VERTEX_FLOATS = NOTE_MODEL_VERTEX_FLOATS + 1;
export const Material = { MODEL: 0, RIBBON: 1, GLYPH: 2, WALL: 3, FLIPBOOK: 4, EFFECT: 5 } as const;

type SourceKind = typeof Material.MODEL | typeof Material.GLYPH | typeof Material.RIBBON | typeof Material.EFFECT;
type Geometry = NoteModelBatcher | RibbonBatcher | EffectBatcher | GlyphQuadBatcher;

/** One ordered triangle list, with index offsets in elements until submission. */
export class ArcadeBatch {
  vertices = new Float32Array(0);
  indices = new Uint32Array(0);
  vertexCount = 0;
  indexCount = 0;

  reserve(vertices: number): boolean {
    if (vertices * ARCADE_VERTEX_FLOATS <= this.vertices.length) return false;
    this.vertices = new Float32Array(vertices * ARCADE_VERTEX_FLOATS);
    this.indices = new Uint32Array(vertices * 3);
    return true;
  }

  reset(withFilter = false): void {
    // The filter vertex shader generates its fullscreen triangle from these three IDs.
    this.vertexCount = this.indexCount = withFilter ? 3 : 0;
    if (withFilter) {
      this.indices[0] = 0;
      this.indices[1] = 1;
      this.indices[2] = 2;
    }
  }

  append(src: Geometry, kind: SourceKind): void {
    const width = kind === Material.MODEL ? NOTE_MODEL_VERTEX_FLOATS : kind === Material.GLYPH
      ? GLYPH_VERTEX_FLOATS : kind === Material.RIBBON ? RIBBON_VERTEX_FLOATS : EFFECT_VERTEX_FLOATS;
    const dst = this.vertices;
    let w = this.vertexCount * ARCADE_VERTEX_FLOATS;
    for (let i = 0, r = 0; i < src.vertexCount; i++, w += ARCADE_VERTEX_FLOATS) {
      for (let k = 0; k < width; k++) dst[w + k] = src.vertices[r++];
      dst[w + ARCADE_VERTEX_FLOATS - 1] = kind;
    }
    for (let i = 0; i < src.indexCount; i++) this.indices[this.indexCount++] = this.vertexCount + src.indices[i];
    this.vertexCount += src.vertexCount;
  }

  private strip(): void {
    const base = this.vertexCount;
    const i = this.indexCount;
    const dst = this.indices;
    dst[i] = base;
    dst[i + 1] = base + 1;
    dst[i + 2] = base + 2;
    dst[i + 3] = base + 2;
    dst[i + 4] = base + 1;
    dst[i + 5] = base + 3;
    this.vertexCount += 4;
    this.indexCount += 6;
  }

  wall(z: number): void {
    // 0xd66742..0xd66a35. Only the two constant-U strips fade.
    const left = SPACE.FIELD_WALL_X_MIN;
    const right = SPACE.FIELD_WALL_X_MAX;
    this.wallStrip(z, left, right, 0, 1, 1, 1);
    this.wallStrip(z, left - SPACE.FIELD_WALL_FEATHER, left, 0, 0, 0, 1);
    this.wallStrip(z, right, right + SPACE.FIELD_WALL_FEATHER, 1, 1, 1, 0);
  }

  private wallStrip(z: number, x0: number, x1: number, u0: number, u1: number, a0: number, a1: number): void {
    for (let k = 0; k < 4; k++) {
      const i = (this.vertexCount + k) * ARCADE_VERTEX_FLOATS;
      this.vertices[i] = k & 1 ? x1 : x0;
      this.vertices[i + 1] = k & 2 ? SPACE.FIELD_WALL_Y_MAX : SPACE.FIELD_WALL_Y_MIN;
      this.vertices[i + 2] = z;
      this.vertices[i + 3] = k & 1 ? u1 : u0;
      this.vertices[i + 4] = k & 2 ? 0 : 1;
      this.vertices[i + 9] = k & 1 ? a1 : a0;
      this.vertices[i + ARCADE_VERTEX_FLOATS - 1] = Material.WALL;
    }
    this.strip();
  }

  flipbooks(data: Float32Array, count: number): void {
    const dst = this.vertices;
    for (let n = 0; n < count; n++) {
      const o = n * FLIPBOOK_INSTANCE_FLOATS;
      for (let k = 0; k < 4; k++) {
        const i = (this.vertexCount + k) * ARCADE_VERTEX_FLOATS;
        for (let j = 0; j < 3; j++) dst[i + j] = data[o + j];
        dst[i + 3] = k & 1 ? 1 : -1;
        dst[i + 4] = k & 2 ? 1 : -1;
        for (let j = 0; j < 4; j++) dst[i + 5 + j] = data[o + 4 + j];
        dst[i + 9] = data[o + 3];
        dst[i + ARCADE_VERTEX_FLOATS - 1] = Material.FLIPBOOK;
      }
      this.strip();
    }
  }

  // A trail can extend behind the eye. With zero camera roll, all points in
  // the visible near pyramid satisfy |worldY - eyeY| <= near * sqrt(1 + tanY²).
  // If a triangle lies wholly below it, clipping against XY already enforces near.
  // Always check the far plane. For other triangles check both planes.
  canOverlay(firstIndex: number, camera: CameraMatrices): boolean {
    const { viewProj: m, proj } = camera;
    const { near, far, eye } = CAMERA_MOTION_0;
    const tanY = (1 + Math.abs(proj[9])) / proj[5];
    const bottom = eye[1] - near * Math.sqrt(1 + tanY * tanY);
    const v = this.vertices;
    for (let t = firstIndex; t < this.indexCount; t += 3) {
      let below = true, pastNear = true;
      for (let k = t; k < t + 3; k++) {
        const i = this.indices[k] * ARCADE_VERTEX_FLOATS;
        const y = v[i + 1] + (v[i + ARCADE_VERTEX_FLOATS - 1] === Material.FLIPBOOK ? v[i + 4] * v[i + 9] * 0.5 : 0);
        const w = m[7] * y + m[11] * v[i + 2] + m[15];
        if (!(w < far)) return false;
        if (w <= near) pastNear = false;
        if (y >= bottom) below = false;
      }
      if (!below && !pastNear) return false;
    }
    return true;
  }

  upload(gl: WebGL2RenderingContext, vao: WebGLVertexArrayObject, vbo: WebGLBuffer, ibo: WebGLBuffer): void {
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.vertices, 0, this.vertexCount * ARCADE_VERTEX_FLOATS);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, this.indices, 0, this.indexCount);
  }
}
