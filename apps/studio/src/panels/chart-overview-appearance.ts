import {
  DEFAULT_PLAY_OPTIONS, FIELD_WALL_Z_TABLE, MS_PER_FRAME, SPACE,
  calcPosZ, chartTickAtMs, getDcmEvaluationMs, getDcmMultiplier, getEffectiveDeltaFrame, getPlayFrame, resolveSpeedValue,
  type ChartData, type PlayOptions,
} from '@muniplay/core';
import type { chartOverviewText } from '../i18n/index.js';
import type { OverviewMark, OverviewModel } from './chart-overview-model.js';

type Appearance = 'normal' | 'variable' | 'stop' | 'reverse' | 'sudden';
type Point = { readonly msec: number; readonly resTick: number; readonly timelineId: number };
type MotionOptions = Pick<PlayOptions, 'speed' | 'offsetA' | 'applyOffsetA' | 'applyDcm' | 'fieldWallLevel'>;
type Copy = ReturnType<typeof chartOverviewText>;

interface NoteAppearance {
  readonly group: number | null;
  readonly hitRate: number;
  readonly appearance: Appearance;
  readonly visibleBeats: number;
}

export function formatScrollRate(rate: number): string {
  const rounded = +rate.toPrecision(4);
  return `×${String(rounded).replace('-', '−')}`;
}

// Find a crossing of a monotone predicate on a single motion segment.
function transition(from: number, to: number, before: (ms: number) => boolean): number {
  for (let i = 0; i < 48 && to - from > 1e-7; i++) {
    const mid = (from + to) / 2;
    if (before(mid)) from = mid;
    else to = mid;
  }
  return to;
}

export function noteAppearance(
  chart: ChartData, point: Point, options: MotionOptions = DEFAULT_PLAY_OPTIONS,
  arcadeField = false, autoplay = false,
): NoteAppearance {
  const { msec: hit, timelineId } = point;
  const speed = resolveSpeedValue(options.speed);
  const wallZ = FIELD_WALL_Z_TABLE[options.fieldWallLevel] ?? FIELD_WALL_Z_TABLE[0];
  const far = arcadeField || options.fieldWallLevel > 0 ? Math.max(wallZ, SPACE.VISIBILITY_Z_MIN) : SPACE.VISIBILITY_Z_MIN;
  // The same centre cutoffs as ArcadeNoteCollector and the procedural WebGL field.
  const near = arcadeField ? 20 : SPACE.Z_JUDGE + (autoplay ? 2 : 14);
  const start = Math.min(hit, getPlayFrame(0, options) * MS_PER_FRAME);
  const delta = (ms: number) => getEffectiveDeltaFrame(chart, timelineId, ms, hit);
  const table = chart.soflanTimelines.get(timelineId);
  let hitRate = 1;
  let index = (table?.count ?? 0) - 1;
  while (table && index >= 0 && table.startMs[index] >= hit) index--;
  if (table && index >= 0 && table.endMs[index] >= hit) hitRate += table.deltaRate[index];

  let entry = hit;
  let reverse = false;
  let stopped = false;
  let varied = hitRate !== 1;
  let quickEntry = false;
  let discontinuity = false;
  let sawVisible = false;

  const visible = (z: number) => z >= far && z <= near;
  const dcmEnabled = options.applyOffsetA && options.applyDcm && chart.dcmIntervals.length > 0;
  const cuts: number[] = [];

  // Work backwards to the beginning of the final uninterrupted view of this point.
  const approach = (from: number, to: number, rate: number): boolean => {
    cuts.length = 0;
    cuts.push(from, to);
    if (dcmEnabled) {
      const d0 = delta(from);
      const d1 = delta(to);
      if (Math.max(d0, d1) > 0) {
        let a = from;
        let b = to;
        if (d0 < 0) a = transition(from, to, ms => delta(ms) <= 0);
        if (d1 < 0) b = transition(from, to, ms => delta(ms) > 0);
        cuts.push(a, b);
        if (a < b) {
          const evalMs = (ms: number) => getDcmEvaluationMs(ms / MS_PER_FRAME, delta(ms));
          const first = evalMs(a);
          const last = evalMs(b);
          const increasing = first < last;
          for (const interval of chart.dcmIntervals) {
            if (!interval.rate || interval.endMs <= interval.startMs) continue;
            for (let i = 0; i < 2; i++) {
              const threshold = i ? interval.endMs : interval.startMs;
              if (threshold > Math.min(first, last) && threshold <= Math.max(first, last)) {
                cuts.push(transition(a, b, ms => (evalMs(ms) < threshold) === increasing));
              }
            }
          }
        }
      }
    }
    cuts.sort((a, b) => a - b);
    for (let i = cuts.length - 1; i > 0; i--) {
      const a = cuts[i - 1];
      const b = cuts[i];
      if (b <= a) continue;
      const mid = (a + b) / 2;
      const dcm = dcmEnabled ? getDcmMultiplier(chart, mid / MS_PER_FRAME, delta(mid), true, true) : 1;
      const effectiveRate = rate * dcm;
      if (b === hit) hitRate = effectiveRate;
      const z = (ms: number) => calcPosZ(delta(ms), speed, dcm);
      if (!visible(z(b))) {
        discontinuity = sawVisible;
        return false;
      }
      sawVisible = true;
      varied ||= effectiveRate !== 1 || dcm !== 1;
      reverse ||= effectiveRate < 0;
      stopped ||= effectiveRate === 0;
      entry = a;
      if (!visible(z(a))) {
        entry = transition(a, b, ms => !visible(z(ms)));
        const oneFrame = calcPosZ(effectiveRate, speed);
        quickEntry = Math.abs(oneFrame - SPACE.Z_JUDGE) >= (effectiveRate > 0 ? SPACE.Z_JUDGE - far : near - SPACE.Z_JUDGE);
        return false;
      }
    }
    return true;
  };

  let cursor = hit;
  while (table && index >= 0 && cursor > start) {
    const end = Math.min(cursor, table.endMs[index]);
    if (end < cursor && !approach(Math.max(start, end), cursor, 1)) break;
    if (end <= start) break;
    const from = Math.max(start, table.startMs[index]);
    if (!approach(from, end, 1 + table.deltaRate[index])) break;
    cursor = from;
    index--;
  }
  if (index < 0 && cursor > start) approach(start, cursor, 1);

  const visibleBeats = Math.max(0, (point.resTick - chartTickAtMs(chart, entry)) / (chart.header.resolution / 4));
  const appearance = discontinuity ? 'sudden' : reverse ? 'reverse'
    : stopped && hitRate > 0 ? 'stop' : quickEntry ? 'sudden' : varied ? 'variable' : 'normal';
  return { group: timelineId || null, hitRate, appearance, visibleBeats };
}

const detailCache = new WeakMap<OverviewModel, {
  key: string; results: WeakMap<OverviewMark, NoteAppearance>;
}>();

export function appendAppearance(
  content: HTMLElement[], model: OverviewModel, mark: OverviewMark, copy: Copy,
  options: MotionOptions, arcadeField: boolean, autoplay: boolean, label = '',
): void {
  const tick = model.chart.judgeTicks[mark.tickIndex];
  const point = tick ?? mark.motionPoint;
  if (!point || (!point.timelineId && !model.chart.soflanTimelines.get(0)?.count &&
      (!options.applyOffsetA || !options.applyDcm || !model.chart.dcmIntervals.length))) return;
  const key = `${options.speed}/${options.offsetA}/${options.fieldWallLevel}/${options.applyOffsetA}/${options.applyDcm}/${arcadeField}/${autoplay}`;
  let cache = detailCache.get(model);
  if (!cache || cache.key !== key) {
    cache = { key, results: new WeakMap() };
    detailCache.set(model, cache);
  }
  let result = cache.results.get(mark);
  if (!result) {
    result = noteAppearance(model.chart, point, options, arcadeField, autoplay);
    cache.results.set(mark, result);
  }
  if (result.appearance === 'normal' && (!result.group || !model.motion.groups.has(result.group))) return;
  const summary = document.createElement('div');
  summary.className = 'overview-detail-motion';
  const { group, hitRate, appearance, visibleBeats } = result;
  const descriptions = {
    normal: copy.motionNormal, variable: copy.motionVariable, stop: copy.motionStop,
    reverse: copy.motionReverse, sudden: copy.motionSudden,
  };
  const groupName = group ? model.motion.groups.get(group)?.name ?? `#${group}` : '';
  const heading = groupName ? copy.motionGroup.replace('{group}', groupName) + ' · ' : '';
  summary.textContent = (label && `${label} · `) + heading + descriptions[appearance];
  const timing = document.createElement('div');
  timing.title = copy.motionTimingHint;
  const duration = visibleBeats > 0 && visibleBeats < 0.01 ? '<0.01' : String(+visibleBeats.toFixed(2));
  timing.textContent = copy.motionTiming.replace('{rate}', formatScrollRate(hitRate)).replace('{beats}', duration);
  summary.append(timing);
  content.push(summary);
}
