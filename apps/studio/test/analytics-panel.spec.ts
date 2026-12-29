// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import {
  JudgeGrade, SimulationEngine, parseC2s, type ReplayData, type SimulationSnapshot,
} from '@muniplay/core';
import type { JudgeHistoryEntry } from '@muniplay/player';
import { AnalyticsPanel } from '../src/panels/analytics-panel.js';
import { matchesReplayChart, replayChartFingerprint } from '../src/replay-chart.js';
import { saveFile } from '../src/ui/save-file.js';

vi.mock('../src/ui/save-file.js', () => ({ saveFile: vi.fn() }));

const chart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t0\t2');
const manual = () => new SimulationEngine(chart, { mode: 'play' });

function fixture() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const engine = manual();
  const history: JudgeHistoryEntry[] = [];
  let offset = 0.3;
  const apply = vi.fn((newOffset: number) => { offset = newOffset; });
  const imported = vi.fn();
  const verified = vi.fn((replay: ReplayData) => engine.verifyReplay(replay));
  const availability = vi.fn();
  const panel = new AnalyticsPanel('en', {
    getChart: () => chart,
    getAudioDuration: () => 0,
    getReplayName: () => 'Example - MAS',
    getJudgeHistory: () => history,
    getOffsetB: () => offset,
    getAppliedOffsetB: () => offset,
    onApplyOffsetB: apply,
    onExportReplay: () => engine.exportReplay(),
    onImportReplay: imported,
    onVerifyReplay: verified,
    onReplayAvailabilityChange: availability,
  });
  document.body.appendChild(panel.element);
  const find = <T extends HTMLElement = HTMLButtonElement>(testId: string) =>
    panel.element.querySelector<T>(`[data-testid="${testId}"]`)!;
  const snapshot = (): SimulationSnapshot => ({
    ...engine.getSnapshot(), mode: 'play', judgedCount: history.length,
  });
  return { panel, history, engine, find, apply, imported, verified, availability, snapshot };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

const tap = (deltaMs: number): JudgeHistoryEntry => ({
  frame: 120, curMs: 2000, tickId: 0, noteId: 0, deltaFrames: 0, deltaMs,
  grade: JudgeGrade.JUSTICE, fastLate: deltaMs < 0 ? 'FAST' : 'LATE', noteKind: 'TAP',
});
const hits = (count: number, ms: number) => Array.from({ length: count }, () => tap(ms));

it('uses new manual TAP hits for the early/late suggestion and supports a single apply and undo', async () => {
  const { find, panel, history, apply, snapshot } = fixture();
  const suggestion = find('apply-suggested-offset-b');
  const undo = find('undo-suggested-offset-b');
  const mean = find('analytics-mean-ms');
  expect(mean.textContent).toContain('in manual play to see your timing');
  panel.setVisible(true);
  history.push(...hits(20, -15));
  panel.update({ ...snapshot(), mode: 'autoplay' });
  await vi.waitFor(() => expect(suggestion.hidden).toBe(true));
  history.push(...hits(19, 10), { ...tap(-60), noteKind: 'AIR' }, { ...tap(-60), grade: JudgeGrade.GUILTY });
  panel.update(snapshot());
  await vi.waitFor(() => expect(mean.textContent).toBe('Average: 10.0 ms late'));
  expect(suggestion.hidden).toBe(true);
  history.push(tap(10));
  panel.update(snapshot());
  await vi.waitFor(() => expect(suggestion.textContent).toContain('+5.0 → +15.0 ms'));
  suggestion.click();
  expect(apply).toHaveBeenCalledExactlyOnceWith(0.9);
  expect(suggestion.disabled).toBe(true);
  suggestion.click();
  expect(apply).toHaveBeenCalledTimes(1);
  undo.click();
  expect(apply.mock.calls).toEqual([[0.9], [0.3]]);
  expect(undo.disabled).toBe(true);
  expect(suggestion.disabled).toBe(true);
  panel.setVisible(false);
});

it('shows the timing of long-note heads without using them to calibrate TAP timing', async () => {
  const { panel, history, snapshot, find } = fixture();
  panel.setVisible(true);
  history.push(...hits(20, -15).map(entry => ({ ...entry, noteKind: 'SLIDE_HEAD' as const })));
  panel.update(snapshot());
  await vi.waitFor(() => expect(find('analytics-mean-ms').textContent).toBe('Average: 15.0 ms early'));
  expect(find('apply-suggested-offset-b').hidden).toBe(true);
  panel.setVisible(false);
});

it('verifies the opened file and only publishes a matching replay', async () => {
  const { engine, imported, panel, verified, availability, find } = fixture();
  engine.step(120, { frame: 120, touch: { lanesMask: 1, pressMask: 1 }, air: {} });
  engine.step(145);
  const replay = engine.exportReplay();
  expect(replay.expectedScore).toBeGreaterThan(0);
  const input = panel.replay.element.querySelector('input')!;
  const status = find('replay-verify-status');
  function open(recording: ReplayData & { chartFingerprint?: string }) {
    const file = new File([JSON.stringify(recording)], 'replay.json');
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    input.dispatchEvent(new Event('change'));
  }
  const otherChart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t4\t2');
  open({ ...replay, chartFingerprint: replayChartFingerprint(otherChart) });
  await vi.waitFor(() => expect(status.textContent).toContain('different chart'));
  expect(verified).not.toHaveBeenCalled();
  open({ ...replay, inputs: [{ ...replay.inputs[0], frame: -1_000_000 }] });
  await vi.waitFor(() => expect(status.textContent).toContain('Could not'));
  expect(verified).not.toHaveBeenCalled();
  open({ ...replay, expectedMaxCombo: replay.expectedMaxCombo + 1 });
  await vi.waitFor(() => expect(status.textContent).toContain('differ'));
  expect(imported).not.toHaveBeenCalled();
  expect(availability).not.toHaveBeenCalled();
  const renamedChart = { ...chart, header: { ...chart.header, title: 'Renamed', level: 14 } };
  open({ ...replay, chartId: 'different_3', chartFingerprint: replayChartFingerprint(renamedChart) });
  await vi.waitFor(() => expect(status.dataset.status).toBe('pass'));
  expect(status.textContent).not.toContain('unconfirmed');
  expect(imported).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ expectedScore: replay.expectedScore }));
  expect(availability).toHaveBeenLastCalledWith(true);
  panel.replay.chartChanged();
  expect(availability).toHaveBeenLastCalledWith(false);
  open({ ...replay, chartId: 'unknown' });
  await vi.waitFor(() => expect(status.textContent).toContain('Chart identity is unconfirmed'));
  expect(imported).toHaveBeenCalledTimes(2);
});

it('matches a replay chart fingerprint exported before AER checkpoints were retained', () => {
  const source = 'BPM\t0\t0\t120\nHLD\t1\t0\t4\t2\t60\nAIR\t1\t60\t4\t2\tHLD\tDEF';
  const aerChart = parseC2s(source);
  const previous = 'v1.13611d3b.66258a77';
  expect(replayChartFingerprint(aerChart)).not.toBe(previous);
  expect(matchesReplayChart(aerChart, previous)).toBe(true);
  expect(matchesReplayChart(parseC2s(source.replaceAll('\t4\t2', '\t5\t2')), previous)).toBe(false);
});

it('enables saving only after a recording and reports export errors before success', async () => {
  const { engine, panel, find } = fixture();
  const exportButton = find('replay-export-btn');
  const status = find('replay-verify-status');
  expect(exportButton.disabled).toBe(true);
  panel.replay.captureFinishedRun();
  expect(exportButton.disabled).toBe(true);
  engine.step(120, { frame: 120, touch: { lanesMask: 1, pressMask: 1 }, air: {} });
  engine.step(145);
  panel.replay.captureFinishedRun();
  vi.mocked(saveFile).mockRejectedValueOnce(new Error('Save failed'));
  exportButton.click();
  await vi.waitFor(() => expect(status.textContent).toBe('Could not save the replay. Try again.'));
  vi.mocked(saveFile).mockResolvedValueOnce(undefined);
  exportButton.click();
  await vi.waitFor(() => expect(status.textContent).toContain('Save started'));
  expect(saveFile).toHaveBeenLastCalledWith('Example - MAS.json', expect.any(Blob));
});
