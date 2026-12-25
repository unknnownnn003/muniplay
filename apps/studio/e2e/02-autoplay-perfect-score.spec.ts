import { expect, test } from '@playwright/test';

const DEMO_CASES: ReadonlyArray<{
  id: 'prism-calibration' | 'parallax-paradox' | 'hyperion-120';
  format: 'c2s' | 'sus' | 'ugc';
  label: string;
  exactJudges?: number;
}> = [
  { id: 'prism-calibration', format: 'c2s', label: 'Demo 1 Prism Calibration (.c2s)' },
  { id: 'prism-calibration', format: 'sus', label: 'Demo 1 Prism Calibration (.sus)' },
  { id: 'prism-calibration', format: 'ugc', label: 'Demo 1 Prism Calibration (.ugc)' },
  { id: 'parallax-paradox', format: 'c2s', label: 'Demo 2 Parallax Paradox (.c2s)' },
  { id: 'hyperion-120', format: 'c2s', label: 'Demo 3 Hyperion 120 (.c2s)', exactJudges: 3000 },
];

test.describe('02 — Autoplay Perfect 1,010,000 AJC & Zero GPU Churn Across All Demos', () => {
  test('reaches 1,010,000 AJC with 0 deduction, drawCalls <= 25, and 0 GPU resource churn', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto('/');
    await page.waitForFunction(() => Boolean(window.__MUNIPLAY__));
    await page.evaluate(() => window.__MUNIPLAY__!.readyPromise);

    for (const c of DEMO_CASES) {
      const result = await page.evaluate(
        async ({ id, format }) => {
          const api = window.__MUNIPLAY__!;
          api.setMode('autoplay');
          const chart = await api.loadDemo(id, format);
          const report = api.stepToEnd(1, 300);
          return {
            judgeAll: chart.judgeCounts.all,
            report,
            backend: api.getTelemetry().renderer.backend,
          };
        },
        { id: c.id, format: c.format },
      );

      expect(result.backend, c.label).toBe('webgl2');
      if (c.exactJudges !== undefined) {
        expect(result.judgeAll, c.label).toBe(c.exactJudges);
      } else {
        expect(result.judgeAll, c.label).toBeGreaterThan(20);
      }

      const snap = result.report.snapshot;
      const deduction = snap.maxScore - snap.ceilingScore;

      expect(snap.score, c.label).toBe(1_010_000);
      expect(deduction, c.label).toBe(0);
      expect(snap.maxCombo, c.label).toBe(result.judgeAll);
      expect(snap.rank, c.label).toBe('SSS+');
      expect(snap.lamp, c.label).toBe('AJC');
      expect(result.report.maxDrawCalls, c.label).toBeLessThanOrEqual(25);
      expect(result.report.resourceAllocDelta, c.label).toBe(0);
    }

    // Header HUD reflects final Hyperion 120 perfect score
    await expect(page.locator('[data-testid="header-score"]')).toHaveText('1,010,000');
    await expect(page.locator('[data-testid="header-rank"]')).toHaveText('SSS+');
    await expect(page.locator('[data-testid="header-lamp"]')).toHaveText('AJC');
    expect(errors).toEqual([]);
  });
});
