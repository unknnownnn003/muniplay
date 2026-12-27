import { expect, it } from 'vitest';
import type { SimulationSnapshot } from '@muniplay/core';
import type { GameAssetPack } from '../src/types.js';
import { GlyphQuadBatcher, createGlyphAtlas } from '../src/geometry/glyph-atlas.js';

const rect = { u0: 0, v0: 0, u1: 1, v1: 1 };
const pack = { arcadeGlyphs: { glyphs: {
  combo_digits: rect, combo_text: rect, score_text: rect, white_digits: rect,
  comma: rect, border_labels: rect,
} } } as unknown as GameAssetPack;

it('keeps COMBO above the mini counter and hides only a negative border', () => {
  const b = new GlyphQuadBatcher(createGlyphAtlas());
  const snap = { combo: 4, score: 7, ceilingScore: 1008999, maxScore: 1010000 } as SimulationSnapshot;
  b.emitArcadeFieldInfo(pack, 'BORDER_SSS_PLUS', snap, 30, 20);
  expect(b.quadCount).toBe(0);
  snap.ceilingScore++;
  b.emitArcadeFieldInfo(pack, 'BORDER_SSS_PLUS', snap, 31, 20);
  expect(b.quadCount).toBe(2);
  expect(b.vertices[4]).toBeCloseTo(0.84375);
  b.reset();
  b.emitArcadeFieldInfo(pack, 'SCORE', snap, 32, 20);
  expect(b.quadCount).toBe(2);
  expect(b.vertices[39]).toBeCloseTo(0.7);
  b.reset();
  snap.combo = 5;
  b.emitArcadeFieldInfo(pack, 'SCORE_MINUS', snap, 33, 33);
  expect(b.quadCount).toBe(12);
  expect(b.vertices[3 * 36 + 3]).toBeCloseTo(0);
  expect(b.vertices[2 * 36 + 2]).toBeCloseTo(-201);
  b.reset();
  snap.ceilingScore--;
  b.emitArcadeFieldInfo(pack, 'BORDER_SSS_PLUS', snap, 34, 33);
  expect(b.quadCount).toBe(2);
});

it('uses BEST row zero, current chart target and the same cutoff in both batches', () => {
  const b = new GlyphQuadBatcher(createGlyphAtlas());
  const snap = { combo: 0, ceilingScore: 975000 } as SimulationSnapshot;
  b.emitArcadeFieldInfo(pack, 'BORDER_BEST', snap, 10, 10, 975000);
  expect(b.quadCount).toBe(2);
  expect(b.vertices[4]).toBe(0);
  expect(b.vertices[39]).toBeCloseTo(0);
  b.reset();
  b.emitFieldInfo('BORDER_BEST', snap, 975000);
  expect(b.quadCount).toBe(3);
  b.reset();
  b.emitFieldInfo('BORDER_BEST', snap, 975001);
  expect(b.quadCount).toBe(0);
  snap.combo = 5;
  b.emitArcadeFieldInfo(pack, 'BORDER_BEST', snap, 11, 10, 975001);
  expect(b.quadCount).toBe(2);
  b.reset();
  b.emitArcadeFieldInfo(pack, 'BORDER_BEST', snap, 12, 10, 974990);
  expect(b.quadCount).toBe(5);
});
