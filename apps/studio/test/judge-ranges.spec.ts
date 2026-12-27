// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { JUDGE_TIMING_PRESETS, MS_PER_FRAME, buildJudgeRanges, parseC2s } from '@muniplay/core';
import { DEFAULT_JUDGE_RANGE_CONFIG } from '@muniplay/player';
import { OptionsPanel } from '../src/panels/options-drawer.js';
import { StudioStore } from '../src/store.js';
import { renderJudgeRangeScales } from '../src/ui/judge-range-scale.js';

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
});

function setupPanel() {
  const store = new StudioStore();
  const panel = new OptionsPanel(store, { onPreviewSe() {} });
  document.body.appendChild(panel.element);
  store.subscribe(next => panel.syncState(next));
  const query = <T extends HTMLElement>(id: string) => panel.element.querySelector<T>(`[data-testid="${id}"]`)!;
  return { store, panel, query };
}

function row(root: ParentNode, kind: string): HTMLElement {
  return root.querySelector<HTMLElement>(`.judge-range-scale[data-kind="${kind}"]`)!;
}

function ticks(scale: ParentNode): string[] {
  return Array.from(scale.querySelectorAll('.judge-range-value'), label => label.textContent!);
}

function frameLabel(frames: number): string {
  const ms = Number((frames * MS_PER_FRAME).toFixed(1));
  return ms === 0 ? '0' : `${ms < 0 ? '−' : '+'}${Math.abs(ms)}`;
}

it('toggles and filters the overlay from the options drawer and restores the saved settings', () => {
  const { store, panel, query } = setupPanel();
  const toggle = query<HTMLButtonElement>('opt-judge-ranges');
  const flick = query<HTMLInputElement>('opt-judge-ranges-flick');
  const opacity = query<HTMLInputElement>('opt-judge-ranges-opacity');
  expect(store.getState().judgeRanges).toEqual(DEFAULT_JUDGE_RANGE_CONFIG);
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(opacity.getAttribute('aria-label')).toBe('显示强度');
  expect(flick.closest('[hidden]')).not.toBeNull();
  toggle.click();
  expect(flick.closest('[hidden]')).toBeNull();
  expect(Array.from(panel.element.querySelectorAll<HTMLElement>('.judge-range-scale'), scale => scale.dataset.kind))
    .toEqual(['ground', 'flick', 'air', 'mine']);
  flick.click();
  expect(row(panel.element, 'flick')).toBeNull();
  const air = row(panel.element, 'air');
  opacity.value = '35';
  opacity.dispatchEvent(new Event('input'));
  expect(new StudioStore().getState().judgeRanges).toMatchObject({ enabled: true, flick: false, opacity: 0.35 });
  expect(row(panel.element, 'air')).toBe(air);
  store.setLocale('en');
  expect(toggle.getAttribute('aria-label')).toBe('Judgement ranges');
  expect(opacity.getAttribute('aria-label')).toBe('Opacity');
  store.resetPlayOptions();
  expect(new StudioStore().getState().judgeRanges).toEqual(DEFAULT_JUDGE_RANGE_CONFIG);
  expect(flick.closest('[hidden]')).not.toBeNull();
});

it('uses the current difficulty and updates the scale when the preset changes', () => {
  const { store, panel, query } = setupPanel();
  query<HTMLButtonElement>('opt-judge-ranges').click();
  const { HARD, EASY } = JUDGE_TIMING_PRESETS.normal.TAP;
  expect(ticks(row(panel.element, 'ground'))).toEqual([
    HARD.FAST_MIS, HARD.FAST_JUS, HARD.FAST_JCR, HARD.FAST_JHV,
    HARD.LATE_JHV, HARD.LATE_JCR, HARD.LATE_JUS, HARD.LATE_MIS,
  ].map(frameLabel));
  store.setActiveChart({ ...store.getState().activeChart, difficulty: 1 });
  const easyTicks = ticks(row(panel.element, 'ground'));
  expect([easyTicks[0], easyTicks.at(-1)]).toEqual([EASY.FAST_MIS, EASY.LATE_MIS].map(frameLabel));

  const preset = query<HTMLSelectElement>('opt-judge-preset');
  preset.value = 'lv3';
  preset.dispatchEvent(new Event('change'));
  const strict = JUDGE_TIMING_PRESETS.lv3.TAP.EASY;
  const ground = row(panel.element, 'ground');
  expect(ticks(ground)).toEqual([
    strict.FAST_MIS, strict.FAST_JUS, strict.FAST_JHV, strict.LATE_JHV, strict.LATE_JUS, strict.LATE_MIS,
  ].map(frameLabel));
  expect(ground.getAttribute('aria-label')).toContain(`JHV ${frameLabel(strict.FAST_JHV)} … ${frameLabel(strict.LATE_JHV)} ms`);
  expect(ground.querySelector('[data-grade="critical"]')).toBeNull();
});

it('draws symmetric and asymmetric windows proportionally and skips empty grades', () => {
  const { panel, query } = setupPanel();
  query<HTMLButtonElement>('opt-judge-ranges').click();
  const normal = JUDGE_TIMING_PRESETS.normal;
  const expectOutline = (kind: string, fast: number, late: number) => {
    const scale = row(panel.element, kind);
    const limit = Number(scale.querySelector('.judge-range-scale-limit')!.textContent!.match(/±(\d+) ms$/)?.[1]);
    const outline = scale.querySelector<HTMLElement>('.judge-range-outline')!;
    expect(parseFloat(outline.style.left)).toBeCloseTo(50 + (fast * MS_PER_FRAME / limit) * 50);
    expect(parseFloat(outline.style.right)).toBeCloseTo(50 - (late * MS_PER_FRAME / limit) * 50);
    const labels = ticks(scale);
    expect([labels[0], labels.at(-1)]).toEqual([fast, late].map(frameLabel));
    return limit;
  };
  const flick = normal.FLICK.TAP;
  const flickLimit = expectOutline('flick', flick.FAST_MIS, flick.LATE_MIS);
  expect(ticks(row(panel.element, 'flick'))).toEqual([
    flick.FAST_MIS, flick.FAST_JHV, flick.LATE_JHV, flick.LATE_MIS,
  ].map(frameLabel));
  expect(Array.from(row(panel.element, 'flick').querySelectorAll('.judge-range-scale-grade'), item => item.textContent))
    .toEqual(['JHV', 'JUSTICE', 'MISS']);

  const air = normal.AIR.TAPUP;
  expect(expectOutline('air', air.FAST_MIS + air.OFFSET + normal.AIR.OFFSET, air.LATE_MIS + air.OFFSET + normal.AIR.OFFSET))
    .toBeGreaterThan(flickLimit);
  expect(ticks(row(panel.element, 'air'))).toContain('0');
  const mine = normal.MINE;
  expect(expectOutline('mine', mine.IN + mine.OFFSET, mine.OUT + mine.OFFSET)).toBe(flickLimit);
  expect(expectOutline('ground', normal.TAP.HARD.FAST_MIS, normal.TAP.HARD.LATE_MIS)).toBe(flickLimit);
});

it.each([
  ['zh-CN', '早0 · 准时晚', '地面 · TAP', '地雷 · 接触区间'],
  ['ja', '早0 · 基準遅', '地上 · TAP', '地雷 · 接触範囲'],
  ['en', 'Early0 · On timeLate', 'Ground · TAP', 'Mine · Contact window'],
] as const)('renders equivalent scale labels in %s', (locale, axis, ground, mine) => {
  const container = document.createElement('div');
  renderJudgeRangeScales(container, 'normal', 2, DEFAULT_JUDGE_RANGE_CONFIG, locale);
  expect(container.querySelector('.judge-range-axis')!.textContent).toBe(axis);
  expect(row(container, 'ground').getAttribute('aria-label')).toMatch(new RegExp(`^${ground}.*JHV.*MISS`));
  expect(row(container, 'mine').getAttribute('aria-label')).toContain(mine);
});

it('shifts the scale with offset B exactly as the simulated windows shift', () => {
  const container = document.createElement('div');
  const chart = parseC2s('RESOLUTION\t384\nBPM\t0\t0\t120\nTAP\t1\t0\t0\t4');
  const { bounds } = buildJudgeRanges(chart, { judgePreset: 'normal', offsetB: 2 });
  renderJudgeRangeScales(container, 'normal', chart.header.difficulty,
    { ground: true, flick: false, air: false, mine: false }, 'en', 2);
  const values = [...container.querySelectorAll('.judge-range-value')].map(e => Number(e.textContent!.replace('−', '-')));
  // The simulated edge lies between adjacent float32 samples.
  expect(Math.abs(values[0] - bounds[0])).toBeLessThan(0.1);
  expect(Math.abs(values[values.length - 1] - bounds[9])).toBeLessThan(0.1);
});
