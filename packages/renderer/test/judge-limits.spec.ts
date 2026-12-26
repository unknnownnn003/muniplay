import { expect, it } from 'vitest';
import { DEFAULT_PLAY_OPTIONS } from '@muniplay/core';
import { GlyphQuadBatcher, createGlyphAtlas } from '../src/geometry/glyph-atlas.js';
import type { GameAssetPack } from '../src/types.js';

it('shares 24 text slots and keeps Heaven on the ground sheet only', () => {
  const b = new GlyphQuadBatcher(createGlyphAtlas(), 256, 32);
  const opts = { ...DEFAULT_PLAY_OPTIONS, showJusticeHeaven: true };
  const sheet = { u0: 0, v0: 0, u1: 1, v1: 1 };
  const pack = { arcadeGlyphs: { glyphs: {
    judge_textset: sheet, judge_heaven: sheet, air_action_text: sheet,
  } } } as unknown as GameAssetPack;
  for (let i = 0; i < 25; i++) {
    b.ingestJudges([{ tickId: i, noteId: i, grade: 4, timingSide: 'NONE', lane: 2, width: 2,
      frame: 60, height: 0, deltaFrame: 0, category: i === 24 ? 'AIR' : 'TAP' }], 1000, opts);
  }
  expect(b.popups).toHaveLength(24);
  expect(b.popups[0].tickId).toBe(24);
  b.emitArcadeJudgePopups(pack, 1450, opts);
  expect(b.quadCount).toBe(2);
  expect(b.vertices[36 + 3]).toBeCloseTo(0.477);
  b.reset();
  b.emitArcadeJudgePopups(pack, 1500, opts);
  expect(b.quadCount).toBe(0);
});
