import { expect, it } from 'vitest';
import { CAMERA_MOTION_0 } from '@muniplay/core';
import { createCameraMatrices } from '../src/math.js';
import { ArcadeBatch, ARCADE_VERTEX_FLOATS, Material } from '../src/webgl2/arcade-batch.js';
import { EffectBatcher } from '../src/webgl2/acroarts.js';

it('keeps the filter triangle first and rebases each following index without reordering', () => {
  const batch = new ArcadeBatch();
  batch.reserve(10);
  batch.reset(true);
  const fx = new EffectBatcher(3);
  fx.indexCount = fx.vertexCount = 3;
  fx.indices.set([2, 0, 1]);
  batch.append(fx, Material.EFFECT);
  batch.flipbooks(Float32Array.of(5, 6, 7, 8, 3, 0, 0, 1), 1);
  expect([...batch.indices.slice(0, batch.indexCount)]).toEqual([0, 1, 2, 5, 3, 4, 6, 7, 8, 8, 7, 9]);
  expect(batch.vertices[6 * ARCADE_VERTEX_FLOATS - 1]).toBe(Material.EFFECT);
  expect(batch.vertices[7 * ARCADE_VERTEX_FLOATS - 1]).toBe(Material.FLIPBOOK);
});

it('separates overlays that could become visible if moved across a clip plane', () => {
  const batch = new ArcadeBatch();
  batch.reserve(4);
  const camera = createCameraMatrices();
  const eye = CAMERA_MOTION_0.eye;
  const visible = (y: number, z: number) => {
    batch.reset();
    batch.flipbooks(Float32Array.of(0, y, z, 1, 0, 0, 0, 0), 1);
    return batch.canOverlay(0, camera);
  };
  expect(visible(0, -65)).toBe(true);
  expect(visible(eye[1], eye[2])).toBe(false);
  expect(visible(0, -2 * CAMERA_MOTION_0.far)).toBe(false);
});

it('uses the opaque wall centre and fades the two outer strips along X only', () => {
  const batch = new ArcadeBatch();
  batch.reserve(12);
  batch.wall(-276);
  expect(batch.vertexCount).toBe(12);
  expect(batch.indexCount).toBe(18);
  const xs = [-36, 36, -36.1, -36, 36, 36.1];
  for (let k = 0; k < 12; k++) {
    const j = k * ARCADE_VERTEX_FLOATS;
    const col = 2 * Math.floor(k / 4) + (k & 1);
    expect(batch.vertices[j]).toBeCloseTo(xs[col], 4);
    expect(batch.vertices[j + 1]).toBe(k & 2 ? 54 : 0);
    expect(batch.vertices[j + 2]).toBe(-276);
    expect(batch.vertices[j + 3]).toBe(xs[col] < 0 ? 0 : 1);
    expect(batch.vertices[j + 4]).toBe(k & 2 ? 0 : 1);
    expect(batch.vertices[j + 9]).toBe(Math.abs(xs[col]) > 36 ? 0 : 1);
    expect(batch.vertices[j + ARCADE_VERTEX_FLOATS - 1]).toBe(Material.WALL);
  }
});
