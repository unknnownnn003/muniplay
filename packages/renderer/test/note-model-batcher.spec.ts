import { describe, expect, it } from 'vitest';
import {
  NOTE_LAYER,
  NOTE_MODEL_VERTEX_FLOATS,
  NoteModelBatcher,
  type NoteModelPart,
} from '../src/geometry/note-model-batcher.js';

const triangle: NoteModelPart = {
  role: 'body',
  // x, y, z, u, v, alpha
  verts: new Float32Array([-1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 0.5]),
  indices: new Uint16Array([0, 1, 2]),
  rect: [0, 0, 0.5, 0.5],
  mode: 0,
};

describe('NoteModelBatcher', () => {
  it('draws far notes before near ones and applies position, scale and alpha', () => {
    const batcher = new NoteModelBatcher(4, 16);
    batcher.push(triangle, 5, 0, -50, 2, 1, 1, 0.5, 0, 0);
    batcher.push(triangle, 0, 0, -400, 1, 1, 1, 1, 0, 0);
    batcher.build();

    expect(batcher.vertexCount).toBe(6);
    expect([...batcher.indices.subarray(0, batcher.indexCount)]).toEqual([0, 1, 2, 3, 4, 5]);
    expect(batcher.vertices[2]).toBe(-400);
    const near = 3 * NOTE_MODEL_VERTEX_FLOATS;
    expect([...batcher.vertices.subarray(near, near + 3)]).toEqual([3, 0, -50]);
    expect(batcher.vertices[near + 9]).toBe(0.5);
  });

  it('drops what exceeds its fixed buffers and is reusable after reset', () => {
    const batcher = new NoteModelBatcher(2, 3);
    for (let i = 0; i < 5; i++) batcher.push(triangle, 0, 0, -100, 1, 1, 1, 1, 0, 0);
    batcher.build();
    expect(batcher.vertexCount).toBe(3);

    batcher.reset();
    batcher.build();
    expect(batcher.indexCount).toBe(0);
  });

  it('orders shadows, then notes far to near, then rings near to far', () => {
    const batcher = new NoteModelBatcher(8, 32);
    const push = (z: number, layer: number) => batcher.push(triangle, 0, 0, z, 1, 1, 1, 1, 0, 0, layer);
    push(-300, NOTE_LAYER.RING);
    push(-100, NOTE_LAYER.RING);
    push(-100, NOTE_LAYER.NOTE);
    push(-300, NOTE_LAYER.NOTE);
    push(-200, NOTE_LAYER.SHADOW);
    batcher.build();

    const z = Array.from({ length: 5 }, (_, i) => batcher.vertices[i * 3 * NOTE_MODEL_VERTEX_FLOATS + 2]);
    expect(z).toEqual([-200, -300, -100, -100, -300]);
    expect(batcher.shadowIndexCount).toBe(3);
  });

  it('emits strips in world space from a fixed pool', () => {
    const batcher = new NoteModelBatcher(4, 16, 1);
    const strip = () =>
      batcher.pushStrip([0, 0, 1, 1], -2, 2, 5, -100, 0, 1, 6, 10, 7, -140, 0, 1, 0.5, 0.25, NOTE_LAYER.NOTE);
    strip();
    strip();
    batcher.build();

    expect(batcher.vertexCount).toBe(4);
    expect([...batcher.vertices.subarray(0, 3)]).toEqual([-2, 5, -100]);
    const last = 3 * NOTE_MODEL_VERTEX_FLOATS;
    expect([...batcher.vertices.subarray(last, last + 3)]).toEqual([10, 7, -140]);
    expect(batcher.vertices[9]).toBe(0.25);
  });
});
