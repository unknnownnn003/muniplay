// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SongList, type SongListOptions } from '../../../scripts/chart-kit/sdk/song-list.js';
import { createStepper, type StepperOptions } from '../../../scripts/chart-kit/sdk/stepper.js';
import { viewerText } from '../../../scripts/chart-kit/sdk/viewer-text.js';

const song = (id: string, title: string, revisionCount = 1) => ({
  id, title, artist: `Artist ${title}`, music: id, removed: id === '0009', charts: [{ id: `${id}_03`, difficulty: 3, level: '14', revisionCount }],
});
const SONGS = [song('0003', 'Alpha'), song('0063', 'Beta', 2), song('0009', 'Gamma')];

beforeEach(() => {
  vi.useFakeTimers();
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ version: 2, songs: SONGS }) })));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

async function openList(options: SongListOptions = {}) {
  const pick = vi.fn();
  const list = new SongList('/kit', viewerText('zh-CN'), options, () => '0063', pick);
  document.body.append(list.dialog);
  await list.open();
  const lines = () => [...list.dialog.querySelectorAll<HTMLElement>('.song-line')];
  const type = async (query: string) => {
    const input = list.dialog.querySelector<HTMLInputElement>('.songs-query')!;
    input.value = query;
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(300);
  };
  return { list, pick, lines, type, titles: () => lines().map((line) => line.querySelector('strong')!.textContent) };
}

it('searches title, artist and number and opens the song', async () => {
  const { list, pick, lines, titles, type } = await openList();
  expect(titles()).toEqual(['Alpha', 'Beta', 'Gamma']);
  expect(lines()[1].getAttribute('aria-current')).toBe('true');
  expect(list.dialog.textContent).not.toContain('已删除');
  expect(list.dialog.querySelector('.song-jacket')).toBeNull();
  await type('ＢＥＴ');
  expect(titles()).toEqual(['Beta']);
  lines()[0].click();
  expect(pick).toHaveBeenCalledWith('0063', 3);
  expect(list.dialog.open).toBe(false);
  await list.open();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('shows what the search of the page finds, and only the last answer', async () => {
  const answers: Record<string, (hits: Awaited<ReturnType<NonNullable<SongListOptions['search']>>>) => void> = {};
  const { pick, lines, titles, type } = await openList({ search: (query) => new Promise((done) => { answers[query] = done; }) });
  await type('old');
  await type('new');
  answers.new([{ id: 63, difficulty: 4, detail: '谱师 · X' }, '0003', 777]);
  answers.old([9]);
  await vi.advanceTimersByTimeAsync(0);
  expect(titles()).toEqual(['Beta', 'Alpha']);
  expect(lines()[0].textContent).toContain('谱师 · X');
  lines()[0].click();
  expect(pick).toHaveBeenCalledWith('0063', 4);
});

it('falls back to its own search when that of the page fails', async () => {
  const { titles, type } = await openList({ search: async () => { throw new Error('offline'); } });
  await type('gam');
  expect(titles()).toEqual(['Gamma']);
});

it('keeps the place of a jacket that is missing', async () => {
  const { lines } = await openList({ jacketUrl: ({ id }) => id === '0009' ? null : `/jacket/${id}` });
  expect(lines().map((line) => line.querySelectorAll('.song-jacket').length)).toEqual([1, 1, 1]);
  const image = lines()[0].querySelector('img')!;
  expect(image.getAttribute('src')).toBe('/jacket/0003');
  image.dispatchEvent(new Event('error'));
  expect(lines()[0].querySelector('img')).toBeNull();
  expect(lines()[2].querySelector('img')).toBeNull();
});

it('opens what the field asks for with Enter, not an earlier answer', async () => {
  const answers: Array<(hits: string[]) => void> = [];
  const search = vi.fn(() => new Promise<string[]>((done) => { answers.push(done); }));
  const { list, pick, type } = await openList({ search });
  await type('alpha');
  const input = list.dialog.querySelector<HTMLInputElement>('.songs-query')!;
  input.value = 'beta';
  input.dispatchEvent(new Event('input'));
  answers[0](['0003']);
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  await vi.advanceTimersByTimeAsync(0);
  expect(pick).not.toHaveBeenCalled();
  answers[1](['0063']);
  await vi.advanceTimersByTimeAsync(300);
  expect(pick.mock.calls).toEqual([['0063', 3]]);
  expect(search).toHaveBeenCalledTimes(2);
});

it('opens the first line on screen without asking again, and nothing after a close', async () => {
  const search = vi.fn(async () => ['0063']);
  const { list, pick, type } = await openList({ search });
  const enter = () => list.dialog.querySelector('.songs-query')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  await type('beta');
  enter();
  await vi.advanceTimersByTimeAsync(0);
  expect(search).toHaveBeenCalledTimes(1);
  expect(pick).toHaveBeenCalledTimes(1);
  await list.open();
  const input = list.dialog.querySelector<HTMLInputElement>('.songs-query')!;
  input.value = 'other';
  input.dispatchEvent(new Event('input'));
  enter();
  list.dialog.close();
  await vi.advanceTimersByTimeAsync(300);
  expect(pick).toHaveBeenCalledTimes(1);
});

it('asks nothing once it is closed or gone', async () => {
  const search = vi.fn(() => []);
  const list = new SongList('/kit', viewerText('zh-CN'), { search }, () => undefined, vi.fn());
  document.body.append(list.dialog);
  const input = list.dialog.querySelector<HTMLInputElement>('.songs-query')!;
  input.value = 'x';
  const opening = list.open();
  list.destroy();
  await opening;
  await vi.advanceTimersByTimeAsync(1000);
  expect(search).not.toHaveBeenCalled();
});

function mountStepper(options: Partial<StepperOptions> = {}) {
  const change = vi.fn();
  const row = createStepper({ label: 'Volume', value: 50, min: 0, max: 100, step: 5, less: 'down', more: 'up', show: (value) => `${value}%`, change, ...options });
  document.body.append(row);
  const [less, more] = row.querySelectorAll('button');
  const input = row.querySelector('input')!;
  const type = (text: string) => {
    input.value = text;
    input.dispatchEvent(new Event('change'));
  };
  return { change, less, more, input, type };
}

it('steps, types and stays in range', () => {
  const { change, less, more, input, type } = mountStepper();
  more.click();
  expect(input.value).toBe('55%');
  type('６３');
  expect(input.value).toBe('63%');
  less.click();
  expect(input.value).toBe('60%');
  type('nothing');
  expect(input.value).toBe('60%');
  type('900');
  expect(input.value).toBe('100%');
  expect(more.disabled).toBe(true);
  expect(change.mock.calls.flat()).toEqual([55, 63, 60, 100]);
});

it('repeats while a button is held and stops when the finger scrolls away', () => {
  const { less, input } = mountStepper();
  const press = () => less.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }));
  press();
  vi.advanceTimersByTime(400 + 70 * 2);
  window.dispatchEvent(new Event('pointerup'));
  less.click();
  expect(input.value).toBe('35%');
  press();
  window.dispatchEvent(new Event('pointercancel'));
  vi.advanceTimersByTime(2000);
  expect(input.value).toBe('35%');
  press();
  vi.advanceTimersByTime(5000);
  expect(input.value).toBe('0%');
});

it('reads a typographic minus and ignores what is no number', () => {
  const { input, type, change } = mountStepper({ value: -2, min: -5, max: 0, step: 1, show: String });
  type('−5');
  expect(input.value).toBe('-5');
  type('1a');
  expect(input.value).toBe('-5');
  expect(change.mock.calls).toEqual([[-5]]);
});

it('stops when its row is replaced or hidden during a hold', () => {
  for (const end of [(row: HTMLElement) => row.remove(), (row: HTMLElement) => { row.hidden = true; }]) {
    const { less, change } = mountStepper();
    less.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }));
    vi.advanceTimersByTime(400);
    expect(change).toHaveBeenCalledTimes(1);
    end(less.parentElement!);
    vi.advanceTimersByTime(2000);
    expect(change).toHaveBeenCalledTimes(1);
  }
});
