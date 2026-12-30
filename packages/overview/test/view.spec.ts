// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { parseC2s, transformChartMirror, type ChartData } from '@muniplay/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ComparisonOverlay, comparisonDiff, describeCounts, describeRegion, regionSpan } from '../src/compare.js';
import { planOverviewPng } from '../src/export.js';
import { OverviewModel } from '../src/model.js';
import { chartOverviewText } from '../src/text.js';
import { ChartOverviewView, type ChartOverviewOptions } from '../src/view.js';

const HEADER = 'RESOLUTION\t384\nBPM_DEF\t120\t120\t120\t120\nMET\t0\t0\t4\t4\nBPM\t0\t0\t120\n';
const chartOf = (...lines: string[]) => parseC2s(HEADER + lines.join('\n'));
const BEFORE = ['TAP\t0\t0\t0\t4', 'TAP\t2\t0\t4\t4', 'HLD\t4\t0\t8\t4\t192', 'TAP\t8\t0\t0\t4'];
const AFTER = ['TAP\t0\t0\t0\t4', 'TAP\t2\t0\t6\t4', 'HLD\t4\t0\t8\t4\t384', 'FLK\t10\t0\t8\t4\tL'];

let texts: Array<{ text: string; x: number; y: number; align: string; font: string }>;
let frames: Map<number, FrameRequestCallback>;

beforeEach(() => {
  texts = [];
  frames = new Map();
  let next = 0;
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', (call: FrameRequestCallback) => { frames.set(++next, call); return next; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id); });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const gradient = { addColorStop() {} };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
    const state: Record<string, unknown> = { font: '', textAlign: 'start' };
    return new Proxy(state, {
      get: (target, key: string) => {
        if (key in target) return target[key];
        if (key === 'measureText') return (text: string) => ({ width: text.length * Number(/([\d.]+)px/.exec(String(target.font))?.[1]) * 0.6 });
        if (key === 'fillText') return (text: string, x: number, y: number) => { texts.push({ text, x, y, align: String(target.textAlign), font: String(target.font) }); };
        if (key === 'createLinearGradient') return () => gradient;
        return () => {};
      },
      set: (target, key: string, value) => { target[key] = value; return true; },
    }) as unknown as CanvasRenderingContext2D;
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['png'])));
  Object.defineProperties(HTMLElement.prototype, {
    clientWidth: { configurable: true, get: () => 1000 }, clientHeight: { configurable: true, get: () => 600 },
  });
});

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mount(options: ChartOverviewOptions = {}) {
  const target = document.createElement('div');
  document.body.append(target);
  const view = new ChartOverviewView(target, { chart: chartOf(...BEFORE), locale: 'en', ...options });
  const root = target.firstElementChild!.shadowRoot!;
  const button = (label: string) => [...root.querySelectorAll('button')].find((item) => item.title.startsWith(label) || item.textContent === label)!;
  return { target, view, root, button, compareBar: root.querySelector<HTMLElement>('.overview-compare')! };
}

async function exportText(view: ChartOverviewView): Promise<typeof texts> {
  texts = [];
  const done = view.exportPng();
  while (frames.size) {
    const pending = [...frames.values()];
    frames.clear();
    for (const call of pending) call(0);
    await Promise.resolve();
  }
  await done;
  return texts;
}

it('mounts into its own shadow root and leaves the page as it was', () => {
  const { target, view, root } = mount();
  expect(root.querySelector('section.chart-overview[open] canvas')).toBeTruthy();
  expect(document.querySelector('.chart-overview')).toBeNull();
  view.destroy();
  expect(target.childElementCount).toBe(0);
  frames.clear();
  view.setTime(100);
  expect(frames.size).toBe(0);
});

it('converts between time and measure across a tempo change and an odd meter', () => {
  const { view } = mount({ chart: parseC2s('RESOLUTION\t384\nMET\t0\t0\t4\t4\nMET\t1\t0\t4\t3\nBPM\t0\t0\t120\nBPM\t1\t0\t240\nTAP\t0\t0\t0\t4\nTAP\t4\t0\t0\t4') });
  const first = view.timeToPosition(500)!;
  expect(first.beat).toBeCloseTo(2);
  const later = view.timeToPosition(2250)!;
  expect(later.measure).toBe(first.measure + 1);
  expect(later.beat).toBeCloseTo(2);
  expect(view.positionToTime(later.measure, later.beat)).toBeCloseTo(2250);
  expect(view.positionToTime(first.measure + 2)).toBeCloseTo(2750);
  expect(view.positionToTime(999)).toBeNull();
});

it('reports the selected note and closes its card with Escape', () => {
  const onSelect = vi.fn();
  const { view, root } = mount({ onSelect });
  expect(view.selectNote(1)).toBe(true);
  expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ noteId: 1, kind: 'TAP', lane: 4, width: 4, ms: 4000 }));
  expect(root.querySelector<HTMLElement>('.overview-detail')!.hidden).toBe(false);
  root.querySelector('canvas')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(onSelect).toHaveBeenLastCalledWith(null);
  expect(root.querySelector<HTMLElement>('.overview-detail')!.hidden).toBe(true);
  expect(view.selectNote(99)).toBe(false);
});

it('mirrors the chart in place', () => {
  const { view } = mount();
  view.zoomBy(3);
  view.showTime(4000);
  const center = view.centerTime()!;
  const span = () => view.positionAtPoint(500, 500)!.ms - view.positionAtPoint(500, 100)!.ms;
  const before = span();
  view.setMirror(true);
  expect(view.centerTime()).toBeCloseTo(center);
  expect(span()).toBeCloseTo(before);
  view.setMirror(false);
  expect(view.centerTime()).toBeCloseTo(center);
});

it('steps through the changes and switches sides', () => {
  const { view, compareBar, button } = mount();
  expect(compareBar.hidden).toBe(true);
  view.setComparison({ before: chartOf(...BEFORE), after: chartOf(...AFTER), beforeLabel: 'STAR', afterLabel: 'AMAZON' });
  expect(compareBar.hidden).toBe(false);
  const count = view.getComparison()!.diff.regions.length;
  expect(count).toBeGreaterThan(2);
  expect(compareBar.textContent).toContain('Added 1');
  expect(compareBar.textContent).toContain('Removed 1');
  button('Next change').click();
  expect(view.getComparison()!.region).toBe(0);
  expect(compareBar.textContent).toContain('lane 1');
  button('Previous change').click();
  expect(view.getComparison()!.region).toBe(count - 1);
  button('Before').click();
  expect(view.getComparison()!.side).toBe('before');
  expect(button('Before').getAttribute('aria-pressed')).toBe('true');
  view.setMirror(true);
  expect(view.getComparison()).toMatchObject({ side: 'before', region: count - 1 });
  view.setChart(chartOf(...BEFORE));
  expect(compareBar.hidden).toBe(true);
});

it('says when two revisions play and scroll alike', () => {
  const { view, compareBar } = mount();
  view.setComparison({ before: chartOf(...BEFORE), after: chartOf(...BEFORE) });
  expect(compareBar.textContent).toContain(chartOverviewText('en').compareNone);
  expect(compareBar.querySelector<HTMLElement>('.overview-compare-steps')!.hidden).toBe(true);
});

it('describes changes in every language without leftover placeholders', () => {
  const before = chartOf(...BEFORE);
  const after = parseC2s((HEADER + AFTER.join('\n')).replace('BPM\t0\t0\t120\n', 'BPM\t0\t0\t120\nBPM\t12\t0\t150\n'));
  const diff = comparisonDiff({ before, after });
  for (const locale of ['zh-CN', 'en', 'ja'] as const) {
    const copy = chartOverviewText(locale);
    const all = [describeCounts(diff.summary, diff.notes, copy), ...diff.regions.map((region) => describeRegion(diff, region, copy))].flat();
    expect(all.length).toBeGreaterThan(4);
    for (const { text } of all) expect(text).not.toMatch(/[{}]|undefined|NaN/);
  }
});

const metadata = { title: 'A very long title that would run into anything placed beside it on the same row of the picture '.repeat(3),
  artist: 'Artist', designer: 'Designer', difficultyLabel: 'MASTER', levelDisplay: '14+', bpmDisplay: '120' };
const longChart = () => chartOf(...Array.from({ length: 400 }, (_, i) => `TAP\t${i >> 2}\t${(i & 3) * 96}\t${i % 12}\t4`));

it.each([['a wide', longChart, false], ['a narrow', () => chartOf('TAP\t0\t0\t0\t4'), true]] as const)(
  'credits %s picture below the BPM and keeps the difficulty at the right edge', async (_, build, narrow) => {
    const credit = 'Generated by deepchuni.xyz';
    const { view } = mount({ chart: build(), metadata, credit });
    const drawn = await exportText(view);
    const line = drawn.filter(({ text }) => text === credit);
    expect(line).toHaveLength(1);
    const title = drawn.find(({ text }) => text.startsWith('A very long'))!;
    const size = ({ font }: { font: string }) => Number(/([\d.]+)px/.exec(font)![1]);
    const width = (item: typeof title) => item.text.length * size(item) * 0.6;
    expect(line[0].align).toBe('right');
    expect(size(line[0])).toBeLessThan(size(title) / 2);
    const difficulty = drawn.find(({ text }) => text === 'MASTER 14+')!;
    const bpm = drawn.find(({ text }) => text === 'BPM 120')!;
    expect(difficulty.x).toBe(line[0].x);
    expect(line[0].y).toBeGreaterThan(bpm.y);
    if (!narrow) {
      expect(line[0].y).toBe(drawn.find(({ text }) => text.endsWith('Designer'))!.y);
      expect(title.text.endsWith('…')).toBe(true);
      expect(title.x + width(title)).toBeLessThan(difficulty.x - width(difficulty));
    }
    view.destroy();
    const plain = mount({ chart: build(), metadata });
    expect((await exportText(plain.view)).some(({ text }) => text.includes('Generated'))).toBe(false);
  });

it('names both revisions in the exported comparison', async () => {
  const { view } = mount({ metadata, credit: 'Credit' });
  view.setComparison({ before: chartOf(...BEFORE), after: chartOf(...AFTER), beforeLabel: 'STAR', afterLabel: 'AMAZON' });
  const drawn = (await exportText(view)).map(({ text }) => text);
  expect(drawn).toContain('STAR → AMAZON');
  expect(drawn).toContain('Credit');
  expect(drawn).toContain('Removed 1');
});

it('places a removed note where a shift moved its surroundings', () => {
  const notes = (from: number, skip: number) => Array.from({ length: 40 }, (_, i) => i === skip ? '' : `TAP\t${from + (i >> 1)}\t${(i & 1) * 192}\t${(i * 5) % 12}\t4`).filter(Boolean);
  const before = chartOf(...notes(1, -1));
  const after = chartOf(...notes(2, 20));
  const diff = comparisonDiff({ before, after });
  expect(diff.shifts).toHaveLength(1);
  const model = new OverviewModel(after, 2);
  const overlay = new ComparisonOverlay(before, after, diff, 'both', model.axis, ['a', 'b']);
  const rects: number[] = [];
  const ctx = new Proxy({}, { get: (_, key) => key === 'rect' ? (...at: number[]) => rects.push(at[1] + at[3] / 2) : () => {}, set: () => true });
  overlay.draw(ctx as CanvasRenderingContext2D, { ...model.columns[0], startTick: 0, endTick: model.layout.endTick } as never, 0, 0, 144, 1);
  const missing = model.axis.atMs(before.notes[20].msec + 2000) * 1.5;
  expect(rects.some((y) => Math.abs(y + missing) < 0.01)).toBe(true);
});

it('keeps regions beside their notes on both sides of a shift', () => {
  const run = (from: number, lane: number) => Array.from({ length: 40 }, (_, i) =>
    `TAP\t${from + (i >> 1)}\t${(i & 1) * 192}\t${i === 20 ? lane : (i * 5) % 12}\t4`);
  const before = chartOf(...run(1, 0), 'HLD\t20\t288\t0\t2\t768');
  const after = chartOf(...run(3, 9), 'HLD\t22\t288\t2\t2\t768');
  const diff = comparisonDiff({ before, after });
  expect(diff.shifts).toHaveLength(1);
  const region = diff.regions.find(({ counts }) => counts.lane)!;
  expect(describeRegion(diff, region, chartOverviewText('zh-CN')).map(({ text }) => text).join()).toContain('轨道 1');
  expect(regionSpan(region, 'both')[0]).toBeCloseTo(after.notes[20].msec, 0);
  expect(regionSpan(region, 'before')[0]).toBeCloseTo(before.notes[20].msec, 0);
  // The hold starts inside the shift. Its tail moves with its head.
  const { axis } = new OverviewModel(after, 2);
  const shapes = new ComparisonOverlay(before, after, diff, 'both', axis, ['a', 'b'])['shapes'];
  const old = shapes.filter((shape) => shape.old && shape.to > shape.from);
  for (const shape of old) expect(shape.to - shape.from).toBeCloseTo(768);
});

it('counts only the notes of the region, not those a long tail reaches', () => {
  const lines = (lane: number, width: number) => [`HLD\t1\t0\t${lane}\t2\t1536`, `TAP\t3\t0\t8\t${width}`];
  const diff = comparisonDiff({ before: chartOf(...lines(0, 2)), after: chartOf(...lines(2, 4)) });
  expect(diff.regions.map(({ notes }) => notes.length)).toEqual([1, 1]);
  const copy = chartOverviewText('zh-CN');
  expect(diff.regions.map((region) => describeRegion(diff, region, copy)[0].text)).toEqual(['修改 1（轨道 1）', '修改 1（宽度 1）']);
});

it('reserves room for the comparison in the exported header', () => {
  const chart: ChartData = longChart();
  const model = new OverviewModel(chart, 2);
  const plain = planOverviewPng(model, 8, false).header;
  model.comparison = new ComparisonOverlay(chart, transformChartMirror(chart), comparisonDiff({ before: chart, after: transformChartMirror(chart) }), 'both', model.axis, ['a', 'b']);
  expect(planOverviewPng(model, 8, false).header).toBeGreaterThan(plain);
});

it('keeps the embedded tokens equal to the Studio ones', () => {
  const read = (path: string) => new Map([...readFileSync(new URL(path, import.meta.url), 'utf8').matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)].map(([, name, value]) => [name, value]));
  const studio = read('../../../apps/studio/src/styles/tokens.css');
  const embed = read('../src/theme.css');
  expect(embed.size).toBeGreaterThan(30);
  for (const [name, value] of embed) if (!name.startsWith('--safe-')) expect([name, value]).toEqual([name, studio.get(name)]);
});
