import { bench, describe } from 'vitest';
import { parseC2s, parseSus, parseUgc } from '@muniplay/core';
import {
  HYPERION_120_DEMO,
  PARALLAX_PARADOX_DEMO,
  PRISM_CALIBRATION_DEMO,
} from '../../../apps/studio/src/demos/index.js';

describe('Chart Parser Benchmarks (3 Showcase Demos)', () => {
  bench('parseC2s — Demo 1: Prism Calibration (140 BPM)', () => {
    parseC2s(PRISM_CALIBRATION_DEMO.sources.c2s);
  });

  bench('parseSus — Demo 1: Prism Calibration (.sus)', () => {
    parseSus(PRISM_CALIBRATION_DEMO.sources.sus!);
  });

  bench('parseUgc — Demo 1: Prism Calibration (.ugc)', () => {
    parseUgc(PRISM_CALIBRATION_DEMO.sources.ugc!);
  });

  bench('parseC2s — Demo 2: Parallax Paradox (Multi-Timeline Soflan + DCM)', () => {
    parseC2s(PARALLAX_PARADOX_DEMO.sources.c2s);
  });

  bench('parseC2s — Demo 3: Hyperion 120 (T_JUDGE_ALL = 3,000)', () => {
    parseC2s(HYPERION_120_DEMO.sources.c2s);
  });
});
