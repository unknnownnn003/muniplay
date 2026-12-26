import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { parseC2s } from '@muniplay/core';
import {
  DEMO_CATALOG,
  PRISM_CALIBRATION_DEMO,
  synthesizeChartGuidePcm,
} from '../src/demos/index.js';
import {
  DICTIONARIES,
  EN_DICT,
  OFFICIAL_STAGE_OPTIONS,
  ZH_CN_DICT,
  formatOfficialLevel,
  t,
} from '../src/i18n/index.js';

describe('Bilingual i18n Dictionary Parity (zh-CN default / en)', () => {
  it('maintains 100% exact key parity and non-empty strings between zh-CN and en', () => {
    const zhKeys = Object.keys(ZH_CN_DICT).sort();
    const enKeys = Object.keys(EN_DICT).sort();

    expect(zhKeys).toEqual(enKeys);
    expect(zhKeys.length).toBeGreaterThan(100);

    for (const key of zhKeys as Array<keyof typeof ZH_CN_DICT>) {
      expect(ZH_CN_DICT[key].trim().length, `zh-CN.${key} should be non-empty`).toBeGreaterThan(0);
      expect(EN_DICT[key].trim().length, `en.${key} should be non-empty`).toBeGreaterThan(0);
    }

    expect(DICTIONARIES['zh-CN']).toBe(ZH_CN_DICT);
    expect(DICTIONARIES.en).toBe(EN_DICT);
  });

  it('interpolates template placeholders cleanly in both locales', () => {
    expect(t('zh-CN', 'toastLoadedOfficial', { title: 'LAMIA', diff: 'MAS', lv: '15+' })).toContain(
      'LAMIA',
    );
    expect(t('en', 'toastLoadedOfficial', { title: 'LAMIA', diff: 'MAS', lv: '15+' })).toContain(
      'MAS 15+',
    );
  });

  it('lists all 9 official extracted stages for the stage selector', () => {
    const ids = OFFICIAL_STAGE_OPTIONS.map((s) => s.id);
    expect(ids).toEqual([
      '000012',
      '000011',
      '000057',
      '000055',
      '000510',
      '000052',
      '000050',
      '000059',
      '000009',
    ]);
  });
});

describe('Showcase Demo Contract & Official Chart Helpers', () => {
  it('preserves DEMO_CATALOG.length === 3 invariant', () => {
    expect(DEMO_CATALOG).toHaveLength(3);
    expect(DEMO_CATALOG.map((d) => d.id)).toEqual([
      'prism-calibration',
      'parallax-paradox',
      'hyperion-120',
    ]);
  });

  it('formats official CHUNITHM levels cleanly (15, 15+, 16)', () => {
    expect(formatOfficialLevel(15, 10)).toBe('15');
    expect(formatOfficialLevel(15, 60)).toBe('15+');
    expect(formatOfficialLevel(14, 90)).toBe('14+');
    expect(formatOfficialLevel(7, 50)).toBe('7+');
    expect(formatOfficialLevel(16, 0)).toBe('16');
    expect(formatOfficialLevel(0, 0)).toBe('—');
  });

  it('synthesizes BPM-timeline-locked Stereo DSP Guide PCM in < 60ms with finite stereo samples', () => {
    const chart = parseC2s(PRISM_CALIBRATION_DEMO.sources.c2s);

    // Warm up voice bank once
    synthesizeChartGuidePcm(chart, 22050);

    let pcm = synthesizeChartGuidePcm(chart, 22050);
    let bestMs = Number.POSITIVE_INFINITY;
    for (let run = 0; run < 5; run++) {
      const t0 = performance.now();
      pcm = synthesizeChartGuidePcm(chart, 22050);
      bestMs = Math.min(bestMs, performance.now() - t0);
    }

    expect(bestMs).toBeLessThan(60);
    expect(pcm.sampleRate).toBe(22050);
    expect(pcm.left.length).toBe(pcm.right.length);
    expect(pcm.left.length).toBeGreaterThan(22050 * 40);

    let maxAbs = 0;
    let diffSum = 0;
    for (let i = 0; i < pcm.left.length; i++) {
      const l = pcm.left[i];
      const r = pcm.right[i];
      if (!Number.isFinite(l) || !Number.isFinite(r)) {
        throw new Error(`Non-finite guide PCM sample at index ${i}`);
      }
      const al = Math.abs(l);
      const ar = Math.abs(r);
      if (al > maxAbs) maxAbs = al;
      if (ar > maxAbs) maxAbs = ar;
      diffSum += Math.abs(l - r);
    }
    expect(maxAbs).toBeGreaterThan(0.75);
    expect(maxAbs).toBeLessThanOrEqual(0.95);
    expect(diffSum / pcm.left.length).toBeGreaterThan(0.002);

    // Also benchmark against a real full-length official chart (Melodiniq ULTIMA 2999_04.c2s) if present
    const officialPath = resolve('apps/studio/public/game-assets/charts/2999/2999_04.c2s');
    if (existsSync(officialPath)) {
      const officialChart = parseC2s(readFileSync(officialPath, 'utf-8'));
      // Warm up this chart's key voice bank once (matching production cache behavior)
      synthesizeChartGuidePcm(officialChart, 22050);
      let officialPcm = synthesizeChartGuidePcm(officialChart, 22050);
      let officialMs = Number.POSITIVE_INFINITY;
      for (let run = 0; run < 3; run++) {
        const t1 = performance.now();
        officialPcm = synthesizeChartGuidePcm(officialChart, 22050);
        officialMs = Math.min(officialMs, performance.now() - t1);
      }
      expect(officialMs).toBeLessThan(100);
      expect(officialPcm.left.length).toBeGreaterThan(22050 * 90);
    }
  });
});
