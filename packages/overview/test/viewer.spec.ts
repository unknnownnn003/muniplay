import { expect, it } from 'vitest';
import {
  DEFAULT_VIEWER_SETTINGS, playOptionsOf, readViewerSettings,
} from '../../../scripts/chart-kit/sdk/viewer-settings.js';
import { DEFAULT_PALETTE, themePalette } from '../src/theme.js';

it('reads stored settings and replaces what it cannot use', () => {
  expect(readViewerSettings(null)).toEqual(DEFAULT_VIEWER_SETTINGS);
  expect(readViewerSettings('{}')).toEqual(DEFAULT_VIEWER_SETTINGS);
  const stored = {
    ...DEFAULT_VIEWER_SETTINGS, speed: 11.25, fieldWallLevel: 9, fieldWallId: '0002', guideLineDivision: 8, judgeText: false,
    musicVolume: 0.3, layers: { density: true, lanes: false }, measuresPerColumn: 4,
  };
  expect(readViewerSettings(JSON.parse(JSON.stringify(stored)))).toEqual(stored);
  expect(readViewerSettings({ speed: 7.3, fieldWallLevel: 99, fieldWallId: 'x', guideLineDivision: 5, judgeText: 'yes', musicVolume: NaN,
    layers: { density: 1, other: true }, measuresPerColumn: 5, unknown: 1 })).toEqual({ ...DEFAULT_VIEWER_SETTINGS, fieldWallLevel: 16 });
  expect(readViewerSettings({ speed: 'SONIC' }).speed).toBe('SONIC');
});

it('turns the judgement text off as a whole', () => {
  expect(playOptionsOf({ ...DEFAULT_VIEWER_SETTINGS, judgeText: false })).toMatchObject({ judgeDisplayMode: 'OFF', fastLateMode: 'OFF' });
  expect(playOptionsOf(readViewerSettings({}))).toMatchObject({ judgeDisplayMode: 'ALL', fieldWallLevel: 0 });
});

it('paints with the colours of the theme and keeps the rest', () => {
  expect(themePalette(undefined)).toEqual(DEFAULT_PALETTE);
  expect(themePalette({ background: '#ffffff', text: '#101010' })).toMatchObject({ page: '#ffffff', text: '#101010' });
});
