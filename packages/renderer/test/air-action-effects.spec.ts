import { expect, it, vi } from 'vitest';
import { parseC2s, DEFAULT_PLAY_OPTIONS, type JudgeEvent } from '@muniplay/core';
import { GlyphQuadBatcher, createGlyphAtlas } from '../src/geometry/glyph-atlas.js';
import { WebGL2FieldRenderer } from '../src/webgl2/renderer.js';

it.each([
  ['AHD\t1\t0\t4\t4\tTAP\t96\tDEF\nAHX\t1\t96\t4\t4\tAHD\t96\tDEF', [true]],
  ['AHD\t1\t0\t4\t4\tTAP\t96\tDEF\nAHD\t1\t96\t4\t4\tAHD\t1\tDEF', [false, true]],
  ['ASD\t1\t0\t4\t4\tTAP\t5.0\t96\t8\t4\t5.0\tDEF', [true]],
] as const)('selects the action bomb and text depth by chart position for %s', (lines, ends) => {
  const chart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t4\t4\n' + lines);
  const ticks = chart.judgeTicks.filter(t => t.category === 'AIR_ACTION');
  expect(ticks).toHaveLength(ends.length);
  const spawn = vi.fn();
  const renderer = Object.assign(Object.create(WebGL2FieldRenderer.prototype), { chart, effectPool: { spawn } });
  const popups = new GlyphQuadBatcher(createGlyphAtlas(), 256, 24);
  const effects = { airAction: ['finish'], tap: ['tap'], airSection: () => null, airSectionScale: () => 1 };
  ticks.forEach((tick, i) => {
    // Offsets move the event clock. The last relay can also be <1 frame from the end.
    const ev: JudgeEvent = {
      tickId: tick.id, noteId: tick.noteId, category: 'AIR_ACTION', grade: 4, timingSide: 'NONE',
      frame: tick.frame + (ends[i] ? -2 : 2), deltaFrame: 0,
      lane: tick.lane, width: tick.width, height: tick.height,
    };
    renderer.spawnHitEffects(ev, effects, true);
    expect(spawn.mock.calls.at(-1)?.[0]).toBe(ends[i] ? 'finish' : 'tap');
    popups.ingestJudges([ev], 1000, { ...DEFAULT_PLAY_OPTIONS, judgePosIndex: 0 }, chart.notes, 0, chart.judgeTicks);
    expect(popups.popups[i].worldZ).toBe(ends[i] ? -65 : -105);
  });
});

it('only draws the populated Air Crush group while preserving lower grade text', () => {
  const spawn = vi.fn();
  const renderer = Object.assign(Object.create(WebGL2FieldRenderer.prototype), { effectPool: { spawn } });
  for (const grade of [1, 2, 3, 4] as const) {
    const ev: JudgeEvent = {
      tickId: grade, noteId: 0, category: 'AIR_CRUSH_TICK', grade, timingSide: 'NONE',
      frame: 60, deltaFrame: 0, lane: 2, width: 4, height: 5,
    };
    spawn.mockClear();
    renderer.spawnHitEffects(ev, { airCrush: '110' }, false);
    expect(spawn).toHaveBeenCalledTimes(grade >= 3 ? 1 : 0);
    const batch = new GlyphQuadBatcher(createGlyphAtlas());
    batch.ingestJudges([ev], 1000, DEFAULT_PLAY_OPTIONS);
    expect(batch.popups[0].grade).toBe(grade);
    expect(batch.popups[0].active).toBe(true);
  }
});
