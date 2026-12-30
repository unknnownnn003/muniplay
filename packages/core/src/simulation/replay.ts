import { replayOptions } from '../options.js';
import type { ChartData, FrameInputEvent, ReplayData, ReplayVerificationResult } from '../types.js';
import { verifyReplay } from './engine.js';

export { verifyReplay };

export function serializeReplay(replay: ReplayData): string {
  return JSON.stringify(replay);
}

function optionalUint(value: number | undefined, limit: number): number | undefined {
  if (value === undefined) return value;
  if (!Number.isInteger(value) || value < 0 || value > limit) throw new Error('Invalid stroke replay mask.');
  return value;
}

function deserializeInput(ev: FrameInputEvent): FrameInputEvent {
  const keep = optionalUint(ev.touch?.keepGroundMask, 0xffffffff);
  const stroke = optionalUint(ev.air?.touchStroke, 0xffff);
  const from = ev.air?.strokeFrom;
  const until = ev.air?.strokeUntil;
  if ((from !== undefined || until !== undefined) &&
      (!Number.isFinite(from) || !Number.isFinite(until) || from! > until!)) {
    throw new Error('Invalid stroke replay interval.');
  }
  return {
    frame: Number(ev.frame) || 0,
    touch: {
      groundMask: ev.touch?.groundMask === undefined ? undefined : ev.touch.groundMask >>> 0,
      lanesMask: Number(ev.touch?.lanesMask) || 0,
      pressMask: Number(ev.touch?.pressMask) || 0,
      ...(keep === undefined ? {} : { keepGroundMask: keep }),
    },
    air: {
      irMask: ev.air?.irMask !== undefined ? Number(ev.air.irMask) : undefined,
      height: ev.air?.height !== undefined ? Number(ev.air.height) : undefined,
      ...(stroke === undefined ? {} : { touchStroke: stroke }),
      ...(from === undefined ? {} : { strokeFrom: from, strokeUntil: until }),
    },
  };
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
  const keeps = parsed.strokeKeeps;
  if (keeps !== undefined) {
    if (!Array.isArray(keeps)) throw new Error('Invalid stroke replay contacts.');
    let previous = -1;
    for (const item of keeps) {
      if (!item || !Number.isSafeInteger(item.sample) || item.sample < 0 ||
          item.sample < previous || item.sample >= parsed.inputs.length ||
          !Number.isSafeInteger(item.noteId) || item.noteId < 0 || item.noteId > 0x7fffffff ||
          optionalUint(item.rows, 0xffffffff) === undefined) throw new Error('Invalid stroke replay contacts.');
      previous = item.sample;
    }
  }
  const coverage = parsed.strokeCoverage;
  if (coverage !== undefined) {
    if (!Array.isArray(coverage)) throw new Error('Invalid stroke replay coverage.');
    let previous = -1;
    for (const item of coverage) {
      if (!item || !Number.isSafeInteger(item.sample) || item.sample < 0 ||
          item.sample < previous || item.sample >= parsed.inputs.length ||
          !Number.isSafeInteger(item.tick) || item.tick < 0 || item.tick > 0x7fffffff) {
        throw new Error('Invalid stroke replay coverage.');
      }
      previous = item.sample;
    }
  }
  return {
    version: 1,
    skill: parsed.skill,
    gaugeConfig: parsed.gaugeConfig,
    chartId: typeof parsed.chartId === 'string' ? parsed.chartId : 'unknown',
    options: replayOptions(parsed.options),
    inputs: parsed.inputs.map(deserializeInput),
    ...(keeps === undefined ? {} : { strokeKeeps: keeps.map(({ sample, noteId, rows }) => ({ sample, noteId, rows })) }),
    ...(coverage === undefined ? {} : { strokeCoverage: coverage.map(({ sample, tick }) => ({ sample, tick })) }),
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
      fast: parsed.expectedCounts?.fast,
      late: parsed.expectedCounts?.late,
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
