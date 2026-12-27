import { expect, it } from 'vitest';
import { buildSlideContactAreas, touchesSlideArea, JUDGE_TIMING_PRESETS, parseC2s } from '@muniplay/core';

it('admits lane centres from AREA_FAST through AREA_LATE for a moving slide', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nSLD\t1\t0\t0\t4\t192\t6\t4\tSLD');
  const areas = buildSlideContactAreas(chart.notes[0].slideNodes!, JUDGE_TIMING_PRESETS.normal, 0);
  // Right edge reaches 4.5 at 125, left edge at 165.
  expect(touchesSlideArea(areas, 121.5, 16)).toBe(false);
  expect(touchesSlideArea(areas, 122, 16)).toBe(true);
  expect(touchesSlideArea(areas, 168, 16)).toBe(true);
  expect(touchesSlideArea(areas, 168.5, 16)).toBe(false);
});

it('does not expand a stationary one-lane slide onto adjacent lane centres', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nSLD\t1\t0\t5\t1\t192\t5\t1\tSLD');
  const areas = buildSlideContactAreas(chart.notes[0].slideNodes!, JUDGE_TIMING_PRESETS.normal, 0);
  expect(touchesSlideArea(areas, 135, 16 | 64)).toBe(false);
  expect(touchesSlideArea(areas, 135, 32)).toBe(true);
});
