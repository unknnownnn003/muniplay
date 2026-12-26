import { expect, it } from 'vitest';
import { AirInputProcessor, JUDGE_TIMING_PRESETS as P } from '@muniplay/core';

it('uses all beams, special edge masks and the last height for an empty mask', () => {
  expect([1, 2, 4, 8, 16, 32, 3, 48, 5, 63].map(m => AirInputProcessor.irMaskToHeight(m)))
    .toEqual([75, 110, 130, 150, 170, 205, 95, 185, 110, 140]);
  expect(AirInputProcessor.irMaskToHeight(0, 139)).toBe(65);
  expect(AirInputProcessor.irMaskToHeight(0, 140)).toBe(215);
});

it.each([60, 120] as const)('scales LOG but rejects deltas strictly above 50 at %i Hz', hz => {
  const a = new AirInputProcessor(hz);
  a.push(0, 115);
  a.push(0, 64);
  expect(a.queryMotion(6).absSum).toBe(50);
  for (let i = 2; i < hz / 10; i++) a.push(0, 64);
  expect(a.hasTriggeredMotion('DOWN', P.normal.AIR.TAPDOWN)).toBe(true);
  a.push(0, 64);
  expect(a.hasTriggeredMotion('UP', P.normal.AIR.TAPUP)).toBe(false);
  a.reset();
  a.push(0, 85);
  a.push(0, 65);
  expect(a.hasTriggeredMotion('UP', P.normal.AIR.TAPUP)).toBe(true);
});

it.each([60, 120] as const)('suppresses stationary beams outside a check at %i Hz', hz => {
  const a = new AirInputProcessor(hz);
  for (let i = 0; i < hz / 4 - 1; i++) expect(a.push(2)).toBe(110);
  a.markChecked();
  expect(a.push(2)).toBe(110);
  expect(a.push(2)).toBe(65);
});
