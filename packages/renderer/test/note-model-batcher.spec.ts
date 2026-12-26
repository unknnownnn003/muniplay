import { describe, expect, it } from 'vitest';
import {
  GROUND_LAYER,
  GROUND_LAYERS,
  NOTE_LAYER,
  NOTE_MODEL_VERTEX_FLOATS,
  NoteModelBatcher,
  compileNoteModels,
  findLayerRect,
  type NoteModelPart,
} from '../src/geometry/note-model-batcher.js';
import type { NotesAtlasMetadata } from '../src/types.js';

const triangle: NoteModelPart = {
  role: 'body',
  // x, y, z, u, v, alpha
  verts: new Float32Array([-1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 0.5]),
  indices: new Uint16Array([0, 1, 2]),
  rect: [0, 0, 0.5, 0.5],
  mode: 0,
  tint: null,
  opaque: false,
  layerUv: null,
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

  it('passes vertex colours on and leaves plain models white', () => {
    const batcher = new NoteModelBatcher(4, 16);
    batcher.push({ ...triangle, tint: new Float32Array([0xff0000, 0x00ff00, 0x0000ff]) }, 0, 0, -400, 1, 1, 1, 1, 0, 0);
    batcher.push(triangle, 0, 0, -50, 1, 1, 1, 1, 0, 0);
    batcher.build();
    const colours = Array.from({ length: 4 }, (_, i) => batcher.vertices[i * NOTE_MODEL_VERTEX_FLOATS + 11]);
    expect(colours).toEqual([0xff0000, 0x00ff00, 0x0000ff, 0xffffff]);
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

  it('orders shadows, lines, arrows far to near, then rings near to far', () => {
    const batcher = new NoteModelBatcher(8, 32);
    const push = (z: number, layer: number) => batcher.push(triangle, 0, 0, z, 1, 1, 1, 1, 0, 0, layer);
    push(-300, NOTE_LAYER.RING);
    push(-100, NOTE_LAYER.RING);
    push(-100, NOTE_LAYER.ARROW);
    push(-300, NOTE_LAYER.ARROW);
    push(-50, NOTE_LAYER.LINE);
    push(-200, NOTE_LAYER.SHADOW);
    batcher.build();

    const z = Array.from({ length: 6 }, (_, i) => batcher.vertices[i * 3 * NOTE_MODEL_VERTEX_FLOATS + 2]);
    expect(z).toEqual([-200, -50, -300, -100, -100, -300]);
    expect([...batcher.layerStart]).toEqual([0, 3, 6, 12, 12, 18]);
  });

  it('puts the higher priority on top at the same distance and keeps push order otherwise', () => {
    const batcher = new NoteModelBatcher(8, 32, 0, GROUND_LAYERS);
    const push = (x: number, z: number, priority: number, layer: number) =>
      batcher.push(triangle, x, 0, z, 1, 1, 1, 1, 0, 0, layer, priority);
    push(1, -100, 15, GROUND_LAYER.TAP);
    push(2, -100, 3, GROUND_LAYER.TAP);
    push(3, -100, 3, GROUND_LAYER.TAP);
    push(4, -99.9, 9, GROUND_LAYER.TAP);
    push(5, -300, 30, GROUND_LAYER.LONG_HEAD);
    batcher.build();
    const x = Array.from({ length: 5 }, (_, i) => batcher.vertices[i * 3 * NOTE_MODEL_VERTEX_FLOATS]);
    expect(x.map((v) => Math.round(v - x[0]))).toEqual([0, -1, -3, -2, -4]);
  });

  it('compiles opaque and two-texture parts, and squeezes shared models', () => {
    const verts = [-32, 0, 0, 0, 0, 0.5, 32, 0, 0, 1, 0, 0.5, 0, 0, -4, 0, 1, 0.5];
    const layerRect: [number, number, number, number] = [0.1, 0.2, 0.3, 0.4];
    const part = { role: 'add', blend: 'additive' as const, rect: layerRect, verts, indices: [0, 1, 2] };
    const parts = [{ ...part, layerRect, layerUv: [0, 0, 1, 0, 0, 1] }, { ...part, opaque: true }];
    const byWidth = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [String(i + 1).padStart(2, '0'), parts]));
    const atlas = { meshes: { ntt_airladtop: byWidth, ntt_tap: byWidth, ntt_slideend: byWidth } } as unknown as NotesAtlasMetadata;
    const models = compileNoteModels(atlas);
    expect(findLayerRect(atlas)).toBe(layerRect);
    expect(models.tap.slice(1).map((m) => m!.baseLaneWidth)).toEqual([1, 2, 3, 4, 6, 6, 8, 8, ...Array(8).fill(16)]);
    expect(models.slideEnd.slice(1).map((m) => m!.baseLaneWidth)).toEqual([1, 2, 3, 4, 5, 6, 8, 8, 10, 10, 12, 12, 14, 14, 16, 16]);
    const [layered, solid] = models.airCrushTop[4]!.parts;
    expect(layered.mode & 8).toBe(8);
    expect(layered.verts[5]).toBe(0.5);
    expect(solid.opaque).toBe(true);
    expect(solid.verts[5]).toBe(1);

    const batcher = new NoteModelBatcher(2, 8);
    batcher.push(layered, 0, 0, 0, 1, 1, 1, 1, 0, 0);
    batcher.build();
    expect([...batcher.vertices.subarray(NOTE_MODEL_VERTEX_FLOATS + 12, NOTE_MODEL_VERTEX_FLOATS * 2)]).toEqual([1, 0]);
  });

  it('emits strips in world space from a fixed pool', () => {
    const batcher = new NoteModelBatcher(4, 16, 1);
    const strip = () =>
      batcher.pushStrip([0, 0, 1, 1], -2, 2, 5, -100, 0, 1, 6, 10, 7, -140, 0, 1, 0.5, 0.25, NOTE_LAYER.LINE);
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
