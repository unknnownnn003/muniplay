import {
  airWindowCentre,
  JUDGE_RANGE_STRENGTH,
  JUDGE_RANGE_TINTS,
  JUDGE_TIMING_PRESETS,
  MS_PER_FRAME,
  selectAirWindow,
  selectTapWindow,
  type AirLadderJudgeWindow,
  type JudgePresetName,
} from '@muniplay/core';
import { chartOverviewText, JUDGE_RANGE_COPY } from '../i18n/index.js';

export const JUDGE_RANGE_TYPES = ['ground', 'flick', 'air', 'mine'] as const;
type RangeType = typeof JUDGE_RANGE_TYPES[number];
type RangeLocale = keyof typeof JUDGE_RANGE_COPY;
type Interval = readonly [early: number, late: number];

const GRADES = [
  ['heaven', 'JHV', 'FAST_JHV', 'LATE_JHV'],
  ['critical', 'JC', 'FAST_JCR', 'LATE_JCR'],
  ['justice', 'JUSTICE', 'FAST_JUS', 'LATE_JUS'],
  ['attack', 'ATTACK', 'FAST_ATK', 'LATE_ATK'],
  ['miss', 'MISS', 'FAST_MIS', 'LATE_MIS'],
] as const;

export function judgeRangeTint(type: RangeType): string {
  return JUDGE_RANGE_TINTS[type === 'flick' ? 'ground' : type].map(channel => Math.round(channel * 255)).join(', ');
}

function formatMs(ms: number, signed = false): string {
  const rounded = Number(ms.toFixed(1));
  const sign = rounded < 0 ? '−' : signed && rounded > 0 ? '+' : '';
  return `${sign}${Math.abs(rounded)}`;
}

function span(className: string, text?: string): HTMLSpanElement {
  const element = document.createElement('span');
  element.className = `judge-range-${className}`;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function renderJudgeRangeScales(
  container: HTMLElement,
  presetName: JudgePresetName,
  difficulty: number,
  types: Readonly<Record<RangeType, boolean>>,
  locale: RangeLocale,
  offsetB = 0,
): void {
  container.replaceChildren();
  const checked = JUDGE_RANGE_TYPES.filter(type => types[type]);
  if (checked.length === 0) return;

  const preset = JUDGE_TIMING_PRESETS[presetName];
  const copy = JUDGE_RANGE_COPY[locale];
  const { early, late } = chartOverviewText(locale);
  const air = selectAirWindow(preset, undefined, false);
  const windows: Record<Exclude<RangeType, 'mine'>, Omit<AirLadderJudgeWindow, 'OFFSET'>> = {
    ground: selectTapWindow(preset, difficulty, false),
    flick: preset.FLICK.TAP,
    air,
  };
  const axis = span('axis');
  axis.setAttribute('aria-hidden', 'true');
  axis.append(span('direction', early), span('direction', `0 · ${copy.onTime}`), span('direction', late));
  container.append(axis);

  const rows = checked.map(type => {
    const centre = type === 'air' ? airWindowCentre(preset, air, offsetB) : offsetB;
    const toMs = (frames: number, offset: number) => Math.fround(frames + offset) * MS_PER_FRAME;
    const grades = type === 'mine' ? [] : GRADES.map(([key, label, fast, late]) => ({
      key, label,
      interval: [toMs(windows[type][fast], centre), toMs(windows[type][late], centre)] as const,
    }));
    const { IN, OUT, OFFSET } = preset.MINE;
    const outer = grades.at(-1)?.interval ?? [toMs(IN, offsetB + OFFSET), toMs(OUT, offsetB + OFFSET)] as const;
    return { type, grades, outer, extent: Math.max(Math.abs(outer[0]), Math.abs(outer[1])) };
  });
  const groundExtent = Math.max(0, ...rows.map(row => row.type === 'air' ? 0 : row.extent));
  const sharedExtent = Math.max(...rows.map(row => row.extent));

  for (const { type, grades, outer } of rows) {
    // Keep short ground windows legible when Air needs a much wider scale.
    const extent = type !== 'air' && sharedExtent > groundExtent * 2 ? groundExtent : sharedExtent;
    const limit = Math.ceil(extent / 25) * 25;
    const percent = (ms: number) => 50 + (ms / limit) * 50;
    const rangeLabel = (interval: Interval) => `${formatMs(interval[0], true)} … ${formatMs(interval[1], true)} ms`;
    const row = document.createElement('div');
    row.className = 'judge-range-scale';
    row.dataset.kind = type;
    row.style.setProperty('--judge-range-tint', judgeRangeTint(type));
    const header = span('scale-heading');
    const scaleLabel = `${copy.scale} ±${formatMs(limit)} ms`;
    const title = copy[`${type}Scale`];
    header.append(span('scale-name', title), span('scale-limit', scaleLabel));
    const plot = span('plot');
    const key = span('scale-key');
    const descriptions: string[] = [];
    const ticks = new Set(outer);

    function addBand(className: string, [start, end]: Interval, strength: number): void {
      if (end <= start) return;
      const band = span(className);
      band.style.left = `${percent(start)}%`;
      band.style.right = `${100 - percent(end)}%`;
      band.style.setProperty('--judge-range-strength', String(strength));
      plot.append(band);
    }

    let inner: Interval | undefined;
    for (const { key: grade, label, interval } of grades) {
      const [start, end] = interval;
      const strength = JUDGE_RANGE_STRENGTH[grade];
      if (grade !== 'miss') {
        if (end <= start || (inner && start === inner[0] && end === inner[1])) continue;
        addBand('band', [start, inner?.[0] ?? end], strength);
        if (inner) addBand('band', [inner[1], end], strength);
        inner = interval;
        ticks.add(start).add(end);
      }
      const swatch = span('scale-swatch');
      swatch.dataset.grade = grade;
      swatch.style.setProperty('--judge-range-strength', String(strength));
      const item = span('scale-grade', label);
      item.prepend(swatch);
      key.append(item);
      descriptions.push(`${label} ${rangeLabel(interval)}`);
    }
    if (type === 'mine') addBand('band', outer, JUDGE_RANGE_STRENGTH.justice);
    addBand('outline', outer, JUDGE_RANGE_STRENGTH.miss);
    plot.append(span('zero'));

    const guides = span('guides');
    const values = span('values');
    // Space labels evenly and connect them back to the proportional tick positions.
    const sorted = [...ticks].sort((a, b) => a - b);
    for (const [index, tick] of sorted.entries()) {
      const guide = span('guide');
      guide.style.setProperty('--judge-range-edge', `${percent(tick)}%`);
      guide.style.setProperty('--judge-range-label', `${((index + 0.5) / sorted.length) * 100}%`);
      guides.append(guide);
      values.append(span('value', formatMs(tick, true)));
    }

    row.setAttribute('role', 'img');
    row.setAttribute('aria-label', [title, scaleLabel, `${early} ${formatMs(-limit, true)} ms · 0 ms ${copy.onTime} · ${late} ${formatMs(limit, true)} ms`,
      ...(type === 'mine' ? [rangeLabel(outer)] : descriptions)].join('. '));
    row.append(header, plot, guides, values);
    if (grades.length) row.append(key);
    container.append(row);
  }
}
