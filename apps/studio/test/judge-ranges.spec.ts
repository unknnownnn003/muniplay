// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { JUDGE_GRADE_COLORS, JUDGE_TIMING_PRESETS, MS_PER_FRAME, buildJudgeRanges, parseC2s } from '@muniplay/core';
import { DEFAULT_JUDGE_RANGE_CONFIG } from '@muniplay/player';
import { JUDGE_RANGE_COPY } from '../src/i18n/index.js';
import { OptionsPanel } from '../src/panels/options-drawer.js';
import { StudioStore } from '../src/store.js';
import { renderJudgeRangeLegend } from '../src/ui/judge-range-legend.js';
import { fitJudgeRangeScaleLabels, renderJudgeRangeScales } from '../src/ui/judge-range-scale.js';

afterEach(() => {
  document.body.replaceChildren();
  delete window.__MUNIPLAY__;
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setupPanel() {
  const store = new StudioStore();
  const panel = new OptionsPanel(store, { onPreviewSe() {} });
  document.body.appendChild(panel.element);
  store.subscribe(next => panel.syncState(next));
  const query = <T extends HTMLElement>(id: string) => panel.element.querySelector<T>(`[data-testid="${id}"]`)!;
  query('opt-categories').querySelector<HTMLButtonElement>('[data-value="timing"]')!.click();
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
  expect(flick.parentElement!.children).toHaveLength(2);
  expect(panel.element.querySelector('.judge-range-hint')!.textContent).toBe('颜色对应判定等级。');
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
  expect(toggle.getAttribute('aria-label')).toBe('Show judgement windows in play');
  expect(opacity.getAttribute('aria-label')).toBe('Opacity');
  expect(panel.element.querySelector('.judge-range-hint')!.textContent).toBe(JUDGE_RANGE_COPY.en.hint);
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
  const expectWindow = (kind: string, fast: number, late: number) => {
    const scale = row(panel.element, kind);
    const limit = Number(scale.querySelector('.judge-range-scale-limit')!.textContent!.match(/±(\d+) ms$/)?.[1]);
    const bands = [...scale.querySelectorAll<HTMLElement>('.judge-range-band')];
    const active = bands.filter(band => band.dataset.grade !== 'miss');
    expect(parseFloat(active[0].style.left)).toBeCloseTo(50 + (fast * MS_PER_FRAME / limit) * 50);
    expect(parseFloat(active.at(-1)!.style.right)).toBeCloseTo(50 - (late * MS_PER_FRAME / limit) * 50);
    if (kind !== 'mine') {
      expect(bands[0].dataset.grade).toBe('miss');
      expect(bands.at(-1)!.dataset.grade).toBe('miss');
      expect(parseFloat(bands[0].style.right) + parseFloat(active[0].style.left)).toBeCloseTo(100);
      expect(parseFloat(bands.at(-1)!.style.left) + parseFloat(active.at(-1)!.style.right)).toBeCloseTo(100);
    }
    for (const band of bands) {
      const color = JUDGE_GRADE_COLORS[band.dataset.grade as keyof typeof JUDGE_GRADE_COLORS];
      expect(band.style.getPropertyValue('--judge-range-color')).toBe(`rgb(${color.map(c => Math.round(c * 255)).join(', ')})`);
    }
    const labels = ticks(scale);
    expect([labels[0], labels.at(-1)]).toEqual([fast, late].map(frameLabel));
    return limit;
  };
  const flick = normal.FLICK.TAP;
  const flickLimit = expectWindow('flick', flick.FAST_MIS, flick.LATE_MIS);
  expect(ticks(row(panel.element, 'flick'))).toEqual([
    flick.FAST_MIS, flick.FAST_JHV, flick.LATE_JHV, flick.LATE_MIS,
  ].map(frameLabel));
  expect(Array.from(row(panel.element, 'flick').querySelectorAll('.judge-range-scale-grade'), item => item.textContent))
    .toEqual(['JHV', 'JUSTICE', 'MISS']);

  const air = normal.AIR.TAPUP;
  expect(expectWindow('air', air.FAST_MIS + air.OFFSET + normal.AIR.OFFSET, air.LATE_MIS + air.OFFSET + normal.AIR.OFFSET))
    .toBeGreaterThan(flickLimit);
  expect(ticks(row(panel.element, 'air'))).toContain('0');
  const mine = normal.MINE;
  expect(expectWindow('mine', mine.IN + mine.OFFSET, mine.OUT + mine.OFFSET)).toBe(flickLimit);
  expect(expectWindow('ground', normal.TAP.HARD.FAST_MIS, normal.TAP.HARD.LATE_MIS)).toBe(flickLimit);
});

it('moves only labels that do not fit to the key when the scale narrows', () => {
  const container = document.createElement('div');
  renderJudgeRangeScales(container, 'normal', 2, DEFAULT_JUDGE_RANGE_CONFIG, 'en');
  const ground = row(container, 'ground');
  const labels = [...ground.querySelectorAll<HTMLElement>('.judge-range-band-label')];
  const key = ground.querySelector<HTMLElement>('.judge-range-scale-key')!;
  let width = 320;
  for (const label of labels) {
    const band = label.parentElement!;
    const fraction = (100 - parseFloat(band.style.left) - parseFloat(band.style.right)) / 100;
    vi.spyOn(band, 'clientWidth', 'get').mockImplementation(() => Math.floor(width * fraction));
    vi.spyOn(label, 'offsetWidth', 'get').mockReturnValue(Math.ceil(label.textContent!.length * 5.5));
  }
  const visibleKey = () => [...key.querySelectorAll('.judge-range-scale-grade:not([hidden])')].map(item => item.textContent);
  fitJudgeRangeScaleLabels(container);
  expect(visibleKey()).toEqual(['ATTACK']);
  expect(labels.filter(label => label.style.visibility === 'visible').map(label => label.textContent))
    .toEqual(['MISS', 'JUSTICE', 'JC', 'JHV']);
  width = 640;
  fitJudgeRangeScaleLabels(container);
  expect(visibleKey()).toEqual([]);
  expect(key.hidden).toBe(true);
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

it.each([
  ['zh-CN', '判定区间 · 空中 · TAP 上抬'],
  ['ja', '判定範囲 · エアー · TAP 上げ'],
  ['en', 'Judgement ranges · Air · TAP up'],
] as const)('labels the asymmetric Air legend in %s', (locale, title) => {
  const legend = document.createElement('section');
  renderJudgeRangeLegend(legend, 'normal', 3, 'air', locale);
  expect(legend.getAttribute('aria-label')).toBe(title);
  expect([...legend.querySelectorAll('li')].map(item => item.textContent)).toEqual([
    'JHV0 / +150', 'JUSTICE−83.3 / +233.3', 'ATTACK−166.7 / +316.7', 'MISS<−166.7 / >+316.7',
  ]);
});

it('updates the mounted legend on Studio controls and hides it during results', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  document.body.innerHTML = '<div id="app" class="studio-shell"></div>';
  await import('../src/main.js');
  const { player, element, store, readyPromise } = window.__MUNIPLAY__!;
  await readyPromise;
  const legend = document.querySelector<HTMLElement>('[data-testid="judge-range-legend"]')!;
  const rows = () => [...legend.querySelectorAll('li')].map(item => item.textContent);
  expect(legend.hidden).toBe(true);
  const frame = legend.closest<HTMLElement>('[slot="overlay"]')!;
  expect(frame.parentElement).toBe(element);
  const hud = player.getHudCanvas()!;
  Object.assign(hud.style, { left: '12px', top: '24px', width: '480px', height: '270px' });
  vi.spyOn(hud, 'clientWidth', 'get').mockReturnValue(480);
  document.querySelector<HTMLButtonElement>('[data-testid="opt-judge-ranges"]')!.click();
  expect(legend.hidden).toBe(false);
  expect([frame.style.left, frame.style.top, frame.style.width, frame.style.height])
    .toEqual(['12px', '24px', '480px', '270px']);
  expect(legend.dataset.compact).toBe('true');
  expect(rows()).toEqual(['JHV±16.7', 'JC±33.3', 'JUSTICE±66.7', 'ATTACK±83.3', 'MISS>83.3']);
  store.setActiveChart({ ...store.getState().activeChart, difficulty: 1 });
  expect(rows().slice(-2)).toEqual(['ATTACK±100', 'MISS>100']);
  store.setPlayOptions({ offsetB: 2 });
  expect(rows().slice(-2)).toEqual(['ATTACK±100', 'MISS>100']);
  const preset = document.querySelector<HTMLSelectElement>('[data-testid="opt-judge-preset"]')!;
  preset.value = 'lv3';
  preset.dispatchEvent(new Event('change'));
  expect(rows()).toEqual(['JHV±8.3', 'JUSTICE±16.7', 'ATTACK±25', 'MISS>25']);
  store.setJudgeRanges({ ground: false, flick: false });
  expect(rows()[0]).toBe('JHV0 / +150');
  store.setPlayOptions({ judgePreset: 'air' });
  expect(rows()[0]).toBe('JHV0 / +58.3');
  store.setLocale('en');
  expect(legend.getAttribute('aria-label')).toBe('Judgement ranges · Air · TAP up');
  store.setTheaterMode(true);
  expect(legend.hidden).toBe(false);

  const noop = () => {};
  const context = {
    setTransform: noop, fillRect: noop, clearRect: noop, strokeRect: noop,
    fillText: noop, strokeText: noop, drawImage: noop, save: noop, restore: noop,
    beginPath: noop, arc: noop, fill: noop, moveTo: noop, lineTo: noop, closePath: noop,
    translate: noop, scale: noop, rect: noop, clip: noop,
    createLinearGradient: () => ({ addColorStop: noop }),
    measureText: (text: string) => ({ width: text.length * 6 }),
  } as unknown as CanvasRenderingContext2D;
  vi.spyOn(hud, 'getContext').mockReturnValue(context);
  player.stepFrame(Math.ceil(player.getChart()!.finalMsec / MS_PER_FRAME) + 60, undefined, false);
  expect(player.showResult()).toBe(true);
  expect(legend.hidden).toBe(true);
  player.hideResult();
  expect(legend.hidden).toBe(false);
  store.setJudgeRanges({ air: false });
  expect(legend.hidden).toBe(true);
  store.setJudgeRanges({ flick: true, opacity: 0 });
  expect(legend.hidden).toBe(true);
  store.setJudgeRanges({ opacity: 0.8 });
  expect(legend.hidden).toBe(false);
  store.setJudgeRanges({ enabled: false });
  expect(legend.hidden).toBe(true);
});

it('keeps saved filters but replaces an opacity saved for the earlier translucent bands', () => {
  new StudioStore().setJudgeRanges({ enabled: true, flick: false, opacity: 0.55 });
  const key = localStorage.key(0)!;
  const saved = JSON.parse(localStorage.getItem(key)!);
  expect(new StudioStore().getState().judgeRanges.opacity).toBe(0.55);
  delete saved.judgeRangeStyle;
  localStorage.setItem(key, JSON.stringify(saved));
  expect(new StudioStore().getState().judgeRanges).toMatchObject({
    enabled: true, flick: false, opacity: DEFAULT_JUDGE_RANGE_CONFIG.opacity,
  });
});

it('shows the Flick window when only Flick is on', () => {
  const legend = document.createElement('section');
  renderJudgeRangeLegend(legend, 'lv3', 3, 'flick', 'en');
  const { FAST_ATK } = JUDGE_TIMING_PRESETS.lv3.FLICK.TAP;
  expect(legend.getAttribute('aria-label')).toBe('Judgement ranges · Flick · Press');
  expect([...legend.querySelectorAll('li')].pop()!.textContent)
    .toBe(`MISS>${Number((-FAST_ATK * MS_PER_FRAME).toFixed(1))}`);
});
