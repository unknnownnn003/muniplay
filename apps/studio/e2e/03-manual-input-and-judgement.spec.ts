import { expect, test } from '@playwright/test';

const FOUR_TAP_CALIBRATION_C2S = [
  'VERSION\t1.13.00\t1.13.00',
  'BPM_DEF\t120.000\t120.000\t120.000\t120.000',
  'MET_DEF\t4\t4',
  'RESOLUTION\t384',
  'CLK_DEF\t384',
  'BPM\t0\t0\t120.000',
  'MET\t0\t0\t4\t4',
  'TAP\t1\t0\t0\t4',
  'TAP\t1\t192\t4\t4',
  'TAP\t2\t0\t8\t4',
  'TAP\t2\t192\t12\t4',
].join('\n');

test.describe('03 — Manual PLAY Mode Input, Timing Grades, Combo & Score Conservation', () => {
  test('hits JHV (0ms, no F/L), Late JCR (+22ms -> LATE), ATK (keeps combo), and Miss (resets combo, score+deduction=1,010,000)', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto('/');
    await page.waitForFunction(() => Boolean(window.__MUNIPLAY__));
    await page.evaluate(async () => {
      await window.__MUNIPLAY__!.readyPromise;
      await window.__MUNIPLAY__!.loadDemo('prism-calibration');
    });

    // Switch to PLAY mode via the real header segmented control
    await page.locator('[data-testid="mode-switch"] button[data-value="play"]').click();

    // Open Options drawer and ensure Judge Detail = ALL (fastLateMode = ALL)
    await page.locator('[data-testid="drawer-trigger-options"]').click();
    await page.getByTestId('opt-categories').locator('[data-value="timing"]').click();
    await page.locator('[data-testid="opt-judge-detail-jcr"] button[data-value="ALL"]').click();

    const modeAndOpts = await page.evaluate(() => ({
      mode: window.__MUNIPLAY__!.player.getMode(),
      opts: window.__MUNIPLAY__!.getPlayOptions(),
    }));
    expect(modeAndOpts.mode).toBe('play');
    expect(modeAndOpts.opts.fastLateMode).toBe('ALL');
    expect(modeAndOpts.opts.judgeDisplayMode).toBe('ALL');

    // Verify real DOM keyboard dispatch lights up InputHub & touch deck in PLAY mode
    await page.keyboard.down('KeyA');
    const kbGroundMask = await page.evaluate(() =>
      window.__MUNIPLAY__!.player.getInputHub().getLanesMask(),
    );
    expect(kbGroundMask & 1).toBe(1);
    await page.keyboard.up('KeyA');

    await page.keyboard.press('Escape');
    const pausedOptions = await page.evaluate(async () => {
      const api = window.__MUNIPLAY__!;
      await api.player.play();
      api.player.pause();
      const before = api.getPlayOptions().offsetB;
      api.store.setPlayOptions({ offsetB: 1.3 });
      return { before, paused: api.getPlayOptions().offsetB };
    });
    expect(pausedOptions.paused).toBe(pausedOptions.before);
    await page.getByTestId('stage-viewport').focus();
    await page.keyboard.press('KeyA');
    await expect(page.getByTestId('studio-drawer')).toHaveAttribute('data-open', 'false');
    await page.keyboard.press('Space');
    await expect.poll(() => page.evaluate(() => window.__MUNIPLAY__!.player.getState())).toBe('playing');
    await page.evaluate(() => window.__MUNIPLAY__!.player.stop());
    expect(await page.evaluate(() => window.__MUNIPLAY__!.getPlayOptions().offsetB)).toBe(1.3);
    await page.evaluate(offsetB => window.__MUNIPLAY__!.store.setPlayOptions({ offsetB }), pausedOptions.before);

    // Load deterministic 4-TAP calibration chart and execute exact timed hits
    const outcome = await page.evaluate(async (c2sText) => {
      const api = window.__MUNIPLAY__!;
      const chart = await api.player.load({ text: c2sText, format: 'c2s', filename: 'cal.c2s' }, null);
      const ticks = chart.judgeTicks;
      const msPerFrame = 1000 / 60;

      const laneMaskFor = (lane: number, width: number): number => {
        let m = 0;
        for (let l = lane; l < lane + width; l++) m |= 1 << l;
        return m;
      };

      // Tick 0: Exact 0ms -> JHV (grade 4), NO FAST/LATE
      const t0 = ticks[0];
      api.stepFrame(t0.frame - 2, { frame: t0.frame - 2, touch: { lanesMask: 0, pressMask: 0 }, air: {} }, false);
      const mask0 = laneMaskFor(t0.lane, t0.width);
      const res0 = api.stepFrame(
        t0.frame,
        { frame: t0.frame, touch: { lanesMask: mask0, pressMask: mask0 }, air: {} },
        true,
      )!;
      const ev0 = { ...res0.judgeEvents[0] };
      const comboAfter0 = res0.snapshot.combo;
      api.stepFrame(t0.frame + 1, { frame: t0.frame + 1, touch: { lanesMask: 0, pressMask: 0 }, air: {} }, false);

      // Tick 1: Late +22ms (+1.32f) -> JCR (grade 3), LATE
      const t1 = ticks[1];
      const hit1Frame = t1.frame + 22 / msPerFrame;
      const mask1 = laneMaskFor(t1.lane, t1.width);
      const res1 = api.stepFrame(
        hit1Frame,
        { frame: hit1Frame, touch: { lanesMask: mask1, pressMask: mask1 }, air: {} },
        true,
      )!;
      const ev1 = { ...res1.judgeEvents[0] };
      const comboAfter1 = res1.snapshot.combo;
      api.stepFrame(hit1Frame + 1, { frame: hit1Frame + 1, touch: { lanesMask: 0, pressMask: 0 }, air: {} }, false);

      // Tick 2: Late +75ms (+4.5f) -> ATTACK (grade 1), keeps combo!
      const t2 = ticks[2];
      const hit2Frame = t2.frame + 75 / msPerFrame;
      const mask2 = laneMaskFor(t2.lane, t2.width);
      const res2 = api.stepFrame(
        hit2Frame,
        { frame: hit2Frame, touch: { lanesMask: mask2, pressMask: mask2 }, air: {} },
        true,
      )!;
      const ev2 = { ...res2.judgeEvents[0] };
      const comboAfter2 = res2.snapshot.combo;
      api.stepFrame(hit2Frame + 1, { frame: hit2Frame + 1, touch: { lanesMask: 0, pressMask: 0 }, air: {} }, false);

      // Tick 3: No input past +7f -> MISS (grade 0), resets combo to 0!
      const t3 = ticks[3];
      const miss3Frame = t3.frame + 7.5;
      const res3 = api.stepFrame(
        miss3Frame,
        { frame: miss3Frame, touch: { lanesMask: 0, pressMask: 0 }, air: {} },
        true,
      )!;
      const ev3 = { ...res3.judgeEvents[0] };
      const finalSnap = { ...res3.snapshot, counts: { ...res3.snapshot.counts } };
      const replayCheck = api.verifyCurrentReplay();

      return {
        ev0,
        ev1,
        ev2,
        ev3,
        comboAfter0,
        comboAfter1,
        comboAfter2,
        finalSnap,
        replayCheck,
      };
    }, FOUR_TAP_CALIBRATION_C2S);

    // 1. Exact JHV (0ms -> no FAST/LATE)
    expect(outcome.ev0.grade).toBe(4);
    expect(outcome.ev0.timingSide).toBe('NONE');
    expect(outcome.comboAfter0).toBe(1);

    // 2. Late JCR (+22ms -> LATE)
    expect(outcome.ev1.grade).toBe(3);
    expect(outcome.ev1.timingSide).toBe('LATE');
    expect(outcome.comboAfter1).toBe(2);

    // 3. ATTACK (+75ms -> keeps combo!)
    expect(outcome.ev2.grade).toBe(1);
    expect(outcome.ev2.timingSide).toBe('LATE');
    expect(outcome.comboAfter2).toBe(3);

    // 4. MISS -> resets combo to 0, preserves score + deduction === 1,010,000
    expect(outcome.ev3.grade).toBe(0);
    expect(outcome.finalSnap.combo).toBe(0);
    expect(outcome.finalSnap.maxCombo).toBe(3);
    expect(outcome.finalSnap.counts.jhv).toBe(1);
    expect(outcome.finalSnap.counts.jcr).toBe(1);
    expect(outcome.finalSnap.counts.atk).toBe(1);
    expect(outcome.finalSnap.counts.mis).toBe(1);

    const deduction = outcome.finalSnap.maxScore - outcome.finalSnap.ceilingScore;
    expect(outcome.finalSnap.score + deduction).toBe(1_010_000);

    // Replay verification matches bit-for-bit!
    expect(outcome.replayCheck?.valid).toBe(true);
    expect(errors).toEqual([]);
  });
});
