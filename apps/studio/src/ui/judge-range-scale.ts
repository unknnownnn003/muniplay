import {
  airWindowCentre,
  JUDGE_GRADE_COLORS,
  JUDGE_TIMING_PRESETS,
  MS_PER_FRAME,
  selectAirWindow,
  selectTapWindow,
  type AirLadderJudgeWindow,
  type JudgePresetName,
} from '@muniplay/core';
import { chartOverviewText } from '@muniplay/overview';
import { JUDGE_RANGE_COPY } from '../i18n/index.js';

export const JUDGE_RANGE_TYPES = ['ground', 'flick', 'air', 'mine'] as const;
type RangeType = typeof JUDGE_RANGE_TYPES[number];
type RangeLocale = keyof typeof JUDGE_RANGE_COPY;
type Interval = readonly [early: number, late: number];
type Grade = keyof typeof JUDGE_GRADE_COLORS;

const GRADES = [
  ['heaven', 'JHV', 'FAST_JHV', 'LATE_JHV'],
  ['critical', 'JC', 'FAST_JCR', 'LATE_JCR'],
  ['justice', 'JUSTICE', 'FAST_JUS', 'LATE_JUS'],
  ['attack', 'ATTACK', 'FAST_ATK', 'LATE_ATK'],
  ['miss', 'MISS', 'FAST_MIS', 'LATE_MIS'],
] as const;

export function judgeRangeGrades(window: Omit<AirLadderJudgeWindow, 'OFFSET'>) {
  let inner: Interval | undefined;
  return GRADES.flatMap(([grade, label, fast, late]) => {
    const interval = [window[fast], window[late]] as const;
    if (grade !== 'miss') {
      const [start, end] = interval;
      if (end <= start || (inner && start === inner[0] && end === inner[1])) return [];
      inner = interval;
    }
    return [{ grade, label, interval }];
  });
}

export function styleJudgeGrade(element: HTMLElement, grade: Grade): void {
  const rgb = JUDGE_GRADE_COLORS[grade].map(channel => Math.round(channel * 255));
  const [r, g, b] = rgb.map(value => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  element.dataset.grade = grade;
  element.style.setProperty('--judge-range-color', `rgb(${rgb.join(', ')})`);
  element.style.setProperty('--judge-range-ink', luminance >= Math.sqrt(0.05 * 1.05) - 0.05 ? '#000' : '#fff');
}

export function formatJudgeMs(ms: number, signed = false): string {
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

export function fitJudgeRangeScaleLabels(container: HTMLElement): void {
  for (const row of container.querySelectorAll('.judge-range-scale')) {
    const key = row.querySelector<HTMLElement>('.judge-range-scale-key');
    if (!key) continue;
    let showKey = false;
    for (const label of row.querySelectorAll<HTMLElement>('.judge-range-band-label')) {
      const band = label.parentElement!;
      const fits = band.clientWidth >= label.offsetWidth + 4;
      label.style.visibility = fits ? 'visible' : 'hidden';
      const fallback = key.querySelector<HTMLElement>(`[data-grade="${band.dataset.grade}"]`)!;
      fallback.hidden = fits;
      showKey ||= !fits;
    }
    key.hidden = !showKey;
  }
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
    const grades = type === 'mine' ? [] : judgeRangeGrades(windows[type]).map(({ grade, label, interval }) => ({
      grade, label,
      interval: [toMs(interval[0], centre), toMs(interval[1], centre)] as const,
    }));
    const { IN, OUT, OFFSET } = preset.MINE;
    const outer = grades.at(-1)?.interval ?? [toMs(IN, offsetB + OFFSET), toMs(OUT, offsetB + OFFSET)] as const;
    return { type, grades, outer, extent: Math.max(Math.abs(outer[0]), Math.abs(outer[1])) };
  });
  // Leave room for MISS even when the outer tick is on a round scale limit.
  const scaleLimit = (extent: number) => Math.ceil((extent + 5) / 25) * 25;
  const groundExtent = Math.max(0, ...rows.map(row => row.type === 'air' ? 0 : row.extent));
  const sharedExtent = Math.max(...rows.map(row => row.extent));

  for (const { type, grades, outer } of rows) {
    // Keep short ground windows legible when Air needs a much wider scale.
    const limit = scaleLimit(type !== 'air' && sharedExtent > groundExtent * 2 ? groundExtent : sharedExtent);
    const percent = (ms: number) => 50 + (ms / limit) * 50;
    const rangeLabel = (interval: Interval) => `${formatJudgeMs(interval[0], true)} … ${formatJudgeMs(interval[1], true)} ms`;
    const row = document.createElement('div');
    row.className = 'judge-range-scale';
    row.dataset.kind = type;
    const header = span('scale-heading');
    const scaleLabel = `${copy.scale} ±${limit} ms`;
    const title = copy[`${type}Scale`];
    header.append(span('scale-name', title), span('scale-limit', scaleLabel));
    const plot = span('plot');
    const key = span('scale-key');
    const descriptions: string[] = [];
    const ticks = new Set(outer);

    function makeBand(grade: Grade, start: number, end: number): HTMLSpanElement | undefined {
      if (end <= start) return undefined;
      const band = span('band');
      band.style.left = `${percent(start)}%`;
      band.style.right = `${100 - percent(end)}%`;
      styleJudgeGrade(band, grade);
      return band;
    }

    let inner: Interval | undefined;
    for (const { grade, label, interval } of grades) {
      const [start, end] = grade === 'miss' ? [-limit, limit] : interval;
      const leftEnd = inner?.[0] ?? end;
      const earlyBand = makeBand(grade, start, leftEnd);
      const rightStart = inner?.[1] ?? end;
      const lateBand = makeBand(grade, rightStart, end);
      if (earlyBand) plot.prepend(earlyBand);
      if (lateBand) plot.append(lateBand);
      const wider = leftEnd - start >= end - rightStart ? earlyBand : lateBand;
      wider?.append(span('band-label', label));
      if (grade !== 'miss') {
        inner = interval;
        ticks.add(start).add(end);
      }
      const swatch = span('swatch');
      styleJudgeGrade(swatch, grade);
      const item = span('scale-grade', label);
      item.dataset.grade = grade;
      item.prepend(swatch);
      key.append(item);
      descriptions.push(grade === 'miss' && inner
        ? `${label} ${copy.outside} ${rangeLabel(inner)}`
        : `${label} ${rangeLabel(interval)}`);
    }
    if (type === 'mine') {
      const band = makeBand('mine', ...outer);
      if (band) plot.append(band);
    }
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
      values.append(span('value', formatJudgeMs(tick, true)));
    }

    row.setAttribute('role', 'img');
    row.setAttribute('aria-label', [title, scaleLabel, `${early} ${formatJudgeMs(-limit, true)} ms · 0 ms ${copy.onTime} · ${late} ${formatJudgeMs(limit, true)} ms`,
      ...(type === 'mine' ? [rangeLabel(outer)] : descriptions)].join('. '));
    row.append(header, plot, guides, values);
    if (grades.length) row.append(key);
    container.append(row);
  }
  fitJudgeRangeScaleLabels(container);
}
