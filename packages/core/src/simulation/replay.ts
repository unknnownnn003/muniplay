import { replayOptions } from '../options.js';
import type { ChartData, ReplayData, ReplayVerificationResult } from '../types.js';
import { verifyReplay } from './engine.js';

export { verifyReplay };

export function serializeReplay(replay: ReplayData): string {
  return JSON.stringify(replay);
}

export function deserializeReplay(json: string): ReplayData {
  const parsed = JSON.parse(json) as Partial<ReplayData>;
  if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.inputs)) {
    throw new Error('Invalid MuniPlay ReplayData format (expected version 1).');
  }
  const skill = parsed.skill;
  if (skill != null && (typeof skill.damageScale !== 'number' ||
      [skill.rules, skill.keeps, skill.guards, skill.deathPenalties].some(
        a => !Array.isArray(a) || a.some(item => !item || typeof item !== 'object')))) {
    throw new Error('Invalid recorded skill rules.');
  }
  return {
    version: 1,
    skill: parsed.skill,
    gaugeConfig: parsed.gaugeConfig,
    chartId: typeof parsed.chartId === 'string' ? parsed.chartId : 'unknown',
    options: replayOptions(parsed.options),
    inputs: parsed.inputs.map((ev) => ({
      frame: Number(ev.frame) || 0,
      touch: {
        groundMask: ev.touch?.groundMask === undefined ? undefined : ev.touch.groundMask >>> 0,
        lanesMask: Number(ev.touch?.lanesMask) || 0,
        pressMask: Number(ev.touch?.pressMask) || 0,
      },
      air: {
        irMask: ev.air?.irMask !== undefined ? Number(ev.air.irMask) : undefined,
        height: ev.air?.height !== undefined ? Number(ev.air.height) : undefined,
      },
    })),
    startFrame: Number.isFinite(parsed.startFrame) ? parsed.startFrame : undefined,
    scrollChanges: Array.isArray(parsed.scrollChanges) ? parsed.scrollChanges.map(change => {
      const { speed, applyDcm } = replayOptions(change);
      return { sample: change.sample, speed, applyDcm };
    }) : undefined,
    startHeldRows: parsed.startHeldRows === undefined ? undefined : parsed.startHeldRows >>> 0,
    expectedScore: Number(parsed.expectedScore) || 0,
    expectedMaxCombo: Number(parsed.expectedMaxCombo) || 0,
    expectedCounts: {
      jhv: Number(parsed.expectedCounts?.jhv) || 0,
      jcr: Number(parsed.expectedCounts?.jcr) || 0,
      jus: Number(parsed.expectedCounts?.jus) || 0,
      atk: Number(parsed.expectedCounts?.atk) || 0,
      mis: Number(parsed.expectedCounts?.mis) || 0,
      fast: Number(parsed.expectedCounts?.fast) || 0,
      late: Number(parsed.expectedCounts?.late) || 0,
    },
  };
}

export function verifySerializedReplay(
  chart: ChartData,
  json: string,
): ReplayVerificationResult {
  const replay = deserializeReplay(json);
  return verifyReplay(chart, replay);
}
