import { expect, it } from 'vitest';
import { normalizePlayOptions, type JudgeTierDetail } from '@muniplay/core';
import { createGlyphAtlas, evaluateJudgePopupDisplay, GlyphQuadBatcher } from '../src/geometry/glyph-atlas.js';
import type { GameAssetPack } from '../src/types.js';

it('covers all 64 native combinations with grade 4 and MISS exceptions', () => {
  const tiers: JudgeTierDetail[] = ['JUDGE', 'ALL', 'FASTLATE', 'OFF'];
  for (const jcr of tiers) for (const jus of tiers) for (const atk of tiers) {
    const detail = { jcr, jus, atk };
    for (const side of ['FAST', 'LATE', 'NONE'] as const) {
      for (let grade = 0; grade <= 4; grade++) {
        const tier = ['JUDGE', atk, jus, jcr, jcr][grade];
        const d = evaluateJudgePopupDisplay(grade, side, 'OFF', 'OFF', 1, undefined, detail);
        const main = tier === 'ALL' || tier === 'JUDGE';
        const timing = grade > 0 && grade < 4 && side !== 'NONE' && (tier === 'ALL' || tier === 'FASTLATE');
        expect(d.showMain).toBe(main);
        expect(d.mainKey).toBe(main ? ['MISS', 'ATTACK', 'JUSTICE', 'CRITICAL', 'CRITICAL'][grade] : '');
        expect(d.showSub).toBe(timing);
        expect(d.subKey).toBe(timing ? side : '');
      }
    }
  }
  expect(evaluateJudgePopupDisplay(0, 'NONE', 'OFF', 'ALL', 0).showMain).toBe(false);
});

it('retains MISS while hiding successful mines and the field at combo 5', () => {
  const options = normalizePlayOptions({ judgeDetail: { jcr: 'OFF', jus: 'OFF', atk: 'OFF' } });
  const b = new GlyphQuadBatcher(createGlyphAtlas());
  const sheet = { u0: 0, v0: 0, u1: 1, v1: 1 };
  const pack = { arcadeGlyphs: { glyphs: { judge_textset: sheet } } } as unknown as GameAssetPack;
  const mine = { tickId: 1, noteId: 1, grade: 4, timingSide: 'NONE', lane: 2, width: 2,
    frame: 60, height: 0, deltaFrame: 0, category: 'MINE' } as const;
  b.ingestJudges([mine], 1000, options);
  b.emitArcadeJudgePopups(pack, 1100, options);
  b.emitArcadeFieldInfo(pack, 'OFF', { combo: 5 } as import('@muniplay/core').SimulationSnapshot, 66, 60);
  expect(b.quadCount).toBe(0);
  b.ingestJudges([{ ...mine, tickId: 2, grade: 0, category: 'TAP' }], 1100, options);
  b.emitArcadeJudgePopups(pack, 1200, options);
  expect(b.quadCount).toBe(1);
  expect(b.vertices[3]).toBeCloseTo(0.088);
});
