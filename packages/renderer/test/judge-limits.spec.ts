import { EffectSlots } from '../src/geometry/effect-slots.js';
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

it('uses the two MomMatrixGoal power curves including the delayed second Air rise', () => {
  const sheet = { u0: 0, v0: 0, u1: 1, v1: 1 };
  const pack = { arcadeGlyphs: { glyphs: { judge_textset: sheet } } } as unknown as GameAssetPack;
  const center = (category: 'TAP' | 'AIR', age: number) => {
    const batch = new GlyphQuadBatcher(createGlyphAtlas());
    batch.ingestJudges([{ tickId: 1, noteId: 0, category, grade: 0, timingSide: 'NONE', lane: 2, width: 2,
      frame: 0, height: 0, deltaFrame: 0 }], 0, DEFAULT_PLAY_OPTIONS);
    batch.emitArcadeJudgePopups(pack, age * 1000 / 60, DEFAULT_PLAY_OPTIONS);
    expect(batch.quadCount).toBe(1);
    return (batch.vertices[1] + batch.vertices[19]) / 2;
  };
  expect(center('TAP', 5)).toBeCloseTo(0.41 + 18 * 0.2 ** 0.15, 5);
  expect(center('AIR', 4)).toBeCloseTo(0.35 + 7 + 6 * 0.5 ** 0.4, 5);
  expect(center('AIR', 24)).toBeCloseTo(0.35 + 13, 5);
  expect(center('AIR', 28)).toBeCloseTo(0.35 + 13 + 6 * 0.4 ** 0.4, 5);
});

it('places FAST below JUSTICE in the procedural batch and honours the ground clip duration', () => {
  const b = new GlyphQuadBatcher(createGlyphAtlas());
  const options = { ...DEFAULT_PLAY_OPTIONS, judgePosIndex: 3 };
  b.ingestJudges([{ tickId: 1, noteId: 0, category: 'TAP', grade: 2, timingSide: 'FAST',
    lane: 9, width: 3, frame: 0, height: 0, deltaFrame: -3 }], 0, options);
  b.emitJudgePopups(100, options);
  expect(b.quadCount).toBe(2);
  expect(b.vertices[2]).toBe(-165);
  expect(b.vertices[37] + b.vertices[55]).toBeLessThan(b.vertices[1] + b.vertices[19]);
  b.reset();
  b.emitJudgePopups(25 * 1000 / 60, options);
  expect(b.quadCount).toBe(0);
});

it('reuses expired ground text before evicting an older AIR text', () => {
  const b = new GlyphQuadBatcher(createGlyphAtlas(), 256, 3);
  const add = (tickId: number, category: 'AIR' | 'TAP', ms: number) =>
    b.ingestJudges([{ tickId, noteId: tickId, grade: 4, timingSide: 'NONE', lane: 2, width: 2,
      frame: 0, height: 0, deltaFrame: 0, category }], ms, DEFAULT_PLAY_OPTIONS);
  add(1, 'AIR', 0);
  add(2, 'TAP', 0);
  add(3, 'AIR', 0);
  add(4, 'TAP', 450);
  expect(b.popups.map(p => p.tickId)).toEqual([1, 4, 3]);
  add(5, 'TAP', 450);
  add(6, 'TAP', 450);
  expect(b.popups.map(p => p.tickId)).toEqual([5, 4, 6]);
});

it('keeps acquisition order for drawing when a middle slot is reused', () => {
  const slots = new EffectSlots(3);
  expect([slots.acquire(0, 10), slots.acquire(0, 2), slots.acquire(1, 10), slots.acquire(3, 10)]).toEqual([0, 1, 2, 1]);
  expect([...slots.drawOrder]).toEqual([0, 2, 1]);
});
