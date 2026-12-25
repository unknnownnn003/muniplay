import { bench, describe } from 'vitest';
import {
  MS_PER_FRAME,
  SimulationEngine,
  calcPosZ,
  getDcmMultiplier,
  getEffectiveDeltaFrame,
  parseC2s,
  resolveSpeedValue,
} from '@muniplay/core';
import { HYPERION_120_DEMO } from '../../../apps/studio/src/demos/index.js';

const chart = parseC2s(HYPERION_120_DEMO.sources.c2s);
const engine = new SimulationEngine(chart, { mode: 'autoplay' });
const speedValue = resolveSpeedValue(9.0);
const totalFrames = Math.ceil(chart.finalMsec / MS_PER_FRAME) + 10;

let frameCursor = 0;
let sink = 0;

describe('Per-Frame Simulation + Kinematics Benchmark (Hyperion 120, T_JUDGE_ALL = 3000)', () => {
  bench('SimulationEngine.step() + full-chart kinematics world Z evaluation', () => {
    if (frameCursor >= totalFrames) {
      engine.reset();
      frameCursor = 0;
    }

    const curFrame = frameCursor++;
    const curMs = curFrame * MS_PER_FRAME;

    engine.step(curFrame);

    const notes = chart.notes;
    let zAccum = 0;
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      const df = getEffectiveDeltaFrame(chart, n.timelineId, curMs, n.msec, false);
      const dcm = getDcmMultiplier(chart, curFrame, df, true, true);
      zAccum += calcPosZ(df, speedValue, dcm);
    }
    sink += zAccum * 1e-12;
  });
});

export { sink };
