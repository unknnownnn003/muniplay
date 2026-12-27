import { expect, it } from 'vitest';
import type { SimulationSnapshot } from '@muniplay/core';
import type { GameAssetPack } from '../src/types.js';
import { GlyphQuadBatcher, createGlyphAtlas } from '../src/geometry/glyph-atlas.js';

const rect = { u0: 0, v0: 0, u1: 1, v1: 1 };
const pack = { arcadeGlyphs: { glyphs: {
  combo_digits: rect, combo_text: rect, score_text: rect, white_digits: rect,
  comma: rect, border_labels: rect,
} } } as unknown as GameAssetPack;

it('scales about the base, translates by -2 and caps the combo at five digits', () => {
  const b = new GlyphQuadBatcher(createGlyphAtlas());
  const snap = { combo: 123456 } as SimulationSnapshot;
  for (const age of [0, 3, 6, 9, 12]) {
    b.reset();
    b.emitArcadeFieldInfo(pack, 'COMBO', snap, 100 + age, 100);
    expect(b.quadCount).toBe(6);
    const peak = age === 6 ? 1 : age === 3 || age === 9 ? 0.5 : 0;
    expect(b.vertices[36 + 3]).toBeCloseTo(0.9);
    expect(b.vertices[36 + 2]).toBeCloseTo(-148 - 5.45 * peak);
    expect(b.vertices[36 + 18 + 2]).toBeCloseTo(-125 - 2 * peak);
  }
});
