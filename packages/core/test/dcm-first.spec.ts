import { expect, it } from 'vitest';
import { calcPosZ, getDcmMultiplier, parseC2s } from '@muniplay/core';

it('uses the first matching nonzero DCM and binary32 projection', () => {
  const chart = parseC2s('BPM\t0\t0\t120\nDCM\t1\t0\t384\t0\nDCM\t1\t0\t384\t2\nDCM\t1\t96\t384\t3\nTAP\t2\t0\t0\t4');
  expect(getDcmMultiplier(chart, 100, 80, true, true)).toBe(2);
  expect(getDcmMultiplier(chart, 100, 140, true, true)).toBe(3);
  expect(calcPosZ(1, 4.8)).toBe(-72.19999694824219);
});
