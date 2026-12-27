import { JUDGE_TIMING_PRESETS, MS_PER_FRAME, selectAirWindow, selectTapWindow, type JudgePresetName } from '@muniplay/core';
import type { MuniPlayerElement } from '@muniplay/player';
import { JUDGE_RANGE_COPY } from '../i18n/index.js';
import type { StudioState, StudioStore } from '../store.js';
import { formatJudgeMs, judgeRangeGrades, styleJudgeGrade } from './judge-range-scale.js';

function airOnly({ judgeRanges: { air, ground, flick } }: StudioState): boolean {
  return air && !ground && !flick;
}

export function renderJudgeRangeLegend(
  legend: HTMLElement, presetName: JudgePresetName, difficulty: number, air: boolean, locale: keyof typeof JUDGE_RANGE_COPY,
): void {
  const copy = JUDGE_RANGE_COPY[locale];
  const title = air ? copy.airScale : copy.groundScale;
  const heading = document.createElement('div');
  heading.className = 'judge-range-legend-heading';
  heading.textContent = `${title} (ms)`;
  legend.setAttribute('aria-label', `${copy.enabled} · ${title}`);
  legend.dataset.air = String(air);

  const list = document.createElement('ul');
  const preset = JUDGE_TIMING_PRESETS[presetName];
  const window = air ? selectAirWindow(preset, undefined, false) : selectTapWindow(preset, difficulty, false);
  for (const { grade, label, interval: [fast, late] } of judgeRangeGrades(window)) {
    const row = document.createElement('li');
    const swatch = document.createElement('span');
    swatch.className = 'judge-range-swatch';
    swatch.setAttribute('aria-hidden', 'true');
    styleJudgeGrade(swatch, grade);
    const name = document.createElement('span');
    name.textContent = label;
    const time = document.createElement('span');
    time.className = 'judge-range-legend-time';
    const miss = grade === 'miss';
    const lower = (miss ? window.FAST_ATK : fast) * MS_PER_FRAME;
    const upper = (miss ? window.LATE_ATK : late) * MS_PER_FRAME;
    time.textContent = lower === -upper ? `${miss ? '>' : '±'}${formatJudgeMs(upper)}`
      : `${miss ? '<' : ''}${formatJudgeMs(lower, true)} / ${miss ? '>' : ''}${formatJudgeMs(upper, true)}`;
    row.append(swatch, name, time);
    list.append(row);
  }
  legend.replaceChildren(heading, list);
}

export function mountJudgeRangeLegend(element: MuniPlayerElement, store: StudioStore): void {
  const player = element.player!;
  const hud = player.getHudCanvas();
  const frame = document.createElement('div');
  frame.className = 'judge-range-legend-frame';
  frame.slot = 'overlay';
  const legend = document.createElement('section');
  legend.className = 'judge-range-legend';
  legend.dataset.testid = 'judge-range-legend';
  legend.hidden = true;
  frame.append(legend);
  element.append(frame);

  function position(): void {
    if (legend.hidden || !hud) return;
    // The slotted overlay and the letterboxed HUD share the same containing block.
    const { left, top, width, height } = hud.style;
    Object.assign(frame.style, { left, top, width, height });
    const pixels = hud.clientWidth;
    legend.dataset.compact = String(pixels < 540);
    legend.style.fontSize = `${Math.min(14, Math.max(9, pixels / 65))}px`;
  }

  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(position);
  function syncVisibility(): void {
    const hidden = !store.getState().judgeRanges.enabled || player.isResultVisible();
    if (legend.hidden === hidden) return;
    legend.hidden = hidden;
    if (hidden) {
      observer?.disconnect();
    } else if (hud) {
      observer?.observe(hud);
      observer?.observe(element);
      position();
    }
  }

  function sync(next: StudioState, prev?: StudioState): void {
    const air = airOnly(next);
    if (next.judgeRanges.enabled && (!prev?.judgeRanges.enabled || air !== airOnly(prev) ||
        next.playOptions.judgePreset !== prev.playOptions.judgePreset || next.locale !== prev.locale ||
        next.activeChart.difficulty !== prev.activeChart.difficulty)) {
      renderJudgeRangeLegend(legend, next.playOptions.judgePreset, next.activeChart.difficulty, air, next.locale);
    }
    syncVisibility();
  }

  store.subscribe(sync);
  player.on('resultchange', syncVisibility);
  if (!observer) window.addEventListener('resize', position);
  sync(store.getState());
}
